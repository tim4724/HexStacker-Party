// The seeded streams: mulberry32, and the 6-piece bag every board draws from.
#pragma once

#include <cstdint>

#include "hex/constants.h"
#include "hex/list.h"

namespace hex {

struct Mulberry32 {
  uint32_t state = 0;

  uint32_t next() {
    state += 0x6D2B79F5u;
    uint32_t t = (state ^ (state >> 15)) * (1 | state);
    t = (t + (t ^ (t >> 7)) * (61 | t)) ^ t;
    return t ^ (t >> 14);
  }
  // 0..n-1: the JS floor(next() / 2^32 * n), without the double.
  int below(int n) { return int((uint64_t(next()) * uint32_t(n)) >> 32); }
};

struct Randomizer {
  Mulberry32 rng;
  List<uint8_t, PIECE_TYPES> bag;  // draws take from the end

  uint8_t next() {
    if (bag.count == 0) {
      for (int type = 1; type <= PIECE_TYPES; type++) bag.push(uint8_t(type));
      for (int i = PIECE_TYPES - 1; i > 0; i--) {
        const int j = rng.below(i + 1);
        const uint8_t swapped = bag[i];
        bag[i] = bag[j];
        bag[j] = swapped;
      }
    }
    return bag.pop();
  }
};

}  // namespace hex
