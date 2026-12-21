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
    {"topshelf", 4, {1, 8, 12, 3}, 75000, 1350},   // the Apple TV Top Shelf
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
void playBoards(std::optional<Game>& match, const Variant& v) {
  PlayerSpec seats[MAX_PLAYERS];
  for (int i = 0; i < v.players; i++) seats[i] = {i + 1, 1};
  Game& game = match.emplace(seats, v.players, SEED);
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
}

// ---- staged effects --------------------------------------------------------------------

constexpr double EFFECTS_AT = 500, COLLAPSE_AT = EFFECTS_AT + LINE_CLEAR_DELAY_MS;
constexpr int NEAR_CLEAR_ROWS = 2;
constexpr int NEAR_CLEAR_GAPS[NEAR_CLEAR_ROWS] = {2, 6};   // even, so no line is complete

int filler(int row, int col) { return (col + row - BUFFER_ROWS) % PIECE_TYPES + 1; }

// The bottom rows, full but for one cell each.
void stageNearClear(Board& board) {
  for (int i = 0; i < NEAR_CLEAR_ROWS; i++) {
    const int row = TOTAL_ROWS - 1 - i;
    for (int col = 0; col < COLS; col++) {
      if (!board.grid[row][col]) board.grid[row][col] = uint8_t(filler(row, col));
    }
    board.grid[row][NEAR_CLEAR_GAPS[i]] = 0;
  }
  board.gridVersion++;
}

// The piece that is falling has no part in it.
SimEvent clearRows(Seat& seat) {
  SimEvent event;
  event.type = SimEvent::LINE_CLEAR;
  event.playerId = seat.id;
  event.lines = NEAR_CLEAR_ROWS;
  for (int i = 0; i < NEAR_CLEAR_ROWS; i++) {
    const int row = TOTAL_ROWS - 1 - i;
    seat.board.grid[row][NEAR_CLEAR_GAPS[i]] = uint8_t(filler(row, NEAR_CLEAR_GAPS[i]));
    for (int col = 0; col < COLS; col++) {
      seat.board.clearingCells.push({int8_t(col), int8_t(row)});
      event.cells.push({int8_t(col), int8_t(row - BUFFER_ROWS)});
    }
  }
  seat.board.gridVersion++;
  return event;
}

void collapse(Board& board) {
  board.clearingCells.clear();
  board.clearingTimer = 0;
  uint8_t* top = board.grid[BUFFER_ROWS];
  std::memmove(top + NEAR_CLEAR_ROWS * COLS, top, size_t(VISIBLE_ROWS - NEAR_CLEAR_ROWS) * COLS);
  std::memset(top, 0, size_t(NEAR_CLEAR_ROWS) * COLS);
  board.gridVersion++;
}

// ---- the attack ------------------------------------------------------------------------

// On the clock of the match, which starts with both pieces in view.
constexpr double ATTACK_FROM = 2350, SEND_AT = ATTACK_FROM + 400, LOCK_AT = SEND_AT + GARBAGE_DELAY_MS + 260;

// The first seat's piece completes three lines, and stacked its next one two more.
void stageAttack(std::optional<Game>& match, const std::vector<int>& ids, bool stacked) {
  // The receiver's stack is low enough for its piece to fall through the whole countdown.
  uint8_t stacks[2][6][COLS];
  constexpr int ROWS[] = {6, 4};
  playBoards(match, {"", 2, {1, 1}});
  for (int i : {0, 1}) std::memcpy(stacks[i], match->seats[i].board.grid[TOTAL_ROWS - ROWS[i]], size_t(ROWS[i]) * COLS);

  const PlayerSpec seats[] = {{ids[0], 1}, {ids[1], 1}};
  Game& game = match.emplace(seats, 2, 7);   // opens with an I3
  game.init();
  for (int i : {0, 1}) {
    Board& board = game.seats[i].board;
    std::memcpy(board.grid[TOTAL_ROWS - ROWS[i]], stacks[i], size_t(ROWS[i]) * COLS);
    board.gridVersion++;
  }
  Board& sender = game.seats[0].board;
  sender.rotateCW();
  const int gap = sender.piece.anchorCol;
  if (stacked) sender.next[0] = 1;   // another I3
  for (int row = TOTAL_ROWS - (stacked ? 5 : 3); row < TOTAL_ROWS; row++) {
    for (int col = 0; col < COLS; col++) {
      uint8_t& cell = sender.grid[row][col];
      if (!cell) cell = col ? sender.grid[row][col - 1] : 3;
    }
  }
  for (int row = TOTAL_ROWS - ROWS[0]; row < TOTAL_ROWS; row++) sender.grid[row][gap] = 0;

  game.update(ATTACK_FROM);
  game.events.clear();
}

}  // namespace

