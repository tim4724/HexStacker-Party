// Replays tests/fixtures/room-core-golden.json and compares what every op returns and the
// whole snapshot after it. `ops` is the log, each {m: method, a: [arguments]} or
// {g: property}, with a `note` where it is not plain what the op is there for. A new case
// goes to its end; --record writes the `steps`. The room's answers are smaller than the
// recorded ones where the caller can ask it instead, so that shape is put together here.
//
// The log cannot hold the two AirConsole providers (the roomflow corpus does) nor
// half a surrogate pair; main() checks those by hand.

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex/canonical.h"
#include "hex/constants.h"
#include "hex/json_parse.h"
#include "hex/json_read.h"
#include "hex/randomizer.h"
#include "hex/room_core.h"

using namespace hex;
using namespace hex::corpus;

namespace {

const char FILE_NAME[] = "/room-core-golden.json";

// The room library does not see the simulation's headers.
static_assert(RoomCore::MAX_SEATS == MAX_PLAYERS);
static_assert(RoomFlow::LIVENESS_TIMEOUT_MS == LIVENESS_TIMEOUT_MS);
static_assert(RoomFlow::LATE_JOINER_GRACE_MS == LATE_JOINER_GRACE_MS);

Value peerValue(int peer) { return peer == NO_PEER ? Value::Null() : Value::Num(peer); }

Value peersValue(const std::vector<int>& peers) {
  Value out = Value::Arr();
  for (int peer : peers) out.push(Value::Num(peer));
  return out;
}

Value publishValue(Publish hint) {
  static const char* const NAMES[] = {"none", "soon", "now"};
  return Value::Str(NAMES[int(hint)]);
}

const char* const REASONS[] = {"", "manual", "auto", "connection"};

Value reasonValue(PauseReason reason) {
  return reason == PauseReason::NONE ? Value::Null() : Value::Str(REASONS[int(reason)]);
}

Value playerValue(const Player* p) {
  if (!p) return Value::Null();
  Value v = Value::Obj();
  v.set("playerName", Value::Str(p->name));
  v.set("playerIndex", Value::Num(p->color));
  v.set("startLevel", Value::Num(p->startLevel));
  v.set("helloSeen", Value::Bool(p->helloSeen));
  v.set("peerIndex", Value::Num(p->peerIndex));
  v.set("joinedAt", Value::Num(p->joinedAt));
  v.set("connected", Value::Bool(p->connected));
  if (p->relayGone) v.set("relayGone", Value::Bool(true));
  return v;
}

std::vector<ResultRow> rowsFrom(const Value& ranking) {
  const auto integer = [](const Value& row, const char* key) {
    const Value* v = row.find(key);
    return v ? std::optional<int>(int(v->num)) : std::nullopt;
  };
  std::vector<ResultRow> out;
  for (const Value& v : ranking.arr) {
    ResultRow row;
    row.playerId = *integer(v, "playerId");
    if (v.has("alive")) row.alive = json::truthy(v, "alive");
    row.lines = integer(v, "lines");
    row.level = integer(v, "level");
    row.rank = integer(v, "rank");
    if (v.has("playerName")) row.playerName = json::str_field(v, "playerName");
    row.colorIndex = integer(v, "colorIndex");
    row.newPlayer = json::truthy(v, "newPlayer");
    out.push_back(std::move(row));
  }
  return out;
}

Value rowsValue(const std::vector<ResultRow>& rows) {
  Value out = Value::Arr();
  for (const ResultRow& row : rows) out.push(row.toValue());
  return out;
}

struct Replay {
  Mulberry32 random;
  RoomCore room{[this] { return random.next(); }};

  explicit Replay(const Value& init) {
    random.state = uint32_t(init.find("rngSeed")->num);
    const Value* liveness = init.find("liveness");
    if (init.find("maxPlayers")->num != RoomCore::MAX_SEATS || liveness->find("timeoutMs")->num != LIVENESS_TIMEOUT_MS ||
        liveness->find("graceMs")->num != LATE_JOINER_GRACE_MS) {
      throw std::runtime_error("the log runs under other constants");
    }
  }

  Value read(const std::string& property) {
    if (property == "state") return Value::Str(roomStateName(room.state()));
    if (property == "host") return peerValue(room.host());
    if (property == "stickyHost") return peerValue(room.stickyHost());
    if (property == "participants") return peersValue(room.participants());
    if (property == "size") return Value::Num(double(room.players().size()));
    if (property == "connectedCount") return Value::Num(room.connectedCount());
    if (property == "results") return room.results() ? rowsValue(*room.results()) : Value::Null();
    if (property == "muted") return Value::Bool(room.muted());
    if (property == "paused") return Value::Bool(room.paused());
    if (property == "pauseReason") return reasonValue(room.pauseReason());
    throw std::runtime_error("unknown property");
  }

