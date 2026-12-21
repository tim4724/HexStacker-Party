// The bodies behind abi/hex.h: one hex::Session, and the picture of it. hex_surface
// is not here: each platform's hex_surface_*.cc defines it.
#include "hex.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <utility>

#include "hex/fixtures.h"
#include "hex/json_read.h"
#include "hex/session.h"
#include "host.h"
#include "picture.h"

using hex::host::fail;

namespace {

constexpr uint32_t MAX_INBOUND = 16 * 1024;   // what the relay takes
constexpr uint32_t REPLY_CAPACITY = 4096;

std::unique_ptr<hex::Session> session;
bool tv = false, reducedMotion = false, hideTimer = false;
std::string scratch;
const char* error = "";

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

// ---- between the session and the scene, which do not know each other ----------------------

hex::SceneInput sceneInput() {
  const hex::RoomCore& room = session->room();
  const hex::Game* game = session->game();
  const std::vector<int>& participants = room.participants();

  hex::SceneInput in;
  in.screen = room.state() == hex::RoomState::LOBBY ? hex::Screen::Lobby
      : room.state() == hex::RoomState::RESULTS ? hex::Screen::Results : hex::Screen::Game;
  in.game = game;
  in.seatCount = game ? game->seatCount : std::min(int(participants.size()), hex::MAX_PLAYERS);
  for (int i = 0; i < in.seatCount; i++) {
    hex::SeatView& seat = in.seats[i];
    seat.id = game ? game->seats[i].id : participants[size_t(i)];
    const hex::Player* player = room.find(seat.id);
    if (!player) {   // a gallery screen whose host has no seat
      static constexpr const char* NAMES[] = {"Player 1", "Player 2", "Player 3", "Player 4",
                                              "Player 5", "Player 6", "Player 7", "Player 8"};
      seat.name = NAMES[i];
      seat.color = i;
      continue;
    }
    seat.name = player->name;
    seat.color = player->color;
    seat.level = player->startLevel;
    seat.disconnected = !player->connected;
    if (seat.disconnected) seat.claimUrl = session->claimUrl(seat.id);
  }
  in.fxMs = session->fxMs();
  in.reducedMotion = reducedMotion;
  in.hideTimer = hideTimer;
  in.ambient = tv;   // a browser keeps its own background behind the lobby
  if (in.screen == hex::Screen::Results && room.results() && room.results()->size() > 1) {
    for (const hex::ResultRow& row : *room.results()) {
      if (row.rank == 1) { in.winnerId = row.playerId; break; }
    }
  }
  in.events = session->frameEvents().items;
  in.eventCount = size_t(session->frameEvents().count);
  return in;
}

hex::Value textValue(const hex::TextRequest& r) {
  hex::Value text = hex::Value::Obj();
  text.set("id", hex::Value::Num(r.id));
  text.set("px", hex::Value::Num(r.px));
  if (!r.qr.empty()) {
    text.set("qr", hex::Value::Str(r.qr));
    return text;
  }
  hex::Value parts = hex::Value::Arr();
  for (const hex::TextPart& p : r.parts) {
    hex::Value part = hex::Value::Obj();
    if (p.key) part.set("key", hex::Value::Str(p.key));
    else part.set("lit", hex::Value::Str(p.literal));
    if (p.n >= 0) part.set("n", hex::Value::Num(p.n));
    parts.push(std::move(part));
  }
  char color[8];
  std::snprintf(color, sizeof color, "#%06X", unsigned(r.color));
  text.set("parts", std::move(parts));
  text.set("weight", hex::Value::Num(r.weight));
  text.set("color", hex::Value::Str(color));
  text.set("spacing", hex::Value::Num(r.spacing));
  text.set("outline", hex::Value::Num(r.outline));
  return text;
}

hex::Value rectValue(const hex::Rect& r) {
  hex::Value v = hex::Value::Obj();
  v.set("x", hex::Value::Num(r.x));
  v.set("y", hex::Value::Num(r.y));
  v.set("w", hex::Value::Num(r.w));
  v.set("h", hex::Value::Num(r.h));
  return v;
}

// The boards on screen. A stack that sinks right now is given where it comes to rest.
hex::Value layoutValue() {
  hex::Value boards = hex::Value::Arr();
  const hex::SceneInput in = sceneInput();
  if (!hex::picture::visible() || in.screen == hex::Screen::Lobby || !in.seatCount) return boards;
  const hex::Layout layout = hex::computeLayout(hex::host::surface(), in.seatCount);
  for (int i = 0; i < in.seatCount; i++) {
    hex::StackRows rows;
    if (in.game) {
      int ready = 0;
      std::vector<int> batches;
      for (const hex::GarbageBatch& g : in.game->seats[i].board.pending) ready += g.lines;
      for (const hex::GarbageBatch& g : in.game->seats[i].queue) batches.push_back(g.lines);
      hex::stackRows(layout.boards[i].stack, ready, batches, 0, rows);
    }
    hex::Value stack = hex::Value::Arr();
    for (const double y : rows.ys) stack.push(hex::Value::Num(y));
    hex::Value board = hex::Value::Obj();
    board.set("plate", rectValue(layout.boards[i].plate));
    board.set("well", rectValue(layout.boards[i].well));
    board.set("stack", std::move(stack));
    boards.push(std::move(board));
  }
  return boards;
}

}  // namespace

