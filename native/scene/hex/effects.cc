// What an event leaves on the screen for a moment. The port of
// public/display/Animations.js; the random numbers are drawn in its order.
#include <algorithm>
#include <cmath>

#include "hex/scene_state.h"

namespace hex {

namespace {

constexpr double PI = 3.14159265358979323846;
constexpr double LANDING_MS = 155, RING_MS = 300, POPUP_MS = 650, BURST_MS = 820;
const double SQRT3 = std::sqrt(3.0);

template <class T, int N, class F>
void keepIf(List<T, N>& list, F keep) {
  int kept = 0;
  for (int i = 0; i < list.count; i++) {
    if (keep(list[i])) list.items[kept++] = list[i];
  }
  list.count = kept;
}

// Confetti is far smaller than the ladder of tiles.
Sprite flatHex(const Canvas& c, double radius, float& scale) {
  const double h = SQRT3 * radius * c.k;
  for (const AtlasSpark& spark : c.page.sparks) {
    if (spark.tile < h) continue;
    scale = float(h / spark.tile);
    return spark.hex;
  }
  const Canvas::Tile tile = c.exact(SQRT3 * radius);
  scale = tile.scale;
  return tile.rung.hex;
}

}  // namespace

void Effects::clear() {
  landings.clear();
  sparks.clear();
  rings.clear();
  popups.clear();
}

void Effects::add(const Happening& h, const Layout& l, const SeatPicture& p, const StackView& stack, double now) {
  const BoardRects& b = l.boards[h.seat];
  if (h.type == Happening::LOCK) {
    Landing landing = {h.seat, h.pieceType, {}, p.gridVersion, now};
    for (const Spot& s : h.cells) landing.cells.push(s);
    landings.push(landing);
    return;
  }
  if (h.type == Happening::DEFENCE) {
    if (stack.rows.ys.empty()) return;
    Ring ring = {b.stack.x, stack.rows.pitch, {}, now};
    for (size_t i = 0; i < stack.rows.ys.size() && int(i) < h.lines; i++) ring.ys.push(stack.rows.ys[i]);
    rings.push(ring);
    return;
  }

  const auto random = [this] { return rng.next() / 4294967296.0; };
  const bool triple = h.lines == 3;
  if (h.cells.count && (triple || h.lines == 2)) popups.push({cellCenter(l, b, COLS / 2, h.cells[0].row), triple, now});
  for (const Spot& cell : h.cells) {
    for (int n = triple ? 2 : 1; n > 0; n--) {
      Spark s;
      s.color = triple ? theme::TILE_COLORS[1 + int(random() * PIECE_TYPES)] : theme::TEXT_PRIMARY;
      s.at = cellCenter(l, b, cell.col, cell.row);
      s.at.x += (random() - .5) * l.hexSize * 2;
      s.ms = 140 + random() * 200;
      s.vx = (random() - .5) * 120;
      s.vy = -random() * 80 - 20;
      s.rot = random() * PI * 2;
      s.spin = (random() - .5) * 6;
      s.radius = l.hexSize * (.05 + random() * .07);
      s.start = now;
      sparks.push(s);
    }
  }
}

void Effects::draw(Canvas& c, const Layout& l, const SeatPicture* pictures, const bool* rising, double now) {
  keepIf(landings, [&](const Landing& e) { return now - e.start < LANDING_MS; });
  keepIf(sparks, [&](const Spark& e) { return now - e.start < e.ms; });
  keepIf(rings, [&](const Ring& e) { return now - e.start < RING_MS; });

  for (const Landing& e : landings) {
    const SeatPicture& p = pictures[e.seat];
    // A fast second lock must not be painted over by the first one's tiles.
    if (p.clearing.count || rising[e.seat] || p.gridVersion != e.gridVersion) continue;
    const double t = (now - e.start) / LANDING_MS;
    const theme::Tier tier = p.tier();
    if (tier == theme::Tier::Neon) {
      // One echo of the tube. The stack itself is static.
      const Canvas::Tile ring = c.exact(SQRT3 * l.hexSize * (.86 + t * .65));
      for (const Spot& s : e.cells)
        c.moving(ring.rung.ring, cellCenter(l, l.boards[e.seat], s.col, s.row), ring.scale, ring.scale, 0,
                 theme::color(theme::NEON_COLORS[e.type], float((1 - t) * (1 - t))));
      continue;
    }
    const double squash = std::sin(t * PI * 1.65) * (1 - t) * (tier == theme::Tier::Pillow ? .41 : .23);
    // The web squashes its bitmap, so the foot that stays put is the bitmap's.
    const double bitmap = std::ceil(l.tileH) + 2 * std::max(2., std::ceil(l.tileH * .04) + 1);
    const Canvas::Tile tile = c.tile(l.tileH), cover = c.tile(l.hexH);
    for (const Spot& s : e.cells) {
      const Point at = cellCenter(l, l.boards[e.seat], s.col, s.row);
      c.image(cover.rung.hex, at, cover.scale, theme::color(theme::BG_CARD));
      c.moving(tile.rung.tiles[int(tier)][e.type], {at.x, at.y + bitmap * squash / 2}, tile.scale * (1 + squash * .26),
               tile.scale * (1 - squash), 0, Color::opacity(1));
    }
  }

  for (const Spark& s : sparks) {
    const double progress = (now - s.start) / s.ms, t = (now - s.start) / 1000;
    float scale;
    const Sprite hex = flatHex(c, s.radius, scale);
    scale *= float(1 - progress * .5);
    c.moving(hex, {s.at.x + s.vx * t, s.at.y + s.vy * t + 80 * t * t}, scale, scale, s.rot + s.spin * t,
             theme::color(s.color, float(1 - progress)));
  }

  for (const Ring& e : rings) {
    const double t = (now - e.start) / RING_MS;
    const Canvas::Tile ring = c.exact(SQRT3 * e.pitch * (.48 + t * .1));
    for (const double y : e.ys)
      c.moving(ring.rung.ring, {e.x, y}, ring.scale, ring.scale, 0, theme::color(theme::TEXT_PRIMARY, float(1 - t)));
  }
}

void Effects::drawPopups(Quads& q, const TextSlots& text, const Layout& l, double k, double now, float alpha) {
  keepIf(popups, [&](const Popup& e) { return now - e.start < POPUP_MS; });
  for (const Popup& e : popups) {
    const double t = (now - e.start) / POPUP_MS, ease = 1 - std::pow(1 - t, 3);
    const double scale = t < .15 ? .5 + t / .15 * .7 : 1.2 - ease * .2;
    const double opacity = t < .8 ? 1 : 1 - (t - .8) / .2;
    text.drawMoving(q, e.triple ? TextSlots::TRIPLE : TextSlots::DOUBLE, e.at.x * k, (e.at.y - ease * l.cellSize * 1.7) * k,
                    l.popupPx * scale * k, Color::opacity(float(opacity) * alpha));
  }
}

void Burst::light(int winner, const SeatPicture& p, double now) {
  seat = winner;
  tier = p.tier();
  start = now;
  tiles.clear();
  for (int row = 0; row < VISIBLE_ROWS; row++) {
    for (int col = 0; col < COLS; col++) {
      if (p.grid[row][col]) tiles.push({{int8_t(col), int8_t(row)}, p.grid[row][col]});
    }
  }
}

void Burst::draw(Canvas& c, const Layout& l, double now) {
  const double t = (now - start) / BURST_MS;
  if (t >= 1) tiles.clear();
  const Canvas::Tile tile = c.tile(l.tileH);
  for (const Tile& e : tiles) {
    const int col = e.cell.col, row = e.cell.row;
    const Point at = cellCenter(l, l.boards[seat], col, row);
    const double vx = (col - 4) * 55 + 110 * std::sin(row * 9 + col), vy = 240 + (row * 61 + col * 43) % 250;
    c.moving(tile.rung.tiles[int(tier)][e.type], {at.x + t * vx, at.y - t * vy + 420 * t * t}, tile.scale, tile.scale,
             t * vx / 50, Color::opacity(float((1 - t) * (1 - t))));
  }
}

}  // namespace hex
