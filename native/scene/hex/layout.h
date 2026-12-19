// Where everything of the game screen sits: the port of boardLayout() and
// calculateLayout() (public/display/DisplayUI.js) and of the metrics of
// BoardRenderer, UIRenderer and GarbageStack.
//
// All results are in layout units: the surface inside its safe insets divided
// by `scale`, positions offset by the insets. The scene multiplies by `scale`
// and snaps to pixels.
//
// layout_check holds this to the web display's own numbers bit for bit, so the
// order of the operations in layout.cc matters.
#pragma once

#include <vector>

namespace hex {

// Device pixels; `scale` is device pixels per layout unit.
struct Surface { double widthPx, heightPx, scale, safeL, safeT, safeR, safeB; };

struct Point { double x, y; };
struct Rect { double x, y, w, h, r = 0; };   // r: corner radius

enum class Align { Left, Center, Right };
enum class Baseline { Alphabetic, Middle, Top };
// maxWidth: wider text is squeezed horizontally to it; 0 is no limit.
struct Text { double x, y, px, maxWidth = 0; Align align = Align::Center; Baseline baseline = Baseline::Alphabetic; };

// A preview piece: the centre of its visual bounds and its tile diameter.
struct PreviewPiece { double x, y, size; };

// The garbage column left of the plate, filled from `bottom` up.
struct Stack { double x, bottom, height, pitch; };

struct BoardRects {
  Rect plate, well;
  double headerY;                // the line the name is centred on
  Rect holdTray, nextTray;
  Text holdLabel, holdEmpty, nextLabel;
  PreviewPiece hold, next[3];
  Stack stack;
  Text ko, disconnected, qrLabel;
  Rect qrCard, qrCode;
};

// Side: trays beside the plate. Top: trays above it. Compact: the same, taller,
// with a two-line header. Split: 4x2 with side trays and a header across them.
enum class Mode { Side, Top, Compact, Split };

struct Layout {
  Mode mode;
  int cols, rows;
  double d;                      // tile diameter, the unit of every distance below
  double band, usable;           // the strip of the timer, and the height under it
  double above, below;           // what a board needs over and under its well, in d
  double boardOffset;            // boards move right by it, for the stack's strip
  double cellSize, hexSize, hexH, colW, pad;
  double tileR, tileH;           // a drawn tile: circumradius and height
  double headerWidth, popupPx;   // popupPx: DOUBLE and TRIPLE!, before their animation
  BoardRects boards[8];               // the first playerCount are set, in seat order
  Text timer;
};

Layout computeLayout(const Surface& surface, int playerCount);   // 1 to 8 players

// Centre of a cell of the well. Rows are visible rows.
Point cellCenter(const Layout& layout, const BoardRects& board, int col, int row);

// The header for a name and stats measured at their natural sizes. Widths of 0
// give those sizes. The fit keeps the aspect ratio and gives the name what the
// stats leave free.
struct Header { Text name, stats; };
Header fitHeader(const Layout& layout, const BoardRects& board, double nameWidth, double statsWidth);

// Centres of the garbage rows, oldest first: `ready` rows, then each incoming
// batch. `rise`: rows the stack still has to sink. A backlog that does not fit
// gets a smaller pitch. A rise asks for other rows every frame, so the scene keeps
// its vector.
struct StackRows { double pitch; std::vector<double> ys; };
void stackRows(const Stack& stack, int ready, const std::vector<int>& batches, double rise, StackRows& rows);
inline StackRows stackRows(const Stack& stack, int ready, const std::vector<int>& batches, double rise) {
  StackRows rows;
  stackRows(stack, ready, batches, rise, rows);
  return rows;
}

}  // namespace hex
