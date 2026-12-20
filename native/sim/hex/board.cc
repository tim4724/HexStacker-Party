#include "hex/board.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace hex {

// ---- lines -------------------------------------------------------------------

namespace {

int lineRow(int row, bool up, int col) { return up && (col & 1) ? row - 1 : row; }

bool contains(const Blocks& blocks, int col, int row) {
  for (const Cell& b : blocks) {
    if (b.col == col && b.row == row) return true;
  }
  return false;
}

}  // namespace

Clears findClears(const Grid& grid, const Blocks* ghost) {
  Clears out;
  bool used[TOTAL_ROWS][COLS] = {};
  for (int row = TOTAL_ROWS - 1; row >= BUFFER_ROWS; row--) {
    for (const bool up : {false, true}) {
      bool complete = true, wanted = !ghost;
      for (int col = 0; col < COLS && complete; col++) {
        const int r = lineRow(row, up, col);
        const bool ghosted = ghost && contains(*ghost, col, r);
        if (ghosted) wanted = true;
        complete = (grid[r][col] != 0 || ghosted) && !used[r][col];
      }
      if (!complete || !wanted) continue;
      out.lines++;
      for (int col = 0; col < COLS; col++) {
        const int r = lineRow(row, up, col);
        used[r][col] = true;
        out.cells.push({int8_t(col), int8_t(r)});
      }
    }
  }
  return out;
}

Cells findNearClears(const Grid& grid) {
  Cells out;
  bool seen[TOTAL_ROWS][COLS] = {};
  for (int row = BUFFER_ROWS; row < TOTAL_ROWS; row++) {
    for (const bool up : {false, true}) {
      int gaps = 0;
      Cell gap = {0, 0};
      for (int col = 0; col < COLS; col++) {
        const int r = lineRow(row, up, col);
        if (grid[r][col] != 0) continue;
        gaps++;
        gap = {int8_t(col), int8_t(r)};
      }
      if (gaps != 1 || seen[gap.row][gap.col]) continue;
      seen[gap.row][gap.col] = true;
      out.push(gap);
    }
  }
  return out;
}

// ---- placement ---------------------------------------------------------------

bool fits(const Grid& grid, const Piece& piece, int col, int row) {
  for (const Cell& b : piece.blocksAt(col, row)) {
    if (b.col < 0 || b.col >= COLS || b.row < 0 || b.row >= TOTAL_ROWS) return false;
    if (grid[b.row][b.col] != 0) return false;
  }
  return true;
}

void dropToFloor(const Grid& grid, Piece& piece) {
  while (fits(grid, piece, piece.anchorCol, piece.anchorRow + 1)) piece.anchorRow++;
}

Board::Board(uint32_t seed, int level) : startLevel(level) {
  randomizer.rng.state = seed;
  fillNext();
}

int Board::stackHeight() const {
  for (int row = 0; row < TOTAL_ROWS; row++) {
    for (int col = 0; col < COLS; col++) {
      if (grid[row][col] != 0) return TOTAL_ROWS - row;
    }
  }
  return 0;
}

// ---- spawn and hold ----------------------------------------------------------

void Board::fillNext() {
  while (next.count < 5) next.push(randomizer.next());
}

void Board::spawnPiece() {
  fillNext();
  enter(next.shift());
  holdUsed = false;
}

void Board::holdPiece() {
  if (!piece.type || holdUsed) return;
  const int held = hold;
  hold = piece.type;
  if (!held) fillNext();
  enter(held ? held : next.shift());
  holdUsed = true;
}

// A new piece at the top, straight down to the last hidden row if nothing is in
// the way.
void Board::enter(int type) {
  piece = Piece::spawn(type);
  lockTimer.reset();
  lockResets = 0;
  rotatedSinceLastDrop = false;
  if (!fits(grid, piece, piece.anchorCol, piece.anchorRow)) {
    alive = false;
    return;
  }
  while (piece.anchorRow < BUFFER_ROWS - 1 && dropOneRow()) {}
  gravityCounter = 0;
}

// ---- gravity and lock delay --------------------------------------------------

bool Board::dropOneRow() {
  if (!fits(grid, piece, piece.anchorCol, piece.anchorRow + 1)) return false;
  piece.anchorRow++;
  piece.anchorY += 2;
  return true;
}

bool Board::onSurface() const { return !fits(grid, piece, piece.anchorCol, piece.anchorRow + 1); }

// After a move or rotation: on a surface the lock delay starts over, a limited
// number of times per piece.
void Board::resetLockTimer() {
  if (!onSurface()) {
    lockTimer.reset();
  } else if (lockResets < MAX_LOCK_RESETS) {
    lockTimer = LOCK_DELAY_MS;
    lockResets++;
  }
}