  Value call(const std::string& method, const std::vector<Value>& args) {
    const auto arg = [&](size_t i) { return i < args.size() ? args[i] : Value(); };
    const auto peer = [&](size_t i) { return json::is_num(&args.at(i)) ? int(args[i].num) : NO_PEER; };
    const auto num = [&](size_t i) { return args.at(i).num; };
    const auto peers = [&](size_t i) {
      std::vector<int> out;
      for (const Value& v : args.at(i).arr) out.push_back(int(v.num));
      return out;
    };
    const auto reason = [&]() {
      for (int r = 1; r < 4; r++) {
        if (arg(0).str == REASONS[r]) return PauseReason(r);
      }
      return PauseReason::NONE;   // null, and the unknown one a pause() refuses
    };
    const Player* before = !args.empty() && json::is_num(&args[0]) ? room.find(peer(0)) : nullptr;
    const bool known = before != nullptr;

    // {changed, publish} and, when it did change, what to.
    const auto changed = [&](RoomCore::Change c, const char* key = nullptr, Value to = Value()) {
      Value v = Value::Obj();
      v.set("changed", Value::Bool(c.changed));
      v.set("publish", publishValue(c.publish));
      if (key && c.changed) v.set(key, std::move(to));
      return v;
    };
    const auto paused = [&](RoomCore::Change c) {
      Value v = changed(c);
      v.set("reason", reasonValue(room.pauseReason()));
      return v;
    };

    if (method == "peerJoined") {
      const RoomCore::Change c = room.peerJoined(peer(0), num(1));
      Value v = Value::Obj();
      v.set("added", Value::Bool(c.changed));
      if (c.changed) {
        v.set("colorIndex", Value::Num(room.find(peer(0))->color));
        v.set("joinedLobby", Value::Bool(room.state() == RoomState::LOBBY));
      }
      v.set("publish", publishValue(c.publish));
      return v;
    }
    if (method == "hello") {
      const RoomCore::Hello h = room.hello(peer(0), args.at(1), num(2));
      const bool isNew = !known && h.claimedFrom == NO_PEER;
      Value v = Value::Obj();
      v.set("accepted", Value::Bool(h.accepted));
      v.set("isNew", Value::Bool(isNew));
      if (!h.accepted) v.set("roomFull", Value::Bool(true));
      else if (isNew) v.set("colorIndex", Value::Num(room.find(peer(0))->color));
      v.set("claimed", Value::Bool(h.claimedFrom != NO_PEER));
      v.set("oldPeerIndex", peerValue(h.claimedFrom));
      v.set("publish", publishValue(h.publish));
      return v;
    }
    if (method == "peerLeft") {
      static const char* const ACTIONS[] = {"none", "disconnected", "removed"};
      const RoomCore::Left l = room.peerLeft(peer(0));
      Value v = Value::Obj();
      v.set("known", Value::Bool(l.action != RoomCore::Left::NONE));
      v.set("action", Value::Str(ACTIONS[l.action]));
      if (known) v.set("returnedToLobby", Value::Bool(l.returnedToLobby));
      v.set("publish", publishValue(l.publish));
      return v;
    }
    if (method == "setLevel") {
      const RoomCore::Change c = room.setLevel(peer(0), arg(1));
      return changed(c, "level", Value::Num(known ? room.find(peer(0))->startLevel : 0));
    }
    if (method == "setColor") {
      const RoomCore::Change c = room.setColor(peer(0), arg(1));
      return changed(c, "colorIndex", Value::Num(known ? room.find(peer(0))->color : 0));
    }
    if (method == "setName") {
      const RoomCore::Change c = room.setName(peer(0), arg(1));
      return changed(c, "name", Value::Str(known ? room.find(peer(0))->name : ""));
    }
    if (method == "setAlive") return changed(room.setAlive(peer(0), arg(1).b));
    if (method == "setMuted") return changed(room.setMuted(arg(0).b));
    if (method == "pause") return paused(room.pause(reason()));
    if (method == "resume") return paused(room.resume(reason()));
    if (method == "transitionTo") {
      for (RoomState to : {RoomState::LOBBY, RoomState::COUNTDOWN, RoomState::PLAYING, RoomState::RESULTS}) {
        if (arg(0).str == roomStateName(to)) return changed(room.transitionTo(to));
      }
      throw std::runtime_error("unknown state");
    }

    if (method == "get") return playerValue(room.find(peer(0)));
    if (method == "has") return Value::Bool(known);
    if (method == "list") {
      Value out = Value::Arr();
      for (const Player* p : room.byJoinOrder()) out.push(playerValue(p));
      return out;
    }
    if (method == "isHost") return Value::Bool(room.isHost(peer(0)));
    if (method == "isDisconnected") return Value::Bool(room.isDisconnected(peer(0)));
    if (method == "isExpired") return Value::Bool(room.isExpired(peer(0), num(1)));
    if (method == "expiredPeers") return peersValue(room.expiredPeers(num(0)));
    if (method == "allParticipantsDisconnected") return Value::Bool(room.allParticipantsDisconnected());
    if (method == "hasLateJoiners") return Value::Bool(room.hasLateJoiners());
    if (method == "graceTick") return Value::Bool(room.graceTick(num(0)));
    if (method == "tick") {   // the batched sweep of the native shells
      for (int seen : peers(1)) room.onSeen(seen, num(0));
      Value v = Value::Obj();
      v.set("expired", peersValue(room.expiredPeers(num(0))));
      v.set("graceFired", Value::Bool(room.graceTick(num(0))));
      return v;
    }
    if (method == "generateAutoName") return Value::Str(room.generateAutoName(peer(0), arg(1).str));
    if (method == "resolveName") return Value::Str(room.resolveName(arg(0).str, peer(1), arg(2).b));
    if (method == "nextAvailableColorSlot") return Value::Num(room.nextColorSlot());
    if (method == "preferredColor") return peerValue(room.preferredColor(peer(0), arg(1)));   // null for none
    if (method == "claimablePeerIndex") return peerValue(room.claimablePeer(peer(0), arg(1)));

    if (method == "freezeParticipantOrder") return room.freezeParticipantOrder(), peersValue(room.participants());
    if (method == "pruneDeparted") return peersValue(room.pruneDeparted());
    if (method == "admitWaiting") return peersValue(room.admitWaiting());
    if (method == "enrichResults") {
      std::vector<ResultRow> rows = rowsFrom(args.at(0));
      room.enrichResults(rows);
      return rowsValue(rows);
    }
    if (method == "addHighscores") {
      Value board = Value::Arr(), entries = Value::Arr();
      for (const HighscoreRow& row : RoomCore::addHighscores(args.at(0), rowsFrom(args.at(1)))) {
        Value stored = Value::Obj();
        stored.set("name", Value::Str(row.name));
        stored.set("lines", Value::Num(row.lines));
        Value entry = stored;
        const bool mine = row.playerId != NO_PEER;
        entry.set("playerId", peerValue(row.playerId));
        entry.set("best", Value::Bool(mine && entries.arr.empty()));
        entry.set("rank", Value::Num(double(entries.arr.size() + 1)));
        board.push(std::move(stored));
        entries.push(std::move(entry));
      }
      Value v = Value::Obj();
      v.set("board", std::move(board));
      v.set("entries", std::move(entries));
      return v;
    }
    if (method == "addPlayer") {
      const Value& fields = args.at(1);
      PlayerFields f;
      f.name = fields.find("playerName")->str;
      f.color = int(fields.find("playerIndex")->num);
      f.startLevel = int(fields.find("startLevel")->num);
      f.helloSeen = fields.find("helloSeen")->b;
      return playerValue(&room.addPlayer(peer(0), f));
    }

    if (method == "onSeen") room.onSeen(peer(0), num(1));
    else if (method == "markDisconnected") room.markDisconnected(peer(0));
    else if (method == "markReconnected") room.markReconnected(peer(0));
    else if (method == "clearDisconnected") room.clearDisconnected(num(0));
    else if (method == "clearAlive") room.clearAlive();
    else if (method == "setResults") {
      room.setResults(json::is_arr(&args.at(0)) ? std::optional(rowsFrom(args[0])) : std::nullopt);
    }
    else if (method == "setParticipants") room.setParticipants(peers(0));
    else if (method == "addParticipant") room.addParticipant(peer(0));
    else if (method == "setActiveOrder" && args.empty()) room.syncActiveOrder();
    else if (method == "reset") room.reset();
    else throw std::runtime_error("unknown method");
    return Value::Null();
  }

