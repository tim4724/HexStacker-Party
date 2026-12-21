#include "hex/room_core.h"

#include <algorithm>
#include <climits>
#include <cmath>
#include <cstdlib>

#include "hex/json_read.h"
#include "hex/jsonnum.h"

namespace hex {

namespace {

constexpr size_t NAME_MAX_LEN = 16;   // UTF-16 units, what a JS string counts
constexpr int AUTO_NAME_MAX = 99;
constexpr int MIN_START_LEVEL = 1, MAX_START_LEVEL = 15;
constexpr size_t HIGHSCORE_SIZE = 10;

template <class T>
bool contains(const std::vector<T>& items, const T& item) {
  return std::find(items.begin(), items.end(), item) != items.end();
}

// ---- text off the wire ---------------------------------------------------------

constexpr uint32_t NOT_UTF8 = 0xFFFFFFFF;

// The code point at s[i], and i past it. A byte that starts no well-formed one
// gives NOT_UTF8: among them half a surrogate pair out of a JSON escape.
uint32_t nextCodePoint(const std::string& s, size_t& i) {
  static const uint32_t SMALLEST[] = {0, 0x80, 0x800, 0x10000};
  const auto byte = [&](size_t at) { return at < s.size() ? uint32_t(uint8_t(s[at])) : 0; };
  const uint32_t lead = byte(i++);
  if (lead < 0x80) return lead;
  const int more = lead >> 5 == 6 ? 1 : lead >> 4 == 14 ? 2 : lead >> 3 == 30 ? 3 : 0;
  uint32_t code = lead & (0x3F >> more);
  for (int k = 0; k < more; k++) {
    if (byte(i + k) >> 6 != 2) return NOT_UTF8;
    code = code << 6 | (byte(i + k) & 0x3F);
  }
  if (more == 0 || code < SMALLEST[more] || code > 0x10FFFF || code >> 11 == 0xD800 >> 11) return NOT_UTF8;
  i += more;
  return code;
}

// The whitespace of JS trim(), parseInt() and Number().
bool isSpace(uint32_t c) {
  return (c >= 9 && c <= 13) || c == ' ' || c == 0xA0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A)
      || c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000 || c == 0xFEFF;
}

std::string trimmed(const std::string& s) {
  size_t start = s.size(), end = 0;
  for (size_t i = 0; i < s.size();) {
    const size_t at = i;
    if (isSpace(nextCodePoint(s, i))) continue;
    start = std::min(start, at);
    end = i;
  }
  return end ? s.substr(start, end - start) : "";
}

// A name as it may be shown: no control characters, trimmed, cut between
// characters. Anything but a string is an empty name.
std::string cleanName(const Value* raw) {
  if (!json::is_str(raw)) return "";
  std::string printable;
  for (size_t i = 0; i < raw->str.size();) {
    const size_t at = i;
    const uint32_t c = nextCodePoint(raw->str, i);
    if (c >= 0x20 && c != 0x7F && c != NOT_UTF8) printable.append(raw->str, at, i - at);
  }
  const std::string name = trimmed(printable);
  size_t units = 0, end = 0;
  for (size_t i = 0; i < name.size(); end = i) {
    units += nextCodePoint(name, i) >= 0x10000 ? 2 : 1;
    if (units > NAME_MAX_LEN) break;
  }
  return name.substr(0, end);
}

// parseInt(raw, 10): the digits a value starts with when printed. -1 for none and
// for a negative number, which no caller takes either.
int parseIndex(const Value* raw) {
  if (json::is_arr(raw)) return raw->arr.empty() ? -1 : parseIndex(&raw->arr[0]);
  const std::string text = json::is_num(raw) ? js_number_to_string(raw->num) : json::is_str(raw) ? trimmed(raw->str) : "";
  const bool negative = text[0] == '-';
  size_t i = negative || text[0] == '+';
  if (text[i] < '0' || text[i] > '9') return -1;
  int n = 0;
  for (; text[i] >= '0' && text[i] <= '9'; i++) n = std::min(n * 10 + (text[i] - '0'), 1000000);
  return negative && n > 0 ? -1 : n;
}

// A peer index in a HELLO, NO_PEER when it is none. The phone reads it out of a URL,
// so it is a string there. One too large for any peer is still an answer.
int peerFrom(const Value* raw) {
  double n = -1;
  if (json::is_num(raw)) {
    n = raw->num;
  } else if (json::is_str(raw)) {
    const std::string text = trimmed(raw->str);
    // strtod() also reads a signed 0x and hex floats. Number() does not.
    const size_t x = text.find_first_of("xX");
    if (x != std::string::npos && (x != 1 || text.find_first_of(".pP") != std::string::npos)) return NO_PEER;
    char* end = nullptr;
    n = std::strtod(text.c_str(), &end);
    if (text.empty() || end != text.c_str() + text.size()) return NO_PEER;
  }
  if (!std::isfinite(n) || n < 0 || n != std::floor(n)) return NO_PEER;
  return int(std::min(n, double(INT_MAX)));
}

// ---- auto names ------------------------------------------------------------------

char asciiLower(char c) { return c >= 'A' && c <= 'Z' ? char(c + 32) : c; }

std::string folded(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), asciiLower);
  return s;
}

