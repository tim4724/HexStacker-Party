// Replays tests/fixtures/framing-corpus.jsonl (scripts/gen-framing-corpus.mjs).

#include <cstdio>
#include <fstream>
#include <stdexcept>
#include <string>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex/canonical.h"
#include "hex/json_read.h"
#include "hex/relay_frame.h"

using namespace hex;
using namespace hex::corpus;

namespace {

const char FILE_NAME[] = "/framing-corpus.jsonl";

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

int replay(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  int lines = 0, bad = 0;
  for (std::string text, err; std::getline(in, text);) {
    lines++;
    Value line;
    if (!read_line(text, line, &err)) {
      std::fprintf(stderr, "FAIL line %d: %s\n", lines, err.c_str());
      return 1;
    }
    const Diff d = diff_val(line, recompute(line), "");
    if (!d.differ || ++bad > 10) continue;
    std::fprintf(stderr, "FAIL line %d (%s) at %s\n  recorded %s\n  replayed %s\n", lines,
                 json::str_field(line, "op").c_str(), d.path.c_str(), d.expected.c_str(), d.actual.c_str());
  }
  std::printf("framing: %d lines, %d bad\n", lines, bad);
  if (lines < 2) std::fprintf(stderr, "FAIL nothing to replay in %s\n", path.c_str());
  return lines >= 2 && bad == 0 ? 0 : 1;
}

}  // namespace

int main(int argc, char** argv) {
  std::string fixtures, outDir;
  if (wants_record(argc, argv, &fixtures, &outDir)) {
    return record(fixtures + FILE_NAME, outDir + FILE_NAME, recompute);
  }
  if (argc != 2) {
    std::fprintf(stderr, "usage: framing_check <fixtures> | --record <fixtures> --out=<dir>\n");
    return 2;
  }
  return replay(std::string(argv[1]) + FILE_NAME);
}
