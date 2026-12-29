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
#include "hex/theme.h"
#include "recording_host.h"

static size_t allocations = 0;
void* operator new(size_t size) {
  allocations++;
  if (void* p = std::malloc(size ? size : 1)) return p;
  std::abort();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, size_t) noexcept { std::free(p); }

using namespace hex;
using host::recording;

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
  say(1, R"({"type":"hello"})", now);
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
  CHECK(json::num_field(json::parse(hex_perf()), "presented") == 0);

  for (const std::string& bad : {std::string(), std::string("{"), std::string("[]"), std::string("7"), std::string("{}"),
                                 config("ps5"), config("web", "12"), config("web", std::string(64, 'g')),
                                 std::string("{\"platform\":\"web\",\"entropy\":\"") + ENTROPY + "\"}"}) {
    CHECK(hex_boot(bad.c_str()) == 0 && hasError());
  }
  CHECK(hex_boot(nullptr) == 0 && hasError());
  CHECK(hex_frame(1) == 0 && hasError());
}

void cacheDir() {
  std::string json = config("androidtv");
  json.insert(1, "\"cacheDir\":\"/data/hex\",");
  CHECK(hex_boot(json.c_str()) != 0 && recording.cacheDir == "/data/hex");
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

// A second room on the same connection must not inherit the previous
// room's queued snapshots, throttled settings or data channels.
void replacementRoom() {
  bootRoom(0);
  hex_event(HEX_EV_LANE_RESET, 1, 1);
  say(1, R"({"type":"hello","name":"Ann"})", 2);
  say(1, R"({"type":"set_level","level":4})", 3);
  relay(R"({"type":"created","room":"NEXT","instance":"eu2"})", 4);
  const Value out = drain();
  CHECK(sent(out, "set_state") == 1 && sent(out, "Ann") == 0);
  CHECK(sent(out, R"("hostPeerIndex":null)") == 1 && sent(out, R"("players":{})") == 1);
  CHECK(canonical_stringify(json::arr_field(out, "rtc")) == R"([{"close":true,"peer":1}])");
  in(HEX_SRC_LANE, 1, R"({"ps":1,"h":[{"type":"hello","name":"Ann"}]})", 5);
  CHECK(reply.empty() && players() == 0);
  hex_event(HEX_EV_TICK, 0, 600);
  CHECK(sent(drain(), "set_state") == 0);
}

// Continue dismisses the menu so the last player can see the rejoin QR.
// The round and its music stay frozen until that seat is occupied again.
void continueWithoutPlayers() {
  for (const char* platform : {"web", "tvos", "androidtv"}) {
    bootRoom(0, platform);
    hex_event(HEX_EV_START, 0, 1);
    for (int t = 10; t <= 3800; t += 10) hex_frame(t);
    hex_event(HEX_EV_PAUSE, 0, 3801);
    const double frozen = json::num_field(state(), "elapsed");
    relay(R"({"type":"peer_left","index":1})", 3802);
    CHECK(json::str_field(state(), "pauseReason") == "manual");
    hex_drain();

    hex_event(HEX_EV_PAUSE, 0, 3803);
    const Value out = drain();
    const Value* chrome = out.find("chrome");
    const Value* pause = chrome ? chrome->find("pause") : nullptr;
    CHECK(pause && json::str_field(*pause, "reason") == "auto");
    CHECK(pause && pause->has("overlay") && !json::truthy(*pause, "overlay"));
    CHECK(!out.has("audio"));
    CHECK(json::truthy(state(), "paused"));
    for (int t = 3810; t <= 4500; t += 10) hex_frame(t);
    CHECK(json::num_field(state(), "elapsed") == frozen);

    relay(R"({"type":"peer_joined","index":1})", 4501);
    say(1, R"({"type":"hello"})", 4502);
    CHECK(!json::truthy(state(), "paused"));
    CHECK(json::str_list(drain(), "audio") == std::vector<std::string>{"music_resume"});
    for (int t = 4510; t <= 4700; t += 10) hex_frame(t);
    CHECK(json::num_field(state(), "elapsed") > frozen);
  }
}

// Remote keys still reach the game while its reconnect overlay is on top.
void controlsDuringDrop() {
  bootRoom(0, "androidtv");
  hex_event(HEX_EV_SOCKET_CLOSED, 1006, 1);
  hex_event(HEX_EV_PLAY_PAUSE, 0, 2);
  CHECK(json::str_field(state(), "roomState") == "lobby");

  bootRoom(0, "androidtv");
  hex_event(HEX_EV_START, 0, 1);
  for (int t = 10; t <= 3800; t += 10) hex_frame(t);
  hex_event(HEX_EV_PAUSE, 0, 3801);
  const double frozen = json::num_field(state(), "elapsed");
  hex_event(HEX_EV_SOCKET_CLOSED, 1006, 3802);
  hex_event(HEX_EV_PAUSE, 0, 3803);
  for (int t = 3810; t <= 4900; t += 10) hex_frame(t);
  CHECK(json::num_field(state(), "elapsed") == frozen);
  CHECK(json::str_field(state(), "pauseReason") == "manual");
  hex_drain();
  hex_event(HEX_EV_SOCKET_OPEN, 0, 4901);
  relay(R"({"type":"joined","room":"ABCD","index":0,"peers":[1]})", 4902);
  CHECK(json::str_field(state(), "pauseReason") == "manual");
  hex_event(HEX_EV_PAUSE, 0, 4903);
  CHECK(!json::truthy(state(), "paused"));
}

// The last participant checks back in over a surviving data channel.
// The match can resume only once the relay has also confirmed the room.
void laneReturnsDuringDrop() {
  bootRoom(0);
  hex_event(HEX_EV_START, 0, 1);
  for (int t = 10; t <= 4200; t += 10) hex_frame(t);
  CHECK(json::str_field(state(), "pauseReason") == "auto");
  hex_event(HEX_EV_LANE_RESET, 1, 4201);
  hex_event(HEX_EV_SOCKET_CLOSED, 1006, 4202);
  in(HEX_SRC_LANE, 1, R"({"ps":1,"h":[{"type":"input","action":"left"}]})", 4203);
  CHECK(!reply.empty() && json::truthy(state(), "paused"));
  hex_event(HEX_EV_TICK, 0, 5300);
  hex_drain();
  hex_event(HEX_EV_SOCKET_OPEN, 0, 5301);
  relay(R"({"type":"joined","room":"ABCD","index":0,"peers":[1]})", 5302);
  CHECK(!json::truthy(state(), "paused"));
}

void airConsoleDepartureDuringHold() {
  bootRoom(0, "airconsole");
  hex_event(HEX_EV_HOLD, 1, 1);
  hex_event(HEX_EV_START, 0, 2);
  relay(R"({"type":"peer_left","index":1})", 3);
  relay(R"({"type":"peer_joined","index":2})", 4);
  hex_event(HEX_EV_MASTER, 2, 5);
  CHECK(json::str_field(state(), "pauseReason") == "auto");
  hex_event(HEX_EV_HOLD, 0, 6);
  for (int t = 10; t <= 4000; t += 10) hex_frame(t);
  CHECK(json::str_field(state(), "roomState") == "playing" && json::truthy(state(), "paused"));
  for (int t = 4010; t <= 10000; t += 10) hex_frame(t);
  CHECK(json::str_field(state(), "roomState") == "lobby");
  CHECK(json::num_field(*state().find("snapshot"), "hostPeerIndex") == 2);
}

// The relay keeps an empty room for a while, and somebody may have scanned its code:
// the button asks for it, and makes a new one only if it is gone.
void reconnectWithoutPlayers() {
  CHECK(hex_boot(config().c_str()) != 0);
  hex_drain();
  hex_event(HEX_EV_SOCKET_OPEN, 0, 10);
  relay("{\"type\":\"created\",\"room\":\"ABCD\",\"index\":0}", 11);
  hex_event(HEX_EV_SOCKET_CLOSED, 1006, 20);
  hex_drain();
  hex_event(HEX_EV_RECONNECT, 0, 30);
  hex_drain();
  hex_event(HEX_EV_SOCKET_OPEN, 0, 40);
  const Value out = drain();
  CHECK(sent(out, "\"create\"") == 0 && sent(out, "\"join\"") == 1);
  relay(R"({"type":"error","message":"Room not found"})", 41);
  hex_drain();
  hex_event(HEX_EV_SOCKET_OPEN, 0, 50);
  CHECK(sent(drain(), "\"create\"") == 1);
}

// A busy relay may still take the small heartbeats. Their echoes don't shorten the
// wait for the snapshot, a quiet while does.
void busyRelayBacksOff() {
  bootRoom(0);
  std::vector<double> at;
  const auto run = [&](double from, double to) {
    for (double t = from; t < to; t += 100) {
      if (static_cast<int>(t) % 1000 == 0) say(1, R"({"type":"ping","t":1})", t);
      hex_frame(t);
      const Value out = drain();
      if (sent(out, "_heartbeat")) relay(R"({"type":"message","from":0,"data":{"type":"_heartbeat"}})", t + 10);
      if (!sent(out, "set_state")) continue;
      at.push_back(t);
      if (at.size() < 6) relay(R"({"type":"error","message":"Server busy"})", t + 10);
    }
  };
  relay(R"({"type":"error","message":"Server busy"})", 20);
  run(100, 60000);
  CHECK(at.size() == 6);
  const double waits[] = {2000, 4000, 8000, 8000, 8000};
  for (size_t i = 1; i < at.size(); i++) CHECK(std::abs(at[i] - at[i - 1] - waits[i - 1]) <= 200);
  relay(R"({"type":"error","message":"Server busy"})", 60000);
  run(60100, 62000);
  CHECK(at.size() == 7);
}

// A dead socket's last echo says nothing about the next one. Give the join
// time to answer, including when a sweep falls just after the socket opens.
void slowJoinAfterDeadLink() {
  bootRoom(0);
  hex_event(HEX_EV_START, 0, 1);
  hex_frame(1000);
  hex_drain();
  hex_frame(7000);
  CHECK(links(drain()) == "close open ");
  hex_event(HEX_EV_SOCKET_OPEN, 0, 7950);
  CHECK(sent(drain(), "\"join\"") == 1);
  for (int t = 8000; t <= 12000; t += 1000) {
    hex_frame(t);
    CHECK(links(drain()).empty());
  }
  CHECK(json::str_field(state(), "pauseReason") == "connection");
  relay(R"({"type":"joined","room":"ABCD","index":0,"peers":[1]})", 12001);
  CHECK(sent(drain(), "set_state") == 1);
  CHECK(!json::truthy(state(), "paused"));
  hex_frame(14000);
  CHECK(links(drain()).empty());
}

// A relay that accepts every socket but never answers a join must still
// exhaust the retries and offer the Reconnect button.
void unansweredJoins() {
  bootRoom(0);
  hex_event(HEX_EV_SOCKET_CLOSED, 1006, 1);
  hex_drain();
  int attempts = 0;
  for (int t = 1001; t <= 70001; t += 1000) {
    hex_frame(t);
    if (links(drain()).find("open") == std::string::npos) continue;
    attempts++;
    hex_event(HEX_EV_SOCKET_OPEN, 0, t);
    CHECK(sent(drain(), "\"join\"") == 1);
  }
  CHECK(attempts == 5);
  CHECK(json::str_field(*state().find("link"), "state") == "gave_up");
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

// JSON has no infinity. One in a drain would lose all of it.
void endlessNumber() {
  bootRoom(0);
  say(1, "{\"__rtc\":\"x\",\"v\":1e999,\"w\":[-1e999,1.5]}", 10);
  CHECK(std::string(hex_drain()).find("\"v\":null,\"w\":[null,1.5]") != std::string::npos);
  say(1, "{\"type\":\"ping\",\"t\":1e999}", 11);
  CHECK(reply == "{\"data\":{\"t\":null,\"type\":\"pong\"},\"to\":1,\"type\":\"send\"}");
}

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
  // What such a call starts runs from the time there has been already.
  hex_event(HEX_EV_LANE_RESET, 1, -1e9);
  CHECK(hex_frame(3010) == HEX_OUT);
  const Value out = drain();
  CHECK(sent(out, "_heartbeat") == 1 && !out.has("rtc"));
}

// ---- no frame follows ----------------------------------------------------------------------------------

void goodbyes() {
  bootRoom(0, "androidtv");
  CHECK(hex_event(HEX_EV_BACKGROUND, 0, 10) == HEX_OUT);
  Value out = drain();
  CHECK(links(out) == "close " && sent(out, "close_room") == 0);

  // Out of a running round: a sweep that went on would find the link dead.
  bootRoom(0, "androidtv");
  say(1, "{\"type\":\"start_game\"}", 1);
  double t = 16;
  for (; t < 5000; t += 16) hex_frame(t);
  hex_drain();
  CHECK(hex_event(HEX_EV_QUIT, 0, t) == HEX_OUT);
  out = drain();
  CHECK(links(out) == "close " && sent(out, "close_room") == 1);
  for (const double end = t + 10000; t < end; t += 16) CHECK(hex_frame(t) == 0);
}

// ---- the picture ---------------------------------------------------------------------------------------------

// What a host does with the renderer's half of a drain. Returns the drain.
Value perform() {
  static const uint8_t pixel[4] = {};
  const Value out = drain();
  for (const std::string& page : json::str_list(out, "asset")) {
    const uint8_t index = page == "atlas-1x" ? 0 : 1;
    CHECK(hex_asset(page.c_str(), &index, 1) != 0 && !hasError());
  }
  for (const Value& r : json::arr_field(out, "text").arr) {
    const uint32_t side = uint32_t(json::num_field(r, "px")) + (r.has("qr") ? 0 : 4 + 2 * uint32_t(json::num_field(r, "outline") + 1));
    hex_text(int32_t(json::num_field(r, "id")), side, side, 0, pixel);
  }
  return out;
}

// The screens of one session on one surface, 16 ms a frame. The phones in `present`
// are heard from all the time, the relay answers the heartbeat.
struct Display {
  double t = 0;
  std::vector<int> present = {1};

  explicit Display(const std::string& platform = "web", bool reducedMotion = false) {
    std::string json = config(platform);
    if (reducedMotion) json.insert(1, "\"reducedMotion\":true,");
    CHECK(hex_boot(json.c_str()) != 0);
    hex_drain();
    host::detach();
    host::attach(nullptr, {1920, 1080, 1, 0, 0, 0, 0});
    hex_event(HEX_EV_SOCKET_OPEN, 0, 0);
    relay("{\"type\":\"created\",\"room\":\"ABCD\",\"index\":0,\"instance\":\"eu1\"}", 0);
    join(1);
  }
  ~Display() { host::detach(); }

  void join(int peer) {
    relay("{\"type\":\"peer_joined\",\"index\":" + std::to_string(peer) + "}", t);
    say(peer, R"({"type":"hello"})", t);
  }

  uint32_t frame() {
    t += 16;
    if (int(t) % 992 == 0) {
      relay("{\"type\":\"message\",\"from\":0,\"data\":{\"type\":\"_heartbeat\"}}", t);
      for (const int peer : present) say(peer, "{\"type\":\"ping\"}", t);
    }
    const uint32_t result = hex_frame(t);
    last = result & HEX_OUT ? perform() : Value::Obj();
    return result;
  }
  // Frames for so long. How many of them reached the surface.
  int run(double ms) {
    int presented = 0;
    for (const double end = t + ms; t < end;) presented += (frame() & HEX_PRESENTED) != 0;
    return presented;
  }
  void start() {
    say(1, "{\"type\":\"start_game\"}", t);
    run(4000);
    CHECK(json::str_field(state(), "roomState") == "playing");
  }

  Value last;   // what the last frame drained
};

size_t onSurface(int batch) { return recording.onSurface[batch].size() / 4; }
bool ready() { return state().find("ready")->b; }

void firstPicture() {
  Display d;
  CHECK(!ready());
  CHECK(d.frame() == (HEX_OUT | HEX_PRESENTED));
  CHECK(canonical_stringify(*d.last.find("asset")) == "[\"atlas-1x\"]" && !d.last.has("text"));
  d.run(64);
  CHECK(ready());
  const uint8_t unknown = 9, first = 0;
  CHECK(hex_asset("atlas-1x", &unknown, 1) == 0 && hasError());
  CHECK(hex_asset("atlas-full", &first, 1) == 0 && hasError());
  CHECK(std::strstr(hex_error(), "this build"));
  CHECK(hex_asset("unknown", &first, 1) == 0 && hasError());
  CHECK(hex_asset(nullptr, &first, 1) == 0 && hasError());
  CHECK(hex_asset("atlas-1x", nullptr, 1) == 0 && hasError());

  say(1, "{\"type\":\"set_name\",\"name\":\"Zo\xC3\xAB\"}", d.t);
  say(1, "{\"type\":\"set_color\",\"colorIndex\":3}", d.t);
  say(1, "{\"type\":\"set_level\",\"level\":6}", d.t);
  say(1, "{\"type\":\"start_game\"}", d.t);
  CHECK(d.frame() == (HEX_OUT | HEX_PRESENTED) && !ready());
  const std::vector<Value>& text = json::arr_field(d.last, "text").arr;
  CHECK(text.size() == 21);   // eight labels, eleven glyphs, a name and a stats line
  std::string stats, label, digit, name;
  int outlined = 0;
  for (Value r : text) {
    const std::string key = json::str_field(json::arr_field(r, "parts").arr.at(0), "key");
    const bool popup = key == "double" || key == "triple";
    CHECK((json::num_field(r, "outline") > 1) == popup);
    outlined += popup;
    CHECK(json::num_field(r, "id") > 0 && json::num_field(r, "px") > 0);
    r.set("id", Value::Num(0));
    r.set("px", Value::Num(0));
    const std::string s = canonical_stringify(r);
    if (s.find("hud_level") != std::string::npos) stats = s;
    if (s.find("scan_to_rejoin") != std::string::npos) label = s;
    if (s.find("{\"lit\":\"7\"}") != std::string::npos) digit = s;
    if (s.find("{\"lit\":\"Zo\xC3\xAB\"}") != std::string::npos) name = s;
  }
  CHECK(outlined == 2);
  CHECK(stats == "{\"color\":\"#B7C4DF\",\"id\":0,\"outline\":0,\"parts\":[{\"key\":\"hud_level\",\"n\":6},"
                 "{\"lit\":\"  \xC2\xB7  \"},{\"key\":\"n_lines\",\"n\":0}],\"px\":0,\"spacing\":0,\"weight\":550}");
  CHECK(label.find("\"parts\":[{\"key\":\"scan_to_rejoin\"}]") != std::string::npos && label.find("\"spacing\":0.1") != std::string::npos);
  char color[8];
  std::snprintf(color, sizeof color, "#%06X", unsigned(theme::PLAYER_COLORS[3]));
  CHECK(!digit.empty() && name.find(color) != std::string::npos);
  d.run(500);
  CHECK(ready() && onSurface(0) > 0 && onSurface(STATIC_TEXT) > 0);
}

// The boards stand in the order the players came in, from the countdown on.
void countdown() {
  Display d;
  d.join(2);
  say(1, "{\"type\":\"set_name\",\"name\":\"Emma\"}", d.t);
  say(2, "{\"type\":\"set_name\",\"name\":\"Jake\"}", d.t);
  say(1, "{\"type\":\"start_game\"}", d.t);
  d.frame();
  CHECK(json::str_field(state(), "roomState") == "countdown" && state().find("seats")->arr.empty());
  const std::string asked = canonical_stringify(*d.last.find("text"));
  const size_t first = asked.find("{\"lit\":\"Emma\"}"), second = asked.find("{\"lit\":\"Jake\"}");
  CHECK(first < second && second != std::string::npos);
}

// Nothing to do, nothing done: no allocation, no frame, no word to the host.
void stillFrames() {
  Display d;
  d.join(2);
  d.start();
  relay("{\"type\":\"peer_left\",\"index\":2}", d.t);   // their board shows a code
  d.run(500);
  CHECK(hex_event(HEX_EV_PAUSE, 0, d.t) == HEX_OUT);
  d.run(100);
  int still = 0;
  for (int i = 0; i < 200; i++) {
    const double next = d.t += 16;
    const size_t before = allocations;
    const uint32_t result = hex_frame(next);
    const size_t used = allocations - before;
    if (result & HEX_OUT) {
      hex_drain();
      relay("{\"type\":\"message\",\"from\":0,\"data\":{\"type\":\"_heartbeat\"}}", next);
      say(1, "{\"type\":\"ping\"}", next);
      continue;
    }
    CHECK(result == 0 && used == 0);
    still++;
  }
  CHECK(still > 190);
}

// The clock of the effects stands with the room and never runs backwards, and a stall
// costs it 50 ms. A landing is squashed for 155 ms, drawn over the board; the trays move for 180.
void effectsClock() {
  enum What { NOTHING, PAUSE, STALL, BACK };
  const auto landing = [](What what) {
    Display d("tvos");
    d.start();
    say(1, "{\"type\":\"input\",\"action\":\"hard_drop\"}", d.t);
    d.run(112);  // Sample after the third preview has appeared.
    const size_t quads = onSurface(DYNAMIC);
    if (what == PAUSE) {
      hex_event(HEX_EV_PAUSE, 0, d.t);
      CHECK(d.run(3000) == 0 && onSurface(DYNAMIC) == quads);
      hex_event(HEX_EV_PAUSE, 0, d.t);
    }
    if (what == STALL) d.t += 1000;
    if (what == BACK) hex_frame(d.t - 1000);   // the next one is a stall from there
    d.run(16);
    CHECK(onSurface(DYNAMIC) == quads);
    d.run(what == STALL || what == BACK ? 16 : 48);
    CHECK(onSurface(DYNAMIC) < quads);
  };
  landing(NOTHING);
  landing(PAUSE);
  landing(STALL);
  landing(BACK);
}

void ambient() {
  for (const bool tv : {true, false}) {
    Display d(tv ? "androidtv" : "web");
    d.run(200);
    CHECK((onSurface(DYNAMIC) > 0) == tv);
    const int presented = d.run(1600);
    CHECK(tv ? presented > 25 && presented < 55 : presented == 0);
    hex_event(HEX_EV_REDUCED_MOTION, 1, d.t);
    d.run(100);
    CHECK(onSurface(DYNAMIC) == 0);
    CHECK(d.run(500) == 0);
    hex_event(HEX_EV_REDUCED_MOTION, 0, d.t);
    d.run(100);
    CHECK((onSurface(DYNAMIC) > 0) == tv);
  }
  Display still("androidtv", true);
  still.run(200);
  CHECK(onSurface(DYNAMIC) == 0);
}

// Continue finishes the countdown so its scrim cannot cover the rejoin code.
void continueDuringCountdown() {
  for (const char* platform : {"web", "tvos", "androidtv"}) {
    Display d(platform);
    hex_event(HEX_EV_START, 0, d.t);
    d.run(320);
    hex_event(HEX_EV_PAUSE, 0, d.t);
    d.present.clear();
    relay(R"({"type":"peer_left","index":1})", d.t);
    hex_event(HEX_EV_PLAY_PAUSE, 0, d.t);
    CHECK(!json::truthy(state(), "paused"));
    bool code = false;
    for (int i = 0; i < 260; ++i) {
      d.frame();
      for (const Value& r : json::arr_field(d.last, "text").arr)
        if (json::str_field(r, "qr") == "https://play.test/ABCD?claim=1#eu1") code = true;
      for (const auto& cue : json::str_list(d.last, "audio"))
        CHECK(cue == "beep" || cue == "go");
    }
    CHECK(code && onSurface(OVERLAY_TEXT) > 0);
    CHECK(json::str_field(state(), "roomState") == "playing");
    CHECK(json::str_field(state(), "pauseReason") == "auto");
    CHECK(json::num_field(state(), "elapsed", -1) == 0);
    d.join(1);
    CHECK(json::str_list(drain(), "audio") == std::vector<std::string>{"music_start"});
    d.run(160);
    CHECK(json::num_field(state(), "elapsed") > 0);
  }
}

// A return during GO misses both the usual music start and the auto-pause.
void rejoinDuringGo() {
  bootRoom(0);
  hex_event(HEX_EV_START, 0, 1);
  relay(R"({"type":"peer_left","index":1})", 2);
  for (int t = 10; t <= 3200; t += 10) hex_frame(t);
  const Value go = drain();
  CHECK(go.has("chrome") && json::num_field(*go.find("chrome"), "countdown", -1) == 0);
  say(1, R"({"type":"hello"})", 3201);
  for (int t = 3210; t <= 3800; t += 10) hex_frame(t);
  CHECK(json::str_list(drain(), "audio") == std::vector<std::string>{"music_start"});
  CHECK(json::num_field(state(), "elapsed") > 0);
}

// A dropped player's board carries a code that gives the seat back.
void rejoinCode() {
  for (const std::string platform : {"web", "airconsole"}) {
    Display d(platform);
    std::vector<std::string> codes;
    const auto drop = [&] {
      d.join(2);
      d.present = {1, 2};
      d.start();
      d.present = {1};
      relay("{\"type\":\"peer_left\",\"index\":2}", d.t);
      for (int i = 0; i < 200; i++) {
        d.frame();
        for (const Value& r : json::arr_field(d.last, "text").arr) {
          if (r.has("qr")) codes.push_back(json::str_field(r, "qr"));
        }
      }
      CHECK(canonical_stringify(*state().find("disconnected")) == "[2]");
    };
    drop();
    if (platform == "web") {
      relay(R"({"type":"joined","room":"NEW1","index":0,"peers":[1]})", d.t);
      d.frame();
      CHECK(canonical_stringify(d.last).find("https://play.test/NEW1?claim=2#eu1") != std::string::npos);
    }
    relay("{\"type\":\"created\",\"room\":\"EFGH\",\"index\":0}", d.t);
    d.join(1);
    drop();
    if (platform == "airconsole") CHECK(codes.empty());
    else CHECK(codes == std::vector<std::string>({"https://play.test/ABCD?claim=2#eu1", "https://play.test/EFGH?claim=2"}));
  }
}

// A dead machine must disappear from an already painted claim code as well as
// the socket URL. A different room using the same code can't give us slot zero.
void missingMachine() {
  Display d("tvos");
  d.start();
  d.present.clear();
  relay(R"({"type":"peer_left","index":1})", d.t);
  d.run(1000);
  const auto nextRoute = [&] {
    for (int i = 0; i < 150; i++) {
      d.frame();
      if (const Value* ops = d.last.find("link")) return json::str_field(ops->arr.back(), "url");
    }
    return std::string();
  };
  hex_event(HEX_EV_SOCKET_CLOSED, 1006, d.t);
  CHECK(nextRoute() == "wss://relay.test/ABCD?instance=eu1");
  hex_event(HEX_EV_SOCKET_CLOSED, 0, d.t);
  d.frame();
  CHECK(canonical_stringify(d.last).find(R"("qr":"https://play.test/ABCD?claim=1")") != std::string::npos);
  CHECK(nextRoute() == "wss://relay.test/ABCD");
  hex_event(HEX_EV_SOCKET_OPEN, 0, d.t);
  CHECK(sent(drain(), "\"join\"") == 1);
  relay(R"({"type":"joined","room":"ABCD","index":2,"peers":[0,1]})", d.t);
  const Value out = drain();
  CHECK(links(out) == "close open " && !out.has("send"));
  hex_event(HEX_EV_SOCKET_OPEN, 0, d.t);
  CHECK(sent(drain(), "\"create\"") == 1);
}

// The boards fade for 500 ms, the winner's tiles fly for 820. Nobody beat a lone player.
void winnerBurst() {
  const auto flying = [](int players, bool reduced) {
    Display d("tvos", reduced);
    if (players == 2) d.join(2);
    d.present = {1, 2};
    d.start();
    say(1, "{\"type\":\"input\",\"action\":\"hard_drop\"}", d.t);
    const auto over = [&d] { return d.last.has("chrome") && json::str_field(*d.last.find("chrome"), "screen") == "results"; };
    for (int i = 0; i < 4000 && !over(); i++) {
      if (i % 20 == 0) say(players, "{\"type\":\"input\",\"action\":\"hard_drop\"}", d.t);
      d.frame();
    }
    CHECK(over() && onSurface(0) > 0);
    d.run(600);
    CHECK(onSurface(0) == 0);
    const size_t tiles = onSurface(DYNAMIC);
    d.run(300);
    CHECK(onSurface(DYNAMIC) == 0 && d.run(500) == 0);
    return tiles;
  };
  CHECK(flying(2, false) > 0 && flying(2, false) < 12);   // the one piece the winner put down
  CHECK(flying(2, true) == 0);
  CHECK(flying(1, false) == 0);
}

void layout() {
  Display d;
  d.run(100);
  CHECK(state().find("layout")->arr.empty());
  d.join(2);
  d.present = {1, 2};
  d.start();
  d.run(100);
  const Value s = state();
  const std::vector<Value>& boards = s.find("layout")->arr;
  CHECK(boards.size() == 2 && boards.size() == s.find("seats")->arr.size());
  for (const Value& board : boards) {
    CHECK(canonical_stringify(*board.find("stack")) == "[]");
    const Value &plate = *board.find("plate"), &well = *board.find("well");
    CHECK(json::num_field(well, "w") > 100 && json::num_field(well, "w") < json::num_field(plate, "w") && json::num_field(well, "x") >= json::num_field(plate, "x"));
    CHECK(json::num_field(well, "y") + json::num_field(well, "h") <= json::num_field(plate, "y") + json::num_field(plate, "h") + 1);
  }
  CHECK(json::num_field(*boards[0].find("plate"), "x") < json::num_field(*boards[1].find("plate"), "x"));
  host::detach();
  CHECK(state().find("layout")->arr.empty() && !ready());
}

void wordsAgain() {
  Display d;
  d.start();
  CHECK(ready());
  CHECK(hex_event(HEX_EV_RETEXT, 0, d.t) == 0 && !ready());
  d.frame();
  CHECK(json::arr_field(d.last, "text").arr.size() == 21);
  d.run(100);
  CHECK(ready());

  // Another session on the same surface asks for what it needs, and for no page it has.
  CHECK(hex_boot(config().c_str()) != 0);
  CHECK(!ready());
  hex_drain();
  hex_event(HEX_EV_SOCKET_OPEN, 0, 0);
  relay("{\"type\":\"created\",\"room\":\"EFGH\",\"index\":0}", 0);
  d.t = 0;
  d.join(1);
  d.frame();
  CHECK(!d.last.has("asset") && onSurface(0) == 0);
  d.start();
  CHECK(ready() && onSurface(0) > 0);
}

void perfNumbers() {
  Display d;
  d.start();
  hex_perf();
  hex_event(HEX_EV_LANE_RESET, 1, d.t);
  in(HEX_SRC_LANE, 1, "{\"ps\":1,\"t\":7,\"h\":[{\"type\":\"input\",\"action\":\"left\",\"es\":1}]}", d.t + 4);
  d.run(500);
  const Value perf = json::parse(hex_perf());
  for (const char* key : {"fps", "presented", "skipped", "late", "frameMs", "simMs", "buildMs", "submitMs", "inputToFrameMs", "quads",
                          "dropped", "textUploads"}) {
    CHECK(perf.has(key));
  }
  CHECK(json::num_field(perf, "presented") > 0 && json::num_field(*perf.find("inputToFrameMs"), "p50") == 12);

  // Nothing that a picture shows: a heartbeat of the lane, and presses that the match
  // does not take or that move nothing.
  int number = 1;
  const auto lane = [&](const std::string& events) {
    in(HEX_SRC_LANE, 1, "{\"ps\":" + std::to_string(number) + ",\"t\":7,\"h\":[" + events + "]}", d.t + 4);
  };
  const auto press = [&](const char* action) {
    number++;
    lane(std::string("{\"type\":\"input\",\"action\":\"") + action + "\"}");
  };
  const auto counted = [] { return json::parse(hex_perf()).has("inputToFrameMs"); };
  counted();
  for (int i = 0; i < 100; i++) {
    lane("");
    d.frame();
  }
  CHECK(!counted());
  for (int i = 0; i < 12; i++) {
    press("left");
    d.frame();
  }
  counted();
  press("left");
  d.run(1500);
  CHECK(!counted());
  hex_event(HEX_EV_PAUSE, 0, d.t);
  d.run(100);
  press("right");
  hex_event(HEX_EV_RETEXT, 0, d.t);   // the next frame is a picture
  CHECK((d.frame() & HEX_PRESENTED) && !counted());
  hex_event(HEX_EV_PAUSE, 0, d.t);
  d.run(100);
  counted();
  number++;
  lane("{\"type\":\"soft_drop\"}");
  hex_event(HEX_EV_RETEXT, 0, d.t);
  CHECK((d.frame() & HEX_PRESENTED) && counted());
  d.run(500);
  counted();
  say(1, "{\"type\":\"input\",\"action\":\"right\"}", d.t + 4);   // the way round by the relay
  d.run(500);
  CHECK(counted());
}

// ---- looking in -------------------------------------------------------------------------------------------

void stateNames() {
  bootRoom(0);
  for (const char* key : {"snapshot", "roomState", "paused", "pauseReason", "disconnected", "link", "room", "instance", "order",
                          "seats", "elapsed", "ended", "layout", "ready"}) {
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

// A screen of the gallery goes the way of every other one: boards, strings, chrome.
void fixtures() {
  {
    Display d;
    const auto show = [&d](const char* json) {
      CHECK(hex_fixture(json) != 0 && !hasError() && !ready());
      d.run(200);
      CHECK(ready());
    };
    show("{\"scenario\":\"playing\",\"variant\":\"garbage\"}");
    const Value garbage = state();
    const std::vector<Value>& boards = garbage.find("layout")->arr;
    CHECK(boards.size() == 2 && boards[0].find("stack")->arr.empty());
    const std::vector<double> rows = json::num_list(boards[1], "stack");
    CHECK(rows.size() == 4 && rows[0] > rows[1] && rows[2] - rows[3] > (rows[0] - rows[1]) * 1.1);   // the gap before the batch
    const size_t quads = onSurface(0);
    CHECK(d.run(500) == 0);

    // What belonged to the boards before is not on the next ones.
    show("{\"scenario\":\"disconnected-controller\",\"players\":2}");
    const size_t codes = onSurface(OVERLAY_TEXT);
    CHECK(codes > 0 && canonical_stringify(*state().find("disconnected")) == "[2]");
    show("{\"scenario\":\"ko\",\"players\":2}");
    CHECK(json::num_list(state().find("layout")->arr.at(1), "stack").empty());
    show("{\"scenario\":\"playing\",\"variant\":\"garbage\"}");
    CHECK(onSurface(0) == quads && onSurface(OVERLAY_TEXT) == 0);

    // In the middle of an effect: 200 ms after the third line.
    show("{\"scenario\":\"bench\",\"players\":2,\"level\":11,\"t\":10600}");
    CHECK(onSurface(OVERLAY_TEXT) == 1 && d.run(1000) == 0);
    show("{\"scenario\":\"bench\",\"players\":2,\"level\":11,\"t\":11300}");
    CHECK(onSurface(OVERLAY_TEXT) == 0);

    // The board that a host from further up left without a player.
    CHECK(hex_fixture("{\"scenario\":\"pause\",\"players\":4,\"host\":6}") != 0);
    d.frame();
    std::string color;
    for (const Value& r : json::arr_field(d.last, "text").arr) {
      if (canonical_stringify(*r.find("parts")) == "[{\"lit\":\"Player 4\"}]") color = json::str_field(r, "color");
    }
    char fourth[8];
    std::snprintf(fourth, sizeof fourth, "#%06X", unsigned(theme::PLAYER_COLORS[3]));
    CHECK(color == fourth);
  }

  // The phones of the room before have no way in.
  bootRoom(0);
  hex_event(HEX_EV_LANE_RESET, 1, 1);
  CHECK(hex_fixture("{\"scenario\":\"playing\",\"players\":2}") != 0);
  in(HEX_SRC_LANE, 1, "{\"ps\":1,\"t\":7,\"h\":[]}", 2);
  CHECK(reply.empty() && canonical_stringify(*drain().find("rtc")) == "[{\"close\":true,\"peer\":1}]");

  bootRoom(0);
  CHECK(hex_fixture("{\"scenario\":\"no such\"}") == 0 && hasError());
  hex_event(HEX_EV_RESET, 0, 10);
  hex_event(HEX_EV_MUTE, 1, 11);
  const Value out = drain();
  CHECK(out.has("chrome") && links(out) == "close " && !out.has("store"));
}

}  // namespace

int main() {
  beforeBoot();
  cacheDir();
  pendingUntilDrained();
  staleSocket();
  replacementRoom();
  continueWithoutPlayers();
  controlsDuringDrop();
  laneReturnsDuringDrop();
  airConsoleDepartureDuringHold();
  reconnectWithoutPlayers();
  busyRelayBacksOff();
  slowJoinAfterDeadLink();
  unansweredJoins();
  bootAgain();
  replies();
  endlessNumber();
  hostile();
  idleFrames();
  stalledHost();
  timeRunsBackwards();
  goodbyes();
  firstPicture();
  countdown();
  stillFrames();
  effectsClock();
  ambient();
  continueDuringCountdown();
  rejoinDuringGo();
  rejoinCode();
  missingMachine();
  winnerBurst();
  layout();
  wordsAgain();
  perfNumbers();
  stateNames();
  fixtures();
  std::printf("abi: %d failures\n", failures);
  return failures ? 1 : 0;
}