// The n of an HX-<n>, 0 for any other name.
int autoNameNumber(const std::string& name) {
  if (name.size() < 4 || name.size() > 5 || folded(name.substr(0, 3)) != "hx-") return 0;
  if (name[3] < '1' || name[3] > '9') return 0;
  if (name.size() == 4) return name[3] - '0';
  return name[4] >= '0' && name[4] <= '9' ? (name[3] - '0') * 10 + (name[4] - '0') : 0;
}

// What the first controllers called themselves.
bool isSlotName(const std::string& name) {
  return name.size() == 2 && asciiLower(name[0]) == 'p' && name[1] >= '1' && name[1] <= '8';
}

// Culturally unlucky numbers and one obvious content-adjacent number.
bool isBlocked(int n) { return n == 4 || n == 13 || n == 17 || n == 69; }

}  // namespace

std::string RoomCore::generateAutoName(int exceptPeer, const std::string& preferred) {
  std::vector<int> taken;
  for (const Player& p : players()) {
    if (p.peerIndex != exceptPeer) taken.push_back(autoNameNumber(p.name));
  }
  const int wanted = autoNameNumber(preferred);
  if (wanted && !isBlocked(wanted) && !contains(taken, wanted)) return "HX-" + std::to_string(wanted);

  std::vector<int> available, blocked;
  for (int n = 1; n <= AUTO_NAME_MAX; n++) {
    if (!contains(taken, n)) (isBlocked(n) ? blocked : available).push_back(n);
  }
  if (available.empty()) available = blocked;   // more fixture players than names
  if (available.empty()) return "HX-1";
  return "HX-" + std::to_string(available[(uint64_t(random_()) * available.size()) >> 32]);
}

std::string RoomCore::resolveName(const std::string& name, int peer, bool wantsAutoName) {
  return wantsAutoName || name.empty() || isSlotName(name) ? generateAutoName(peer, name) : name;
}

// ---- palette slots -------------------------------------------------------------------

int RoomCore::nextColorSlot() const {
  for (int slot = 0; slot < MAX_SEATS; slot++) {
    if (std::none_of(players().begin(), players().end(), [&](const Player& p) { return p.color == slot; })) return slot;
  }
  return -1;
}

int RoomCore::preferredColor(int peer, const Value& color) const {
  const int slot = parseIndex(&color);
  if (slot < 0 || slot >= MAX_SEATS) return -1;
  for (const Player& p : players()) {
    if (p.peerIndex != peer && p.color == slot) return -1;
  }
  return slot;
}

// ---- the snapshot ----------------------------------------------------------------------

Value ResultRow::toValue() const {
  Value v = Value::Obj();
  v.set("playerId", Value::Num(playerId));
  if (alive) v.set("alive", Value::Bool(*alive));
  if (lines) v.set("lines", Value::Num(*lines));
  if (level) v.set("level", Value::Num(*level));
  if (rank) v.set("rank", Value::Num(*rank));
  if (playerName) v.set("playerName", Value::Str(*playerName));
  if (colorIndex) v.set("colorIndex", Value::Num(*colorIndex));
  if (newPlayer) v.set("newPlayer", Value::Bool(true));
  return v;
}

