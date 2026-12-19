// Garbage batches: in flight towards a seat, then pending on its board.
#pragma once

#include "hex/constants.h"
#include "hex/list.h"

namespace hex {

struct GarbageBatch {
  int lines = 0;
  int gap = 0;         // preferred gap column
  int sender = 0;      // seat index. This and msLeft only count while in flight.
  double msLeft = 0;
};

// A sender needs two clears for two batches, at least LINE_CLEAR_DELAY_MS apart,
// and a batch is in flight for GARBAGE_DELAY_MS: nine each from seven opponents
// at most. Batches pending on a board beyond this many would push the dropped one
// off the top when they rise.
using GarbageBatches = List<GarbageBatch, 64>;

// Lines a clear attacks with.
int attackOf(int linesCleared);

// Cancels up to `budget` lines, oldest batch first. Takes what it cancelled off
// the budget and returns it.
int cancelGarbage(GarbageBatches& batches, int& budget);

}  // namespace hex
