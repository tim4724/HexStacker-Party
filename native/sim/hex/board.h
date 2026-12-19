// One player's board: the falling piece, gravity and lock delay, line clears,
// and garbage rising from below.
#pragma once

#include <cstdint>
#include <optional>

#include "hex/constants.h"
#include "hex/garbage.h"
#include "hex/list.h"
#include "hex/piece.h"
#include "hex/randomizer.h"

namespace hex {

using Grid = uint8_t[TOTAL_ROWS][COLS];
using Cells = List<Cell, TOTAL_ROWS * COLS>;

// A line is a zigzag: all columns of one row ("down"), or the even columns of a
// row with the odd ones of the row above ("up").
struct Clears { int lines = 0; Cells cells; };

// The complete lines, bottom first; of two that share a cell only the first.
// With `ghost`, its blocks count as filled and only lines it completes are found:
// what dropping the piece there would clear.
// Cells are absolute rows. The top visible row's "up" line counts, as it does in a
// real clear; the web renderer's own scan misses it. Callers drop rows above BUFFER_ROWS.
Clears findClears(const Grid& grid, const Blocks* ghost = nullptr);

// The empty cells that are the only gap of a line.
Cells findNearClears(const Grid& grid);

bool fits(const Grid& grid, const Piece& piece, int col, int row);

// Straight down as far as it goes. anchorY stays.
void dropToFloor(const Grid& grid, Piece& piece);

// What locking a piece did. Cells are in visible rows, hidden ones left out.
struct Lock {
  int type = 0;
  Blocks blocks;
  int lines = 0;
  Cells clearCells;
};

struct Board {
  Grid grid = {};
  Piece piece;               // type 0 during a clear hold
  int hold = 0;              // piece type, 0 for none
  bool holdUsed = false;
  Randomizer randomizer;
  List<uint8_t, 5> next;     // 4 after a spawn, 3 after a first hold
  int lines = 0;
  int startLevel = 1;
  bool alive = true;

  std::optional<double> lockTimer;
  int lockResets = 0;
  double gravityCounter = 0;          // in 60 Hz frames
  bool rotatedSinceLastDrop = false;  // doubles the wait for the next row
  bool softDropping = false;
  int softDropSpeed = SOFT_DROP_MULTIPLIER;
  double softDropDeadlineMs = 0;

  Cells clearingCells;       // absolute rows; not empty during a clear hold
  double clearingTimer = 0;
  GarbageBatches pending;    // rises with the next lock or at the end of a clear hold

  uint32_t gridVersion = 0;  // moves whenever the grid does

  Board() = default;
  Board(uint32_t seed, int startLevel);

  int level() const { return lines / 10 + startLevel; }
  int stackHeight() const;

  // Takes the next piece. A piece that does not fit kills the board.
  void spawnPiece();

  // Advances a live board. True when a piece locked.
  bool tick(double deltaMs, Lock& lock);

  // The inputs, all for a live board.
  void move(int dir);
  void rotateCW();
  void holdPiece();
  void softDropStart(int speed);      // 0 keeps the current speed
  void softDropEnd();
  bool hardDrop(Lock& lock);          // false during a clear hold

  void applyGarbage(int lines, int gap);

 private:
  void fillNext();
  void enter(int type);
  bool dropOneRow();
  bool onSurface() const;
  void resetLockTimer();
  void lockPiece(Lock& lock);
  void finishClear();
  void nextTurn();
};

}  // namespace hex
