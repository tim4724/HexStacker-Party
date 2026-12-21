// HexStacker's room on top of RoomFlow: names, palette slots, seat claims, the
// pause, the ranking, and the snapshot controllers draw their whole UI from. The
// one implementation for every display: a shell asks it, it decides nothing itself.
//
// Values off the wire arrive as the JSON the phone sent and are read the way
// JavaScript would read them (numeric strings count).
#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <vector>

#include "hex/canonical.h"
#include "hex/room_flow.h"

namespace hex {

// When the new snapshot has to go out. Ordered: the strongest of a batch wins.
// SOON is held to one per SNAPSHOT_THROTTLE_MS, the first at once, the last always.
enum class Publish { NONE, SOON, NOW };
inline constexpr double SNAPSHOT_THROTTLE_MS = 500;

// Only MANUAL reaches the controllers. AUTO: everyone in the round is gone.
// CONNECTION: the display's own link is down.
enum class PauseReason { NONE, MANUAL, AUTO, CONNECTION };

// A row of the ranking. Whoever sat the round out has no rank, lines, level or
// alive; whoever left before it was labelled has no name and color.
struct ResultRow {
  int playerId = NO_PEER;
  std::optional<bool> alive;
  std::optional<int> lines, level, rank;
  std::optional<std::string> playerName;
  std::optional<int> colorIndex;
  bool newPlayer = false;

  Value toValue() const;
};

struct HighscoreRow {
  std::string name;
  double lines = 0;
  int playerId = NO_PEER;   // set when this round put the row there
};

class RoomCore {
 public:
  static constexpr int MAX_SEATS = 8;

  struct Change { bool changed; Publish publish; };

  // `random` yields 32 uniform bits; auto names are drawn from it.
  explicit RoomCore(std::function<uint32_t()> random) : random_(std::move(random)) {}

  // ---- reads ---------------------------------------------------------------------
  RoomState state() const { return flow_.state(); }
  int host() const { return flow_.host(); }
  int stickyHost() const { return flow_.stickyHost(); }
  bool isHost(int peer) const { return peer != NO_PEER && peer == host(); }
  const Player* find(int peer) const { return flow_.find(peer); }
  const std::vector<Player>& players() const { return flow_.players(); }   // roster order
  std::vector<const Player*> byJoinOrder() const { return flow_.byJoinOrder(); }
  int connectedCount() const { return flow_.connectedCount(); }
  bool isDisconnected(int peer) const { return flow_.isDisconnected(peer); }
  // Who plays, in board order; in the lobby, who will.
  const std::vector<int>& participants() const { return participants_; }
  bool isParticipant(int peer) const;
  const std::optional<std::vector<ResultRow>>& results() const { return results_; }
  bool muted() const { return muted_; }
  PauseReason pauseReason() const { return pauseReason_; }
  bool paused() const { return pauseReason_ != PauseReason::NONE; }

  // What controllers get, retained by the relay. A player's startLevel 1, alive
  // true and helloSeen true are left out: times eight they would be most of it.
  // Nothing else may be, since controllers take an absent displayMuted for no news.
  Value snapshot() const;

  // ---- peers -----------------------------------------------------------------------
  // The relay announced a peer: a placeholder row until its HELLO. `changed` is
  // false for a known peer and a full room.
  Change peerJoined(int peer, double nowMs);

  struct Hello {
    bool accepted;            // false: the room is full
    int claimedFrom;          // the peer index whose seat this one took over, or NO_PEER
    Publish publish;
  };
  Hello hello(int peer, const Value& msg, double nowMs);

  // The dropped seat a HELLO may take over, or NO_PEER: the one whose code it scanned,
  // else the one its device had.
  int claimablePeer(int peer, const Value& msg) const;

  struct Left {
    // DISCONNECTED: the row stays, they may come back. NONE: we did not know them.
    enum Action { NONE, DISCONNECTED, REMOVED } action;
    bool returnedToLobby;     // the last participant left the results
    Publish publish;
  };
  Left peerLeft(int peer);