int32_t hex::host::fail(const char* why) {
  error = why;
  return 0;
}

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
  tv = platform == "tvos" || platform == "androidtv";
  reducedMotion = hex::json::truthy(json, "reducedMotion");
  hideTimer = hex::json::truthy(json, "hideTimer");
  hex::host::setCacheDir(hex::json::str_field(json, "cacheDir"));
  hex::picture::restart();
  return 1;
}

int32_t hex_asset(const char* name, const uint8_t* bytes, uint32_t length) {
  error = "";
  if (!name || (!bytes && length)) return fail("missing atlas name or data");
  for (const auto& page : hex::ATLAS_PAGES) {
    if (std::strcmp(page.name, name)) continue;
    if (!hex::host::attached()) return fail("no surface for atlas");
    if (hex::picture::loadAtlas(page, bytes, length)) return 1;
    return fail(bytes ? "could not decode atlas data for this build" : "could not paint atlas on canvas");
  }
  return fail("unknown atlas page");
}

uint32_t hex_frame(double nowMs) {
  if (!begin(nowMs)) return 0;
  const auto start = std::chrono::steady_clock::now();
  session->frame(nowMs);
  const double simMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
  const bool presented = hex::picture::frame(nowMs, simMs, sceneInput());
  if (const char* page = hex::picture::takeAsset()) session->askAsset(page);
  for (const hex::TextRequest& request : hex::picture::takeText()) session->askText(textValue(request));
  return flags() | (presented ? uint32_t(HEX_PRESENTED) : 0);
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
    if (session->pressed()) hex::picture::inputArrived(nowMs);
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
    case HEX_EV_RETEXT: hex::picture::retext(); break;
    case HEX_EV_REDUCED_MOTION: reducedMotion = arg != 0; break;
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

void hex_text(int32_t id, uint32_t width, uint32_t height, int32_t baseline, const uint8_t* rgbaPremultiplied) {
  hex::picture::placeText(id, width, height, baseline, rgbaPremultiplied);
}

int32_t hex_fixture(const char* scenarioJson) {
  error = "";
  if (!session) return fail("hex_boot has not been called");
  const char* why = hex::loadFixture(*session, hex::json::parse_or(scenarioJson, hex::Value()), [] { hex::picture::pass(sceneInput()); });
  return why ? fail(why) : 1;
}

const char* hex_state(void) {
  error = "";
  if (!session) {
    fail("hex_boot has not been called");
    return "{}";
  }
  hex::Value state = session->state();
  state.set("layout", layoutValue());
  state.set("ready", hex::Value::Bool(hex::picture::ready()));
  return answer(state);
}

const char* hex_perf(void) {
  scratch = hex::picture::perf();
  return scratch.c_str();
}

const char* hex_error(void) { return error; }
