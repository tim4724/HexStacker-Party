// What files of the scene share: canvas, boards, effects. Like sim_view.h it stays
// clear of the simulation's headers.
#pragma once

#include <vector>

#include "hex/atlas_table.h"
#include "hex/layout.h"
#include "hex/quads.h"
#include "hex/randomizer.h"
#include "hex/sim_view.h"
#include "hex/text_slots.h"
#include "hex/theme.h"

namespace hex {

// ---- how it gets onto a batch (board_draw.cc) --------------------------------

// Sizes and places in layout units, `k` device pixels each.
struct Canvas {
  Quads& q;
  const AtlasPage& page;
  double k;

  struct Tile { const AtlasRung& rung; float scale; };
  Tile tile(double height) const;    // for sprites at rest: unscaled where the ladder allows
  Tile exact(double height) const;   // for sprites in motion

  void image(const Sprite& s, Point at, float scale, Color c = Color::opacity(1)) {
    q.image(s, float(at.x * k), float(at.y * k), scale, c);
  }
  void moving(const Sprite& s, Point at, double sx, double sy, double rot, Color c) {
    q.imageAt(s, float(at.x * k), float(at.y * k), float(sx), float(sy), float(rot), c);
  }
  void rect(const Rect& r, Color c);
};

// `b` over `a`, t opaque.
uint32_t mix(uint32_t a, uint32_t b, double t);

// The garbage column as it was last drawn. `rows` is empty when it was not.
struct StackView { int ready = 0; std::vector<int> batches; double rise = 0; StackRows rows; };

// What moves on one board, as offsets and progress.
struct BoardMotion { double riseRows = 0, holdShift = 0, queueRemaining = 0; };  // fraction of the tray animation left

void drawSettled(Canvas& c, const Layout& l, const BoardRects& b, const SeatPicture& p, uint32_t playerColor,
                 bool clears, bool rises, bool holdMoves, bool queueMoves);
void drawOverBoard(Canvas& c, const Layout& l, const BoardRects& b, const SeatPicture& p, const BoardMotion& m,
                   double fxMs, bool reducedMotion);
void drawDim(Canvas& c, const Layout& l, const BoardRects& b, double opacity);
void drawQrCard(Canvas& c, const BoardRects& b);

// garbage_stack.cc. `colors`: the player colour slot of each seat.
void drawStack(Canvas& c, const Layout& l, int seat, const SeatPicture& p, double rise, const int* colors,
               bool reducedMotion, StackView& view);

// ---- effects.cc --------------------------------------------------------------

struct Effects {
  Mulberry32 rng;

  void add(const Happening& h, const Layout& l, const SeatPicture& p, const StackView& stack, double now);
  void clear();
  // Both drop what is over.
  void draw(Canvas& c, const Layout& l, const SeatPicture* pictures, const bool* rising, double now);
  void drawPopups(Quads& q, const TextSlots& text, const Layout& l, double k, double now, float alpha);
  bool live() const { return landings.count || sparks.count || rings.count || popups.count; }

 private:
  struct Landing { int seat, type; List<Spot, 4> cells; uint32_t gridVersion; double start; };
  struct Spark { Point at; double vx, vy, rot, spin, radius, ms, start; uint32_t color; };
  struct Ring { double x, pitch; List<double, 8> ys; double start; };
  struct Popup { Point at; bool triple; double start; };
  List<Landing, 16> landings;
  List<Spark, 512> sparks;   // two per cell of a triple: nine boards' worth
  List<Ring, 16> rings;
  List<Popup, 16> popups;
};

// The winner's locked tiles fly off.
struct Burst {
  struct Tile { Spot cell; uint8_t type; };
  List<Tile, VISIBLE_ROWS * COLS> tiles;
  int seat = 0;
  theme::Tier tier = theme::Tier::Normal;
  double start = 0;

  void light(int seat, const SeatPicture& p, double now);
  void draw(Canvas& c, const Layout& l, double now);   // empties `tiles` when it is over
};

// ---- ambient.cc --------------------------------------------------------------

struct Ambient {
  static constexpr int PIECES = 15;
  struct Piece { PieceShape shape; int type; double x, y, radius, speed, opacity; };
  Piece pieces[PIECES];
  double width = 0, height = 0, last = 0;
  int nextColumn = 0;

  void draw(Canvas& c, Mulberry32& rng, double width, double height, double now);
 private:
  Piece make(Mulberry32& rng) const;
};

}  // namespace hex
