// Replays tests/fixtures/fastlane-corpus.jsonl (scripts/gen-fastlane-corpus.mjs):
// per packet the events applied, the ack and the last number applied.

#include <cstdio>
#include <string>
#include <vector>

#include "corpus_record.h"
#include "hex/fastlane.h"
#include "hex/json_read.h"

using namespace hex;
using namespace hex::corpus;

namespace {

Value recompute(const Value& line) {
  FastlaneLink link;
  Value steps = Value::Arr();
  for (const Value& recorded : line.find("steps")->arr) {
    Value applied = Value::Arr();
    const std::string ack = link.receive(recorded.find("packet")->str, applied.arr);
    Value step = Value::Obj();
    step.set("packet", *recorded.find("packet"));
    step.set("applied", std::move(applied));
    step.set("reply", ack.empty() ? Value::Null() : Value::Str(ack));
    step.set("lastAppliedEs", Value::Num(link.lastApplied()));
    steps.push(std::move(step));
  }
  Value out = Value::Obj();
  out.set("name", *line.find("name"));
  out.set("steps", std::move(steps));
  return out;
}

// Where this receiver is stricter than the kit: what only a crafted packet holds.
bool hostilePackets() {
  FastlaneLink link;
  std::vector<Value> events;
  std::string many = "{\"ps\":5000,\"t\":1,\"h\":[0";
  for (int i = 0; i < 4999; i++) many += ",0";
  bool ok = link.receive(many + "]}", events) == "{\"pa\":5000,\"t\":1}" && events.size() == 256;
  ok = ok && link.receive("{\"ps\":5000,\"t\":\"" + std::string(9000, 'x') + "\",\"h\":[]}", events) == "{\"pa\":5000}";
  ok = ok && link.receive("{\"ps\":5000,\"t\":1e999,\"h\":[]}", events) == "{\"pa\":5000}";
  ok = ok && link.receive("{\"ps\":1e999,\"t\":1,\"h\":[1]}", events).empty() && link.lastApplied() == 5000;
  if (!ok) std::fprintf(stderr, "FAIL a crafted packet gets through\n");
  return ok;
}

}  // namespace

int main(int argc, char** argv) {
  if (!hostilePackets()) return 1;
  return check_lines(argc, argv, "/fastlane-corpus.jsonl", recompute);
}
