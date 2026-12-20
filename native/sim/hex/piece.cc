#include "hex/piece.h"

namespace hex {

namespace {

struct Cycle { int count; Shape shapes[6]; };

// Six clockwise turns without the repeats of a symmetric piece, each as the variant
// that sits closest to the spawn height, so turning does not push a piece down. The
// spawn orientation is the flattest one, its anchor near the top.
constexpr Cycle CYCLES[PIECE_TYPES + 1] = {
    {0, {}},
    {3, {{3, {{-1, 0}, {0, 0}, {1, 0}}},
         {3, {{0, -1}, {0, 0}, {0, 1}}},
         {3, {{1, -1}, {0, 0}, {-1, 1}}}}},
    {6, {{3, {{1, -1}, {0, 0}, {-1, 0}}},
         {3, {{1, 0}, {0, 0}, {0, -1}}},
         {3, {{0, 1}, {0, 0}, {1, -1}}},
         {3, {{-1, 1}, {0, 0}, {1, 0}}},
         {3, {{-1, 0}, {0, 0}, {0, 1}}},
         {3, {{0, -1}, {0, 0}, {-1, 1}}}}},
    {2, {{3, {{1, 0}, {0, 0}, {0, 1}}},
         {3, {{0, 1}, {0, 0}, {-1, 1}}}}},
    {3, {{4, {{-1, 0}, {0, 0}, {0, -1}, {1, -1}}},
         {4, {{0, -1}, {0, 0}, {1, -1}, {1, 0}}},
         {4, {{-1, 1}, {0, 0}, {-1, 0}, {0, -1}}}}},
    {6, {{4, {{1, 0}, {0, 0}, {-1, 0}, {-1, 1}}},
         {4, {{0, 1}, {0, 0}, {0, -1}, {-1, 0}}},
         {4, {{-1, 1}, {0, 0}, {1, -1}, {0, -1}}},
         {4, {{-1, 0}, {0, 0}, {1, 0}, {1, -1}}},
         {4, {{0, -1}, {0, 0}, {0, 1}, {1, 0}}},
         {4, {{1, -1}, {0, 0}, {-1, 1}, {0, 1}}}}},
    {6, {{4, {{-1, 1}, {0, 0}, {1, -1}, {1, 0}}},
         {4, {{-1, 0}, {0, 0}, {1, 0}, {0, 1}}},
         {4, {{0, -1}, {0, 0}, {0, 1}, {-1, 1}}},
         {4, {{1, -1}, {0, 0}, {-1, 1}, {-1, 0}}},
         {4, {{1, 0}, {0, 0}, {-1, 0}, {0, -1}}},
         {4, {{0, 1}, {0, 0}, {0, -1}, {1, -1}}}}},
};

// Rows an offset column is shifted against its axial one: floor(col / 2), also
// left of the board, where `/ 2` would round towards zero.
int columnShift(int col) { return col >> 1; }

}  // namespace

int rotationCount(int type) { return CYCLES[type].count; }
const Shape& shapeOf(int type, int rot) { return CYCLES[type].shapes[rot]; }

Piece Piece::spawn(int type) {
  Piece p;
  p.type = type;
  p.anchorCol = COLS / 2;
  p.pushBelowCeiling();
  p.resetAnchorY();
  return p;
}

Blocks Piece::blocksAt(int col, int row) const {
  const Shape& shape = shapeOf(type, rot);
  const int anchorR = row - columnShift(col);
  Blocks out;
  out.count = shape.count;
  for (int i = 0; i < shape.count; i++) {
    const int c = col + shape.cells[i].q;
    out[i] = {int8_t(c), int8_t(anchorR + shape.cells[i].r + columnShift(c))};
  }
  return out;
}

void Piece::pushBelowCeiling() {
  int top = 0;
  for (const Cell& b : blocks()) {
    if (b.row < top) top = b.row;
  }
  anchorRow -= top;
}

}  // namespace hex
