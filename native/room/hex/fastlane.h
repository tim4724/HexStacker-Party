// The receiving half of partyplug/PartyFastlane.js: controller input that arrives
// over an unordered, lossy DataChannel. The sender repeats a short window of
// events, {ps, t, h: [newest first]}, until it is acked; the events are numbered
// from ps down, and each is applied once. One link per open channel.
#pragma once

#include <string>
#include <vector>

#include "hex/canonical.h"

namespace hex {

inline constexpr double FASTLANE_WATCHDOG_MS = 3000;   // without a packet the channel is dead

class FastlaneLink {
 public:
  // Appends the packet's new events, oldest first, and returns the ack to send
  // back, which is empty for a packet that gets none.
  std::string receive(const std::string& packet, std::vector<Value>& events);

  double lastApplied() const { return lastApplied_; }

 private:
  double lastApplied_ = 0;
};

}  // namespace hex
