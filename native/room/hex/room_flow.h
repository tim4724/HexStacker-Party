// Who is in the room and who hosts it: the state machine, the roster with its
// presence, host election and the liveness predicates. The C++ twin of
// partyplug/RoomFlow.js, without its events (nothing here listened to them).
//
// Clock-free: whoever calls passes nowMs.
#pragma once

#include <optional>
#include <string>
#include <vector>

namespace hex {

inline constexpr int NO_PEER = -1;   // no host, no platform master

enum class RoomState { LOBBY, COUNTDOWN, PLAYING, RESULTS };
const char* roomStateName(RoomState state);

struct PlayerFields {
  std::string name;
  int color = 0;            // the palette slot; not the peer index, which can be sparse
  int startLevel = 1;
  bool helloSeen = true;    // false while the row is a guess made on peer_joined
};

struct Player : PlayerFields {
  int peerIndex = NO_PEER;
  int joinedAt = 0;                   // join order, kept through a rekey
  bool connected = true;
  std::optional<double> lastSeenMs;   // never heard from: never expires
  bool relayGone = false;             // the relay said so, see RoomCore::pruneDeparted
  std::string deviceId;               // the phone's own, kept across rooms; never published
};

class RoomFlow {
 public:
  static constexpr double LIVENESS_TIMEOUT_MS = 3000;
  static constexpr double LATE_JOINER_GRACE_MS = 5000;

  // ---- roster. Pointers into it last until the next add, remove or rekey. ------
  Player* find(int peer);
  const Player* find(int peer) const { return const_cast<RoomFlow*>(this)->find(peer); }
  // Roster order: a rekeyed player moves to the end.
  const std::vector<Player>& players() const { return players_; }
  std::vector<const Player*> byJoinOrder() const;

  // A known peer keeps its join order and liveness stamp and is present again.
  Player& addPlayer(int peer, const PlayerFields& fields);
  void removePlayer(int peer);
  // Another device takes a seat over: its own row is dropped for the kept one.
  bool rekey(int from, int to);

  void markDisconnected(int peer) { setConnected(peer, false); }
  void markReconnected(int peer) { setConnected(peer, true); }
  // Everyone counts as present and as just heard from.
  void clearDisconnected(double nowMs);
  bool isDisconnected(int peer) const;
  int connectedCount() const;

  // ---- host ----------------------------------------------------------------------
  // The platform master, else the sticky holder, else the oldest joined; each only
  // if present and, outside the lobby, in the active order.
  int host() const;
  // Set by the first joiner. A holder who drops mid-game keeps it, so the role
  // comes back with them; it moves on LOBBY and RESULTS.
  int stickyHost() const { return stickyHost_; }
  void setMaster(int peer) { master_ = peer; }

  // ---- lifecycle -------------------------------------------------------------------
  RoomState state() const { return state_; }
  // False when the step is not allowed. The state it is in already counts as taken.
  bool transitionTo(RoomState to);
  // Who plays this round. COUNTDOWN sets it to everyone present, the lobby clears it.
  void setActiveOrder(const std::vector<int>& peers);
  void reset();

  // ---- liveness ----------------------------------------------------------------------
  void onSeen(int peer, double nowMs);
  void setLivenessEnabled(bool on) { livenessEnabled_ = on; }   // off on AirConsole
  bool isExpired(int peer, double nowMs) const;
  // The silent ones not flagged as disconnected yet; nobody in the lobby.
  std::vector<int> expiredPeers(double nowMs) const;
  bool allParticipantsDisconnected() const;
  bool hasLateJoiners() const;
  // True once when everyone in the round has been gone for the grace time while
  // somebody who joined late waits. The first call under that condition starts it,
  // any call without it ends it.
  bool graceTick(double nowMs, bool extendToCurrentScreen = false);

 private:
  bool inOrder(int peer) const;
  bool eligible(const Player& player) const;
  int oldestEligible() const;
  void setConnected(int peer, bool connected);

  RoomState state_ = RoomState::LOBBY;
  std::vector<Player> players_;
  std::vector<int> order_;
  int stickyHost_ = NO_PEER;
  int master_ = NO_PEER;
  int joinSeq_ = 0;
  bool livenessEnabled_ = true;
  std::optional<double> graceDeadlineMs_;
};

}  // namespace hex
