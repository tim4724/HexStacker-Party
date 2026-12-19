// The bodies behind abi/hex.h, over one hex::Session. hex_surface is not here:
// each platform's hex_surface_*.cc defines it.
#include "hex.h"

#include <cmath>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>

#include "hex/json_read.h"
#include "hex/session.h"

namespace {

constexpr uint32_t MAX_INBOUND = 16 * 1024;   // what the relay takes
constexpr uint32_t REPLY_CAPACITY = 4096;

std::unique_ptr<hex::Session> session;
std::string scratch;
const char* error = "";

uint32_t fail(const char* why) {
  error = why;
  return 0;
}

// Every call that brings the time: the timers first.
bool begin(double nowMs) {
  error = "";
  if (!session) return fail("hex_boot has not been called");
  if (!std::isfinite(nowMs)) return fail("nowMs is not a time");
  session->advance(nowMs);
  return true;
}

uint32_t flags() { return session->pending() ? uint32_t(HEX_OUT) : 0; }

const char* answer(const hex::Value& value) {
  hex::canonical_stringify_into(value, scratch);
  return scratch.c_str();
}

// 64 hex digits: the first 8 seed the random stream, the others make clientIds.
bool readEntropy(const std::string& digits, hex::SessionConfig& config) {
  if (digits.size() != 64 || digits.find_first_not_of("0123456789abcdefABCDEF") != std::string::npos) return false;
  config.seed = uint32_t(std::strtoul(digits.substr(0, 8).c_str(), nullptr, 16));
  for (int i = 0; i < 4; i++) {
    config.link.clientKey[i] = std::strtoull(digits.substr(8 + 14 * i, 14).c_str(), nullptr, 16);
  }
  return true;
}

}  // namespace

// Again in a process that has a session (a recreated Android activity): the old one
// is gone without a word, its socket is the host's to close.
int32_t hex_boot(const char* configJson) {
  error = "";
  const hex::Value json = hex::json::parse_or(configJson, hex::Value());
  if (json.type != hex::Value::OBJ) return fail("the config is no JSON object");
  hex::SessionConfig config;
  config.link.platform = hex::json::str_field(json, "platform");
  config.link.relayUrl = hex::json::str_field(json, "relayUrl");
  config.link.baseUrl = hex::json::str_field(json, "baseUrl");
  const std::string& platform = config.link.platform;
  if (platform != "web" && platform != "airconsole" && platform != "tvos" && platform != "androidtv") {
    return fail("unknown platform");
  }
  if (config.link.relayUrl.empty() || config.link.baseUrl.empty()) return fail("relayUrl or baseUrl is missing");
  if (!readEntropy(hex::json::str_field(json, "entropy"), config)) return fail("entropy is not 64 hex digits");
  if (const hex::Value* stored = json.find("stored")) {
    config.highscores = hex::json::str_field(*stored, "highscores");
    config.muted = hex::json::truthy(*stored, "muted");
  }
  session = std::make_unique<hex::Session>(config);
  return 1;
}

int32_t hex_asset(const char*, const uint8_t*, uint32_t) { return fail("there is no renderer to take an atlas"); }

uint32_t hex_frame(double nowMs) {
  if (!begin(nowMs)) return 0;
  session->frame(nowMs);
  // The scene goes here: SceneInput from the session, the host's frame, HEX_PRESENTED.
  return flags();
}

uint32_t hex_in(int32_t src, int32_t peer, const uint8_t* bytes, uint32_t length, double nowMs, uint8_t* reply,
                uint32_t replyCapacity) {
  if (!begin(nowMs)) return 0;
  bool taken = false;
  std::string text, back;
  if (length > MAX_INBOUND || (!bytes && length)) {
    fail("the input is longer than 16 KiB or missing");
  } else if (!reply || replyCapacity < REPLY_CAPACITY) {
    fail("the reply buffer is smaller than 4096 bytes");
  } else if (src != HEX_SRC_RELAY && src != HEX_SRC_LANE) {
    fail("unknown source");
  } else {
    if (length) text.assign(reinterpret_cast<const char*>(bytes), length);
    taken = src == HEX_SRC_RELAY ? session->relay(text, back) : session->lane(peer, text, back);
    if (!taken) fail("the input is not one JSON object");
  }
  // A pong echoes what the phone sent. One that is too long gets none.
  if (back.size() > REPLY_CAPACITY) back.clear();
  if (!back.empty()) std::memcpy(reply, back.data(), back.size());
  return flags() | uint32_t(back.size());
}

uint32_t hex_event(int32_t event, int32_t arg, double nowMs) {
  if (!begin(nowMs)) return 0;
  switch (event) {
    case HEX_EV_TICK: break;
    case HEX_EV_SOCKET_OPEN: session->socketOpened(); break;
    case HEX_EV_SOCKET_CLOSED: session->socketClosed(arg); break;
    case HEX_EV_LANE_RESET: session->laneReset(arg); break;
    case HEX_EV_LANE_CLOSED: session->closeLane(arg); break;
    case HEX_EV_START: session->start(); break;
    case HEX_EV_LOBBY: session->returnToLobby(); break;
    case HEX_EV_PAUSE: session->togglePause(); break;
    case HEX_EV_PLAY_PAUSE: session->playPause(); break;
    case HEX_EV_MUTE: session->setMuted(arg != 0); break;
    case HEX_EV_RECONNECT: session->reconnect(); break;
    case HEX_EV_BACKGROUND: session->background(); break;
    case HEX_EV_FOREGROUND: session->foreground(); break;
    case HEX_EV_QUIT: session->quit(); break;
    case HEX_EV_RESET: session->reset(); break;
    case HEX_EV_HOLD: session->setHold(arg != 0); break;
    case HEX_EV_MASTER: session->setMaster(arg < 0 ? hex::NO_PEER : arg); break;
    case HEX_EV_RETEXT:
    case HEX_EV_REDUCED_MOTION: break;   // for the scene
    default: fail("unknown event");
  }
  return flags();
}

const char* hex_drain(void) {
  error = "";
  if (!session) {
    fail("hex_boot has not been called");
    return "{}";
  }
  session->drain(scratch);
  return scratch.c_str();
}

void hex_text(int32_t, uint32_t, uint32_t, int32_t, const uint8_t*) {}

// Offline whatever comes of it: a gallery run opens no room over a misspelt name.
int32_t hex_fixture(const char*) {
  error = "";
  if (!session) return fail("hex_boot has not been called");
  session->goOffline();
  return fail("unknown fixture");
}

const char* hex_state(void) {
  error = "";
  if (!session) {
    fail("hex_boot has not been called");
    return "{}";
  }
  return answer(session->state());
}

const char* hex_perf(void) { return "{}"; }

const char* hex_error(void) { return error; }
