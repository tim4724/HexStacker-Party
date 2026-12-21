// What a controller says. All of it is untrusted, the room and the match check what
// they are handed.
#include <algorithm>
#include <cmath>
#include <cstdlib>

#include "hex/json_read.h"
#include "hex/relay_frame.h"
#include "hex/session.h"

namespace hex {

namespace {

// How often one message moves the piece, 1 for anything that is no number.
int repeats(const Value* n) {
  double times = json::is_num(n) ? n->num : 1;
  if (json::is_str(n)) {
    char* end;
    times = std::strtod(n->str.c_str(), &end);
    if (*end) return 1;
  }
  return times >= 1 ? int(std::min(times, double(INPUT_MAX_REPEAT))) : 1;
}

Value field(const Value& msg, const char* key) {
  const Value* v = msg.find(key);
  return v ? *v : Value();
}

}  // namespace

// `reply`: where the answer to a ping goes, null for one off a lane, whose channel
// carries acks only.
void Session::dispatch(int from, const Value& msg, std::string* reply) {
  if (!json::truthy(msg.find("type"))) return;
  const std::string type = json::str_field(msg, "type");

  const bool back = room_.isDisconnected(from);
  if (back) {
    const int host = room_.host();
    room_.markReconnected(from);
    publish(room_.host() != host ? Publish::NOW : Publish::NONE);
  }
  room_.onSeen(from, now_);

  if (type == "input") {
    input(from, msg);
  } else if (type == "soft_drop") {
    softDrop(from, msg.find("speed"));
  } else if (type == "soft_drop_end") {
    if (game_) game_->softDropEnd(from);
  } else if (type == "ping") {
    Value pong = Value::Obj();
    pong.set("type", Value::Str("pong"));
    pong.set("t", field(msg, "t"));
    const Value frame = relay::sendTo(from, std::move(pong));
    std::string text = canonical_stringify(frame);
    if (!isUtf8(text)) return;
    if (reply) *reply = std::move(text);
    else link_.send(frame);
  } else if (type == "hello") {
    hello(from, msg);
  } else if (type == "start_game") {
    if (room_.isHost(from) && room_.state() == RoomState::LOBBY) start();
  } else if (type == "play_again") {
    if (room_.isHost(from) && room_.state() == RoomState::RESULTS) start();
  } else if (type == "return_to_lobby") {
    if (room_.isHost(from)) returnToLobby();
  } else if (type == "pause_game") {
    freeze(PauseReason::MANUAL);
  } else if (type == "resume_game") {
    resume(PauseReason::MANUAL);
  } else if (type == "leave") {
    peerLeft(from);
  } else if (type == "set_display_mute") {
    const Value* muted = msg.find("muted");
    if (room_.isHost(from)) setMuted(muted && muted->type == Value::BOOL && muted->b);
  } else if (type == "set_level" || type == "set_color" || type == "set_name") {
    const RoomCore::Change change = type == "set_level" ? room_.setLevel(from, field(msg, "level"))
        : type == "set_color" ? room_.setColor(from, field(msg, "colorIndex"))
        : room_.setName(from, field(msg, "name"));
    if (change.changed) publish(change.publish);
  }

  // After the message, so that a controller which comes back hears of the frozen
  // round before it goes on.
  if (back && room_.isParticipant(from)) resume(PauseReason::AUTO);
}

void Session::hello(int from, const Value& msg) {
  const RoomCore::Hello hello = room_.hello(from, msg, now_);
  if (!hello.accepted) {
    Value error = Value::Obj();
    error.set("type", Value::Str("error"));
    error.set("message", Value::Str("Room is full"));
    return link_.send(relay::sendTo(from, std::move(error)));
  }
  due_.disarm(Timer::LOBBY_JOIN, from);   // a phone without a colour preference is ready too
  const bool claimed = hello.claimedFrom != NO_PEER;
  if (claimed && game_) {
    game_->softDropEnd(hello.claimedFrom);
    game_->rekey(hello.claimedFrom, from);
  }
  publish(hello.publish);
  if (claimed) resume(PauseReason::AUTO);
}

void Session::input(int from, const Value& msg) {
  static constexpr const char* ACTIONS[] = {"left", "right", "rotate_cw", "hard_drop", "hold"};
  if (room_.state() != RoomState::PLAYING || room_.paused()) return;
  const std::string action = json::str_field(msg, "action");
  for (int i = 0; i < 5; i++) {
    if (action != ACTIONS[i]) continue;
    pressed_ = true;
    for (int n = repeats(msg.find("n")); n > 0; n--) game_->input(from, Input(i));
  }
}

// A speed that is none keeps the current one: gravity is divided by it.
void Session::softDrop(int from, const Value* speed) {
  if (room_.state() != RoomState::PLAYING || room_.paused()) return;
  const double s = json::is_num(speed) ? std::trunc(speed->num) : 0;
  pressed_ = true;
  game_->softDropStart(from, s >= 1 && s <= SOFT_DROP_MULTIPLIER ? int(s) : 0);
}

}  // namespace hex
