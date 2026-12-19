// The canonical engine state, byte for byte what scripts/lib/engine-state.mjs
// writes. The format is described there.
#pragma once

#include <string>

#include "hex/canonical.h"
#include "hex/game.h"

namespace hex {

// Replaces `out`.
void dumpState(const Game& game, std::string& out);

// The inverse, roster included. What the state leaves out stays as it is: the
// random streams, the frame clock and unread events. False when `state` is not a
// full engine state; the game is then half loaded.
bool loadState(const Value& state, Game& game);

}  // namespace hex