class Fixture {
 public:
  explicit Fixture(Session& session) : s(session) {}

  const char* read(const Value& json);
  void load(const std::function<void()>& draw);

 private:
  bool is(const char* scenario) const { return scenario_ == scenario; }
  bool isGarbage() const { return !std::strcmp(boards_.name, "garbage"); }
  // The variant's still is a poster of it.
  bool isAttack() const { return is("garbage-attack") || (is("playing") && isGarbage() && (t_ || runs_)); }
  void clear();
  void begin();
  void seat();
  void showHighscores();
  void showResults();
  void frame(double nowMs);
  void moveTo(double t);
  void playEffects(double t);
  void playAttack(double ms);
  void playTape(double t);

  Session& s;
  std::string scenario_;
  Variant boards_ = {"", 1, {}};
  int level_ = 1;
  int host_ = NO_PEER;                  // a slot
  std::vector<std::string> names_;
  bool highscores_ = false, stacked_ = false;
  std::optional<double> t_;
  bool runs_ = false;
  std::vector<uint8_t> tape_;
  uint32_t seed_ = 0;
  int softDrop_ = 0;

  double at_ = -1;                      // the scene's time, -1 before its first moment
  std::optional<double> prevFrameMs_;
  bool started_ = false;                // the effects
  size_t op_ = 0;                       // of the tape
  int tick_ = 0, wait_ = 0;             // wait: ticks until that op
  double tapeAt_ = 0;                   // when this round of it started
};