  // {result, snapshot}, as the log records them.
  Value step(const Value& op) {
    const Value* property = op.find("g");
    Value out = Value::Obj();
    out.set("result", property ? read(property->str) : call(op.find("m")->str, json::arr_field(op, "a").arr));
    out.set("snapshot", room.snapshot());
    return out;
  }
};

// JSON.stringify(v, null, 2), the format of the file.
void pretty(const Value& v, const std::string& indent, std::string& out) {
  const bool object = v.type == Value::OBJ;
  const size_t n = object ? v.obj.size() : v.arr.size();
  if (n == 0) {
    out += canonical_stringify(v);
    return;
  }
  const std::string deeper = indent + "  ";
  for (size_t i = 0; i < n; i++) {
    out += i ? ",\n" : object ? "{\n" : "[\n";
    out += deeper;
    if (object) out += json_quote(v.obj[i].first) + ": ";
    pretty(object ? v.obj[i].second : v.arr[i], deeper, out);
  }
  out += "\n" + indent + (object ? "}" : "]");
}

bool load(const std::string& path, Value& golden) {
  std::ifstream in(path, std::ios::binary);
  const std::string text((std::istreambuf_iterator<char>(in)), {});
  std::string err;
  if (!read_line(text, golden, &err)) {
    std::fprintf(stderr, "FAIL %s: %s\n", path.c_str(), err.c_str());
    return false;
  }
  if (json::arr_field(golden, "ops").arr.empty()) {
    std::fprintf(stderr, "FAIL %s holds no ops\n", path.c_str());
    return false;
  }
  return true;
}

// Calls onStep(i, op, recorded or null, replayed) for every op; false on an op
// this check does not know.
template <class F>
bool replay(const Value& golden, F onStep) {
  const std::vector<Value>& ops = golden.find("ops")->arr;
  const std::vector<Value> steps = json::arr_field(golden, "steps").arr;
  Replay run(*golden.find("init"));
  for (size_t i = 0; i < ops.size(); i++) {
    try {
      onStep(i, ops[i], i < steps.size() ? &steps[i] : nullptr, run.step(ops[i]));
    } catch (const std::exception& e) {
      std::fprintf(stderr, "FAIL step %zu %s: %s\n", i, canonical_stringify(ops[i]).c_str(), e.what());
      return false;
    }
  }
  return true;
}

int recordGolden(const std::string& from, const std::string& to) {
  Value golden;
  if (!load(from, golden)) return 1;
  Value steps = Value::Arr();
  // An unchanged step keeps its recorded text, so the diff shows only what moved.
  const bool ok = replay(golden, [&](size_t, const Value&, const Value* recorded, const Value& got) {
    steps.push(recorded && !diff_val(*recorded, got, "").differ ? *recorded : got);
  });
  if (!ok) return 1;
  golden.set("steps", std::move(steps));
  std::string text;
  pretty(golden, "", text);
  std::filesystem::create_directories(std::filesystem::path(to).parent_path());
  std::ofstream out(to, std::ios::binary);
  out << text << "\n";
  return out ? 0 : 1;
}

int failures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  std::fprintf(stderr, "FAIL %s\n", what);
  failures++;
}

