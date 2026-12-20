// Replays the recorded displays against the session, through the C ABI and the
// drain, as a host runs it:
//
//   session/*.jsonl     one scenario a file, first recorded from the JS display the web
//                       had before, under a fake clock
//   session-tv.jsonl    what only a TV app does, recorded from this session. Each
//                       header line starts a scenario and names it. Two inputs more:
//                       the TV's HEX_EV_*, and {"fixture":"<text>"} for hex_fixture.
//
// First line: {"corpus":"session","version":1,"platform","seed","stored","viewport"}.
// Then one per input, {"t","in","out"}, t in milliseconds:
//
//   in    one of  {"boot":true}            the display has loaded and shows its lobby
//                 {"frame":true}           an animation frame with the timestamp t
//                 {"tick":true}            the interval of a display that gets no frames
//                 {"relay":"<text>"}       one relay frame, verbatim
//                 {"lane":[peer,"<text>"]} one fastlane packet, verbatim
//                 {"event":[name,arg]}     HEX_EV_<NAME>
//                 {"jump":ms}              the host stalls: no call, the next line comes late
//   out   what left since the previous line, by channel as in the drain: the lists `link`,
//         `send` (parsed, clientIds as "#1", "#2", ...), `rtc` and `audio` in order,
//         `store` and `reply`, and `chrome`, the whole document when it changed
//
// One process plays everything, then everything again in reverse order: nothing may
// leak from one hex_boot into the next.
//
// A pong to a relay frame comes back in `reply`. The recordings have it among the sends,
// so it is put there. clientIds are
// numbered as they appear. A document in which only the round trip time moved is none.

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
#include <vector>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex.h"
#include "hex/canonical.h"
#include "hex/json_parse.h"
#include "hex/json_read.h"

using namespace hex;
using namespace hex::corpus;
namespace fs = std::filesystem;

namespace {

constexpr const char* EVENTS[] = {
    "tick", "socket_open", "socket_closed", "lane_reset", "lane_closed", "start", "lobby", "pause", "play_pause", "mute",
    "reconnect", "background", "foreground", "quit", "reset", "hold", "master", "retext", "reduced_motion"};

class Player {
 public:
  // The line as this session writes it. Throws when the session breaks its contract.
  Value step(const Value& line) {
    if (line.has("corpus")) {
      boot(line);
      return line;
    }
    const Value& in = *line.find("in");
    const double t = line.find("t")->num;
    uint32_t result = 0;
    Value before;
    uint8_t reply[4096];
    const auto send = [&](int src, int peer, const std::string& text) {
      return hex_in(src, peer, reinterpret_cast<const uint8_t*>(text.data()), uint32_t(text.size()), t, reply, sizeof reply);
    };
    if (in.has("jump")) {
      return line;   // nobody calls
    } else if (in.has("boot")) {
      result = HEX_OUT;
    } else if (in.has("frame")) {
      result = hex_frame(t);
    } else if (in.has("tick")) {
      result = hex_event(HEX_EV_TICK, 0, t);
    } else if (const Value* text = in.find("relay")) {
      result = send(HEX_SRC_RELAY, 0, text->str);
    } else if (const Value* lane = in.find("lane")) {
      result = send(HEX_SRC_LANE, int(lane->arr.at(0).num), lane->arr.at(1).str);
    } else if (const Value* event = in.find("event")) {
      const auto name = std::find(std::begin(EVENTS), std::end(EVENTS), event->arr.at(0).str);
      if (name == std::end(EVENTS)) throw std::runtime_error("unknown event " + event->arr[0].str);
      if (*name == std::string("socket_open")) {
        // A timer may ask for this very socket. The web opens it there and then, a
        // host once it has drained the request.
        before = drained(hex_event(HEX_EV_TICK, 0, t) & HEX_OUT);
      }
      result = hex_event(int32_t(name - std::begin(EVENTS)), int32_t(event->arr.at(1).num), t);
    } else if (const Value* fixture = in.find("fixture")) {
      if (hex_fixture(fixture->str.c_str())) throw std::runtime_error("the fixture exists");
      result = hex_event(HEX_EV_TICK, 0, t);
    } else {
      throw std::runtime_error("unknown input " + canonical_stringify(in));
    }

    Value out = joined(std::move(before), drained(result & HEX_OUT));
    if (const size_t length = HEX_REPLY_LEN(result)) {
      const std::string answer(reinterpret_cast<const char*>(reply), length);
      if (in.has("lane")) out.set("reply", Value::Str(answer));
      else insertPong(out, json::parse(answer.c_str()), line);
    }
    Value stepped = line;
    stepped.set("out", std::move(out));
    return stepped;
  }

 private:
  void boot(const Value& header) {
    char entropy[65];
    std::snprintf(entropy, sizeof entropy, "%08x%056x", unsigned(header.find("seed")->num), 77u);
    Value config = Value::Obj();
    config.set("platform", *header.find("platform"));
    config.set("relayUrl", Value::Str("wss://ws.hexstacker.com"));
    config.set("baseUrl", Value::Str("https://hexstacker.com"));
    config.set("entropy", Value::Str(entropy));
    config.set("stored", *header.find("stored"));
    if (!hex_boot(canonical_stringify(config).c_str())) throw std::runtime_error(hex_error());
    clientIds_.clear();
    shown_.clear();
  }

