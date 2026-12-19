#include "hex/fastlane.h"

#include <algorithm>
#include <cmath>

#include "hex/json_parse.h"
#include "hex/json_read.h"

namespace hex {

namespace {

// A real window is a handful of events. The cap keeps a crafted packet from
// becoming thousands of inputs.
constexpr size_t MAX_EVENTS = 256;

bool isFinite(const Value* v) { return json::is_num(v) && std::isfinite(v->num); }   // 1e999 parses

}  // namespace

std::string FastlaneLink::receive(const std::string& text, std::vector<Value>& events) {
  Value packet;
  if (!json::Parser(text).parse(packet)) return "";
  const Value* ps = packet.find("ps");
  const Value* h = packet.find("h");
  // With a `pa` it is an ack, and we send nothing that could be acked.
  if (packet.has("pa") || !h || !isFinite(ps)) return "";

  for (size_t i = std::min(h->arr.size(), MAX_EVENTS); i-- > 0;) {
    const double number = ps->num - double(i);
    if (number <= lastApplied_) continue;
    lastApplied_ = number;
    events.push_back(h->arr[i]);
  }

  // Repeats and heartbeats too: an ack can get lost.
  Value ack = Value::Obj();
  ack.set("pa", Value::Num(lastApplied_));
  // Echoed for the sender's round trip time. Only a number, so the ack stays short.
  const Value* t = packet.find("t");
  if (isFinite(t)) ack.set("t", *t);
  return canonical_stringify(ack);
}

}  // namespace hex
