// The six pieces: their rotation cycles, the kicks, and hex coordinates.
#pragma once

#include <cstdint>

#include "hex/constants.h"
#include "hex/list.h"

namespace hex {

// Offset coordinates. int8_t, not char: a row can be negative, and char is
// unsigned on armeabi-v7a.
struct Cell { int8_t col, row; };
struct Axial { int8_t q, r; };

inline constexpr int MAX_PIECE_CELLS = 4;
using Blocks = List<Cell, MAX_PIECE_CELLS>;

struct Shape {
  int count;
  Axial cells[MAX_PIECE_CELLS];  // relative to the anchor, which is (0,0) and never first
};
// The distinct orientations of a type (1..6) in clockwise order: 2, 3 or 6.
int rotationCount(int type);
const Shape& shapeOf(int type, int rot);

// Tried in order after a rotation.
inline constexpr int KICK_COUNT = 9;
inline constexpr Cell KICKS[KICK_COUNT] = {{0, 0},   {-1, 0},  {1, 0},  {0, -1}, {0, 1},
                                           {-1, -1}, {1, -1}, {-1, 1}, {1, 1}};

struct Piece {
  int type = 0;  // 0: no piece
  int rot = 0;
  int anchorCol = 0, anchorRow = 0;
  // Where the piece rests, in half hexes: a sideways move is diagonal, and moves
  // alternate between this height and half a hex above it, so holding a
  // direction never costs altitude.
  int anchorY = 0;

  // As constructed, before the board drops it to the visible rows.
  static Piece spawn(int type);

  Blocks blocksAt(int col, int row) const;
  Blocks blocks() const { return blocksAt(anchorCol, anchorRow); }
  // Moves the piece down until no block is above the board.
  void pushBelowCeiling();
  void resetAnchorY() { anchorY = 2 * anchorRow + (anchorCol & 1); }
};

}  // namespace hex
