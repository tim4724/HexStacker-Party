#include "hex/garbage.h"

#include <algorithm>

namespace hex {

// A triple is the most one piece can complete. More at once takes lines an
// earlier clear left complete as the stack came down.
int attackOf(int linesCleared) {
  switch (linesCleared) {
    case 1: return 0;
    case 2: return 1;
    default: return linesCleared;
  }
}

int cancelGarbage(GarbageBatches& batches, int& budget) {
  int cancelled = 0;
  while (budget > 0 && batches.count > 0) {
    const int lines = std::min(batches[0].lines, budget);
    batches[0].lines -= lines;
    budget -= lines;
    cancelled += lines;
    if (batches[0].lines == 0) batches.shift();
  }
  return cancelled;
}

}  // namespace hex