Value RoomCore::snapshot() const {
  Value roster = Value::Obj();
  for (const Player& p : players()) {
    Value row = Value::Obj();
    row.set("name", Value::Str(p.name));
    row.set("color", Value::Num(p.color));
    if (p.startLevel != 1) row.set("startLevel", Value::Num(p.startLevel));
    if (contains(eliminated_, p.peerIndex)) row.set("alive", Value::Bool(false));
    if (!p.helloSeen) row.set("helloSeen", Value::Bool(false));
    roster.set(std::to_string(p.peerIndex), std::move(row));
  }
  Value seats = Value::Arr();
  for (int peer : participants_) seats.push(Value::Num(peer));

  Value snap = Value::Obj();
  snap.set("roomState", Value::Str(roomStateName(state())));
  snap.set("hostPeerIndex", host() == NO_PEER ? Value::Null() : Value::Num(host()));
  snap.set("paused", Value::Bool(pauseReason_ == PauseReason::MANUAL));
  snap.set("displayMuted", Value::Bool(muted_));   // always there: absent would read as an unmute
  snap.set("participants", std::move(seats));
  snap.set("players", std::move(roster));
  if (state() == RoomState::RESULTS && results_) {
    Value rows = Value::Arr();
    for (const ResultRow& r : *results_) rows.push(r.toValue());
    snap.set("results", std::move(rows));
  }
  return snap;
}

// ---- peers ---------------------------------------------------------------------------------

bool RoomCore::isParticipant(int peer) const { return contains(participants_, peer); }

void RoomCore::addParticipant(int peer) {
  if (!isParticipant(peer)) participants_.push_back(peer);
}

void RoomCore::removeParticipant(int peer) {
  const auto it = std::find(participants_.begin(), participants_.end(), peer);
  if (it != participants_.end()) participants_.erase(it);
}

RoomCore::Change RoomCore::peerJoined(int peer, double nowMs) {
  if (find(peer) || players().size() >= size_t(MAX_SEATS)) return {false, Publish::NONE};
  PlayerFields guess;
  guess.name = generateAutoName(peer);
  guess.color = nextColorSlot();
  guess.helloSeen = false;
  addPlayer(peer, guess);
  onSeen(peer, nowMs);
  if (state() == RoomState::LOBBY) participants_.push_back(peer);
  return {true, Publish::NOW};
}

RoomCore::Hello RoomCore::hello(int peer, const Value& msg, double nowMs) {
  const std::string name = cleanName(msg.find("name"));
  const Value* autoName = msg.find("autoName");
  const bool wantsAutoName = autoName && autoName->type == Value::BOOL && autoName->b;
  const Value* color = msg.find("colorIndex");
  const int claimedFrom = claimReconnect(peer, msg, nowMs);
  const int preferred = preferredColor(peer, color ? *color : Value());
  const std::string deviceId = json::str_field(msg, "deviceId");
  if (Player* player = flow_.find(peer)) {
    player->helloSeen = true;
    player->deviceId = deviceId;
    // Without a name an auto name is kept, and so is the one a claimed seat came with.
    if (!name.empty() || (wantsAutoName && claimedFrom == NO_PEER)) {
      player->name = resolveName(name.empty() ? player->name : name, peer, wantsAutoName);
    }
    if (preferred >= 0) player->color = preferred;
    return {true, claimedFrom, Publish::NOW};
  }

  // It beat its peer_joined.
  PlayerFields fields;
  fields.color = preferred >= 0 ? preferred : nextColorSlot();
  if (fields.color < 0) return {false, NO_PEER, Publish::NONE};
  fields.name = resolveName(name, peer, wantsAutoName);
  addPlayer(peer, fields).deviceId = deviceId;
  onSeen(peer, nowMs);
  if (state() == RoomState::LOBBY) participants_.push_back(peer);
  return {true, NO_PEER, Publish::NOW};
}

RoomCore::Left RoomCore::peerLeft(int peer) {
  Player* player = flow_.find(peer);
  if (!player) return {Left::NONE, false, Publish::NONE};

  const bool inRound = state() == RoomState::PLAYING || state() == RoomState::COUNTDOWN;
  if (inRound && isParticipant(peer)) {
    player->relayGone = true;
    return {Left::DISCONNECTED, false, Publish::NOW};
  }
  flow_.removePlayer(peer);
  removeParticipant(peer);
  if (state() == RoomState::RESULTS) {
    syncActiveOrder();
    if (std::none_of(participants_.begin(), participants_.end(), [&](int id) { return find(id); })) {
      results_.reset();
      flow_.transitionTo(RoomState::LOBBY);
      return {Left::REMOVED, true, Publish::NOW};
    }
  }
  return {Left::REMOVED, false, Publish::NOW};
}

