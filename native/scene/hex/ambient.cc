// Pieces falling behind the TV lobby. The port of public/shared/WelcomeBackground.js
// without its pointer and its tint; the web keeps that one for its own lobby.
#include <algorithm>
#include <cmath>

#include "hex/scene_state.h"

namespace hex {

namespace {

constexpr int COLUMNS = 5, ROWS = (Ambient::PIECES + COLUMNS - 1) / COLUMNS;
const double SQRT3 = std::sqrt(3.0);

constexpr double CANVAS_OPACITY = .24;   // public/display/display.css, #bg-canvas

double random(Mulberry32& rng) { return rng.next() / 4294967296.0; }

}  // namespace

Ambient::Piece Ambient::make(Mulberry32& rng) const {
  Piece p;
  p.type = 1 + rng.below(PIECE_TYPES);
  p.shape = pieceShape(p.type, rng.below(rotationsOf(p.type)));
  p.radius = 12 + random(rng) * 20;
  p.speed = 15 + (32 - p.radius) / 20 * 25;   // px/s: the small ones fall faster
  p.opacity = (.14 + random(rng) * .08) * CANVAS_OPACITY;
  return p;
}

void Ambient::draw(Canvas& c, Mulberry32& rng, double w, double h, double now) {
  if (w != width || h != height) {
    // One piece per cell of a grid that reaches above the screen, so the first
    // frame is already mid-fall.
    width = w;
    height = h;
    last = now;
    for (int i = 0; i < PIECES; i++) {
      pieces[i] = make(rng);
      pieces[i].x = w / COLUMNS * (i % COLUMNS + .1 + random(rng) * .8);
      pieces[i].y = h - h * 1.5 / ROWS * (i / COLUMNS + .1 + random(rng) * .8);
    }
  }
  const double dt = std::clamp(now - last, 0., MAX_FRAME_DELTA_MS) / 1000;
  last = now;
  for (Piece& p : pieces) {
    p.y += p.speed * dt;
    if (p.y > h + 200) {
      p = make(rng);
      p.x = w / COLUMNS * (nextColumn + .1 + random(rng) * .8);
      p.y = -p.radius * 4 - random(rng) * 100;
      nextColumn = (nextColumn + 1) % COLUMNS;
    }
    const Canvas::Tile tile = c.exact(SQRT3 * p.radius * .94);
    for (int i = 0; i < p.shape.count; i++)
      c.moving(tile.rung.tiles[int(theme::Tier::Normal)][p.type], {p.x + p.shape.x[i] * p.radius, p.y + p.shape.y[i] * p.radius},
               tile.scale, tile.scale, 0, Color::opacity(float(p.opacity)));
  }
}

}  // namespace hex
