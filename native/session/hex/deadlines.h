// The session's timers. They fire inside the calls the host makes, as JS timers
// fire in a running event loop: in due order, each at its own due time, before the
// input that carries the clock past it.
#pragma once

#include <algorithm>
#include <optional>
#include <vector>

#include "hex/room_flow.h"

namespace hex {

enum class Timer {
  SWEEP,       // the display's heartbeat and the controllers' liveness
  PUBLISH,     // a snapshot held back by the throttle or refused by a busy relay
  COUNTDOWN,   // the digit on screen has had its time
  ROOM_REPLY,  // the relay never answered our create or join
  RECONNECT,   // the backoff is over
  GAVE_UP,     // the last attempt has been on screen for a second
  LOBBY_JOIN,  // one per new peer: show the reserved seat if HELLO is late
  LANE         // one per open lane: no packet for too long
};

class Deadlines {
 public:
  struct Fired { Timer timer; int peer; double at; };

  // Replaces the timer if it runs. With `everyMs` it runs until disarmed.
  void arm(Timer timer, double due, double everyMs = 0, int peer = NO_PEER) {
    disarm(timer, peer);
    running_.push_back({timer, peer, due, everyMs});
  }
  void disarm(Timer timer, int peer = NO_PEER) {
    running_.erase(std::remove_if(running_.begin(), running_.end(), [&](const Running& r) {
      return r.timer == timer && r.peer == peer;
    }), running_.end());
  }
  bool armed(Timer timer, int peer) const {
    return std::any_of(running_.begin(), running_.end(), [&](const Running& r) {
      return r.timer == timer && r.peer == peer;
    });
  }
  void clearExcept(Timer keep) {
    running_.erase(std::remove_if(running_.begin(), running_.end(),
                                  [keep](const Running& r) { return r.timer != keep; }), running_.end());
  }
  void clear() { running_.clear(); }

  // The next one that is due by now. One missed by more than STALL_MS fires as of
  // now, once: the host stood still, and catching up beat by beat would take the
  // controllers for gone before the display finds its own link dead.
  std::optional<Fired> take(double nowMs) {
    const auto next = std::min_element(running_.begin(), running_.end(),
                                       [](const Running& a, const Running& b) { return a.due < b.due; });
    if (next == running_.end() || next->due > nowMs) return std::nullopt;
    const Fired fired{next->timer, next->peer, nowMs - next->due > STALL_MS ? nowMs : next->due};
    if (next->everyMs > 0) next->due = fired.at + next->everyMs;
    else running_.erase(next);
    return fired;
  }

 private:
  static constexpr double STALL_MS = 250;
  struct Running { Timer timer; int peer; double due; double everyMs; };
  std::vector<Running> running_;   // in the order they were armed, which settles a tie
};

}  // namespace hex
