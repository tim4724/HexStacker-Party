#include "hex/layout.h"

#include <algorithm>
#include <cmath>

#include "hex/constants.h"
#include "hex/theme.h"

namespace hex {

namespace {

const double SQRT3 = std::sqrt(3.0);

// The atlas is baked with the same hexSize: computeHexSize() of server/constants.js.
struct Geometry {
  double hexSize, hexH, colW, boardWidth, boardHeight;
  explicit Geometry(double cellSize) {
    hexSize = COLS * cellSize / (1.5 * COLS + .5);
    hexH = SQRT3 * hexSize;
    colW = 1.5 * hexSize;
    boardWidth = colW * (COLS - 1) + 2 * hexSize;
    boardHeight = hexH * (VISIBLE_ROWS - 1) + hexH + hexH * .5;
  }
};

// Picks the grid and mode with the largest tiles.
void chooseGrid(Layout& l, double w, double h, int count) {
  l.band = std::min(92., std::max(54., h * .073));
  l.usable = std::max(1., h - l.band - 4);
  const Geometry unit(1);
  const double well = unit.boardHeight / (2 * unit.hexSize);
  l.d = 0;
  const auto fit = [&](int cols, Mode mode, double width, double above, double below, double threshold = 1) {
    const int rows = (count + cols - 1) / cols;
    const double height = above + well + below;
    const double d = std::min(w / cols / width, l.usable / rows / height);
    if (d > l.d * threshold) {
      l.cols = cols; l.rows = rows; l.mode = mode; l.d = d; l.above = above; l.below = below;
    }
  };
  // In side layouts the stack fits under Hold. With trays on top it needs its
  // own strip to the left of the plate.
  const double stackWidth = count > 1 ? .9 : 0;
  if (count <= 2) fit(count, Mode::Side, 14.3, 1.82, .63);
  for (int rows = 1; rows <= std::min(count, 4); rows++) {
    const int cols = (count + rows - 1) / rows;
    if (cols >= 5) fit(cols, Mode::Compact, 8 + stackWidth, 7.12, .75);
    if (cols <= 5) fit(cols, Mode::Top, count == 1 ? 8.35 : 8 + stackWidth, 3.98, count == 1 ? .63 : .8);
  }
  // Two rows of four with wide headers win while their tiles stay within 10 %
  // of a single row's.
  if (count >= 7) fit(4, Mode::Split, 14.5, 2.25, .75, l.mode == Mode::Compact ? .9 : 1);
  l.boardOffset = l.mode == Mode::Top || l.mode == Mode::Compact ? stackWidth * l.d / 2 : 0;
}

// Text whose capitals are centred on the line y.
Text centred(double x, double y, double px, double maxWidth = 0, Align align = Align::Center) {
  return {x, y + px * .335, px, maxWidth, align};
}

BoardRects board(const Layout& l, const Geometry& geo, double x, double y) {
  const bool compact = l.mode == Mode::Compact, split = l.mode == Mode::Split;
  const bool side = l.mode == Mode::Side || split;
  const double d = 2 * l.hexSize;   // l.d up to rounding; the web uses both
  const double width = geo.boardWidth + 2 * l.pad, height = geo.boardHeight + 2 * l.pad;
  const double left = x - l.pad, top = y - l.pad, bottom = y + geo.boardHeight + l.pad;
  BoardRects b;
  b.well = {x, y, geo.boardWidth, geo.boardHeight};
  b.plate = {left, top, width, height, d * .58};
  b.headerY = top - d * (split ? .98 : side ? .78 : compact ? 5.8 : 3.03);

  const double gap = d * (side ? .21 : .24), trayRadius = d * (compact ? .5 : .4);
  const double holdWidth = d * (side ? 2.83 : 2.15), nextWidth = side ? holdWidth : width - holdWidth - gap;
  const double holdHeight = d * (side ? 3.04 : compact ? 2.83 : 2.02), nextHeight = side ? d * 6.75 : holdHeight;
  const double trayY = side ? top : top - gap - holdHeight;
  b.holdTray = {left + (side ? -gap - holdWidth : 0), trayY, holdWidth, holdHeight, trayRadius};
  b.nextTray = {left + (side ? width + gap : holdWidth + gap), trayY, nextWidth, nextHeight, trayRadius};

  const double labelY = trayY + d * (side ? .625 : compact ? .71 : .47);
  const double labelPx = d * (split ? .68 : side ? .55 : compact ? .72 : .49);
  const double holdX = b.holdTray.x + holdWidth / 2, nextX = b.nextTray.x + nextWidth / 2;
  const double pieceY = trayY + d * (side || compact ? 1.92 : 1.30);
  const double size = d * (side ? .81 : compact ? .65 : .60);
  b.holdLabel = centred(holdX, labelY, labelPx, holdWidth * .88);
  b.nextLabel = centred(nextX, labelY, labelPx, nextWidth * .88);
  b.holdEmpty = centred(holdX, pieceY, d * (compact || split ? .53 : .42), holdWidth * .86);
  b.hold = {holdX, pieceY, size};
  const double shrink[] = {1.05, .86, .78};
  for (int j = 0; j < 3; j++) {
    const double dx = side ? 0 : (j - 1) * nextWidth / 3 + (2 - j) * size * .15;
    const double dy = side ? j * d * 1.85 : 0;
    b.next[j] = {nextX + dx, pieceY + dy, size * shrink[j]};
  }

  b.stack.x = left - d * (side ? .9 : .57);
  b.stack.bottom = bottom - l.hexH * .25;
  // In side layouts the Hold tray shares this column.
  b.stack.height = b.stack.bottom - top - (side ? 3.25 * d : 0);
  b.stack.pitch = l.hexH * (side ? 1 : .86);

  const double midX = x + geo.boardWidth / 2, midY = y + geo.boardHeight / 2;
  b.ko = {midX, midY, d * 1.65, 0, Align::Center, Baseline::Middle};
  b.disconnected = {midX, midY, d * .85, geo.boardWidth * .9, Align::Center, Baseline::Middle};

  // Card and label are centred as one group. Its height counts a label size
  // the label is not drawn at, as on the web.
  const double groupPx = std::max(10., l.cellSize * .9), labelGap = groupPx * 1.2;
  const double code = std::min(geo.boardWidth, geo.boardHeight) * .5, margin = code * .06;
  const double card = code + margin * 2, cardX = x + (geo.boardWidth - card) / 2;
  const double cardY = y + (geo.boardHeight - (card + labelGap + groupPx)) / 2;
  b.qrCard = {cardX, cardY, card, card, code * .08};
  b.qrCode = {cardX + margin, cardY + margin, code, code};
  b.qrLabel = {midX, cardY + card + labelGap, d * .85, geo.boardWidth * .9, Align::Center, Baseline::Top};
  return b;
}

}  // namespace

Layout computeLayout(const Surface& s, int playerCount) {
  const double w = (s.widthPx - s.safeL - s.safeR) / s.scale, h = (s.heightPx - s.safeT - s.safeB) / s.scale;
  const double x0 = s.safeL / s.scale, y0 = s.safeT / s.scale;
  Layout l;
  chooseGrid(l, w, h, playerCount);

  l.cellSize = l.d / (2 * Geometry(1).hexSize);
  const Geometry geo(l.cellSize);
  l.hexSize = geo.hexSize;
  l.hexH = geo.hexH;
  l.colW = geo.colW;
  l.pad = l.cellSize * .385;
  l.tileR = l.hexSize - l.cellSize * theme::BLOCK_GAP * 2 / SQRT3;
  l.tileH = SQRT3 * l.tileR;
  l.headerWidth = geo.boardWidth + 2 * l.pad + (l.mode == Mode::Split ? 2 * l.hexSize * 6.08 : 0);
  l.popupPx = l.cellSize * .73;

  const double areaW = w / l.cols, areaH = l.usable / l.rows;
  const double contentH = geo.boardHeight + (l.above + l.below) * l.d;
  for (int i = 0; i < playerCount; i++) {
    const int col = i % l.cols, row = i / l.cols;
    l.boards[i] = board(l, geo, x0 + ((col + .5) * areaW - geo.boardWidth / 2 + l.boardOffset),
                        y0 + (l.band + row * areaH + (areaH - contentH) / 2 + l.above * l.d));
  }
  l.timer = {x0 + w / 2, y0 + std::min(70., std::max(29., h * .055)), std::min(54., std::max(22., h * .044))};
  return l;
}

Point cellCenter(const Layout& l, const BoardRects& b, int col, int row) {
  return {b.well.x + l.colW * col + l.hexSize, b.well.y + l.hexH * (row + .5 * (col & 1)) + l.hexH / 2};
}

Header fitHeader(const Layout& l, const BoardRects& b, double nameWidth, double statsWidth) {
  const bool compact = l.mode == Mode::Compact, split = l.mode == Mode::Split;
  const double d = 2 * l.hexSize, width = l.headerWidth;
  const double namePx = d * (compact ? 1.46 : split ? 1.24 : 1.02);
  const double statsPx = d * (compact ? .84 : split ? .76 : .52);
  const double statsFit = std::min(statsWidth, width * (compact ? 1 : .47));
  const double nameFit = compact ? width : width - statsFit - d * .25;
  const double mid = b.plate.x + b.plate.w / 2;
  return {
      centred(compact ? mid : mid - width / 2, b.headerY,
              namePx * std::min(1., nameFit / std::max(1., nameWidth)), 0, compact ? Align::Center : Align::Left),
      centred(compact ? mid : mid + width / 2, b.headerY + d * (compact ? 1.73 : .08),
              statsPx * std::min(1., statsFit / std::max(1., statsWidth)), 0, compact ? Align::Center : Align::Right),
  };
}

void stackRows(const Stack& stack, int ready, const std::vector<int>& batches, double rise, StackRows& rows) {
  int count = ready;
  for (int lines : batches) count += lines;
  const int gaps = std::max(0, int(batches.size()) + (ready ? 1 : 0) - 1);
  rows.ys.clear();
  rows.pitch = std::min(stack.pitch, stack.height / (count + .17 * gaps + rise));
  double y = stack.bottom - rows.pitch * (.5 + rise);
  const auto add = [&](int lines) {
    for (int i = 0; i < lines; i++, y -= rows.pitch) rows.ys.push_back(y);
  };
  add(ready);
  for (size_t i = 0; i < batches.size(); i++) {
    if (ready || i > 0) y -= .17 * rows.pitch;
    add(batches[i]);
  }
}

}  // namespace hex
