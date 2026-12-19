// The relay socket: what to open and when, the create or join on it, and the
// attempts. The C++ twin of partyplug/PartyConnection.js and the connection half
// of public/display/DisplayConnection.js. What a lost link means for the round is
// the session's business.
//
// On AirConsole there is no relay: nothing is opened, closed or counted, and the
// shim takes the frames.
#pragma once

#include <cstdint>
#include <string>

#include "hex/canonical.h"
#include "hex/deadlines.h"
#include "hex/outputs.h"
#include "hex/relay_frame.h"

namespace hex {

// As the chrome shows it.
enum class LinkState { CONNECTING, OK, RECONNECTING, GAVE_UP, REPLACED };
inline constexpr const char* LINK_STATE_NAMES[] = {"connecting", "ok", "reconnecting", "gave_up", "replaced"};

struct LinkConfig {
  std::string platform;        // "web" | "airconsole" | "tvos" | "androidtv"
  std::string relayUrl, baseUrl;
  uint64_t clientKey[4] = {};  // what the display's clientIds are made from
};

class Link {
 public:
  Link(const LinkConfig& config, Outputs& out, Deadlines& due) : config_(config), out_(out), due_(due) {}

  // The room the relay gave us, empty before it did. While there is one, a new
  // socket joins it, otherwise it creates one.
  std::string room, instance;
  std::string stagedUrl;                          // a gallery screen's, which has no room
  std::string joinUrl() const;

  LinkState state() const { return state_; }
  int attempt() const { return attempt_; }        // shown beside RECONNECTING, 0 for none
  void show(LinkState state, int attempt = 0) { state_ = state; attempt_ = attempt; }
  bool exhausted() const { return failures_ >= relay::MAX_RECONNECT_ATTEMPTS; }

  bool connected() const { return airconsole() || socket_ == OPEN; }
  // False for a socket the host has not been told to open yet: what still comes in
  // is the old one's.
  bool current() const { return airconsole() || (socket_ != NONE && out_.link.empty()); }

  void open();              // in place of the socket we have
  void close();
  void opened(double nowMs);
  // The relay answered a create or a join.
  void settled();
  // The socket is gone, or given up on: shows it, and arms the next attempt.
  relay::Closed::Outcome failed(int code, double nowMs);
  // Attempts count from zero again.
  void restart();

  // Nothing is sent without an open socket.
  void send(const Value& frame);

 private:
  bool airconsole() const { return config_.platform == "airconsole"; }
  std::string newClientId();

  LinkConfig config_;
  Outputs& out_;
  Deadlines& due_;
  enum { NONE, CONNECTING, OPEN } socket_ = NONE;
  LinkState state_ = LinkState::CONNECTING;
  int attempt_ = 0;
  int failures_ = 0;
  // Slot 0's bearer secret: whoever joins with it takes the display over. One per
  // room we create, presented at every rejoin.
  std::string clientId_;
  uint64_t created_ = 0;
};

}  // namespace hex
