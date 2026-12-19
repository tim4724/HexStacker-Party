#include "hex/fixtures.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <iterator>
#include <string>
#include <vector>

#include "hex/json_read.h"

namespace hex {

namespace {

#include "bench_tape.inc"

constexpr uint32_t SEED = 4207;
constexpr const char* JOIN_URL = "https://hexstacker.com";   // no made-up room code

// By palette slot.
constexpr const char* NAMES[MAX_PLAYERS] = {"Emma", "Jake", "Sofia", "Liam", "Mia", "Noah", "Ava", "Leo"};
constexpr const char* LONG_NAMES[MAX_PLAYERS] = {"Fabulous Chicken", "Grumpy Flamingo", "Majestic Warthog", "Sneaky Capybara",
                                                 "Bouncy Axolotl", "Mighty Pigeon", "Wobbly Ostrich", "Zesty Armadillo"};
constexpr int LOBBY_LEVELS[MAX_PLAYERS] = {3, 1, 5, 2, 4, 6, 2, 1};
constexpr int LINES_SALT[MAX_PLAYERS] = {4, 7, 2, 9, 6, 3, 8, 5};

// This display's board after the round of results(): `slot` is who played in it, and
// `earlier` a row of theirs that this round did not beat.
constexpr struct { int slot; const char* name; int lines; bool earlier; } LOCAL_BOARD[] = {
    {0, "", 30, false}, {-1, "Nova", 28, true}, {1, "", 27, false}, {2, "", 26, true}, {3, "", 21, false},
    {4, "", 18, false}, {5, "", 15, false}, {6, "", 12, false}, {-1, "Pixel", 11, true}, {7, "", 9, false}};

struct Variant {
  const char* name;
  int players;
  int levels[MAX_PLAYERS];
  double elapsed = 75000;
  double fallMs = 0;                  // brings the pieces into view
  int ko = -1;                        // the slot that topped out
  int garbage[MAX_PLAYERS] = {};      // lines that wait for the next lock
  int raised[MAX_PLAYERS] = {};       // lines already on the floor
};
constexpr Variant VARIANTS[] = {
    {"solo", 1, {1}},
    {"lv1", 4, {1, 1, 1, 1}},
    {"lv8", 4, {8, 8, 8, 8}},
    {"lv12", 4, {12, 12, 12, 12}},
    {"tiers", 3, {1, 8, 12}, 75000, 1350},
    {"2p", 2, {3, 5}, 83000, 0, -1, {0, 3}},
    {"garbage", 2, {3, 5}, 83000, 1350, -1, {0, 4}, {3, 1}},
    {"3p", 3, {1, 8, 4}, 47000},
    {"4p", 4, {3, 9, 1, 7}, 132000},
    {"8p", 8, {3, 9, 12, 1, 5, 8, 2, 12}, 154000, 0, 5, {0, 3, 0, 0, 0, 0, 2}},
};

// A gallery player's id is its slot + 1: peer 0 is the display.
int gapOf(int slot) { return (slot * 3 + 5) % COLS; }
GarbageBatch garbage(int slot, int lines) { return {lines, gapOf(slot), 0, 0}; }

// A stack as of the middle of a match. Every row keeps a gap in an even column, which
// breaks the lines through it both ways, so none is complete.
void depositStack(Grid& grid, Mulberry32& rng, int rows) {
  const auto chance = [&] { return rng.next() / 4294967296.0; };
  const int top = TOTAL_ROWS - rows;
  int color = 1 + rng.below(PIECE_TYPES);
  for (int r = TOTAL_ROWS - 1; r >= top; r--) {
    const int fromCrest = r - top;
    for (int c = 0; c < COLS; c++) {
      if (chance() < .45) color = 1 + rng.below(PIECE_TYPES);
      grid[r][c] = uint8_t(color);
    }
    grid[r][2 * rng.below((COLS + 1) / 2)] = 0;
    // Nearly solid below, ragged at the crest.
    int holes = fromCrest == 0 ? 2 + rng.below(3) : fromCrest == 1 ? 1 + rng.below(2) : fromCrest < 4 ? rng.below(2) : chance() < .35;
    while (holes-- > 0) grid[r][rng.below(COLS)] = 0;
  }
  // Nothing floats. Bottom up, and of a row the odd columns first, on which the even rest.
  for (int r = TOTAL_ROWS - 2; r >= top; r--) {
    for (const int odd : {1, 0}) {
      for (int c = odd; c < COLS; c += 2) {
        const bool held = grid[r + 1][c] || (c > 0 && grid[r + odd][c - 1]) || (c < COLS - 1 && grid[r + odd][c + 1]);
        if (!held) grid[r][c] = 0;
      }
    }
  }
}

// Deposited stacks with a few real drops on top, so that the crest, the held piece and
// the queue come out of play. Everybody plays at level 1 and the stack hangs on the slot
// alone, so the variants share their boards.
Game boardsOf(const Variant& v) {
  PlayerSpec seats[MAX_PLAYERS];
  for (int i = 0; i < v.players; i++) seats[i] = {i + 1, 1};
  Game game(seats, v.players, SEED);
  game.init();
  const auto run = [&](double ms) {
    for (double t = 0; t < ms; t += MAX_FRAME_DELTA_MS) game.update(MAX_FRAME_DELTA_MS);
  };

  for (int i = 0; i < v.players; i++) {
    Board& board = game.seats[i].board;
    Mulberry32 rng{(SEED + 77) ^ (uint32_t(i + 1) * 2654435761u)};
    const int rows = i == v.ko ? 12 : 5 + rng.below(4);
    depositStack(board.grid, rng, rows - v.raised[i]);
    if (v.raised[i]) board.applyGarbage(v.raised[i], (i * 3 + 2) % COLS);
    board.gridVersion++;
  }
  for (int k = 0; k < 3; k++) {
    for (int i = 0; i < v.players; i++) {
      if (i == v.ko) continue;
      const int shift = (k * 5 + i * 3) % 9 - 4;
      for (int n = (k + i) % 3; n > 0; n--) game.input(i + 1, Input::ROTATE_CW);
      for (int n = std::abs(shift); n > 0; n--) game.input(i + 1, shift < 0 ? Input::LEFT : Input::RIGHT);
      if (k == 1 && i % 2 == 0) game.input(i + 1, Input::HOLD);
      game.input(i + 1, Input::HARD_DROP);
    }
    run(400);
  }
  run(v.fallMs);
  while (v.ko >= 0 && game.seats[v.ko].board.alive) {
    game.input(v.ko + 1, Input::HARD_DROP);
    run(50);
  }
  for (int i = 0; i < v.players; i++) {
    Board& board = game.seats[i].board;
    if (v.garbage[i]) board.pending.push(garbage(i, v.garbage[i]));
    board.lines = (v.levels[i] - 1) * 10 + LINES_SALT[i];   // level() has to come out at the variant's
  }
  game.elapsed = v.elapsed;
  game.events.clear();
  return game;
}

}  // namespace

class Fixture {
 public:
  explicit Fixture(Session& session) : s(session) {}