int RoomCore::claimablePeer(int peer, const Value& msg) const {
  int from = peerFrom(msg.find("rejoinToken"));
  if (from == NO_PEER) from = peerFrom(msg.find("rejoinId"));   // older phones
  // Somebody with a board cannot take a second one.
  const auto open = [&](int seat) {
    return seat != peer && isDisconnected(seat) && isParticipant(seat) && !isParticipant(peer);
  };
  if (open(from)) return from;
  const std::string deviceId = json::str_field(msg, "deviceId");
  int own = NO_PEER;   // the last in roster order: the one it took over last
  for (const Player& p : players()) {
    if (!deviceId.empty() && p.deviceId == deviceId && open(p.peerIndex)) own = p.peerIndex;
  }
  return own;
}

void RoomCore::rekey(int from, int to) {
  flow_.rekey(from, to);
  std::replace(participants_.begin(), participants_.end(), from, to);
  std::replace(eliminated_.begin(), eliminated_.end(), from, to);
  if (results_) {
    for (ResultRow& r : *results_) {
      if (r.playerId == from) r.playerId = to;
    }
  }
}

int RoomCore::claimReconnect(int peer, const Value& msg, double nowMs) {
  const int from = claimablePeer(peer, msg);
  if (from == NO_PEER) return NO_PEER;
  rekey(from, peer);
  onSeen(peer, nowMs);
  return from;
}

// ---- controller settings ---------------------------------------------------------------------

RoomCore::Change RoomCore::setLevel(int peer, const Value& raw) {
  Player* player = flow_.find(peer);
  const int level = parseIndex(&raw);
  if (!player || level < MIN_START_LEVEL || level > MAX_START_LEVEL) return {false, Publish::NONE};
  player->startLevel = level;
  return {true, state() == RoomState::LOBBY ? Publish::SOON : Publish::NONE};
}

RoomCore::Change RoomCore::setColor(int peer, const Value& raw) {
  Player* player = flow_.find(peer);
  const int slot = preferredColor(peer, raw);
  if (!player || slot < 0 || slot == player->color) return {false, Publish::NONE};
  player->color = slot;
  if (results_) enrichResults(*results_);
  return {true, Publish::SOON};
}

RoomCore::Change RoomCore::setName(int peer, const Value& raw) {
  Player* player = flow_.find(peer);
  if (!player) return {false, Publish::NONE};
  const std::string name = resolveName(cleanName(&raw), peer, false);
  if (name == player->name) return {false, Publish::NONE};
  player->name = name;
  if (results_) enrichResults(*results_);
  return {true, Publish::NOW};
}

// ---- the pause ---------------------------------------------------------------------------------

RoomCore::Change RoomCore::pause(PauseReason reason) {
  const bool running = state() == RoomState::PLAYING || state() == RoomState::COUNTDOWN;
  if (!running || paused()) return {false, Publish::NONE};
  return setPauseReason(reason);
}

RoomCore::Change RoomCore::resume(PauseReason reason) {
  if (reason != PauseReason::NONE && reason != pauseReason_) return {false, Publish::NONE};
  // Finish the countdown so the rejoin codes are visible. Once playing,
  // transfer directly to auto-pause without waking an empty match.
  if (reason != PauseReason::NONE && state() == RoomState::PLAYING && allParticipantsDisconnected())
    return setPauseReason(PauseReason::AUTO);
  return setPauseReason(PauseReason::NONE);
}

RoomCore::Change RoomCore::setPauseReason(PauseReason reason) {
  if (reason == pauseReason_) return {false, Publish::NONE};
  const bool visible = reason == PauseReason::MANUAL || pauseReason_ == PauseReason::MANUAL;
  pauseReason_ = reason;
  return {true, visible ? Publish::NOW : Publish::NONE};
}

// ---- the round -----------------------------------------------------------------------------------

void RoomCore::freezeParticipantOrder() {
  const auto joinedAt = [&](int peer) {
    const Player* p = find(peer);
    return p ? p->joinedAt : INT_MAX;
  };
  std::stable_sort(participants_.begin(), participants_.end(),
                   [&](int a, int b) { return joinedAt(a) < joinedAt(b); });
  syncActiveOrder();
}

