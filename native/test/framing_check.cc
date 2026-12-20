// Replays tests/fixtures/framing-corpus.jsonl (scripts/gen-framing-corpus.mjs).

#include <stdexcept>
#include <string>

#include "corpus_record.h"
#include "hex/json_read.h"
#include "hex/relay_frame.h"

using namespace hex;
using namespace hex::corpus;

namespace {

Value encode(const Value& line) {
  const std::string& kind = line.find("kind")->str;
  const auto str = [&](const char* key) { return json::str_field(line, key); };
  if (kind == "create") return relay::create(str("clientId"), int(line.find("maxClients")->num), str("url"));
  if (kind == "join") return relay::join(str("clientId"), str("room"));
  if (kind == "sendTo") return relay::sendTo(int(line.find("to")->num), *line.find("data"));
  if (kind == "setState") return relay::setState(*line.find("data"));
  if (kind == "closeRoom") return relay::closeRoom();
  throw std::runtime_error("unknown kind " + kind);
}

Value classify(const Value& line) {
  static const char* const ROUTES[] = {"none", "message", "state", "protocol"};
  const relay::Inbound in = relay::classify(line.find("text")->str);
  Value v = Value::Obj();
  v.set("route", Value::Str(ROUTES[in.route]));
  if (in.route == relay::Inbound::MESSAGE) v.set("from", in.from);
  if (in.route == relay::Inbound::MESSAGE || in.route == relay::Inbound::STATE) v.set("data", in.data);
  if (in.route == relay::Inbound::PROTOCOL) {
    const Value* type = in.frame.find("type");
    v.set("type", type ? *type : Value::Null());
    v.set("msg", in.frame);
  }
  return v;
}

// attempt and maxAttempts are 0 for the two final closes, as PartyConnection reports them.
Value closed(const Value& line) {
  using relay::Closed;
  const Closed c = relay::closed(int(json::num_field(line, "code")), int(line.find("attemptBefore")->num));
  const bool counted = c.outcome == Closed::RETRY || c.outcome == Closed::GAVE_UP;
  Value v = Value::Obj();
  v.set("replaced", Value::Bool(c.outcome == Closed::REPLACED));
  v.set("roomClosed", Value::Bool(c.outcome == Closed::ROOM_CLOSED));
  v.set("attempt", Value::Num(c.attempt));
  v.set("maxAttempts", Value::Num(counted ? relay::MAX_RECONNECT_ATTEMPTS : 0));
  v.set("reconnectInMs", c.outcome == Closed::RETRY ? Value::Num(c.delayMs) : Value::Null());
  return v;
}

Value recompute(const Value& line) {
  const std::string& op = line.find("op")->str;
  const auto str = [&](const char* key) { return json::str_field(line, key); };
  Value out = line;
  if (op == "encode") out.set("expect", encode(line));
  else if (op == "classify") out.set("expect", classify(line));
  else if (op == "close") out.set("expect", closed(line));
  else if (op == "pin") out.set("expect", Value::Str(relay::instanceUrl(str("base"), str("room"), str("instance"))));
  else throw std::runtime_error("unknown op " + op);
  return out;
}

}  // namespace

int main(int argc, char** argv) {
  return check_lines(argc, argv, "/framing-corpus.jsonl", recompute);
}