  const char* read(const Value& json);
  void load(const std::function<void()>& draw);

 private:
  bool is(const char* scenario) const { return scenario_ == scenario; }
  void clear();
  void begin();
  void seat();
  void showHighscores();
  void showResults();
  void frame(double nowMs);
  void moveTo(double t);
  void playTape(double t);

  Session& s;
  std::string scenario_;
  Variant boards_ = {"", 1, {}};
  int level_ = 1;
  int host_ = NO_PEER;                  // a slot
  std::vector<std::string> names_;
  bool highscores_ = false;
  std::optional<double> t_;
  bool runs_ = false;

  double at_ = -1;                      // the scene's time, -1 before its first moment
  std::optional<double> prevFrameMs_;
  size_t op_ = 0;                       // of the tape
  int tick_ = 0, wait_ = 0;             // wait: ticks until that op
  double tapeAt_ = 0;                   // when this round of it started
};

const char* Fixture::read(const Value& json) {
  static constexpr const char* LOBBIES[] = {"lobby", "welcome", "airconsole-lobby", "create-error", "create-error-retry"};
  static constexpr const char* OTHERS[] = {"countdown", "playing", "pause", "disconnected-controller", "reconnecting", "disconnected",
                                           "ko", "results", "airconsole-results", "bench"};
  const auto isOneOf = [&](const auto& names) {
    return std::any_of(std::begin(names), std::end(names), [&](const char* name) { return is(name); });
  };
  scenario_ = json::str_field(json, "scenario");
  if (!isOneOf(LOBBIES) && !isOneOf(OTHERS)) return "there is no such scenario";

  level_ = std::max(1, int(json::num_field(json, "level", 1)));
  boards_.players = std::clamp(int(json::num_field(json, "players", 1)), isOneOf(LOBBIES) ? 0 : 1, MAX_PLAYERS);
  std::fill(std::begin(boards_.levels), std::end(boards_.levels), level_);
  if (json.has("variant")) {
    const std::string name = json::str_field(json, "variant");
    const auto found = std::find_if(std::begin(VARIANTS), std::end(VARIANTS), [&](const Variant& v) { return name == v.name; });
    if (found == std::end(VARIANTS)) return "there is no such variant";
    boards_ = *found;
  }

  if (json.has("host")) host_ = std::clamp(int(json::num_field(json, "host")), 0, MAX_PLAYERS - 1);
  const auto& names = json::str_field(json, "names") == "long" ? LONG_NAMES : NAMES;
  names_.assign(std::begin(names), std::end(names));
  const std::vector<std::string> own = json::str_list(json, "names");
  std::copy_n(own.begin(), std::min(own.size(), names_.size()), names_.begin());

  highscores_ = json::truthy(json, "highscores");
  if (json.has("t")) t_ = std::max(0., json::num_field(json, "t"));
  runs_ = json::truthy(json, "replay") || (is("bench") && !t_);
  return nullptr;
}

void Fixture::load(const std::function<void()>& draw) {
  s.fixture_ = nullptr;
  clear();
  draw();   // so it takes the boards for those of a new match
  begin();
  if (t_ || runs_) {
    constexpr double FRAME_MS = 20;
    for (double t = 0, end = t_.value_or(0); draw(), at_ < end; t = std::min(t + FRAME_MS, end)) moveTo(t);
  } else if (is("results") || is("airconsole-results")) {
    moveTo(0);
  }
  s.fixture_ = [fixture = *this](double nowMs) mutable { fixture.frame(nowMs); };
}

void Fixture::clear() {
  s.clearRoom();
  s.closeLanes();
  s.due_.clear();
  s.link_.close();
  s.link_.restart();
  s.link_.show(LinkState::CONNECTING);
  s.link_.room = s.link_.instance = s.link_.stagedUrl = "";
  s.inRoom_ = true;   // else the pause would hide its overlay
  s.suspended_ = false;
  s.region_.clear();
  s.rtt_.reset();
  s.highscores_.clear();
  s.room_.setMaster(NO_PEER);
}

void Fixture::begin() {
  if (is("create-error") || is("create-error-retry")) {
    return is("create-error") ? s.link_.show(LinkState::GAVE_UP) : s.link_.show(LinkState::RECONNECTING, 1);
  }
  if (is("welcome")) return;
  seat();
  const bool airconsole = is("airconsole-lobby") || is("airconsole-results");
  if (!airconsole) {
    s.region_ = "fra";
    s.rtt_ = 12;
  }
  if (is("lobby") || is("airconsole-lobby")) {
    if (!airconsole) s.link_.stagedUrl = JOIN_URL;
    if (highscores_) showHighscores();
    return;
  }

  s.room_.transitionTo(RoomState::COUNTDOWN);
  s.digit_ = COUNTDOWN_SECONDS;
  if (is("countdown")) return;
  if (is("bench")) {
    s.link_.stagedUrl = JOIN_URL;
    op_ = 0;
    tick_ = wait_ = 0;
    return s.startMatch(BENCH_TAPES[boards_.players - 1].seed);
  }
  s.room_.transitionTo(RoomState::PLAYING);
  s.game_ = boardsOf(boards_);

  if (is("playing") && !std::strcmp(boards_.name, "garbage")) {
    // One of the four lines is still counting down.
    Seat& receiver = s.game_->seats[1];
    receiver.board.pending[0].lines--;
    receiver.queue.push({1, gapOf(1), 0, GARBAGE_COUNTDOWN_MS / 2});
  } else if (is("pause")) {
    s.room_.pause(PauseReason::MANUAL);
    s.overlay_ = true;
  } else if (is("disconnected-controller")) {
    s.link_.stagedUrl = JOIN_URL;
    s.room_.markDisconnected(2);
  } else if (is("reconnecting")) {
    s.link_.show(LinkState::RECONNECTING, 2);
  } else if (is("disconnected")) {
    s.link_.show(LinkState::GAVE_UP);
  } else if (is("ko")) {
    for (Seat& seat : s.game_->seats) seat.board.alive = false;
    s.game_->aliveCount = 0;
  }
}

// The first slots. A host further up takes the last seat.
void Fixture::seat() {
  std::vector<int> slots;
  for (int slot = 0; slot < boards_.players; slot++) slots.push_back(slot);
  if (host_ >= boards_.players) {
    if (!slots.empty()) slots.pop_back();
    slots.push_back(host_);
  }
  for (const int slot : slots) {
    PlayerFields player;
    player.name = names_[size_t(slot)];
    player.color = slot;
    player.startLevel = level_ > 1 || is("bench") ? level_ : LOBBY_LEVELS[slot];
    s.room_.addPlayer(slot + 1, player);
    s.room_.addParticipant(slot + 1);
  }
  if (host_ != NO_PEER) s.room_.setMaster(host_ + 1);
}

void Fixture::showHighscores() {
  for (const auto& row : LOCAL_BOARD) {
    const bool fresh = !row.earlier;
    if (fresh && row.slot >= boards_.players) continue;
    s.highscores_.push_back({row.slot < 0 ? row.name : names_[size_t(row.slot)], double(row.lines), fresh ? row.slot + 1 : NO_PEER});
  }
}

void Fixture::showResults() {
  if (highscores_) showHighscores();
  std::vector<ResultRow> ranking;
  for (int i = 0; i < boards_.players; i++) {
    ResultRow row;
    row.playerId = i + 1;
    row.playerName = names_[size_t(i)];
    row.colorIndex = i;
    row.rank = i + 1;
    row.lines = 30 - i * 3;
    row.level = boards_.players - i;
    ranking.push_back(std::move(row));
  }
  s.room_.setResults(ranking);
  // The row of the seat that the host took has no player.
  for (ResultRow& row : ranking) {
    if (!s.room_.find(row.playerId)) row.colorIndex.reset();
  }
  s.ranking_ = std::move(ranking);
  s.room_.transitionTo(RoomState::RESULTS);
  s.chromeStale_ = true;
}

// ---- time ------------------------------------------------------------------------------

void Fixture::frame(double nowMs) {
  if (!runs_ || s.room_.paused()) return prevFrameMs_.reset();
  if (prevFrameMs_) moveTo(at_ + std::clamp(nowMs - *prevFrameMs_, 0., MAX_FRAME_DELTA_MS));
  prevFrameMs_ = nowMs;
}

void Fixture::moveTo(double t) {
  const double before = at_;
  const auto turns = [&](double at) { return before < at && t >= at; };
  at_ = t;
  s.frameEvents_.clear();
  s.fxMs_ += t - std::max(0., before);

  if (is("results") || is("airconsole-results")) {
    if (turns(0)) showResults();
  } else if (is("bench")) {
    playTape(t);
  }
}

// In whole ticks, on which the presses lie. Rounded, so that frames a little early or
// late do not take none and then two.
void Fixture::playTape(double t) {
  // The last of several players is gone for a while, for the rejoin card.
  constexpr int GONE = 120, BACK = 300;
  if (!s.game_) return;   // somebody went back to the lobby
  Game& game = *s.game_;
  const BenchTape& tape = BENCH_TAPES[boards_.players - 1];
  for (const long due = std::lround((t - tapeAt_) * 60 / 1000); tick_ < due && !game.ended; tick_++) {
    for (; !wait_ && op_ < tape.count; op_++) {
      const int op = tape.ops[op_], n = op >> 3;
      if ((op & 7) == 6) wait_ = n + 1;
      else if ((op & 7) == 5) game.softDropStart(game.seats[n].id, 0);
      else game.input(game.seats[n].id, Input(op & 7));
    }
    wait_--;
    game.update(1000. / 60);
    const int last = game.seats[game.seatCount - 1].id;
    if (tick_ == GONE && game.seatCount > 1) s.room_.markDisconnected(last);
    if (tick_ == BACK) s.room_.markReconnected(last);
  }
  s.takeEvents();
  if (!game.ended) return;
  tapeAt_ = t;
  clear();
  begin();
}

const char* loadFixture(Session& session, const Value& json, const std::function<void()>& draw) {
  session.goOffline();
  Fixture fixture(session);
  if (const char* error = fixture.read(json)) return error;
  fixture.load(draw);
  return nullptr;
}

}  // namespace hex
