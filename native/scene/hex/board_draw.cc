// One board: well, tiles, trays, and what moves over them.
#include <algorithm>
#include <cmath>

#include "hex/scene_state.h"

namespace hex {

namespace {

const double SQRT3 = std::sqrt(3.0);
constexpr double PI = 3.14159265358979323846;

const Sprite& tileSprite(const AtlasRung& rung, theme::Tier tier, int cell) { return rung.tiles[int(tier)][cell]; }

// Centred on the middle of the piece's outermost tile centres.
void drawMini(Canvas& c, const PreviewPiece& at, int type, theme::Tier tier, float alpha, bool moving) {
  const PieceShape shape = pieceShape(type, 0);
  const auto [left, right] = std::minmax_element(shape.x, shape.x + shape.count);
  const auto [top, bottom] = std::minmax_element(shape.y, shape.y + shape.count);
  const double r = at.size / 2;
  const double height = SQRT3 * r * (1 - theme::BLOCK_GAP * 2);
  const Canvas::Tile tile = moving ? c.exact(height) : c.tile(height);
  const Sprite& sprite = tileSprite(tile.rung, tier, type);
  for (int i = 0; i < shape.count; i++) {
    const Point p = {at.x + (shape.x[i] - (*left + *right) / 2) * r, at.y + (shape.y[i] - (*top + *bottom) / 2) * r};
    if (moving) c.moving(sprite, p, tile.scale, tile.scale, 0, Color::opacity(alpha));
    else c.image(sprite, p, tile.scale, Color::opacity(alpha));
  }
}

void drawHold(Canvas& c, const BoardRects& b, const SeatPicture& p, double shift) {
  if (!p.hold) return;
  PreviewPiece at = b.hold;
  at.y -= shift;
  drawMini(c, at, p.hold, p.tier(), 1, false);
}

// Follow the slots themselves so horizontal trays scroll left and vertical ones up.
void drawNext(Canvas& c, const BoardRects& b, const SeatPicture& p, double remaining) {
  constexpr float alpha[] = {1, .76f, .55f};
  const double back = remaining * remaining;
  for (int j = 0; j < 2; j++) {
    if (!p.next[j]) continue;
    const PreviewPiece& to = b.next[j];
    const PreviewPiece& from = b.next[j + 1];
    const PreviewPiece at = {to.x + (from.x - to.x) * back, to.y + (from.y - to.y) * back,
                             to.size + (from.size - to.size) * back};
    drawMini(c, at, p.next[j], p.tier(), alpha[j] + (alpha[j + 1] - alpha[j]) * back, remaining > 0);
  }

  // Let the last slot open up before the newcomer pops slightly past full size.
  if (!p.next[2] || remaining >= .55) return;
  const double t = remaining / .55;
  PreviewPiece tail = b.next[2];
  tail.size *= 1 + t * t * (1.3 - 2.3 * t);
  drawMini(c, tail, p.next[2], p.tier(), alpha[2], remaining > 0);
}

// A removed tile waits for the sweep, then flashes away in the first half of the
// clear; the tiles above it fall in the second. Lines are zigzags, so how far is
// up to each column.
struct Removal { bool gone; int below; };
Removal removalAt(const SeatPicture& p, int col, int row) {
  Removal r = {false, 0};
  for (const Spot& s : p.clearing) {
    if (s.col != col) continue;
    if (s.row == row) r.gone = true;
    if (s.row > row) r.below++;
  }
  return r;
}

void drawClear(Canvas& c, const Layout& l, const BoardRects& b, const SeatPicture& p) {
  const double fall = std::clamp((p.clearProgress - .5) / .4, 0., 1.), travel = fall * fall * (3 - 2 * fall);
  const Canvas::Tile tile = c.tile(l.tileH), flash = c.exact(l.tileH);
  for (int row = 0; row < VISIBLE_ROWS; row++) {
    for (int col = 0; col < COLS; col++) {
      if (!p.grid[row][col]) continue;
      const Removal r = removalAt(p, col, row);
      if (!r.gone && !r.below) continue;
      Point at = cellCenter(l, b, col, row);
      const double delay = col * .2 / (COLS - 1);
      if (!r.gone || p.clearProgress < delay) {
        at.y += travel * r.below * l.hexH;
        c.image(tileSprite(tile.rung, p.tier(), p.grid[row][col]), at, tile.scale);
        continue;
      }
      const double phase = (p.clearProgress - delay) / .3, scale = (1 - phase * phase) * flash.scale;
      if (phase < 1) c.moving(flash.rung.hex, at, scale, scale, 0, theme::color(theme::TEXT_PRIMARY));
    }
  }
}

}  // namespace

// ---- canvas ------------------------------------------------------------------

static int rungFor(const AtlasPage& page, double h) {
  int i = 0;
  while (i < page.rungCount - 1 && page.rungs[i].tile < h - .01) i++;
  return i;
}

Canvas::Tile Canvas::exact(double height) const {
  const double h = height * k;
  const AtlasRung& rung = page.rungs[rungFor(page, h)];
  return {rung, float(h / rung.tile)};
}

Canvas::Tile Canvas::tile(double height) const {
  const double h = height * k;
  const int i = rungFor(page, h);
  const AtlasRung& rung = page.rungs[i];
  // Neighbouring board sizes can share a sharp sprite. Only use the smaller
  // rung at its native size, never scale it up to reach the next one.
  if (i && h - page.rungs[i - 1].tile < std::min(.75, rung.tile - h)) return {page.rungs[i - 1], 1};
  return {rung, std::abs(rung.tile - h) < .75 ? 1 : float(h / rung.tile)};
}

void Canvas::rect(const Rect& r, Color c) {
  const float x = float(r.x * k), y = float(r.y * k), w = float(r.w * k), h = float(r.h * k), radius = float(r.r * k);
  if (radius <= 0) {
    const float u = page.white.x + page.white.w * .5f, v = page.white.y + page.white.h * .5f;
    q.rect(x, y, x + w, y + h, u, v, u, v, c);
    return;
  }
  int i = 0;
  while (i < page.rungCount - 1 && page.rungs[i].discRadius < radius) i++;
  q.rounded(x, y, w, h, radius, page.rungs[i].disc, page.rungs[i].discRadius, c);
}

uint32_t mix(uint32_t a, uint32_t b, double t) {
  uint32_t out = 0;
  for (const int shift : {16, 8, 0}) {
    const double from = a >> shift & 0xFF, to = b >> shift & 0xFF;
    out |= uint32_t(from + (to - from) * t + .5) << shift;
  }
  return out;
}

// ---- the board at rest -------------------------------------------------------

void drawSettled(Canvas& c, const Layout& l, const BoardRects& b, const SeatPicture& p, uint32_t playerColor,
                 bool clears, bool rises, bool holdMoves, bool queueMoves) {
  const bool neon = p.tier() == theme::Tier::Neon;
  const Canvas::Tile tile = c.tile(l.tileH);
  const Color grid = theme::color(neon ? theme::BG_NEON_GRID : theme::BG_CARD);
  c.rect(b.plate, theme::color(neon ? theme::BG_NEON_BOARD : theme::BG_BOARD));
  for (int row = 0; row < VISIBLE_ROWS; row++)
    for (int col = 0; col < COLS; col++)
      c.image(neon ? tile.rung.neonSocket : tile.rung.socket, cellCenter(l, b, col, row), tile.scale, grid);
  for (int row = 0; row < VISIBLE_ROWS && !rises; row++) {
    for (int col = 0; col < COLS; col++) {
      if (!p.grid[row][col]) continue;
      if (clears) {
        const Removal r = removalAt(p, col, row);
        if (r.gone || r.below) continue;
      }
      c.image(tileSprite(tile.rung, p.tier(), p.grid[row][col]), cellCenter(l, b, col, row), tile.scale);
    }
  }
  const Color tray = theme::color(mix(theme::BG_CARD, playerColor, .043));
  c.rect(b.holdTray, tray);
  c.rect(b.nextTray, tray);
  if (!p.alive) return;   // the trays stay, empty
  if (!holdMoves) drawHold(c, b, p, 0);
  if (!queueMoves) drawNext(c, b, p, 0);
}

// ---- what is over it ---------------------------------------------------------

void drawOverBoard(Canvas& c, const Layout& l, const BoardRects& b, const SeatPicture& p, const BoardMotion& m,
                   double fxMs, bool reducedMotion) {
  if (p.clearing.count && !reducedMotion) drawClear(c, l, b, p);
  const Canvas::Tile tile = c.tile(l.tileH);
  if (m.riseRows > 0) {
    const double dy = l.hexH * m.riseRows, bottom = b.plate.y + b.plate.h;
    for (int row = 0; row < VISIBLE_ROWS; row++) {
      for (int col = 0; col < COLS; col++) {
        const Point at = cellCenter(l, b, col, row);
        if (!p.grid[row][col] || at.y + dy - l.tileH / 2 >= bottom) continue;
        c.q.clipBottom(tileSprite(tile.rung, p.tier(), p.grid[row][col]), float(at.x * c.k), float((at.y + dy) * c.k),
                       tile.scale, float(bottom * c.k));
      }
    }
  }
  if (!p.alive) return;

  for (const Spot& s : p.ghost)
    c.image(tile.rung.ghost, cellCenter(l, b, s.col, s.row), tile.scale, theme::color(theme::TILE_COLORS[p.pieceType]));
  for (const Spot& s : p.preview)
    c.image(tile.rung.preview, cellCenter(l, b, s.col, s.row), tile.scale, theme::color(theme::TEXT_PRIMARY));

  // Gravity moves the gaps above a clear, so those wait until it is over.
  int floor = -1;
  for (const Spot& s : p.clearing) floor = std::max<int>(floor, s.row);
  const Color pulse = theme::color(theme::NEAR_CLEAR, float(.6 + .2 * std::sin(PI * 2 * fxMs / 600)));
  for (const Spot& s : p.nearClear)
    if (s.row > floor) c.image(tile.rung.nearClear, cellCenter(l, b, s.col, s.row), tile.scale, pulse);

  for (const Spot& s : p.piece)
    c.image(tileSprite(tile.rung, p.tier(), p.pieceType), cellCenter(l, b, s.col, s.row), tile.scale);

  if (m.holdShift > 0) drawHold(c, b, p, m.holdShift);
  if (m.queueRemaining > 0) drawNext(c, b, p, m.queueRemaining);
}

// Neighbours get the very same lattice lines, so no pixel is dimmed twice or left out.
void drawDim(Canvas& c, const Layout& l, const BoardRects& b, double opacity) {
  const auto x = [&](int col, bool inner) { return float((b.well.x + l.colW * col + (inner ? l.hexSize / 2 : 0)) * c.k); };
  const auto y = [&](int halfRow) { return float((b.well.y + l.hexH / 2 * halfRow) * c.k); };
  const Color dim = theme::color(theme::BG_PRIMARY, float(opacity));
  for (int row = 0; row < VISIBLE_ROWS; row++) {
    for (int col = 0; col < COLS; col++) {
      const int top = row * 2 + (col & 1);
      c.q.hexFill(c.page.white, x(col, false), x(col, true), x(col + 1, false), x(col + 1, true), y(top), y(top + 1), y(top + 2), dim);
    }
  }
}

// White with a hairline on its edge, half of it outside.
void drawQrCard(Canvas& c, const BoardRects& b) {
  constexpr double OPACITY = .15;
  const auto grown = [&](double by) {
    const Rect& r = b.qrCard;
    return Rect{r.x - by, r.y - by, r.w + 2 * by, r.h + 2 * by, r.r + by};
  };
  c.rect(grown(.5), theme::color(theme::ACCENT_SECONDARY, OPACITY));
  c.rect(b.qrCard, theme::color(mix(theme::TEXT_WHITE, theme::ACCENT_SECONDARY, OPACITY)));
  c.rect(grown(-.5), theme::color(theme::TEXT_WHITE));
}

}  // namespace hex
