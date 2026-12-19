// The canonical engine state, the one format of every engine, scene and gallery corpus.
// Canonical JSON: keys sorted at every level, no whitespace, numbers as JSON.stringify
// prints them. Its hash is FNV-1a 32 over that text.
//
// It holds everything that decides what the engine does next, but not the words of the
// random streams: the vectors pin those, and a stream that went another way shows at the
// next bag or gap. Per board, in roster order:
//
//   grid          171 digits, row by row, the 4 hidden rows first
//   piece         rot: index into the type's cycle. Rows are absolute
//   next          the whole queue: 4 after a spawn, 3 after a first hold
//   bag           what the randomizer still holds. The next draw takes the LAST
//   clearingCells absolute rows, in the order they were selected
//   pending       garbage that rises at the next lock or the end of a clear
//   queue         garbage in flight or counting down towards this board
//   cooldown      ms until the next hard drop is taken
//   koEmitted     false while a board that died from an input still owes its KO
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
