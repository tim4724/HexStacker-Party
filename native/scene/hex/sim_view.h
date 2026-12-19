// The match as plain pictures, one per board: all the scene knows of it.
//
// layout.h has a hex::Board and a hex::Piece, and so has the simulation, so no file
// can include both. sim_view.cc is the one that includes the simulation's.
#pragma once

#include <cstdint>

#include "hex/constants.h"
#include "hex/list.h"
#include "hex/scene_input.h"
#include "hex/theme.h"

namespace hex {

struct Spot { int8_t col, row; };   // a cell of the well; row 0 is the top visible one
using Spots = List<Spot, VISIBLE_ROWS * COLS>;

struct Incoming { int lines, sender; double msLeft; };   // sender: seat index

struct SeatPicture {
  bool alive = true;
  int level = 1, lines = 0;
  uint32_t gridVersion = 0;
  uint8_t grid[VISIBLE_ROWS][COLS] = {};
  int pieceType = 0;             // 0: no piece
  uint32_t pieceKey = 0;         // type, rotation and place
  List<Spot, 4> piece, ghost;
  Spots preview;                 // what dropping the piece would clear
  Spots nearClear;               // the single gaps of a line, as of the last settled grid
  Spots clearing;                // cells on their way out
  double clearProgress = 0;      // 0 to 1
  int hold = 0, next[3] = {};    // 0: none
  int ready = 0;                 // garbage rows that rise with the next lock
  List<Incoming, 64> incoming;

  theme::Tier tier() const { return theme::styleTier(level); }
};

double matchTime(const Game& game);

// Updates `out`, which has to be the same seat's picture of the last call.
void readSeat(const Game& game, int seat, SeatPicture& out);

// An event the scene shows.
struct Happening { enum Type { LOCK, CLEAR, DEFENCE } type; int seat, lines, pieceType; Spots cells; };
bool readEvent(const SceneInput& in, size_t index, Happening& out);

// Tile centres of a piece around its anchor, in circumradii.
struct PieceShape { int count; double x[4], y[4]; };
int rotationsOf(int type);
PieceShape pieceShape(int type, int rotation);

}  // namespace hex