bool Board::tick(double deltaMs, Lock& lock) {
  if (softDropping) {
    softDropDeadlineMs -= deltaMs;
    if (softDropDeadlineMs <= 0) softDropEnd();
  }

  if (clearingCells.count > 0) {
    clearingTimer -= deltaMs;
    if (clearingTimer <= 0) finishClear();
    return false;
  }

  int framesPerRow = std::max(2, int(std::floor(50 / (1 + std::min(level(), MAX_SPEED_LEVEL) * 0.45) + 0.5)));
  if (softDropping) framesPerRow = std::max(1, framesPerRow / softDropSpeed);

  gravityCounter += deltaMs / LOGIC_TICK_MS;

  int drops = 0;
  int wait = rotatedSinceLastDrop ? framesPerRow * 2 : framesPerRow;
  while (gravityCounter >= wait && drops < MAX_DROPS_PER_TICK) {
    gravityCounter -= wait;
    rotatedSinceLastDrop = false;
    wait = framesPerRow;
    drops++;
    const bool dropped = dropOneRow();
    if (dropped && !onSurface()) {
      lockTimer.reset();
    } else if (!lockTimer) {
      lockTimer = LOCK_DELAY_MS;
    }
    if (!dropped) {
      gravityCounter = 0;
      break;
    }
  }
  if (drops >= MAX_DROPS_PER_TICK) gravityCounter = 0;

  if (!lockTimer) return false;
  *lockTimer -= deltaMs;
  if (*lockTimer > 0) return false;
  lockPiece(lock);
  return true;
}

// ---- inputs ------------------------------------------------------------------

// A flat-top hex has no neighbour straight left or right: up from the resting
// height, back down from above it, and the other diagonal where that is blocked.
void Board::move(int dir) {
  if (!piece.type) return;
  const int col = piece.anchorCol + dir;
  if (col < 0 || col >= COLS) return;

  const int y = 2 * piece.anchorRow + (piece.anchorCol & 1);
  const int step = y < piece.anchorY ? 1 : -1;
  for (const int newY : {y + step, y - step}) {
    const int row = (newY - (col & 1)) / 2;  // exact: newY is odd where col is
    if (!fits(grid, piece, col, row)) continue;
    piece.anchorCol = col;
    piece.anchorRow = row;
    resetLockTimer();
    return;
  }
}

void Board::rotateCW() {
  if (!piece.type) return;
  Piece turned = piece;
  turned.rot = (piece.rot + 1) % rotationCount(piece.type);
  turned.pushBelowCeiling();
  for (const Cell& kick : KICKS) {
    const int col = turned.anchorCol + kick.col, row = turned.anchorRow + kick.row;
    if (!fits(grid, turned, col, row)) continue;
    turned.anchorCol = col;
    turned.anchorRow = row;
    turned.resetAnchorY();
    piece = turned;
    rotatedSinceLastDrop = true;
    resetLockTimer();
    return;
  }
}

void Board::softDropStart(int speed) {
  if (!softDropping) gravityCounter = 0;
  softDropping = true;
  softDropDeadlineMs = SOFT_DROP_TIMEOUT_MS;
  if (speed > 0) softDropSpeed = speed;
}

void Board::softDropEnd() {
  softDropping = false;
  softDropSpeed = SOFT_DROP_MULTIPLIER;
  softDropDeadlineMs = 0;
}

bool Board::hardDrop(Lock& lock) {
  softDropEnd();
  if (!piece.type) return false;
  dropToFloor(grid, piece);
  lockPiece(lock);
  return true;
}

// ---- lock, clear, garbage ----------------------------------------------------

namespace {

template <int N>
void pushVisible(List<Cell, N>& out, const Cell& cell) {
  if (cell.row >= BUFFER_ROWS) out.push({cell.col, int8_t(cell.row - BUFFER_ROWS)});
}

}  // namespace

void Board::lockPiece(Lock& lock) {
  lock = Lock();
  lock.type = piece.type;
  for (const Cell& b : piece.blocks()) {
    grid[b.row][b.col] = uint8_t(piece.type);
    pushVisible(lock.blocks, b);
  }
  gridVersion++;

  const Clears clears = findClears(grid);
  if (clears.lines == 0) {
    nextTurn();
    return;
  }
  lock.lines = clears.lines;
  for (const Cell& c : clears.cells) pushVisible(lock.clearCells, c);
  lines += clears.lines;
  clearingCells = clears.cells;
  clearingTimer = LINE_CLEAR_DELAY_MS;
  piece = Piece();
}

// Each column closes its own gaps. Lines that complete as it comes down wait for
// the next lock.
void Board::finishClear() {
  bool cleared[TOTAL_ROWS][COLS] = {};
  for (const Cell& c : clearingCells) cleared[c.row][c.col] = true;
  for (int col = 0; col < COLS; col++) {
    int to = TOTAL_ROWS - 1;
    for (int row = TOTAL_ROWS - 1; row >= 0; row--) {
      if (!cleared[row][col]) grid[to--][col] = grid[row][col];
    }
    while (to >= 0) grid[to--][col] = 0;
  }
  gridVersion++;
  clearingCells.clear();
  nextTurn();
}

void Board::nextTurn() {
  for (const GarbageBatch& g : pending) applyGarbage(g.lines, g.gap);
  pending.clear();
  spawnPiece();
}

// The stack moves up, off the board if need be. The gap moves on a column when it
// would complete a line with what is above it.
void Board::applyGarbage(int count, int gap) {
  count = std::min(count, TOTAL_ROWS);
  const int top = TOTAL_ROWS - count;
  std::memmove(grid[0], grid[count], size_t(top) * COLS);
  std::memset(grid[top], 0, size_t(count) * COLS);
  const int before = findClears(grid).lines;
  for (int attempt = 0; attempt < COLS; attempt++) {
    std::memset(grid[top], GARBAGE_CELL, size_t(count) * COLS);
    for (int row = top; row < TOTAL_ROWS; row++) grid[row][(gap + attempt) % COLS] = 0;
    if (findClears(grid).lines <= before) break;
  }
  gridVersion++;
}

}  // namespace hex