  Value drained(bool announced) {
    const std::string text = hex_drain();
    if (announced != (text != "{}")) throw std::runtime_error("HEX_OUT does not match the drain " + text);
    Value out = json::parse(text.c_str());
    for (Value& frame : member(out, "send")) {
      const std::string sent = frame.str;
      frame = json::parse(sent.c_str());
      if (const Value* id = frame.find("clientId")) frame.set("clientId", Value::Str(numbered(id->str)));
    }
    if (const Value* chrome = out.find("chrome")) {
      const std::string document = withoutRtt(*chrome);
      if (document == shown_) out.set("chrome", Value());
      shown_ = document;
    }
    return out;
  }

  static Value joined(Value before, Value after) {
    if (before.type == Value::UNDEF) return after;
    for (auto& kv : after.obj) {
      std::vector<Value>& earlier = member(before, kv.first.c_str());
      if (earlier.empty()) before.set(kv.first, std::move(kv.second));
      else earlier.insert(earlier.end(), kv.second.arr.begin(), kv.second.arr.end());
    }
    return before;
  }

  static std::vector<Value>& member(Value& object, const char* key) {
    static std::vector<Value> none;
    for (auto& kv : object.obj) {
      if (kv.first == key) return kv.second.arr;
    }
    return none;
  }

  static std::string withoutRtt(Value chrome) {
    Value relay = *chrome.find("relay");
    relay.set("rtt", Value::Null());
    chrome.set("relay", std::move(relay));
    return canonical_stringify(chrome);
  }

  std::string numbered(const std::string& id) {
    if (id.size() != 40 || id.compare(0, 8, "display-") != 0
        || id.find_first_not_of("0123456789abcdef", 8) != std::string::npos) {
      throw std::runtime_error("the clientId " + id);
    }
    auto known = std::find(clientIds_.begin(), clientIds_.end(), id);
    if (known == clientIds_.end()) known = clientIds_.insert(clientIds_.end(), id);
    return "#" + std::to_string(known - clientIds_.begin() + 1);
  }

  static void insertPong(Value& out, Value pong, const Value& line) {
    size_t at = SIZE_MAX;   // last, also where nothing is recorded yet
    const Value* recorded = line.find("out");
    if (recorded) recorded = recorded->find("send");
    if (recorded) {
      const auto found = std::find_if(recorded->arr.begin(), recorded->arr.end(), [](const Value& frame) {
        const Value* data = frame.find("data");
        return data && json::str_field(*data, "type") == "pong";
      });
      if (found != recorded->arr.end()) at = size_t(found - recorded->arr.begin());
    }
    if (!out.has("send")) out.set("send", Value::Arr());
    std::vector<Value>& sends = member(out, "send");
    sends.insert(sends.begin() + std::min(at, sends.size()), std::move(pong));
  }

  std::vector<std::string> clientIds_;
  std::string shown_;
};

std::vector<std::string> files(const std::string& fixtures) {
  std::vector<std::string> names;
  for (const auto& entry : fs::directory_iterator(fixtures + "/session")) {
    if (entry.path().extension() == ".jsonl") names.push_back("session/" + entry.path().filename().string());
  }
  if (names.empty()) throw std::runtime_error("no scenario in " + fixtures + "/session");
  std::sort(names.begin(), names.end());
  names.push_back("session-tv.jsonl");
  return names;
}

// The first difference ends the scenario: what follows comes of it.
int replay(const std::string& fixtures, const std::string& name, bool report) {
  std::ifstream in(fixtures + "/" + name, std::ios::binary);
  Player player;
  std::string text, scenario = name;
  int bad = 0, number = 0;
  bool skip = true;   // until the first header
  while (std::getline(in, text)) {
    number++;
    Value line;
    std::string err;
    if (!read_line(text, line, &err)) throw std::runtime_error(name + ":" + std::to_string(number) + ": " + err);
    if (line.has("corpus")) {
      scenario = json::str_field(line, "name", name.c_str());
      skip = false;
    }
    if (skip) continue;
    Diff d;
    try {
      d = diff_val(line, player.step(line), "");
    } catch (const std::exception& e) {
      d = {true, e.what(), "", ""};
    }
    if (!d.differ) continue;
    skip = true;
    bad++;
    if (!report) continue;
    std::fprintf(stderr, "FAIL %s, line %d (t=%s): %s\n  recorded %.600s\n  replayed %.600s\n", scenario.c_str(), number,
                 js_number_to_string(json::num_field(line, "t")).c_str(), d.path.c_str(), d.expected.c_str(), d.actual.c_str());
  }
  if (number < 2) throw std::runtime_error("nothing to replay in " + name);
  return bad;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    std::string fixtures, outDir;
    if (wants_record(argc, argv, &fixtures, &outDir)) {
      for (const std::string& name : files(fixtures)) {
        Player player;
        const int failed = record(fixtures + "/" + name, outDir + "/" + name, [&](const Value& line) { return player.step(line); });
        if (failed) return failed;
      }
      return 0;
    }
    if (argc != 2) {
      std::fprintf(stderr, "usage: session_check <fixtures> | --record <fixtures> --out=<dir>\n");
      return 2;
    }
    std::vector<std::string> names = files(argv[1]);
    int bad = 0;
    for (const std::string& name : names) bad += replay(argv[1], name, true);
    const size_t first = size_t(bad);
    std::reverse(names.begin(), names.end());
    int again = 0;
    for (const std::string& name : names) again += replay(argv[1], name, false);
    if (again != int(first)) std::fprintf(stderr, "FAIL %d scenarios differ in order, %d in reverse order\n", bad, again);
    std::printf("session: %zu files, %d scenarios bad\n", names.size(), bad);
    return bad == 0 && again == 0 ? 0 : 1;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "FAIL %s\n", e.what());
    return 1;
  }
}
