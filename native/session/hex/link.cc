#include "hex/link.h"

#include <algorithm>
#include <cstdio>

#include "hex/constants.h"

namespace hex {

namespace {

constexpr int MAX_CLIENTS = 9;                    // eight controllers and us
constexpr double CREATE_TIMEOUT_MS = 8000;
constexpr double GAVE_UP_DELAY_MS = 1000;

uint64_t splitmix64(uint64_t z) {
  z += 0x9E3779B97F4A7C15u;
  z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
  z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
  return z ^ (z >> 31);
}

}  // namespace

std::string Link::newClientId() {
  uint64_t half[2];
  for (uint64_t& h : half) {
    h = created_++;
    for (const uint64_t word : config_.clientKey) h = splitmix64(h ^ word);
  }
  char id[sizeof "display-" + 32];
  std::snprintf(id, sizeof id, "display-%016llx%016llx", (unsigned long long)half[0], (unsigned long long)half[1]);
  return id;
}

// The instance rides in the fragment, which no web server sees.
std::string Link::joinUrl() const {
  if (room.empty()) return stagedUrl;
  const std::string url = relay::roomUrl(config_.baseUrl, room);
  if (instance.empty()) return url;
  // relay_frame's encodeURIComponent, through the URL it makes.
  return url + "#" + relay::instanceUrl("", "", instance).substr(sizeof "/?instance=" - 1);
}

void Link::open() {
  if (airconsole()) return;
  close();
  socket_ = CONNECTING;
  // Only creates go to the bare endpoint. A join still needs its room path
  // when the original machine is unreachable.
  out_.link.push_back(!room.empty() && instance.empty()
      ? relay::roomUrl(config_.relayUrl, room)
      : relay::instanceUrl(config_.relayUrl, room, instance));
}

void Link::close() {
  due_.disarm(Timer::ROOM_REPLY);
  due_.disarm(Timer::RECONNECT);
  if (socket_ != NONE) out_.link.push_back("");
  socket_ = NONE;
}

// Boot has no clock. Start timing the dial on the first timed call after
// the host took the open request. The handshake gets its own deadline below.
void Link::watchOpening(double nowMs) {
  if (socket_ == CONNECTING && current() && !due_.armed(Timer::ROOM_REPLY, NO_PEER)) {
    due_.arm(Timer::ROOM_REPLY, nowMs + CREATE_TIMEOUT_MS);
  }
}

void Link::opened(double nowMs) {
  if (socket_ != CONNECTING) return;
  socket_ = OPEN;
  // Until the reply, the relay cannot echo a heartbeat. Give each new
  // socket its own deadline, including the final reconnect attempt.
  due_.arm(Timer::ROOM_REPLY, nowMs + (room.empty() ? CREATE_TIMEOUT_MS : SELF_HEARTBEAT_DEAD_MS));
  if (!room.empty()) return send(relay::join(clientId_, room));
  clientId_ = newClientId();
  // The relay hands this URL to whoever types the code. It takes https only.
  const bool https = config_.baseUrl.compare(0, 8, "https://") == 0;
  send(relay::create(clientId_, MAX_CLIENTS,
                     https ? config_.baseUrl + "/{room}?pbp=" + config_.platform + "#{instance}" : ""));
}

void Link::settled() {
  due_.disarm(Timer::ROOM_REPLY);
  restart();
  show(LinkState::OK);
}

void Link::restart() {
  due_.disarm(Timer::GAVE_UP);
  failures_ = 0;
}

relay::Closed::Outcome Link::failed(int code, double nowMs) {
  due_.disarm(Timer::ROOM_REPLY);
  socket_ = NONE;
  const relay::Closed closed = relay::closed(code, failures_);
  if (closed.outcome == relay::Closed::REPLACED) show(LinkState::REPLACED);
  if (closed.attempt == 0) return closed.outcome;   // nothing to wait out
  failures_ = closed.attempt;
  show(LinkState::RECONNECTING, std::min(failures_, relay::MAX_RECONNECT_ATTEMPTS));
  if (closed.outcome == relay::Closed::RETRY) due_.arm(Timer::RECONNECT, nowMs + closed.delayMs);
  else due_.arm(Timer::GAVE_UP, nowMs + GAVE_UP_DELAY_MS);
  return closed.outcome;
}

void Link::send(const Value& frame) {
  if (connected()) out_.send.push_back(canonical_stringify(frame));
}

}  // namespace hex
