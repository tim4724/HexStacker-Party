#include "hex/sim_view.h"

#include <algorithm>
#include <cmath>

#include "hex/game.h"

namespace hex {

namespace {

template <int N, int M>
void showVisible(const List<Cell, N>& cells, List<Spot, M>& out) {
  out.clear();
  for (const Cell& c : cells) {
    if (c.row >= BUFFER_ROWS) out.push({c.col, int8_t(c.row - BUFFER_ROWS)});
  }
}

// Never 0, which stands for no piece.
uint32_t keyOf(const Piece& p) {
  return uint32_t(p.type) << 24 | uint32_t(p.rot) << 16 | uint32_t(p.anchorCol) << 8 | uint8_t(p.anchorRow);
}

}  // namespace

double matchTime(const Game& game) { return game.elapsed; }

void readSeat(const Game& game, int seat, SeatPicture& out) {
  const Board& b = game.seats[seat].board;
  out.alive = b.alive;
  out.level = b.level();
  out.lines = b.lines;
  const bool gridMoved = out.gridVersion != b.gridVersion;
  out.gridVersion = b.gridVersion;
  if (gridMoved) std::copy(&b.grid[BUFFER_ROWS][0], &b.grid[0][0] + TOTAL_ROWS * COLS, &out.grid[0][0]);

  // During a clear the gaps of the stack before it stay: they are right below the
  // clear, and the ones above are not drawn.
  showVisible(b.clearingCells, out.clearing);
  if (gridMoved && b.clearingCells.count == 0) showVisible(findNearClears(b.grid), out.nearClear);
  out.clearProgress = (LINE_CLEAR_DELAY_MS - b.clearingTimer) / LINE_CLEAR_DELAY_MS;

  const bool falling = b.piece.type && b.alive;
  const uint32_t key = falling ? keyOf(b.piece) : 0;
  if (key != out.pieceKey || gridMoved) {
    out.pieceKey = key;
    out.pieceType = falling ? b.piece.type : 0;
    out.piece.clear();
    out.ghost.clear();
    out.preview.clear();
    if (falling) {
      Piece ghost = b.piece;
      dropToFloor(b.grid, ghost);
      const Blocks landing = ghost.blocks();
      showVisible(b.piece.blocks(), out.piece);
      showVisible(landing, out.ghost);
      showVisible(findClears(b.grid, &landing).cells, out.preview);
    }
  }

  out.hold = b.hold;
  for (int i = 0; i < 3; i++) out.next[i] = i < b.next.count ? b.next[i] : 0;
  out.ready = 0;
  for (const GarbageBatch& g : b.pending) out.ready += g.lines;
  out.incoming.clear();
  for (const GarbageBatch& g : game.seats[seat].queue) out.incoming.push({g.lines, g.sender, g.msLeft});
}

bool readEvent(const SceneInput& in, size_t index, Happening& out) {
  const SimEvent& e = in.events[index];
  switch (e.type) {
    case SimEvent::PIECE_LOCK: out.type = Happening::LOCK; break;
    case SimEvent::LINE_CLEAR: out.type = Happening::CLEAR; break;
    case SimEvent::GARBAGE_CANCELLED: out.type = Happening::DEFENCE; break;
    default: return false;
  }
  out.lines = e.lines;
  out.pieceType = e.pieceType;
  out.cells.clear();
  for (const Cell& c : e.cells) out.cells.push({c.col, c.row});
  for (out.seat = 0; out.seat < in.seatCount; out.seat++) {
    if (in.seats[out.seat].id == e.playerId) return true;
  }
  return false;
}

int rotationsOf(int type) { return rotationCount(type); }

PieceShape pieceShape(int type, int rotation) {
  static const double SQRT3 = std::sqrt(3.0);
  const Shape& shape = shapeOf(type, rotation);
  PieceShape out = {shape.count, {}, {}};
  for (int i = 0; i < shape.count; i++) {
    out.x[i] = 1.5 * shape.cells[i].q;
    out.y[i] = SQRT3 * (shape.cells[i].r + shape.cells[i].q / 2.);
  }
  return out;
}

}  // namespace hex
