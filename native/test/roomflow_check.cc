// Replays tests/fixtures/roomflow-corpus.jsonl (scripts/gen-roomflow-corpus.mjs):
// per op what it returned and everything the room can be asked after it.

#include <stdexcept>
#include <string>
#include <vector>

#include "corpus_record.h"
#include "hex/json_read.h"
#include "hex/room_flow.h"

using namespace hex;
using namespace hex::corpus;

namespace {

const RoomState STATES[] = {RoomState::LOBBY, RoomState::COUNTDOWN, RoomState::PLAYING, RoomState::RESULTS};

Value peerValue(int peer) { return peer == NO_PEER ? Value::Null() : Value::Num(peer); }

Value header() {
  Value liveness = Value::Obj();
  liveness.set("graceMs", Value::Num(RoomFlow::LATE_JOINER_GRACE_MS));
  liveness.set("timeoutMs", Value::Num(RoomFlow::LIVENESS_TIMEOUT_MS));
  Value v = Value::Obj();
  v.set("liveness", std::move(liveness));
  return v;
}

Value apply(RoomFlow& flow, const Value& op) {
  const std::string& name = op.find("op")->str;
  const auto peer = [&](const char* key) { return int(json::num_field(op, key, NO_PEER)); };
  const double t = json::num_field(op, "t");

  if (name == "add") {
    const Value& f = *op.find("fields");
    PlayerFields fields;
    fields.name = f.find("playerName")->str;
    fields.color = int(f.find("playerIndex")->num);
    fields.startLevel = int(f.find("startLevel")->num);
    fields.helloSeen = f.find("helloSeen")->b;
    const Player& p = flow.addPlayer(peer("p"), fields);
    Value v = Value::Obj();
    v.set("playerName", Value::Str(p.name));
    v.set("playerIndex", Value::Num(p.color));
    v.set("startLevel", Value::Num(p.startLevel));
    v.set("helloSeen", Value::Bool(p.helloSeen));
    v.set("peerIndex", Value::Num(p.peerIndex));
    v.set("joinedAt", Value::Num(p.joinedAt));
    v.set("connected", Value::Bool(p.connected));
    return v;
  }
  if (name == "rekey") return Value::Bool(flow.rekey(peer("from"), peer("to")));
  if (name == "transition") {
    for (RoomState to : STATES) {
      if (op.find("to")->str == roomStateName(to)) return Value::Bool(flow.transitionTo(to));
    }
    return Value::Bool(false);   // no such state: not expressible here
  }
  if (name == "isExpired") return Value::Bool(flow.isExpired(peer("p"), t));
  if (name == "graceTick") return Value::Bool(flow.graceTick(t));
  if (name == "isHost") return Value::Bool(flow.host() == peer("p"));
  if (name == "expiredPeers") {
    Value out = Value::Arr();
    for (int id : flow.expiredPeers(t)) out.push(Value::Num(id));
    return out;
  }

  if (name == "remove") flow.removePlayer(peer("p"));
  else if (name == "markDisconnected") flow.markDisconnected(peer("p"));
  else if (name == "markReconnected") flow.markReconnected(peer("p"));
  else if (name == "clearDisconnected") flow.clearDisconnected(t);
  else if (name == "seen") flow.onSeen(peer("p"), t);
  else if (name == "setMaster") flow.setMaster(peer("p"));
  else if (name == "setLivenessEnabled") flow.setLivenessEnabled(op.find("on")->b);
  else if (name == "reset") flow.reset();
  else if (name == "setActiveOrder") {
    std::vector<int> order;
    for (double id : json::num_list(op, "order")) order.push_back(int(id));
    flow.setActiveOrder(order);
  }
  else throw std::runtime_error("unknown op " + name);
  return Value::Null();
}

Value digest(const RoomFlow& flow) {
  Value players = Value::Arr(), list = Value::Arr(), disconnected = Value::Arr();
  for (const Player& p : flow.players()) {
    Value row = Value::Arr();
    row.push(Value::Num(p.peerIndex));
    row.push(Value::Num(p.joinedAt));
    row.push(Value::Bool(p.connected));
    row.push(Value::Str(p.name));
    players.push(std::move(row));
    if (flow.isDisconnected(p.peerIndex)) disconnected.push(Value::Num(p.peerIndex));
  }
  for (const Player* p : flow.byJoinOrder()) list.push(Value::Num(p->peerIndex));
  Value v = Value::Obj();
  v.set("state", Value::Str(roomStateName(flow.state())));
  v.set("host", peerValue(flow.host()));
  v.set("stickyHost", peerValue(flow.stickyHost()));
  v.set("size", Value::Num(double(flow.players().size())));
  v.set("connectedCount", Value::Num(flow.connectedCount()));
  v.set("players", std::move(players));
  v.set("list", std::move(list));
  v.set("disconnected", std::move(disconnected));
  v.set("allParticipantsDisconnected", Value::Bool(flow.allParticipantsDisconnected()));
  v.set("hasLateJoiners", Value::Bool(flow.hasLateJoiners()));
  return v;
}

// The line as this build writes it.
Value recompute(const Value& line) {
  if (line.has("liveness")) return header();
  RoomFlow flow;
  Value steps = Value::Arr();
  for (const Value& recorded : line.find("steps")->arr) {
    const Value& op = *recorded.find("op");
    Value step = Value::Obj();
    step.set("op", op);
    step.set("ret", apply(flow, op));
    step.set("digest", digest(flow));
    steps.push(std::move(step));
  }
  Value out = Value::Obj();
  out.set("name", *line.find("name"));
  out.set("steps", std::move(steps));
  return out;
}

}  // namespace

int main(int argc, char** argv) {
  return check_lines(argc, argv, "/roomflow-corpus.jsonl", recompute);
}