void checkByHand() {
  RoomCore room([] { return 0u; });
  for (int peer : {1, 2}) {
    room.peerJoined(peer, 0);
    room.markReconnected(peer);
  }
  room.setMaster(2);
  check(room.snapshot().find("hostPeerIndex")->num == 2, "the platform master hosts");
  room.transitionTo(RoomState::COUNTDOWN);
  check(room.expiredPeers(9000).size() == 2, "silence expires a phone");
  room.setLivenessEnabled(false);
  check(room.expiredPeers(9000).empty(), "but not where the platform watches");
  room.reset();
  room.peerJoined(1, 0);
  room.peerJoined(2, 0);
  check(room.host() == 2 && !room.isExpired(1, 9000), "both outlive a reset");

  // Half a surrogate pair has no UTF-8 and would break the frame it is sent in.
  room.setName(1, json::parse("\"\\ud83dA\\ude00n\\ud83d\\ude00n\\udfff\""));
  check(room.find(1)->name == "An\xF0\x9F\x98\x80n", "halves of a character leave the name");
  room.setName(1, Value::Str("B\xFF\xC0\x80\xE2\x82o\xF4\x90\x80\x80"));
  check(room.find(1)->name == "Bo", "so do bytes that are no UTF-8");
}

}  // namespace

int main(int argc, char** argv) {
  std::string fixtures, outDir;
  if (wants_record(argc, argv, &fixtures, &outDir)) return recordGolden(fixtures + FILE_NAME, outDir + FILE_NAME);
  if (argc != 2) {
    std::fprintf(stderr, "usage: room_core_check <fixtures> | --record <fixtures> --out=<dir>\n");
    return 2;
  }
  Value golden;
  if (!load(std::string(argv[1]) + FILE_NAME, golden)) return 1;

  checkByHand();
  size_t steps = 0;
  const bool ok = replay(golden, [&](size_t i, const Value& op, const Value* recorded, const Value& got) {
    steps++;
    const Diff d = diff_val(recorded ? *recorded : Value::Null(), got, "");
    if (!d.differ || ++failures > 10) return;
    std::fprintf(stderr, "FAIL step %zu %s\n  at       %s\n  recorded %s\n  replayed %s\n", i,
                 canonical_stringify(op).c_str(), d.path.c_str(), d.expected.c_str(), d.actual.c_str());
  });
  std::printf("room core: %zu steps, %d bad\n", steps, failures);
  return ok && failures == 0 ? 0 : 1;
}