const char* Fixture::read(const Value& json) {
  static constexpr const char* LOBBIES[] = {"lobby", "welcome", "airconsole-lobby", "create-error", "create-error-retry"};
  static constexpr const char* OTHERS[] = {"countdown", "playing", "pause", "disconnected-controller", "reconnecting", "disconnected",
                                           "ko", "effects-combo", "line-clear", "garbage-add", "garbage-defend", "garbage-attack",
                                           "results", "airconsole-results", "results-transition", "bench"};
  const auto isOneOf = [&](const auto& names) {
    return std::any_of(std::begin(names), std::end(names), [&](const char* name) { return is(name); });
  };
  scenario_ = json::str_field(json, "scenario");
  if (!isOneOf(LOBBIES) && !isOneOf(OTHERS)) return "there is no such scenario";

  // Query parameters and launch extras can exceed the range of an int.
  level_ = int(std::clamp(json::num_field(json, "level", 1), 1., double(MAX_SPEED_LEVEL)));
  boards_.players = int(std::clamp(json::num_field(json, "players", 1), isOneOf(LOBBIES) ? 0. : 1., double(MAX_PLAYERS)));
  std::fill(std::begin(boards_.levels), std::end(boards_.levels), level_);
  if (json.has("variant")) {
    const std::string name = json::str_field(json, "variant");
    const auto found = std::find_if(std::begin(VARIANTS), std::end(VARIANTS), [&](const Variant& v) { return name == v.name; });
    if (found == std::end(VARIANTS)) return "there is no such variant";
    boards_ = *found;
  }
  if (is("garbage-attack")) boards_.players = 2;

  if (json.has("host")) host_ = int(std::clamp(json::num_field(json, "host"), 0., double(MAX_PLAYERS - 1)));
  const auto& names = json::str_field(json, "names") == "long" ? LONG_NAMES : NAMES;
  names_.assign(std::begin(names), std::end(names));
  const std::vector<std::string> own = json::str_list(json, "names");
  std::copy_n(own.begin(), std::min(own.size(), names_.size()), names_.begin());

  highscores_ = json::truthy(json, "highscores") || is("results-transition");
  stacked_ = json::truthy(json, "stacked");
  if (json.has("t")) {
    // A seek draws every intermediate frame synchronously on the display
    // thread. Two minutes covers the tour and all the trailer cuts.
    t_ = std::max(0., json::num_field(json, "t"));
    if (*t_ > 120000) return "fixture time exceeds two minutes";
  }
  runs_ = json::truthy(json, "replay") || (is("bench") && !t_);

  const BenchTape& tape = BENCH_TAPES[std::max(boards_.players, 1) - 1];
  tape_.assign(tape.ops, tape.ops + tape.count);
  seed_ = tape.seed;
  if (json.has("tape")) {
    tape_.clear();
    for (const double op : json::num_list(json, "tape")) {
      if (!(op >= 0 && op <= 255) || op != std::floor(op)) return "the tape is damaged";
      const int seat = int(op) >> 3, what = int(op) & 7;
      if (what > 6 || (what < 6 && seat >= boards_.players)) return "the tape is damaged";
      tape_.push_back(uint8_t(op));
    }
    seed_ = uint32_t(std::clamp(json::num_field(json, "seed"), 0., double(UINT32_MAX)));
    softDrop_ = int(std::clamp(json::num_field(json, "softDrop"), 0., double(SOFT_DROP_MULTIPLIER)));
  }
  return nullptr;
}

void Fixture::load(const std::function<void()>& draw) {
  s.fixture_ = nullptr;
  clear();
  s.frameEvents_.clear();
  draw();   // so it takes the boards for those of a new match
  begin();
  if (t_ || runs_) {
    // The attack hangs on how long its frames are. The others have every cue on a frame.
    const double frameMs = isAttack() ? 16 : 20, end = t_.value_or(0);
    for (double t = 0; draw(), at_ < end; t = std::min(t + frameMs, end)) moveTo(t);
  } else if (is("results") || is("airconsole-results")) {
    moveTo(0);
  } else if (is("countdown")) {
    draw();
    s.fxMs_ += 1000;   // a still, with its boards faded in
  }
  s.fixture_ = [fixture = *this](double nowMs) mutable { fixture.frame(nowMs); };
}

void Fixture::clear() {
  s.clearRoom();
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
  s.hostColor_.reset();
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
    // A staged room has already succeeded. Use the same signal as a relay
    // create/join so the hosts can dismiss a previous connection failure.
    s.link_.settled();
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
    return s.startMatch(seed_);
  }
  s.room_.transitionTo(RoomState::PLAYING);
  if (isAttack()) return stageAttack(s.game_, s.room_.participants(), stacked_);
  playBoards(s.game_, boards_);
  Seat* seats = s.game_->seats;
  const int count = s.game_->seatCount;
  const auto setPending = [&](int seat, int lines) {
    seats[seat].board.pending.clear();
    if (lines) seats[seat].board.pending.push(garbage(seat, lines));
  };

  if (isGarbage()) {
    // One of the four lines is still counting down.
    seats[1].board.pending[0].lines--;
    seats[1].queue.push({1, gapOf(1), 0, GARBAGE_COUNTDOWN_MS / 2});
  }
  if (is("pause")) {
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
    for (int i = 0; i < count; i++) seats[i].board.alive = false;
    s.game_->aliveCount = 0;
  } else if (is("garbage-add")) {
    for (int i = 0; i < count; i++) setPending(i, 0);
  } else if (is("garbage-defend")) {
    setPending(0, 3);
  } else if (is("line-clear") || is("effects-combo")) {
    stageNearClear(seats[0].board);
    if (is("effects-combo") && count > 1) setPending(1, 0);
    if (is("effects-combo") && count > 2) setPending(2, 3);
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
  } else if (is("results-transition")) {
    if (turns(1000)) showResults();
  } else if (is("countdown")) {
    s.digit_ = std::max(0, COUNTDOWN_SECONDS - int(t / COUNTDOWN_STEP_MS));
    s.chromeStale_ = true;
  } else if (!s.game_) {
    return;   // somebody went back to the lobby
  } else if (is("bench")) {
    playTape(t);
  } else if (isAttack()) {
    playAttack(t - std::max(0., before));
  } else {
    playEffects(t);
  }
}