std::vector<int> RoomCore::pruneDeparted() {
  std::vector<int> gone;
  for (const Player& p : players()) {
    if (p.relayGone) gone.push_back(p.peerIndex);
  }
  for (int peer : gone) {
    flow_.removePlayer(peer);
    removeParticipant(peer);
  }
  return gone;
}

std::vector<int> RoomCore::admitWaiting() {
  std::vector<int> admitted;
  for (const Player& p : players()) {
    if (!isParticipant(p.peerIndex)) admitted.push_back(p.peerIndex);
  }
  participants_.insert(participants_.end(), admitted.begin(), admitted.end());
  return admitted;
}

RoomCore::Change RoomCore::setAlive(int peer, bool alive) {
  eliminated_.erase(std::remove(eliminated_.begin(), eliminated_.end(), peer), eliminated_.end());
  if (!alive) eliminated_.push_back(peer);
  return {true, Publish::NOW};
}

RoomCore::Change RoomCore::setMuted(bool muted) {
  muted_ = muted;
  return {true, Publish::NOW};
}

void RoomCore::enrichResults(std::vector<ResultRow>& ranking) const {
  for (ResultRow& r : ranking) {
    if (const Player* p = find(r.playerId)) {
      r.playerName = p->name;
      r.colorIndex = p->color;
    }
  }
  for (const Player& p : players()) {
    const bool listed = std::any_of(ranking.begin(), ranking.end(),
                                    [&](const ResultRow& r) { return r.playerId == p.peerIndex; });
    if (listed || !p.connected) continue;
    ResultRow row;
    row.playerId = p.peerIndex;
    row.playerName = p.name;
    row.colorIndex = p.color;
    row.newPlayer = true;
    ranking.push_back(std::move(row));
  }
}

std::vector<HighscoreRow> RoomCore::addHighscores(const Value& board, std::vector<ResultRow> ranking) {
  std::vector<HighscoreRow> rows;
  // A better round re-enters its name at the end: behind the older row on a tie.
  const auto add = [&](HighscoreRow row) {
    if (row.name.empty() || !(row.lines > 0)) return;
    const std::string key = folded(row.name);
    const auto old = std::find_if(rows.begin(), rows.end(), [&](const HighscoreRow& r) { return folded(r.name) == key; });
    if (old != rows.end()) {
      if (old->lines >= row.lines) return;
      rows.erase(old);
    }
    rows.push_back(std::move(row));
  };
  for (const Value& stored : board.arr) {
    const double lines = json::num_field(stored, "lines");
    if (std::isfinite(lines) && lines == std::floor(lines)) add({json::str_field(stored, "name"), lines});
  }
  ranking.erase(std::remove_if(ranking.begin(), ranking.end(), [](const ResultRow& r) { return r.newPlayer; }),
                ranking.end());
  std::stable_sort(ranking.begin(), ranking.end(),
                   [](const ResultRow& a, const ResultRow& b) { return a.rank < b.rank; });
  for (const ResultRow& r : ranking) add({r.playerName.value_or(""), double(r.lines.value_or(0)), r.playerId});

  std::stable_sort(rows.begin(), rows.end(),
                   [](const HighscoreRow& a, const HighscoreRow& b) { return a.lines > b.lines; });
  if (rows.size() > HIGHSCORE_SIZE) rows.resize(HIGHSCORE_SIZE);
  return rows;
}

void RoomCore::reset() {
  flow_.reset();
  participants_.clear();
  eliminated_.clear();
  results_.reset();
  pauseReason_ = PauseReason::NONE;
}

bool RoomCore::graceTick(double nowMs) {
  // A paused countdown cannot advance to PLAYING by itself. On results
  // preserve the ranking for silent phones until the relay confirms departure.
  const bool abandonedResults = state() == RoomState::RESULTS &&
      std::all_of(participants_.begin(), participants_.end(), [&](int id) {
        const Player* p = find(id);
        return !p || p->relayGone;
      });
  return flow_.graceTick(nowMs, abandonedResults ||
      (state() == RoomState::COUNTDOWN && pauseReason_ == PauseReason::MANUAL));
}

void RoomCore::onSeen(int peer, double nowMs) {
  if (Player* player = flow_.find(peer)) player->relayGone = false;
  flow_.onSeen(peer, nowMs);
}

}  // namespace hex
