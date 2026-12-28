// The relay's wire format and what its closes mean: the pure half of
// partyplug/PartyConnection.js. Sockets and the retry timer are not in here.
#pragma once

#include <string>

#include "hex/canonical.h"

namespace hex {
namespace relay {

// ---- frames to send ------------------------------------------------------------
// `url` is the template the relay hands to a client that only knows the room
// code. It takes absolute https and refuses the whole create otherwise: empty
// leaves it out.
Value create(const std::string& clientId, int maxClients, const std::string& url);
Value join(const std::string& clientId, const std::string& room);
Value sendTo(int peer, Value data);
Value setState(Value snapshot);
Value closeRoom();

// ---- frames received -------------------------------------------------------------
struct Inbound {
  // NONE: not a JSON object, drop it. STATE: our own snapshot replayed on a rejoin.
  // PROTOCOL: everything else, unknown types included; read `frame`.
  enum Route { NONE, MESSAGE, STATE, PROTOCOL };
  Route route = NONE;
  Value from, data;   // MESSAGE; null when the frame has none
  Value frame;        // the whole frame
};
Inbound classify(const std::string& text);

// ---- a closed socket ---------------------------------------------------------------
inline constexpr int MAX_RECONNECT_ATTEMPTS = 5;

struct Closed {
  // REPLACED: another client took our slot. ROOM_CLOSED: the room is gone. Both are
  // final for this room. RETRY: open again after delayMs.
  enum Outcome { REPLACED, ROOM_CLOSED, RETRY, GAVE_UP };
  Outcome outcome;
  int attempt = 0;      // RETRY, GAVE_UP: failures in a row, this one included
  double delayMs = 0;   // RETRY
};
// `code`: 0 without one, also for a socket the caller gave up on itself.
Closed closed(int code, int failuresBefore);

// Route by code so the relay can find the machine holding the room.
std::string roomUrl(const std::string& base, const std::string& room);
// Like PartyConnection.pinInstance, leave the base URL alone without a pin.
std::string instanceUrl(const std::string& base, const std::string& room, const std::string& instance);

}  // namespace relay
}  // namespace hex