// What a match does to one board each, all at EFFECTS_AT. The boards stand still under it.
void Fixture::playEffects(double t) {
  Game& game = *s.game_;
  const bool combo = is("effects-combo"), attacked = is("garbage-add") || (combo && game.seatCount > 2);
  const int clearer = 0, receiver = combo ? 1 : 0, sender = combo ? 2 : std::min(1, game.seatCount - 1), defender = combo ? 2 : 0;
  const bool clears = combo || is("line-clear"), defends = is("garbage-defend") || (combo && game.seatCount > 2);

  if (t >= EFFECTS_AT && !started_) {
    started_ = true;
    if (clears) game.events.push(clearRows(game.seats[clearer]));
    if (attacked) game.seats[receiver].queue.push({3, gapOf(receiver), sender, GARBAGE_DELAY_MS});
    if (defends) {
      game.seats[defender].board.pending[0].lines = 1;
      SimEvent event;
      event.type = SimEvent::GARBAGE_CANCELLED;
      event.playerId = game.seats[defender].id;
      event.lines = 2;
      game.events.push(event);
    }
    if (combo && game.seatCount > 3) {
      game.seats[3].board.alive = false;
      game.aliveCount--;
    }
  }

  Board& board = game.seats[clearer].board;
  if (board.clearingCells.count) {
    board.clearingTimer = COLLAPSE_AT - t;
    if (t >= COLLAPSE_AT) collapse(board);
  }
  Seat& target = game.seats[receiver];
  if (attacked && target.queue.count) {
    target.queue[0].msLeft = EFFECTS_AT + GARBAGE_DELAY_MS - t;
    if (target.queue[0].msLeft <= 0) target.board.pending.push(target.queue.shift());
  }
  s.takeEvents();
}

// A real match of two, and the few presses in it.
void Fixture::playAttack(double ms) {
  Game& game = *s.game_;
  if (game.elapsed >= LOCK_AT + (stacked_ ? 1600 : 600)) return;
  const double before = game.elapsed;
  game.update(ms);
  const auto press = [&](double at, int seat, Input input) {
    if (before < at && game.elapsed >= at) game.input(game.seats[seat].id, input);
  };
  press(SEND_AT, 0, Input::HARD_DROP);
  if (stacked_) {
    press(SEND_AT + 500, 0, Input::ROTATE_CW);
    press(SEND_AT + 1000, 0, Input::HARD_DROP);
    press(LOCK_AT + 1000, 1, Input::HARD_DROP);
  }
  press(LOCK_AT, 1, Input::HARD_DROP);
  s.takeEvents();
}

// In whole ticks, on which the presses lie. Rounded, so that frames a little early or
// late do not take none and then two.
void Fixture::playTape(double t) {
  // The last of several players is gone for a while, for the rejoin card.
  constexpr int GONE = 120, BACK = 300;
  Game& game = *s.game_;
  for (const long due = std::lround((t - tapeAt_) * 60 / 1000); tick_ < due && !game.ended; tick_++) {
    for (; !wait_ && op_ < tape_.size(); op_++) {
      const int op = tape_[op_], n = op >> 3;
      if ((op & 7) == 6) wait_ = n + 1;
      else if ((op & 7) == 5) game.softDropStart(game.seats[n].id, softDrop_);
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
