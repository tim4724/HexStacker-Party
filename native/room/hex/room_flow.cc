#include "hex/room_flow.h"

#include <algorithm>

namespace hex {

const char* roomStateName(RoomState state) {
  static const char* const NAMES[] = {"lobby", "countdown", "playing", "results"};
  return NAMES[int(state)];
}

// ---- roster ------------------------------------------------------------------

Player* RoomFlow::find(int peer) {
  for (Player& p : players_) {
    if (p.peerIndex == peer) return &p;
  }
  return nullptr;
}

std::vector<const Player*> RoomFlow::byJoinOrder() const {
  std::vector<const Player*> out;
  for (const Player& p : players_) out.push_back(&p);
  std::sort(out.begin(), out.end(), [](const Player* a, const Player* b) { return a->joinedAt < b->joinedAt; });
  return out;
}

Player& RoomFlow::addPlayer(int peer, const PlayerFields& fields) {
  Player* player = find(peer);
  if (!player) {
    players_.emplace_back();
    player = &players_.back();
    player->peerIndex = peer;
    player->joinedAt = joinSeq_++;
    if (stickyHost_ == NO_PEER) stickyHost_ = peer;
  }
  static_cast<PlayerFields&>(*player) = fields;
  player->connected = true;
  return *player;
}

void RoomFlow::removePlayer(int peer) {
  const Player* player = find(peer);
  if (!player) return;
  players_.erase(players_.begin() + (player - players_.data()));
  const auto seat = std::find(order_.begin(), order_.end(), peer);
  if (seat != order_.end()) order_.erase(seat);
  if (peer == stickyHost_ && (state_ == RoomState::LOBBY || state_ == RoomState::RESULTS)) {
    stickyHost_ = oldestEligible();
  }
}

bool RoomFlow::rekey(int from, int to) {
  const Player* kept = find(from);
  if (from == to || !kept) return false;
  Player moved = *kept;
  moved.peerIndex = to;
  moved.connected = true;
  // The newer stamp: the kept one is as old as the drop, and would expire the
  // seat again at the next sweep.
  if (const Player* placeholder = find(to)) moved.lastSeenMs = std::max(moved.lastSeenMs, placeholder->lastSeenMs);
  players_.erase(std::remove_if(players_.begin(), players_.end(),
                                [&](const Player& p) { return p.peerIndex == from || p.peerIndex == to; }),
                 players_.end());
  players_.push_back(std::move(moved));
  std::replace(order_.begin(), order_.end(), from, to);
  if (stickyHost_ == from) stickyHost_ = to;
  return true;
}

void RoomFlow::setConnected(int peer, bool connected) {
  if (Player* player = find(peer)) {
    player->connected = connected;
    if (connected && inOrder(peer)) graceDeadlineMs_.reset();
  }
}

void RoomFlow::clearDisconnected(double nowMs) {
  for (Player& p : players_) {
    p.lastSeenMs = nowMs;
    p.connected = true;
  }
}

bool RoomFlow::isDisconnected(int peer) const {
  const Player* player = find(peer);
  return player && !player->connected;
}

int RoomFlow::connectedCount() const {
  return int(std::count_if(players_.begin(), players_.end(), [](const Player& p) { return p.connected; }));
}

// ---- host --------------------------------------------------------------------

bool RoomFlow::inOrder(int peer) const {
  return std::find(order_.begin(), order_.end(), peer) != order_.end();
}

// A late joiner cannot host: the role is for menus they do not see. The order is
// empty in the lobby, where anyone can.
bool RoomFlow::eligible(const Player& player) const {
  return player.connected && (order_.empty() || state_ == RoomState::LOBBY || inOrder(player.peerIndex));
}

int RoomFlow::oldestEligible() const {
  const Player* oldest = nullptr;
  for (const Player& p : players_) {
    if (eligible(p) && (!oldest || p.joinedAt < oldest->joinedAt)) oldest = &p;
  }
  return oldest ? oldest->peerIndex : NO_PEER;
}

int RoomFlow::host() const {
  for (int peer : {master_, stickyHost_}) {
    const Player* player = find(peer);
    if (player && eligible(*player)) return peer;
  }
  return oldestEligible();
}

// ---- lifecycle ---------------------------------------------------------------

bool RoomFlow::transitionTo(RoomState to) {
  if (to == state_) return true;
  const bool allowed = to == RoomState::LOBBY
      || (to == RoomState::COUNTDOWN && (state_ == RoomState::LOBBY || state_ == RoomState::RESULTS))
      || (to == RoomState::PLAYING && state_ == RoomState::COUNTDOWN)
      || (to == RoomState::RESULTS && state_ == RoomState::PLAYING);
  if (!allowed) return false;

  state_ = to;
  graceDeadlineMs_.reset();
  if (to == RoomState::LOBBY || to == RoomState::COUNTDOWN) order_.clear();
  if (to == RoomState::COUNTDOWN) {
    for (const Player* p : byJoinOrder()) {
      if (p->connected) order_.push_back(p->peerIndex);
    }
  }
  if ((to == RoomState::LOBBY || to == RoomState::RESULTS) && !players_.empty()) {
    const Player* holder = find(stickyHost_);
    if (!holder || !eligible(*holder)) stickyHost_ = oldestEligible();
  }
  return true;
}

void RoomFlow::setActiveOrder(const std::vector<int>& peers) {
  std::vector<int> known;
  for (int peer : peers) {
    if (find(peer)) known.push_back(peer);
  }
  order_ = std::move(known);
}

// The master and the liveness switch are the platform's, not the room's.
void RoomFlow::reset() {
  state_ = RoomState::LOBBY;
  players_.clear();
  order_.clear();
  stickyHost_ = NO_PEER;
  joinSeq_ = 0;
  graceDeadlineMs_.reset();
}

// ---- liveness ----------------------------------------------------------------

void RoomFlow::onSeen(int peer, double nowMs) {
  if (Player* player = find(peer)) player->lastSeenMs = nowMs;
}

bool RoomFlow::isExpired(int peer, double nowMs) const {
  const Player* player = find(peer);
  return livenessEnabled_ && player && player->lastSeenMs && nowMs - *player->lastSeenMs > LIVENESS_TIMEOUT_MS;
}

std::vector<int> RoomFlow::expiredPeers(double nowMs) const {
  std::vector<int> out;
  if (state_ == RoomState::LOBBY) return out;
  for (const Player& p : players_) {
    if (p.connected && isExpired(p.peerIndex, nowMs)) out.push_back(p.peerIndex);
  }
  return out;
}

bool RoomFlow::allParticipantsDisconnected() const {
  return !order_.empty() && std::all_of(order_.begin(), order_.end(), [&](int peer) { return isDisconnected(peer); });
}

bool RoomFlow::hasLateJoiners() const {
  return std::any_of(players_.begin(), players_.end(), [&](const Player& p) { return !inOrder(p.peerIndex); });
}

bool RoomFlow::graceTick(double nowMs, bool extendToCurrentScreen) {
  if ((state_ != RoomState::PLAYING && !extendToCurrentScreen) ||
      !allParticipantsDisconnected() || !hasLateJoiners() || connectedCount() == 0) {
    graceDeadlineMs_.reset();
    return false;
  }
  if (!graceDeadlineMs_) {
    graceDeadlineMs_ = nowMs + LATE_JOINER_GRACE_MS;
    return false;
  }
  if (nowMs < *graceDeadlineMs_) return false;
  graceDeadlineMs_.reset();
  return true;
}

}  // namespace hex