  // The seat goes on under another peer index, which counts as present.
  void rekey(int from, int to);

  // Past joining rules and naming, for gallery fixtures.
  Player& addPlayer(int peer, const PlayerFields& fields) { return flow_.addPlayer(peer, fields); }

  // ---- controller settings -----------------------------------------------------------
  Change setLevel(int peer, const Value& level);
  Change setColor(int peer, const Value& color);
  Change setName(int peer, const Value& name);

  std::string generateAutoName(int exceptPeer, const std::string& preferred = "");
  std::string resolveName(const std::string& name, int peer, bool wantsAutoName);
  int nextColorSlot() const;                               // the lowest free one, -1 without
  int preferredColor(int peer, const Value& color) const;   // -1 when invalid or taken

  // ---- the pause -----------------------------------------------------------------------
  // Takes only while a round runs and nothing else froze it. The first freeze wins:
  // a host's pause handed to a reason that lifts itself would restart the match
  // without anybody pressing Continue.
  Change pause(PauseReason reason);
  // An empty match stays frozen on AUTO after resume. NONE ends any
  // freeze for a new match, the lobby or a new room.
  Change resume(PauseReason reason);

  // ---- the round --------------------------------------------------------------------------
  // Publishes even when refused or already there.
  Change transitionTo(RoomState to) { return {flow_.transitionTo(to), Publish::NOW}; }
  void setParticipants(std::vector<int> peers) { participants_ = std::move(peers); }
  void addParticipant(int peer);
  // Host election follows `participants`.
  void syncActiveOrder() { flow_.setActiveOrder(participants_); }
  // Board order is join order, fixed for the round.
  void freezeParticipantOrder();
  // Drops the players the relay said had left. Silence alone never removes anyone:
  // a locked phone is silent on an open socket.
  std::vector<int> pruneDeparted();
  // Seats everyone who waited out the round.
  std::vector<int> admitWaiting();
  Change setAlive(int peer, bool alive);
  void clearAlive() { eliminated_.clear(); }
  Change setMuted(bool muted);

  // Labels the ranking from the roster and appends who sat the round out and is here.
  void enrichResults(std::vector<ResultRow>& ranking) const;
  void setResults(std::optional<std::vector<ResultRow>> results) { results_ = std::move(results); }

  // The best round per name (ASCII case aside), ten rows, best first, after this
  // ranking. `board` is the stored one, possibly corrupt. A tie keeps the older
  // row ahead.
  static std::vector<HighscoreRow> addHighscores(const Value& board, std::vector<ResultRow> ranking);

  // A fresh room. Mute stays, it belongs to the device.
  void reset();

  // ---- presence -----------------------------------------------------------------------------
  void onSeen(int peer, double nowMs);
  void markDisconnected(int peer) { flow_.markDisconnected(peer); }
  void markReconnected(int peer) { flow_.markReconnected(peer); }
  void clearDisconnected(double nowMs) { flow_.clearDisconnected(nowMs); }
  bool isExpired(int peer, double nowMs) const { return flow_.isExpired(peer, nowMs); }
  std::vector<int> expiredPeers(double nowMs) const { return flow_.expiredPeers(nowMs); }
  bool allParticipantsDisconnected() const { return flow_.allParticipantsDisconnected(); }
  bool hasLateJoiners() const { return flow_.hasLateJoiners(); }
  bool graceTick(double nowMs);
  void setMaster(int peer) { flow_.setMaster(peer); }
  void setLivenessEnabled(bool on) { flow_.setLivenessEnabled(on); }

 private:
  int claimReconnect(int peer, const Value& msg, double nowMs);
  void removeParticipant(int peer);
  Change setPauseReason(PauseReason reason);

  RoomFlow flow_;
  std::function<uint32_t()> random_;
  std::vector<int> participants_;
  std::vector<int> eliminated_;
  std::optional<std::vector<ResultRow>> results_;
  bool muted_ = false;
  PauseReason pauseReason_ = PauseReason::NONE;
};

}  // namespace hex
