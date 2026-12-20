#include "hex/layout.h"

#include <algorithm>
#include <cmath>

#include "hex/constants.h"
#include "hex/theme.h"

namespace hex {

namespace {

const double SQRT3 = std::sqrt(3.0);

// Dimensions in tile diameters. Count the last half row of the staggered grid.
constexpr double PAD = .25;
constexpr double WELL_W = (1.5 * COLS + .5) / 2;
const double WELL_H = SQRT3 * (VISIBLE_ROWS + .5) / 2;
constexpr double SIDE_TRAY = 2.83, SIDE_GAP = .21;
constexpr double STACK_OFFSET = .235, STACK_PITCH = .575;
constexpr double MARGIN = .025;

bool sideTrays(Mode mode) { return mode == Mode::Side || mode == Mode::Split; }

double nameOffset(Mode mode) {
  return mode == Mode::Split ? .98 : mode == Mode::Side ? .78 : mode == Mode::Compact ? 5.8 : 3.03;
}

double nameSize(Mode mode) { return mode == Mode::Compact ? 1.46 : mode == Mode::Split ? 1.24 : 1.02; }

double groupWidth(Mode mode) { return WELL_W + 2 * PAD + (sideTrays(mode) ? 2 * (SIDE_TRAY + SIDE_GAP) : 0); }
double headerHeight(Mode mode) { return nameOffset(mode) + .405 * nameSize(mode); }
double groupHeight(Mode mode) { return headerHeight(mode) + WELL_H + 2 * PAD; }
double rowGap(Mode mode) { return sideTrays(mode) ? .8 : .85; }

// Put a partial row first, leaving the corners free (e.g. three above four).
int firstRowSize(int count, int cols) { return (count - 1) % cols + 1; }

// On a narrow display an even party can wrap to an odd first row. Only
// then does the centred clock need space above a name.
double clockSpace(int count, int cols) { return count % 2 == 0 && firstRowSize(count, cols) % 2 == 1 ? 1.6 : 0; }

// Under a side tray the stack is already inside the group. With trays on
// top it hugs the plate's rim and uses the gap to the previous player.
double stackReach(Mode mode, int count) {
  return count == 1 || sideTrays(mode) ? 0 : STACK_OFFSET + STACK_PITCH / 2 + .05;
}

// Picks the grid and mode with the largest tiles.
void chooseGrid(Layout& l, double w, double h, double safeWidth, int count) {
  const auto fit = [&](int cols, Mode mode, double threshold = 1) {
    const int rows = (count + cols - 1) / cols;
    const double width = cols * groupWidth(mode) + (cols - 1) * (sideTrays(mode) ? .78 : .70);
    const double height = rows * groupHeight(mode) + (rows - 1) * rowGap(mode) + clockSpace(count, cols);
    const double d = std::min({w / width, safeWidth / (width + 2 * stackReach(mode, count)), h / height});
    if (d > l.d * threshold) {
      l.cols = cols; l.rows = rows; l.mode = mode; l.d = d;
    }
  };
  if (count <= 2) fit(count, Mode::Side);
  for (int rows = 1; rows <= std::min(count, 4); rows++) {
    const int cols = (count + rows - 1) / rows;
    if (cols >= 5) fit(cols, Mode::Compact);
    if (cols <= 5) fit(cols, Mode::Top);
  }
  // Prefer wide headers while the tiles stay within 10% of a single row's.
  if (count >= 7) fit(4, Mode::Split, l.mode == Mode::Compact ? .9 : 1);
}

// Text whose capitals are centred on the line y.
Text centred(double x, double y, double px, double maxWidth = 0, Align align = Align::Center) {
  return {x, y + px * .335, px, maxWidth, align};
}

BoardRects board(const Layout& l, double midX, double top) {
  const bool compact = l.mode == Mode::Compact, split = l.mode == Mode::Split;
  const bool side = sideTrays(l.mode);
  const double d = l.d, width = (WELL_W + 2 * PAD) * d, height = (WELL_H + 2 * PAD) * d;
  const double left = midX - width / 2, bottom = top + height;
  BoardRects b;
  b.well = {left + l.pad, top + l.pad, WELL_W * d, WELL_H * d};
  b.plate = {left, top, width, height, d * .58};
  b.headerX = midX;
  b.headerY = top - d * nameOffset(l.mode);
  b.headerWidth = split ? groupWidth(l.mode) * d : width;

  const double gap = d * (side ? SIDE_GAP : .24), trayRadius = d * (compact ? .5 : .4);
  const double holdWidth = d * (side ? SIDE_TRAY : 2.15), nextWidth = side ? holdWidth : width - holdWidth - gap;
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

  b.stack.x = left - d * (side ? .9 : STACK_OFFSET);
  b.stack.bottom = bottom - l.hexH * .25;
  // In side layouts the Hold tray shares this column.
  b.stack.height = b.stack.bottom - top - (side ? 3.25 * d : 0);
  b.stack.pitch = side ? l.hexH : STACK_PITCH * d;

  const double midY = top + height / 2;
  b.ko = {midX, midY, d * 1.65, 0, Align::Center, Baseline::Middle};
  b.disconnected = {midX, midY, d * .85, b.well.w * .9, Align::Center, Baseline::Middle};

  // Card and label are centred as one group. Its height counts a label size
  // the label is not drawn at, as on the web.
  const double groupPx = std::max(10., l.cellSize * .9), labelGap = groupPx * 1.2;
  const double code = std::min(b.well.w, b.well.h) * .5, margin = code * .06;
  const double card = code + margin * 2, cardX = midX - card / 2;
  const double cardY = midY - (card + labelGap + groupPx) / 2;
  b.qrCard = {cardX, cardY, card, card, code * .08};
  b.qrCode = {cardX + margin, cardY + margin, code, code};
  b.qrLabel = {midX, cardY + card + labelGap, d * .85, b.well.w * .9, Align::Center, Baseline::Top};
  return b;
}

// The clock's footprint stays fixed through countdown and changes of digits.
// Use any spare height before taking space from the adjacent headers.
void placeTimer(Layout& l, const Rect& area, double spaceAbove, int firstRow, bool corner) {
  // When several rows fill the height the whole clock, including its
  // background, must still clear the Hold and Next trays underneath.
  constexpr double PLATE_HEIGHT = 1.18;
  const double room = l.boards[0].holdTray.y - area.y - .12 * l.d;
  const double px = std::min({area.h * .036, l.d * (l.rows > 1 ? 1.07 : .95), room / PLATE_HEIGHT});
  const double halfW = px * 1.82, halfH = px * PLATE_HEIGHT / 2;
  const double x = area.x + (corner ? halfW : area.w / 2);
  const bool above = spaceAbove >= 1.35 * px;
  const double y = std::max(area.y + halfH, above ? area.y + spaceAbove - 1.25 * px : l.boards[0].headerY);
  l.timer = centred(x, y, px, 3.06 * px);
  l.timerPlate = {x - halfW, y - halfH, 2 * halfW, 2 * halfH, .52 * px};
  if (above) return;

  const double clearance = halfW + .35 * px;
  for (int i = 0; i < firstRow; i++) {
    BoardRects& b = l.boards[i];
    double left = b.headerX - b.headerWidth / 2, right = b.headerX + b.headerWidth / 2;
    if (b.headerX < x) right = std::min(right, x - clearance);
    else left = std::max(left, x + clearance);
    // Keep a two-line header centred on its well if there's room for it.
    const double centredWidth = 2 * std::min(b.headerX - left, right - b.headerX);
    if (l.mode == Mode::Compact && centredWidth >= 3.25 * l.d) {
      b.headerWidth = centredWidth;
    } else {
      b.headerX = (left + right) / 2;
      b.headerWidth = right - left;
    }
  }
}

}  // namespace

Layout computeLayout(const Surface& s, int playerCount) {
  const double w = s.widthPx / s.scale, h = s.heightPx / s.scale;
  const double left = std::max(w * MARGIN, s.safeL / s.scale), right = std::max(w * MARGIN, s.safeR / s.scale);
  const double top = std::max(h * MARGIN, s.safeT / s.scale), bottom = std::max(h * MARGIN, s.safeB / s.scale);
  const Rect area = {left, top, std::max(1., w - left - right), std::max(1., h - top - bottom)};
  // The outside stack can use the screen margin, but never TV overscan.
  // Leave the same room on both ends even when the stack is empty.
  const double spare = std::min(left - s.safeL / s.scale, right - s.safeR / s.scale);
  const double safeWidth = area.w + 2 * spare;
  Layout l{};
  chooseGrid(l, area.w, area.h, safeWidth, playerCount);

  // Match computeHexSize(cellSize) in server/constants.js, including rounding.
  l.cellSize = WELL_W * l.d / COLS;
  l.hexSize = COLS * l.cellSize / (1.5 * COLS + .5);
  l.hexH = SQRT3 * l.hexSize;
  l.colW = 1.5 * l.hexSize;
  l.pad = PAD * l.d;
  l.tileR = l.hexSize - l.cellSize * theme::BLOCK_GAP * 2 / SQRT3;
  l.tileH = SQRT3 * l.tileR;
  l.popupPx = l.cellSize * .73;

  const double available = std::min(area.w, safeWidth - 2 * stackReach(l.mode, playerCount) * l.d);
  const double groupW = groupWidth(l.mode) * l.d, groupH = groupHeight(l.mode) * l.d;
  // On wide screens stop spreading players once their trays are well separated.
  const double stepX = l.cols == 1 ? 0 : std::min({(available - groupW) / (l.cols - 1), w / l.cols, groupW + 1.62 * l.d});
  const double stepY = groupH + rowGap(l.mode) * l.d;
  const double above = std::max(clockSpace(playerCount, l.cols) * l.d, (area.h - groupH - (l.rows - 1) * stepY) / 2);
  const double plateTop = top + above + headerHeight(l.mode) * l.d;
  const int firstRow = firstRowSize(playerCount, l.cols);
  int seat = 0;
  for (int row = 0; row < l.rows; row++) {
    const int n = row == 0 ? firstRow : l.cols;
    for (int col = 0; col < n; col++) {
      const double mid = left + area.w / 2 + (col - (n - 1) * .5) * stepX;
      l.boards[seat++] = board(l, mid, plateTop + row * stepY);
    }
  }
  placeTimer(l, area, above, firstRow, playerCount % 2 == 1);
  return l;
}

Point cellCenter(const Layout& l, const BoardRects& b, int col, int row) {
  return {b.well.x + l.colW * col + l.hexSize, b.well.y + l.hexH * (row + .5 * (col & 1)) + l.hexH / 2};
}

Header fitHeader(const Layout& l, const BoardRects& b, double nameWidth, double statsWidth) {
  const bool compact = l.mode == Mode::Compact, split = l.mode == Mode::Split;
  const double d = l.d, width = b.headerWidth;
  const double namePx = d * nameSize(l.mode);
  const double statsPx = d * (compact ? .84 : split ? .76 : .52);
  const double statsFit = std::min(statsWidth, width * (compact ? 1 : .47));
  const double nameFit = compact ? width : width - statsFit - d * .25;
  // With side trays in two rows, keep short names close to their own stats.
  const double inset = split ? std::max(0., (width - nameWidth - statsFit - 1.2 * d) / 2) : 0;
  return {
      centred(compact ? b.headerX : b.headerX - width / 2 + inset, b.headerY,
              namePx * std::min(1., nameFit / std::max(1., nameWidth)), 0, compact ? Align::Center : Align::Left),
      centred(compact ? b.headerX : b.headerX + width / 2 - inset, b.headerY + d * (compact ? 1.73 : .08),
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
