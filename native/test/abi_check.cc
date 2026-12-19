// The rules of abi/hex.h, as a host meets them: what a result says, when there is
// something to drain, what a reply holds, and what becomes of input no well-behaved
// host or controller sends. What the session decides is session_check's.

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>
#include <string>
#include <vector>

#include "hex.h"
#include "hex/canonical.h"
#include "hex/json_parse.h"
#include "hex/json_read.h"

static size_t allocations = 0;
void* operator new(size_t size) {
  allocations++;
  if (void* p = std::malloc(size ? size : 1)) return p;
  std::abort();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, size_t) noexcept { std::free(p); }

using namespace hex;

namespace {

int failures = 0;

#define CHECK(condition) check(condition, #condition, __LINE__)
void check(bool ok, const char* what, int line) {
  if (ok) return;
  failures++;
  std::fprintf(stderr, "FAIL line %d: %s\n", line, what);
}

const std::string ENTROPY(64, '7');

std::string config(const std::string& platform = "web", const std::string& entropy = ENTROPY) {
  return "{\"platform\":\"" + platform + "\",\"relayUrl\":\"wss://relay.test\",\"baseUrl\":\"https://play.test\","
         "\"entropy\":\"" + entropy + "\",\"stored\":{\"highscores\":\"[]\",\"muted\":false}}";
}

// The last hex_in's answer. Behind the 4096 bytes of the buffer stands a guard.
uint8_t replyBuffer[4096 + 8];
std::string reply;

uint32_t in(int src, int peer, const std::string& text, double now) {
  std::memset(replyBuffer, 0xAA, sizeof replyBuffer);
  // Freed right after: the core must have copied what it keeps.
  std::vector<uint8_t> bytes(text.begin(), text.end());
  const uint32_t result = hex_in(src, peer, bytes.data(), uint32_t(bytes.size()), now, replyBuffer, 4096);
  reply.assign(reinterpret_cast<const char*>(replyBuffer), HEX_REPLY_LEN(result));
  for (int i = 4096; i < 4104; i++) CHECK(replyBuffer[i] == 0xAA);
  return result & ~0xFFFFu;
}
uint32_t relay(const std::string& text, double now) { return in(HEX_SRC_RELAY, 0, text, now); }
uint32_t say(int peer, const std::string& data, double now) {
  return relay("{\"type\":\"message\",\"from\":" + std::to_string(peer) + ",\"data\":" + data + "}", now);
}

Value drain() { return json::parse(hex_drain()); }
Value state() { return json::parse(hex_state()); }
bool hasError() { return *hex_error() != 0; }

// The frames of a drain that contain `text`.
int sent(const Value& drained, const char* text) {
  int n = 0;
  for (const std::string& frame : json::str_list(drained, "send")) n += frame.find(text) != std::string::npos;
  return n;
}
std::string links(const Value& drained) {
  std::string ops;
  for (const Value& op : json::arr_field(drained, "link").arr) ops += json::str_field(op, "op") + " ";
  return ops;
}

// A room with one player in it, everything drained.
void bootRoom(double now, const std::string& platform = "web") {
  CHECK(hex_boot(config(platform).c_str()) != 0);
  hex_drain();
  hex_event(HEX_EV_SOCKET_OPEN, 0, now);
  relay("{\"type\":\"created\",\"room\":\"ABCD\",\"index\":0,\"instance\":\"eu1\"}", now);
  relay("{\"type\":\"peer_joined\",\"index\":1}", now);
  hex_drain();
}

size_t players() { return state().find("snapshot")->find("players")->obj.size(); }

// ---- before and around hex_boot ----------------------------------------------------------

void beforeBoot() {
  uint8_t byte = '{';
  CHECK(hex_frame(1) == 0 && hasError());
  CHECK(hex_event(HEX_EV_START, 0, 1) == 0 && hasError());
  CHECK(hex_in(HEX_SRC_RELAY, 0, &byte, 1, 1, replyBuffer, 4096) == 0 && hasError());
  CHECK(hex_drain() == std::string("{}") && hasError());
  CHECK(hex_state() == std::string("{}") && hasError());
  CHECK(hex_fixture("{}") == 0 && hasError());
  CHECK(hex_asset("atlas-1x", &byte, 1) == 0 && hasError());
  hex_text(1, 1, 1, 0, &byte);
  CHECK(hex_perf() == std::string("{}"));

  for (const std::string& bad : {std::string(), std::string("{"), std::string("[]"), std::string("7"), std::string("{}"),
                                 config("ps5"), config("web", "12"), config("web", std::string(64, 'g')),
                                 std::string("{\"platform\":\"web\",\"entropy\":\"") + ENTROPY + "\"}"}) {
    CHECK(hex_boot(bad.c_str()) == 0 && hasError());
  }
  CHECK(hex_boot(nullptr) == 0 && hasError());
  CHECK(hex_frame(1) == 0 && hasError());
}

void pendingUntilDrained() {
  CHECK(hex_boot(config().c_str()) != 0 && !hasError());
  CHECK(hex_frame(1) == HEX_OUT && !hasError());
  CHECK(hex_frame(17) == HEX_OUT);   // still
  Value out = drain();
  CHECK(links(out) == "open " && out.has("chrome") && out.obj.size() == 2);
  CHECK(hex_drain() == std::string("{}"));
  CHECK(hex_frame(33) == 0);
  // Two calls, one drain: in the order of the calls.
  CHECK(hex_event(HEX_EV_SOCKET_OPEN, 0, 34) == HEX_OUT);
  CHECK(relay("{\"type\":\"created\",\"room\":\"ABCD\",\"index\":0}", 35) == HEX_OUT);
  CHECK(relay("{\"type\":\"peer_joined\",\"index\":1}", 36) == HEX_OUT);
  out = drain();
  const std::vector<std::string> sends = json::str_list(out, "send");
  CHECK(sends.size() == 2 && sends[0].find("\"create\"") != std::string::npos && sends[1].find("\"set_state\"") != std::string::npos);
}

// What the old socket still says between a request for a new one and its drain.
void staleSocket() {
  bootRoom(0);
  CHECK(hex_event(HEX_EV_RESET, 0, 10) == HEX_OUT);
  relay("{\"type\":\"peer_joined\",\"index\":7}", 11);
  hex_event(HEX_EV_SOCKET_CLOSED, 1006, 12);
  CHECK(players() == 0);
  CHECK(links(drain()) == "close open ");
  CHECK(json::str_field(*state().find("link"), "state") == "connecting");
  hex_event(HEX_EV_SOCKET_OPEN, 0, 13);
  CHECK(sent(drain(), "\"create\"") == 1);
}

void bootAgain() {
  bootRoom(0);
  CHECK(hex_boot("nonsense") == 0 && hasError());
  CHECK(players() == 1);   // it runs on
  relay("{\"type\":\"peer_joined\",\"index\":2}", 5000);
  CHECK(hex_boot(config("tvos").c_str()) != 0);
  CHECK(players() == 0);
  // Its own clock too, and nothing of the old one's in the drain.
  CHECK(hex_frame(1) == HEX_OUT);
  const Value out = drain();
  CHECK(links(out) == "open " && !out.has("send"));
}

// ---- replies ---------------------------------------------------------------------------------

void replies() {
  bootRoom(0);
  CHECK(say(1, "{\"type\":\"ping\",\"t\":12.5}", 10) == 0);
  CHECK(reply == "{\"data\":{\"t\":12.5,\"type\":\"pong\"},\"to\":1,\"type\":\"send\"}");
  say(1, "{\"type\":\"ping\"}", 11);
  CHECK(reply == "{\"data\":{\"type\":\"pong\"},\"to\":1,\"type\":\"send\"}");
  say(1, "{\"type\":\"ping\",\"t\":\"" + std::string(3000, 'x') + "\"}", 12);
  CHECK(reply.size() > 3000);
  say(1, "{\"type\":\"ping\",\"t\":\"" + std::string(5000, 'x') + "\"}", 13);
  CHECK(reply.empty());
  say(1, "{\"type\":\"ping\",\"t\":\"\\ud800\"}", 14);   // no host could decode it
  CHECK(reply.empty());

  hex_event(HEX_EV_LANE_RESET, 1, 20);
  hex_drain();
  CHECK(in(HEX_SRC_LANE, 1, "{\"ps\":1,\"t\":7,\"h\":[{\"type\":\"ping\",\"t\":3}]}", 21) == HEX_OUT);
  CHECK(reply == "{\"pa\":1,\"t\":7}");
  CHECK(sent(drain(), "\"pong\"") == 1);   // a lane carries no pongs
  in(HEX_SRC_LANE, 2, "{\"ps\":1,\"t\":7,\"h\":[]}", 22);   // no channel of theirs is open
  CHECK(reply.empty());

  // Nor an ack for the packet that closes it.
  in(HEX_SRC_LANE, 1, "{\"ps\":2,\"t\":8,\"h\":[{\"type\":\"leave\"}]}", 23);
  CHECK(reply.empty() && canonical_stringify(*drain().find("rtc")) == "[{\"close\":true,\"peer\":1}]");
  relay("{\"type\":\"peer_joined\",\"index\":1}", 24);
  hex_drain();

  // Too small a buffer is a host's bug. The message is not half applied.
  const std::string join = "{\"type\":\"peer_joined\",\"index\":2}";
  const uint8_t* bytes = reinterpret_cast<const uint8_t*>(join.data());
  CHECK(hex_in(HEX_SRC_RELAY, 0, bytes, uint32_t(join.size()), 30, replyBuffer, 64) == 0 && hasError());
  CHECK(hex_in(HEX_SRC_RELAY, 0, bytes, uint32_t(join.size()), 30, nullptr, 4096) == 0 && hasError());
  CHECK(players() == 1);
}

// ---- hostile input -----------------------------------------------------------------------------

void hostile() {
  bootRoom(0);
  const std::string join = "{\"type\":\"peer_joined\",\"index\":2}";
  const std::string deep = "{\"type\":\"message\",\"from\":1,\"data\":" + std::string(200, '[') + std::string(200, ']') + "}";
  for (const std::string& bad : {std::string(), std::string("{"), std::string("null"), std::string("[1]"), join + "x", join + join,
                                 join + "]", std::string("\0", 1), join + std::string("\0", 1), join.substr(0, 20), deep,
                                 join + std::string(16 * 1024, ' ')}) {
    CHECK(relay(bad, 1) == 0 && hasError() && reply.empty());
  }
  CHECK(players() == 1);
  CHECK(hex_in(HEX_SRC_RELAY, 0, nullptr, 5, 1, replyBuffer, 4096) == 0 && hasError());
  CHECK(in(7, 0, join, 1) == 0 && hasError());
  CHECK(hex_event(99, 0, 1) == 0 && hasError());
  CHECK(hex_event(-1, 0, 1) == 0 && hasError());
  CHECK(hex_frame(std::nan("")) == 0 && hasError());
  CHECK(hex_frame(INFINITY) == 0 && hasError());

  // Objects, and no use to anybody.
  for (const char* odd : {"{\"type\":\"peer_joined\",\"index\":-1}", "{\"type\":\"peer_joined\",\"index\":1.5}",
                          "{\"type\":\"peer_joined\",\"index\":1e300}", "{\"type\":\"peer_joined\",\"index\":\"2\"}",
                          "{\"type\":\"peer_joined\"}", "{\"type\":\"created\"}", "{\"type\":\"joined\",\"room\":7}",
                          "{\"type\":\"message\",\"from\":\"1\",\"data\":{\"type\":\"leave\"}}",
                          "{\"type\":\"message\",\"from\":1,\"data\":{\"type\":{}}}"}) {
    CHECK(relay(odd, 2) == 0 && !hasError());
  }
  CHECK(players() == 1);

  // A signal goes to the host as it came, unless the host could not read it.
  CHECK(say(1, "{\"__rtc\":\"ice\",\"candidate\":\"\\u00e9\\u0000\"}", 3) == HEX_OUT);
  CHECK(canonical_stringify(*drain().find("rtc")) == "[{\"peer\":1,\"signal\":{\"__rtc\":\"ice\",\"candidate\":\"\xC3\xA9\\u0000\"}}]");
  for (const char* broken : {"\\ud800", "\xFF", "\xC3", "\xC0\xAF", "\xED\xA0\x80", "\xF5\x80\x80\x80"}) {
    CHECK(say(1, std::string("{\"__rtc\":\"ice\",\"candidate\":\"") + broken + "\"}", 4) == 0);
  }

  for (const char* bad : {"", "7", "{\"ps\":1,\"t\":1,\"h\":[]}}", "{\"ps\":1"}) {
    hex_event(HEX_EV_LANE_RESET, 1, 5);
    CHECK(in(HEX_SRC_LANE, 1, bad, 6) == 0 && hasError() && reply.empty());
  }
  // The largest frame there is goes through.
  const std::string padded = join + std::string(16 * 1024 - join.size(), ' ');
  CHECK(relay(padded, 7) == HEX_OUT && players() == 2);
}

// ---- time -------------------------------------------------------------------------------------------

void idleFrames() {
  bootRoom(0);
  say(1, "{\"type\":\"start_game\"}", 1);
  hex_drain();
  size_t quiet = 0;
  for (double t = 16; t < 5000; t += 16) {
    const size_t before = allocations;
    const uint32_t result = hex_frame(t);
    const size_t used = allocations - before;
    if (result & HEX_OUT) {
      const Value out = drain();
      if (sent(out, "_heartbeat")) {
        relay("{\"type\":\"message\",\"from\":0,\"data\":{\"type\":\"_heartbeat\"}}", t + 1);
        say(1, "{\"type\":\"ping\"}", t + 1);
      }
      continue;
    }
    quiet++;
    CHECK(used == 0);
  }
  CHECK(json::str_field(state(), "roomState") == "playing" && quiet > 290);
}

// Asleep for half a minute: every timer fires once, and the dead link is found
// before anybody is taken for gone.
void stalledHost() {
  bootRoom(0);
  say(1, "{\"type\":\"start_game\"}", 1);
  for (double t = 16; t < 4000; t += 16) hex_frame(t);
  hex_drain();
  CHECK(hex_frame(34000) == HEX_OUT);
  const Value out = drain();
  CHECK(sent(out, "_heartbeat") == 1 && sent(out, "set_state") == 0 && links(out) == "close open ");
  CHECK(state().find("disconnected")->arr.empty());
  CHECK(json::str_field(state(), "pauseReason") == "connection");
  CHECK(hex_frame(34500) == 0);
}

// A frame carries the time of its vsync, which can lie before the last input.
void timeRunsBackwards() {
  bootRoom(0);
  int beats = 0;
  for (double t = 0; t < 2900; t += 16) {
    hex_event(HEX_EV_TICK, 0, t + 9);
    if (hex_frame(t)) beats += sent(drain(), "_heartbeat");
  }
  CHECK(beats == 2);
  hex_frame(-1e9);
  CHECK(hex_frame(3010) == HEX_OUT && sent(drain(), "_heartbeat") == 1);
}

// ---- no frame follows ----------------------------------------------------------------------------------

void goodbyes() {
  bootRoom(0, "androidtv");
  CHECK(hex_event(HEX_EV_BACKGROUND, 0, 10) == HEX_OUT);
  Value out = drain();
  CHECK(links(out) == "close " && sent(out, "close_room") == 0);

  bootRoom(0, "androidtv");
  CHECK(hex_event(HEX_EV_QUIT, 0, 10) == HEX_OUT);
  out = drain();
  CHECK(links(out) == "close " && sent(out, "close_room") == 1);
  CHECK(hex_frame(60000) == 0);
}

// ---- looking in -------------------------------------------------------------------------------------------

void stateNames() {
  bootRoom(0);
  for (const char* key : {"snapshot", "roomState", "paused", "pauseReason", "disconnected", "link", "room", "instance", "order",
                          "seats", "elapsed", "ended"}) {
    CHECK(state().has(key));
  }
  CHECK(canonical_stringify(*state().find("link")) == "{\"attempt\":0,\"max\":5,\"state\":\"ok\"}");
  CHECK(json::str_field(state(), "room") == "ABCD" && json::str_field(state(), "instance") == "eu1");
  CHECK(state().find("seats")->arr.empty() && state().find("elapsed")->type == Value::NUL);
  say(1, "{\"type\":\"start_game\"}", 1);
  for (double t = 16; t < 4000; t += 16) hex_frame(t);
  hex_drain();
  const Value playing = state();
  const Value& seat = playing.find("seats")->arr.at(0);
  for (const char* key : {"id", "lines", "level", "alive", "readyLines", "queue", "piece", "gridVersion"}) CHECK(seat.has(key));
  for (const char* key : {"type", "rot", "anchorCol", "anchorRow", "anchorY"}) CHECK(seat.find("piece")->has(key));
  CHECK(json::num_field(playing, "elapsed") > 400 && canonical_stringify(*playing.find("order")) == "[1]");
  // Only looking.
  CHECK(canonical_stringify(state()) == canonical_stringify(playing));
  CHECK(hex_drain() == std::string("{}"));
}

void fixtures() {
  bootRoom(0);
  CHECK(hex_fixture("{\"scenario\":\"no such\"}") == 0 && hasError());
  hex_event(HEX_EV_RESET, 0, 10);
  hex_event(HEX_EV_MUTE, 1, 11);
  const Value out = drain();
  CHECK(out.has("chrome") && !out.has("link") && !out.has("store"));
}

}  // namespace

int main() {
  beforeBoot();
  pendingUntilDrained();
  staleSocket();
  bootAgain();
  replies();
  hostile();
  idleFrames();
  stalledHost();
  timeRunsBackwards();
  goodbyes();
  stateNames();
  fixtures();
  std::printf("abi: %d failures\n", failures);
  return failures ? 1 : 0;
}
