// The incoming garbage beside a board: one tile per row, oldest at the bottom.
#include <algorithm>
#include <cmath>

#include "hex/scene_state.h"

namespace hex {

namespace {

constexpr double PI = 3.14159265358979323846;

// Half the width of a flat-top hexagon with rounded corners, dy from its middle.
double halfWidth(double dy, double r, double corner) {
  static const double SQRT3 = std::sqrt(3.0);
  return std::fabs(dy) <= corner / 2 ? r - corner * 2 / SQRT3 + std::sqrt(corner * corner - dy * dy) : r - std::fabs(dy) / SQRT3;
}

// The launches are staggered, the last tile lands as the countdown starts.
void drawFlight(Canvas& c, const Sprite& sprite, float scale, const BoardRects& from, Point slot, double progress, int index, int count) {
  const double t = std::min(1., (progress - index * .1) / (1 - .1 * (count - 1)));
  if (t <= 0) return;
  const double x0 = from.well.x + from.well.w / 2, y0 = from.well.y + from.well.h;
  const double arc = std::min(100., from.well.h * .18), size = (.76 + .24 * t) * scale;
  c.moving(sprite, {x0 + (slot.x - x0) * t, y0 + (slot.y - y0) * t - 4 * arc * t * (1 - t)}, size, size, PI * (t - 1), Color::opacity(1));
}

// Gray fills the tile from below, under a dark line that keeps the level legible
// on colours close to gray.
void drawCountdown(Canvas& c, const Sprite& sprite, const Sprite& gray, float scale, Point at, double size, double fill) {
  const double h = sprite.h * scale, top = std::floor(at.y * c.k - h / 2 + .5);
  const double edge = at.y + size * (.5 - fill);
  const float split = fill > 0 ? float(std::clamp((edge * c.k - top) / h, 0., 1.)) : 1;
  const float x = float(at.x * c.k), y = float(at.y * c.k);
  c.q.clipV(sprite, x, y, scale, 0, split, Color::opacity(1));
  c.q.clipV(gray, x, y, scale, split, 1, Color::opacity(1));
  if (fill <= 0) return;

  const double r = size * .51, corner = size * .13, middle = at.y - size * .04, reach = r * std::sqrt(3.0) / 2;
  const double y0 = std::max(edge, middle - reach), y1 = std::min({edge + size * .05, at.y + size * .5, middle + reach});
  if (y1 <= y0) return;
  const double w0 = halfWidth(y0 - middle, r, corner), w1 = halfWidth(y1 - middle, r, corner);
  const float u = c.page.white.x + c.page.white.w * .5f, v = c.page.white.y + c.page.white.h * .5f;
  const float xy[4][2] = {{float((at.x - w0) * c.k), float(y0 * c.k)}, {float((at.x + w0) * c.k), float(y0 * c.k)},
                          {float((at.x + w1) * c.k), float(y1 * c.k)}, {float((at.x - w1) * c.k), float(y1 * c.k)}};
  const float uv[4][2] = {{u, v}, {u, v}, {u, v}, {u, v}};
  c.q.quad(xy, uv, Color::rgb(0x10, 0x18, 0x2C, .68f));
}

// A cut would slice the glow of a neon tile, so its light turns gray as a whole.
// The gray comes up under it at twice the rate to keep the tube lit throughout.
void drawFade(Canvas& c, const Sprite& sprite, const Sprite& gray, float scale, Point at, double fill) {
  if (fill > 0) c.image(gray, at, scale, Color::opacity(float(std::min(1., 2 * fill))));
  if (fill < 1) c.image(sprite, at, scale, Color::opacity(float(1 - fill)));
}

// Lays the column out anew only when it changed.
void arrange(const Stack& stack, const SeatPicture& p, double rise, StackView& view) {
  bool same = !view.rows.ys.empty() && view.ready == p.ready && view.rise == rise && view.batches.size() == size_t(p.incoming.count);
  for (int i = 0; same && i < p.incoming.count; i++) same = view.batches[size_t(i)] == p.incoming[i].lines;
  if (same) return;
  view.ready = p.ready;
  view.rise = rise;
  view.batches.clear();
  for (const Incoming& i : p.incoming) view.batches.push_back(i.lines);
  stackRows(stack, p.ready, view.batches, rise, view.rows);
}

}  // namespace

void drawStack(Canvas& c, const Layout& l, int seat, const SeatPicture& p, double rise, const int* colors,
               bool reducedMotion, StackView& view) {
  if (!p.alive || (!p.ready && !p.incoming.count)) {
    view.rows.ys.clear();
    return;
  }
  const Stack& stack = l.boards[seat].stack;
  arrange(stack, p, rise, view);
  const double size = view.rows.pitch * l.tileH / l.hexH;   // as on the board, unless squeezed
  const Canvas::Tile tile = c.tile(size);
  const int tier = int(p.tier());
  const Sprite& gray = tile.rung.tiles[tier][GARBAGE_CELL];

  size_t row = 0;
  for (int i = 0; i < p.ready; i++) {
    const Point at = {stack.x, view.rows.ys[row++]};
    c.image(gray, at, tile.scale);
    c.image(tile.rung.chevrons, at, tile.scale);
  }
  for (const Incoming& batch : p.incoming) {
    const Sprite& sprite = tile.rung.senders[tier][colors[batch.sender]];
    for (int i = 0; i < batch.lines; i++) {
      const Point at = {stack.x, view.rows.ys[row++]};
      if (batch.msLeft > GARBAGE_COUNTDOWN_MS && !reducedMotion) {
        const double progress = (GARBAGE_DELAY_MS - batch.msLeft) / GARBAGE_FLIGHT_MS;
        drawFlight(c, sprite, tile.scale, l.boards[batch.sender], at, progress, i, batch.lines);
      } else {
        const double fill = std::max(0., 1 - batch.msLeft / GARBAGE_COUNTDOWN_MS);
        if (p.tier() == theme::Tier::Neon) drawFade(c, sprite, gray, tile.scale, at, fill);
        else drawCountdown(c, sprite, gray, tile.scale, at, size, fill);
      }
    }
  }
}

}  // namespace hex
