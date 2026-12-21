// hex/scene.h against tests/fixtures/scene-corpus.jsonl, first recorded from the canvas
// display the web had before ("the web" below). effects_check.cc runs the same
// comparison over effects-corpus.jsonl.
//
// A line is a scenario: {name, surface, reducedMotion, seed, frames}. `seed` starts the
// random numbers, which place the confetti. A frame is a complete input of the scene and
// what was drawn for it. Frames build on each other, so a line is played from its first:
//
//   fxMs        the one clock of every effect
//   state       the engine (hex/state_json.h), null before the match
//   versions    gridVersion per seat, which the state leaves out
//   events      since the previous frame
//   seats       in board order: id, name, color (slot), level, alive, disconnected, claimUrl
//   screen, winnerId. `lobby`: no match, and what falls behind it ran every 50 ms between
//               two frames
//   boards      per seat the settled draws of its board, null when they are the last frame's
//   draws       what is painted over the boards, every frame in full
//
// A list of draws is in paint order and layout units, with positions of centres:
//
//   {sprite, color, size, at: [[x, y], ...]}   size: the height of the tile asked for
//      normal | pillow | neon    a tile of that tier (neon: named by its tile colour)
//      ghost, socket, neonSocket, preview, nearClear, chevrons, hex (sharp), ring (with lw)
//      optional: alpha, sx, sy, rot, clip: [top, bottom]
//   {rect: [x, y, w, h, radius], color}        optional: alpha, stroke (its width)
//   {outline: [[x, y], ...], color, alpha}     the dim over a board
//   {line: [x0, x1, y, h], color, alpha}       the level of a counting garbage tile
//   {text, x, y, px, width, weight, align, color}   y: the alphabetic baseline. The width
//      is a stub's, not a font's. optional: maxWidth, spacing (em), outline (px), alpha, scale
//   {qr: [x, y, w, h]}
//
// What a later opaque paint of the same box covers is left out, and a translucent fill on
// an opaque one is one colour.
//
// Each line plays its frames through one Scene, with this file as the host: it
// keeps a batch until changed() names it, and answers text requests with boxes of
// the recorder's own stub widths. The quads are then read back through the atlas
// table and the text texture, and every one has to be a recorded draw and every
// recorded draw has to be there. Device pixels from here on. The tolerances:
//
//   PLACE      anything in motion: position, size, rect, dim
//   whole px   a sprite or string at rest sits on whole pixels, so it may be half
//              a pixel off; which pixel has to be the right one within PLACE
//   ladder     at rest a tile may differ by up to .75 px: the atlas' rung, unscaled
//   TEXT       a bitmap is as wide as its advance rounded up, which the fit of a
//              header passes on to its size. The timer is a bitmap per glyph
//   colour     one step of 255 per channel; what is fainter than a step may be missing
//
// Paint order is compared for every two draws that overlap.
//
// Where the port differs on purpose, and nowhere else:
//   - the top visible row: KNOWN below;
//   - the text of the overlay batch lies above all tiles, also above confetti and
//     flights, which the web paints later. The fade into results lies below it, so
//     that text fades itself;
//   - the two dims of a board that is knocked out and disconnected are one, and the
//     KO between them, which the web leaves under the second, is not drawn: the
//     overlay text would put it on the QR code;
//   - an outline that grows (neon echo, defence ring) has one line width in the
//     atlas. RING_WIDTH bounds the ratio to the web's;
//   - weights are rounded to the four fonts the TVs ship;
//   - a piece behind the lobby turns as the engine's do. Its middle tile is recorded,
//     the others only have to touch it;
//   - rising tiles are cut off at the foot of the plate, not at its round corners,
//     and the ends of the line in a counting tile are straight: LINE_ENDS.
#ifndef CORPUS
#define CORPUS "/scene-corpus.jsonl"
#endif

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <functional>
#include <map>
#include <memory>
#include <new>
#include <string>
#include <utility>
#include <vector>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex/game.h"
#include "hex/scene.h"
#include "hex/scene_state.h"
#include "hex/state_json.h"
#include "hex/theme.h"

// Every allocation of the process, to prove that steady frames make none.
static size_t allocations = 0;
void* operator new(size_t size) {
  allocations++;
  if (void* p = std::malloc(size ? size : 1)) return p;
  std::abort();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, size_t) noexcept { std::free(p); }

using namespace hex;

namespace {

constexpr double PLACE = .05, TEXT = .015, LINE_ENDS = .3, RING_WIDTH[2] = {.85, 1.85};

// The engine clears a line whose odd cells lie in the hidden row above the visible
// ones. The web's scan for the preview and the gaps starts at the visible rows.
struct Known { const char* scenario; size_t frame; const char* sprite; int count; };
const Known KNOWN[] = {{"near-clear-top-row", 0, "nearClear", 1},
                       {"near-clear-top-row", 1, "nearClear", 1},
                       {"near-clear-top-row", 1, "preview", 5}};

struct Pos { double x, y; };

// One draw, recorded or read back from the quads, in device pixels.
struct Item {
  enum Kind { SPRITE, RECT, OUTLINE, LINE, STRING, CODE } kind;
  std::string name;              // sprite with its own colour, or string
  uint32_t color = 0xFFFFFF;
  double alpha = 1;
  double x = 0, y = 0;           // centre; of a string its anchor and baseline
  double size = 0;               // tile height before sx, sy
  double sx = 1, sy = 1, rot = 0;
  double top = -1e9, bottom = 1e9;   // clip
  double w = 0, h = 0, r = 0;    // RECT, CODE: from x, y as the corner. LINE. STRING: width of the ink
  double px = 0, spacing = 0, outline = 0, align = .5, lw = 0;
  int weight = 0;
  bool atRest = false;           // read back: unrotated, on whole pixels
  double spare = 0;              // read back: how much taller the rung is at scale 1
  std::vector<Pos> path;
  int batch = 0;
};

uint32_t parseColor(const std::string& s) { return uint32_t(std::strtoul(s.c_str() + 1, nullptr, 16)); }
std::string hexColor(uint32_t c) {
  char s[8];
  std::snprintf(s, sizeof s, "#%06X", unsigned(c));
  return s;
}
double num(const Value& v, const char* key, double otherwise = 0) {
  const Value* f = v.find(key);
  return f ? f->num : otherwise;
}
const std::string& str(const Value& v, const char* key) { return v.find(key)->str; }

// ---- the recorded side -------------------------------------------------------

int fontWeight(int w) {
  const int fonts[] = {550, 650, 800, 900};
  return *std::min_element(fonts, fonts + 4, [w](int a, int b) { return std::abs(a - w) < std::abs(b - w); });
}

void parseDraws(const Value& draws, double k, std::vector<Item>& out) {
  for (const Value& v : draws.arr) {
    Item i = {};
    i.alpha = num(v, "alpha", 1);
    if (const Value* c = v.find("color")) i.color = parseColor(c->str);
    if (const Value* sprite = v.find("sprite")) {
      i.kind = Item::SPRITE;
      const bool tile = sprite->str == "normal" || sprite->str == "pillow" || sprite->str == "neon" || sprite->str == "chevrons";
      i.name = tile ? sprite->str + " " + hexColor(i.color) : sprite->str;
      if (tile) i.color = 0xFFFFFF;
      i.size = num(v, "size") * k;
      i.sx = num(v, "sx", 1);
      i.sy = num(v, "sy", 1);
      i.rot = num(v, "rot");
      i.lw = num(v, "lw") * k;
      if (const Value* clip = v.find("clip")) { i.top = clip->arr[0].num * k; i.bottom = clip->arr[1].num * k; }
      for (const Value& at : v.find("at")->arr) {
        i.x = at.arr[0].num * k;
        i.y = at.arr[1].num * k;
        out.push_back(i);
      }
      continue;
    }
    if (const Value* rect = v.find("rect")) {
      i.kind = Item::RECT;
      i.x = rect->arr[0].num * k; i.y = rect->arr[1].num * k; i.w = rect->arr[2].num * k; i.h = rect->arr[3].num * k; i.r = rect->arr[4].num * k;
      if (const Value* stroke = v.find("stroke")) {
        // A stroked fill is three nested fills: the outer half of the stroke, its
        // inner half over the fill, the rest of the fill.
        const double half = stroke->num * k / 2;
        const Item fill = out.back();
        out.pop_back();
        const auto grown = [&](double by) {
          Item g = i;
          g.x -= by; g.y -= by; g.w += 2 * by; g.h += 2 * by; g.r += by;
          return g;
        };
        Item outer = grown(half), edge = grown(0), inner = grown(-half);
        edge.color = 0;
        for (const int shift : {16, 8, 0}) {
          const double a = fill.color >> shift & 0xFF, b = i.color >> shift & 0xFF;
          edge.color |= uint32_t(std::lround(a + (b - a) * i.alpha)) << shift;
        }
        inner.color = fill.color;
        edge.alpha = inner.alpha = 1;
        out.insert(out.end(), {outer, edge, inner});
        continue;
      }
    } else if (const Value* outline = v.find("outline"); outline && outline->type == Value::ARR) {
      i.kind = Item::OUTLINE;
      for (const Value& p : outline->arr) i.path.push_back({p.arr[0].num * k, p.arr[1].num * k});
    } else if (const Value* line = v.find("line")) {
      i.kind = Item::LINE;
      i.x = line->arr[0].num * k; i.w = line->arr[1].num * k - i.x; i.y = line->arr[2].num * k; i.h = line->arr[3].num * k;
    } else if (const Value* qr = v.find("qr")) {
      i.kind = Item::CODE;
      i.x = qr->arr[0].num * k; i.y = qr->arr[1].num * k; i.w = qr->arr[2].num * k; i.h = qr->arr[3].num * k;
    } else {
      i.kind = Item::STRING;
      i.name = str(v, "text");
      const double scale = num(v, "scale", 1) * k;
      i.x = num(v, "x") * k;
      i.y = num(v, "y") * k;
      i.px = num(v, "px") * scale;
      i.w = std::min(num(v, "width"), num(v, "maxWidth", 1e9)) * scale;
      i.weight = fontWeight(int(num(v, "weight")));
      i.spacing = num(v, "spacing");
      i.outline = num(v, "outline") * scale;
      const std::string& align = str(v, "align");
      i.align = align == "left" ? 0 : align == "right" ? 1 : .5;
    }
    out.push_back(i);
  }
}

// ---- the host: text ----------------------------------------------------------

struct Placed { Sprite at; int baseline; TextRequest request; std::string text; };

std::string resolve(const TextRequest& r) {
  static const std::map<std::string, std::string> EN = {
      {"hud_hold", "Hold"}, {"hud_next", "Next"}, {"hud_empty", "Empty"}, {"ko", "KO"}, {"disconnected", "Disconnected"},
      {"scan_to_rejoin", "Scan"}, {"double", "DOUBLE"}, {"triple", "TRIPLE!"}};
  std::string out;
  for (const TextPart& p : r.parts) {
    const std::string key = p.key ? p.key : "", n = std::to_string(p.n);
    if (key.empty()) out += p.literal;
    else if (key == "hud_level") out += "Lv " + n;
    else if (key == "n_lines") out += n + (p.n == 1 ? " line" : " lines");
    else out += EN.at(key);
  }
  return out;
}

// stubWidth() of the recorder.
double stubWidth(const std::string& text, double px, double spacing) {
  double em = 0;
  for (const char c : text) {
    if ((c & 0xC0) != 0x80) em += (c >= 'A' && c <= 'Z' ? .7 : .4) + spacing;   // once per code point
  }
  return em * px;
}

struct Host {
  Scene scene;
  std::vector<Quads> batches;
  std::vector<Placed> texts;
  uint32_t texture = 0;

  explicit Host(uint32_t seed) : scene(seed) {
    for (int i = 0; i < BATCHES; i++) batches.push_back(scene.batch(i));
  }

  bool build(const SceneInput& in) {
    if (!scene.build(in)) return false;
    for (int i = 0; i < BATCHES; i++) if (scene.changed() >> i & 1) batches[size_t(i)] = scene.batch(i);
    return true;
  }

  // One frame, with every page and bitmap it asks for. Events count once.
  void draw(SceneInput in) {
    build(in);
    in.eventCount = 0;
    for (int round = 0; round < 4; round++) {
      scene.setAtlas(scene.wantedAtlas());
      TextSlots& text = scene.text();
      if (texture != text.texture) texts.clear();
      texture = text.texture;
      for (const TextRequest& r : std::exchange(text.requests, {})) {
        const int margin = textMargin(r), baseline = margin + int(std::lround(r.px));
        const uint32_t size = uint32_t(r.px);
        const std::string s = r.qr.empty() ? resolve(r) : "";
        const Sprite* at = r.qr.empty()
            ? text.place(r.id, uint32_t(std::ceil(stubWidth(s, r.px, r.spacing) - 1e-9)) + 2 * uint32_t(margin),
                         uint32_t(std::ceil(r.px * 1.3)) + 2 * uint32_t(margin), baseline)
            : text.place(r.id, size, size, 0);
        if (!at) continue;
        texts.erase(std::remove_if(texts.begin(), texts.end(), [&](const Placed& p) { return p.at.x == at->x && p.at.y == at->y; }), texts.end());
        texts.push_back({*at, baseline, r, s});
      }
      build(in);
    }
  }
};

// ---- the quads, read back ----------------------------------------------------

struct Named { Sprite s; std::string name; double tile, discRadius; };

std::vector<Named> namesOf(const AtlasPage& page) {
  std::vector<Named> out;
  const char* const tiers[] = {"normal ", "pillow ", "neon "};
  for (int r = 0; r < page.rungCount; r++) {
    const AtlasRung& g = page.rungs[r];
    const auto add = [&](const Sprite& s, const std::string& name) { out.push_back({s, name, g.tile, g.discRadius}); };
    for (int tier = 0; tier < 3; tier++)
      for (int cell = 1; cell < 10; cell++)
        if (g.tiles[tier][cell].w) add(g.tiles[tier][cell], tiers[tier] + hexColor(theme::TILE_COLORS[cell]));
    for (int tier = 0; tier < 3; tier++)
      for (int i = 0; i < 8; i++) add(g.senders[tier][i], tiers[tier] + hexColor(theme::PLAYER_COLORS[i]));
    add(g.ghost, "ghost"); add(g.hex, "hex"); add(g.socket, "socket"); add(g.neonSocket, "neonSocket"); add(g.preview, "preview");
    add(g.nearClear, "nearClear"); add(g.ring, "ring"); add(g.chevrons, "chevrons #FFFFFF"); add(g.disc, "disc");
  }
  for (const AtlasSpark& s : page.sparks) out.push_back({s.hex, "hex", s.tile, 0});
  return out;
}

struct Corner { Pos at, uv; };
struct Quad { Corner c[4]; uint8_t color[4]; };

Quad quadAt(const Quads& q, size_t i) {
  Quad out;
  for (size_t j = 0; j < 4; j++) {
    const Vertex& v = q.v[i * 4 + j];
    out.c[j] = {{(v.x + 1.) / 2 * q.surfaceW, (1. - v.y) / 2 * q.surfaceH}, {v.u / 65535. * q.textureW, v.v / 65535. * q.textureH}};
    std::copy(v.c, v.c + 4, out.color);
  }
  return out;
}

void setColor(Item& i, const uint8_t c[4]) {
  i.alpha = c[3] / 255.;
  i.color = 0;
  for (int j = 0; j < 3; j++) i.color = i.color << 8 | uint32_t(c[3] ? std::min(255., std::round(c[j] / i.alpha)) : 0);
}
bool whole(double v) { return std::fabs(v - std::round(v)) < .002; }

// The outline of hexagons that share their edges bit for bit: an edge two of them
// have is inside. A gap or an overlap would leave corners of its own.
std::vector<Pos> outlineOf(const std::vector<Quad>& quads) {
  std::map<std::pair<std::pair<double, double>, std::pair<double, double>>, int> edges;
  for (const Quad& q : quads) {
    for (int i = 0; i < 4; i++) {
      std::pair<double, double> a = {q.c[i].at.x, q.c[i].at.y}, b = {q.c[(i + 1) % 4].at.x, q.c[(i + 1) % 4].at.y};
      if (b < a) std::swap(a, b);
      edges[{a, b}]++;
    }
  }
  std::map<std::pair<double, double>, int> corners;
  for (const auto& e : edges) {
    if (e.second == 1) { corners[e.first.first]++; corners[e.first.second]++; }
  }
  std::vector<Pos> out;
  for (const auto& c : corners) out.push_back({c.first.first, c.first.second});
  return out;
}

// False with a message on a quad nothing explains.
bool readBack(const Host& host, const AtlasPage& page, const std::vector<Named>& names, std::vector<Item>& out) {
  for (int b = 0; b < BATCHES; b++) {
    const Quads& q = host.batches[size_t(b)];
    if (q.dropped) { std::fprintf(stderr, "batch %d dropped quads\n", b); return false; }
    const bool text = b == STATIC_TEXT || b == OVERLAY_TEXT;
    for (size_t i = 0; i < q.count(); i++) {
      const Quad quad = quadAt(q, i);
      const Corner *c = quad.c;
      Item item = {};
      item.batch = b;
      setColor(item, quad.color);
      if (item.alpha == 0) continue;   // the end of a fade; the recorder leaves it out as well
      const double w = std::hypot(c[1].at.x - c[0].at.x, c[1].at.y - c[0].at.y), h = std::hypot(c[3].at.x - c[0].at.x, c[3].at.y - c[0].at.y);

      if (text) {
        const Placed* p = nullptr;
        for (const Placed& t : host.texts)
          if (c[0].uv.x > t.at.x - .1 && c[0].uv.y > t.at.y - .1 && c[2].uv.x < t.at.x + t.at.w + .1 && c[2].uv.y < t.at.y + t.at.h + .1) p = &t;
        if (!p) { std::fprintf(stderr, "a quad without a bitmap in batch %d\n", b); return false; }
        if (!p->request.qr.empty()) {
          item.kind = Item::CODE;
          item.x = c[0].at.x; item.y = c[0].at.y; item.w = w; item.h = h;
          item.atRest = whole(item.x) && whole(item.y) && whole(w);
          out.push_back(item);
          continue;
        }
        const double sx = w / (p->at.w - 2), sy = h / (p->at.h - 2);
        const int margin = textMargin(p->request);
        item.kind = Item::STRING;
        item.name = p->text;
        item.w = (p->at.w - 2 * margin) * sx;
        item.x = c[0].at.x + (margin - 1) * sx + item.w / 2;
        item.y = c[0].at.y + (p->baseline - 1) * sy;
        item.px = p->request.px * sy;
        item.weight = p->request.weight;
        item.spacing = p->request.spacing;
        item.outline = p->request.outline * sy;
        item.atRest = whole(c[0].at.x - sx) && whole(c[0].at.y - sy);
        if (p->request.color != 0xFFFFFF) {
          if (item.color != 0xFFFFFF) { std::fprintf(stderr, "a coloured string is tinted: %s\n", p->text.c_str()); return false; }
          item.color = p->request.color;
        }
        // The timer, glyph by glyph.
        const bool glyph = p->text.size() == 1 && !p->request.parts[0].key && p->request.parts[0].literal.find_first_of("0123456789:") == 0;
        if (glyph && !out.empty() && out.back().kind == Item::STRING && out.back().r == 1) {
          Item& timer = out.back();
          const double left = timer.x - timer.w / 2;
          timer.name += item.name;
          timer.w = item.x + item.w / 2 - left;
          timer.x = left + timer.w / 2;
          continue;
        }
        item.r = glyph;
        out.push_back(item);
        continue;
      }

      const double wu = page.white.x + page.white.w / 2., wv = page.white.y + page.white.h / 2.;
      if (std::fabs(c[0].uv.x - wu) < .1 && std::fabs(c[0].uv.y - wv) < .1 && std::fabs(c[2].uv.x - wu) < .1 && std::fabs(c[2].uv.y - wv) < .1) {
        if (item.color == theme::BG_PRIMARY && c[0].at.x != c[3].at.x) {   // a board's dim, all of it
          std::vector<Quad> hexes;
          for (; hexes.size() < size_t(VISIBLE_ROWS * COLS * 2); i++) hexes.push_back(quadAt(q, i));
          i--;
          item.kind = Item::OUTLINE;
          item.path = outlineOf(hexes);
        } else if (item.color != 0x10182C) {
          item.kind = Item::RECT;
          item.x = c[0].at.x; item.y = c[0].at.y; item.w = w; item.h = h;
        } else {   // the level of a counting tile
          item.kind = Item::LINE;
          item.x = (c[0].at.x + c[3].at.x) / 2; item.w = (c[1].at.x + c[2].at.x) / 2 - item.x;
          item.y = c[0].at.y; item.h = c[3].at.y - c[0].at.y;
        }
        out.push_back(item);
        continue;
      }

      const Named* n = nullptr;
      for (const Named& m : names) {
        if (c[0].uv.x > m.s.x - .1 && c[1].uv.x < m.s.x + m.s.w + .1 && c[0].uv.y > m.s.y - .1 && c[3].uv.y < m.s.y + m.s.h + .1) { n = &m; break; }
      }
      if (!n) { std::fprintf(stderr, "a quad outside every sprite, batch %d\n", b); return false; }
      if (n->name == "disc") {   // nine slices, the margin of the disc's sprite around them
        const Quad last = quadAt(q, i + 8);
        i += 8;
        const double radius = w * n->discRadius / (n->s.w / 2.), margin = w - radius;
        item.kind = Item::RECT;
        item.x = c[0].at.x + margin;
        item.y = c[0].at.y + margin;
        item.w = last.c[2].at.x - margin - item.x;
        item.h = last.c[2].at.y - margin - item.y;
        item.r = radius;
        out.push_back(item);
        continue;
      }
      item.kind = Item::SPRITE;
      item.name = n->name;
      item.rot = std::atan2(c[1].at.y - c[0].at.y, c[1].at.x - c[0].at.x);
      item.sx = w / n->s.w;
      // Texture coordinates are exact to a thirtieth of a texel.
      const bool cutTop = c[0].uv.y > n->s.y + .1, cutBottom = c[3].uv.y < n->s.y + n->s.h - .1, cut = cutTop || cutBottom;
      item.sy = cut ? item.sx : h / n->s.h;
      item.size = n->tile;
      item.x = (c[0].at.x + c[2].at.x) / 2;
      item.y = cut ? (cutTop ? c[3].at.y - n->s.h * item.sy / 2 : c[0].at.y + n->s.h * item.sy / 2) : (c[0].at.y + c[2].at.y) / 2;
      if (cutTop) item.top = c[0].at.y;
      if (cutBottom) item.bottom = c[3].at.y;
      item.lw = n->tile / std::sqrt(3.0) * .14 * item.sx;
      item.atRest = std::fabs(item.rot) < 1e-6 && whole(c[0].at.x) && (cutTop ? whole(item.y - n->s.h * item.sy / 2) : whole(c[0].at.y));
      item.w = n->s.w * item.sx;
      item.h = n->s.h * item.sy;
      out.push_back(item);
    }
  }
  return true;
}

// ---- the comparison ----------------------------------------------------------

bool near(double a, double b, double tolerance) { return std::fabs(a - b) <= tolerance; }

// At rest: the whole pixel closest to where the corner belongs.
bool placed(double actual, double expected, double extent, bool atRest) {
  if (near(actual, expected, PLACE)) return true;
  if (!atRest) return false;
  const double corner = actual - extent / 2, wanted = expected - extent / 2;
  return corner >= std::floor(wanted - PLACE + .5) - .002 && corner <= std::floor(wanted + PLACE + .5) + .002;
}

bool sameColor(const Item& e, const Item& a) {
  const auto premultiplied = [](const Item& i, int shift) { return (i.color >> shift & 0xFF) * i.alpha; };
  for (const int shift : {16, 8, 0}) if (!near(premultiplied(e, shift), premultiplied(a, shift), 1.1)) return false;
  return near(e.alpha, a.alpha, 1.1 / 255);
}

// Null when `a` is what was recorded as `e`, else what is different.
const char* differs(const Item& e, const Item& a) {
  if (!sameColor(e, a)) return "colour";
  switch (e.kind) {
    case Item::SPRITE: {
      const double height = e.size * e.sy, width = e.size * e.sx, tile = a.size * a.sy;
      const double spare = std::fabs(a.size - e.size);
      const bool rung = spare < .76 && near(a.sy, e.sy, .001) && near(a.sx, e.sx, .001);
      if (a.atRest && e.sx == 1 && e.sy == 1 && e.rot == 0 && spare > .01 && spare < .74 && a.sy != 1 && !near(a.sy, 1, 1e-5)) return "sharpness";
      if (!rung && !(near(tile, height, PLACE) && near(a.size * a.sx, width, PLACE))) return "size";
      if (!near(std::remainder(e.rot - a.rot, 2 * 3.14159265358979), 0, .001)) return "rotation";
      if (!placed(a.x, e.x, a.w, a.atRest) || !placed(a.y, e.y, a.h, a.atRest)) return "position";
      // The visible part of the tile. A cut is exact; an uncut edge is the tile's own.
      const double slack = .5 + .38 + PLACE;
      for (const bool top : {true, false}) {
        const double edge = top ? std::max(e.top, e.y - height / 2) : std::min(e.bottom, e.y + height / 2);
        const double got = top ? std::max(a.top, a.y - tile / 2) : std::min(a.bottom, a.y + tile / 2);
        const bool cut = top ? e.top > e.y - height / 2 + slack : e.bottom < e.y + height / 2 - slack;
        if (!near(edge, got, cut ? .1 : slack)) return "clip";
      }
      if (e.name == "ring" && e.lw > 0 && (a.lw < e.lw * RING_WIDTH[0] || a.lw > e.lw * RING_WIDTH[1])) return "line width";
      return nullptr;
    }
    case Item::RECT:
      return near(e.x, a.x, PLACE) && near(e.y, a.y, PLACE) && near(e.w, a.w, PLACE) && near(e.h, a.h, PLACE) && near(e.r, a.r, PLACE) ? nullptr : "box";
    case Item::OUTLINE: {
      const auto within = [](const std::vector<Pos>& some, const std::vector<Pos>& all) {
        return std::all_of(some.begin(), some.end(), [&](const Pos& p) {
          return std::any_of(all.begin(), all.end(), [&](const Pos& o) { return near(p.x, o.x, PLACE) && near(p.y, o.y, PLACE); });
        });
      };
      return within(e.path, a.path) && within(a.path, e.path) ? nullptr : "corners";
    }
    case Item::LINE:
      return near(e.x, a.x, LINE_ENDS) && near(e.x + e.w, a.x + a.w, LINE_ENDS) && near(e.y, a.y, PLACE) && near(e.h, a.h, PLACE) ? nullptr : "ends";
    case Item::CODE:
      return near(e.w, a.w, .51) && near(e.x + e.w / 2, a.x + a.w / 2, .51) && near(e.y + e.h / 2, a.y + a.h / 2, .51) && a.atRest ? nullptr : "box";
    case Item::STRING: {
      if (e.weight != a.weight) return "weight";
      if (!near(e.spacing, a.spacing, .001) || !near(e.outline, a.outline, PLACE)) return "spacing or outline";
      if (!near(e.px, a.px, a.atRest ? e.px * TEXT : PLACE)) return "size";
      if (!near(e.w, a.w, (a.r ? double(a.name.size()) : 1) + .02 + e.w * TEXT)) return "width";
      const double half = a.atRest ? .51 : PLACE;
      if (!near(e.x, a.x + (e.align - .5) * a.w, half)) return "position";
      if (!near(e.y, a.y, half + std::fabs(e.px - a.px))) return "baseline";
      return nullptr;
    }
  }
  return "kind";
}

struct Box { double x0, y0, x1, y1; };
Box boundsOf(const Item& i) {
  switch (i.kind) {
    case Item::SPRITE: {
      // Within the tile: tiles next to each other touch, and their order does not show.
      const double s = i.size * std::max(i.sx, i.sy) * .45;
      return {i.x - s, std::max(i.top, i.y - s), i.x + s, std::min(i.bottom, i.y + s)};
    }
    case Item::STRING: { const double x = i.x - i.align * i.w; return {x, i.y - i.px * .7, x + i.w, i.y}; }
    case Item::OUTLINE: {
      Box b = {1e9, 1e9, -1e9, -1e9};
      for (const Pos& p : i.path) b = {std::min(b.x0, p.x), std::min(b.y0, p.y), std::max(b.x1, p.x), std::max(b.y1, p.y)};
      return b;
    }
    default: return {i.x, i.y, i.x + i.w, i.y + i.h};
  }
}

std::string describe(const Item& i) {
  char s[200];
  std::snprintf(s, sizeof s, "%s kind %d %s alpha %.3f at (%.3f, %.3f) size %.3f x (%.4f, %.4f) rot %.4f px %.3f w %.3f h %.3f r %.3f clip %.2f..%.2f", i.name.c_str(),
                int(i.kind), hexColor(i.color).c_str(), i.alpha, i.x, i.y, i.size, i.sx, i.sy, i.rot, i.px, i.w, i.h, i.r, i.top, i.bottom);
  return s;
}

// The recorded draws the way the port layers them: see the top of the file.
void settle(std::vector<Item>& items, double width) {
  for (size_t i = 0; i + 2 < items.size(); i++) {
    Item &first = items[i], &ko = items[i + 1], &second = items[i + 2];
    if (first.kind != Item::OUTLINE || second.kind != Item::OUTLINE || ko.name != "KO") continue;
    first.alpha = 1 - (1 - first.alpha) * (1 - second.alpha);
    items.erase(items.begin() + long(i) + 1, items.begin() + long(i) + 3);
  }
  const auto veil = std::find_if(items.begin(), items.end(), [&](const Item& i) { return i.kind == Item::RECT && i.w >= width; });
  for (auto i = items.begin(); veil != items.end() && i != veil; i++) {
    const auto is = [&](const char* name) { return i->kind == Item::STRING && i->name == name; };
    if (i->kind == Item::CODE || is("KO") || is("Disconnected") || is("Scan") || is("DOUBLE") || is("TRIPLE!")) i->alpha *= 1 - veil->alpha;
  }
}

// Empty when the frame is the recorded one.
std::string compare(const Value& line, size_t frame, const std::vector<Item>& expected, const std::vector<Item>& actual) {
  std::vector<int> match(actual.size(), -1);
  std::vector<int> order;   // index in `actual` per expected item, -1: too faint to be drawn
  for (size_t e = 0; e < expected.size(); e++) {
    int found = -1, closest = -1;
    double distance = 1e18;
    for (size_t a = 0; a < actual.size() && found < 0; a++) {
      if (match[a] >= 0 || actual[a].kind != expected[e].kind || actual[a].name != expected[e].name) continue;
      const double d = std::hypot(actual[a].x - expected[e].x, actual[a].y - expected[e].y);
      if (d < distance) { distance = d; closest = int(a); }
      if (!differs(expected[e], actual[a])) found = int(a);
    }
    if (found < 0 && expected[e].alpha < 1. / 255) {
      order.push_back(-1);
      continue;
    }
    if (found < 0) {
      return "missing: " + describe(expected[e]) +
             (closest < 0 ? "\n  nothing like it" : std::string("\n  ") + differs(expected[e], actual[size_t(closest)]) + ": " + describe(actual[size_t(closest)]));
    }
    match[size_t(found)] = int(e);
    order.push_back(found);
  }
  std::map<std::string, int> allowed;
  for (const Known& k : KNOWN) {
    if (str(line, "name") == k.scenario && frame == k.frame && !line.find("native")) allowed[k.sprite] = k.count;
  }
  const bool lobby = str(line.find("frames")->arr[frame], "screen") == "lobby";
  const auto besideMiddle = [&](const Item& a) {
    return std::any_of(expected.begin(), expected.end(), [&](const Item& e) {
      return a.name == e.name && sameColor(e, a) && near(std::hypot(a.x - e.x, a.y - e.y), e.size / .94, PLACE);
    });
  };
  for (size_t a = 0; a < actual.size(); a++) {
    if (lobby && match[a] < 0 && besideMiddle(actual[a])) continue;
    if (match[a] < 0 && allowed[actual[a].name]-- <= 0) return "not recorded: " + describe(actual[a]);
  }
  for (const auto& left : allowed) if (left.second > 0) return "the known difference is gone: " + left.first;

  std::vector<Box> bounds;
  for (const Item& i : expected) bounds.push_back(boundsOf(i));
  for (size_t i = 0; i < expected.size(); i++) {
    for (size_t j = i + 1; j < expected.size(); j++) {
      if (order[i] < 0 || order[j] < 0 || order[i] < order[j]) continue;
      const Box &a = bounds[i], &b = bounds[j];
      if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) continue;
      const bool tile = expected[j].kind == Item::SPRITE, veil = expected[j].kind == Item::RECT && expected[j].r == 0;
      if (actual[size_t(order[i])].batch == OVERLAY_TEXT && (tile || veil)) continue;
      return "painted the other way round: " + describe(expected[i]) + "\n  under " + describe(expected[j]);
    }
  }
  return "";
}

// ---- a line ------------------------------------------------------------------

Value obj(std::initializer_list<std::pair<const char*, Value>> fields) {
  Value v = Value::Obj();
  for (const auto& f : fields) v.set(f.first, f.second);
  return v;
}
Value nums(std::initializer_list<double> list) {
  Value v = Value::Arr();
  // The recorder's millipixels keep float projection noise out of the file.
  for (const double n : list) v.push(Value::Num(std::round(n * 1000) / 1000));
  return v;
}

// An item in the corpus' own terms.
Value toJson(const Item& i, double k) {
  Value v = obj({{"color", Value::Str(hexColor(i.color))}});
  if (i.alpha != 1) v.set("alpha", Value::Num(i.alpha));
  switch (i.kind) {
    case Item::SPRITE: {
      const size_t space = i.name.find(' ');
      v.set("sprite", Value::Str(i.name.substr(0, space)));
      if (space != std::string::npos) v.set("color", Value::Str(i.name.substr(space + 1)));
      v.set("size", Value::Num(i.size / k));
      if (!near(i.sx, 1, 1e-5)) v.set("sx", Value::Num(i.sx));
      if (!near(i.sy, 1, 1e-5)) v.set("sy", Value::Num(i.sy));
      if (i.rot != 0) v.set("rot", Value::Num(i.rot));
      if (i.name == "ring") v.set("lw", Value::Num(i.lw / k));
      if (i.top > -1e9 || i.bottom < 1e9)
        v.set("clip", nums({std::max(i.top, i.y - i.size * i.sy / 2) / k, std::min(i.bottom, i.y + i.size * i.sy / 2) / k}));
      break;
    }
    case Item::RECT: v.set("rect", nums({i.x / k, i.y / k, i.w / k, i.h / k, i.r / k})); break;
    case Item::OUTLINE: {
      Value path = Value::Arr();
      for (const Pos& p : i.path) path.push(nums({p.x / k, p.y / k}));
      v.set("outline", path);
      break;
    }
    case Item::LINE: v.set("line", nums({i.x / k, (i.x + i.w) / k, i.y / k, i.h / k})); break;
    case Item::CODE: v = obj({{"qr", nums({i.x / k, i.y / k, i.w / k, i.h / k})}}); break;
    case Item::STRING:
      for (const auto& f : {std::pair<const char*, double>{"x", i.x / k}, {"y", i.y / k}, {"px", i.px / k}, {"width", i.w / k}, {"weight", i.weight}})
        v.set(f.first, Value::Num(f.second));
      if (i.spacing > 0) v.set("spacing", Value::Num(i.spacing));
      if (i.outline > 0) v.set("outline", Value::Num(i.outline / k));
      v.set("text", Value::Str(i.name));
      v.set("align", Value::Str("center"));
  }
  return v;
}

// Keep consecutive copies of a sprite together, as in the original corpus.
// In particular one entry describes the 135 sockets of a board.
Value recordDraws(const std::vector<Item>& items, size_t& pos, int endBatch, double k) {
  Value draws = Value::Arr();
  while (pos < items.size() && items[pos].batch < endBatch) {
    const Item& first = items[pos++];
    Value draw = toJson(first, k);
    if (first.kind == Item::SPRITE) {
      Value at = Value::Arr();
      at.push(nums({first.x / k, first.y / k}));
      while (pos < items.size()) {
        const Item& next = items[pos];
        if (next.batch != first.batch || next.kind != first.kind || next.name != first.name ||
            next.color != first.color || next.alpha != first.alpha || next.size != first.size || next.rot != first.rot ||
            !near(next.sx, first.sx, 1e-5) || !near(next.sy, first.sy, 1e-5) ||
            next.top > -1e9 || next.bottom < 1e9 || first.top > -1e9 || first.bottom < 1e9) break;
        at.push(nums({next.x / k, next.y / k}));
        pos++;
      }
      draw.set("at", std::move(at));
    }
    draws.push(std::move(draw));
  }
  return draws;
}

SimEvent parseEvent(const Value& v) {
  SimEvent e;
  const std::string& type = str(v, "type");
  const Value* cells = nullptr;
  e.playerId = int(num(v, "playerId"));
  e.lines = int(num(v, "lines"));
  if (type == "piece_lock") {
    e.type = SimEvent::PIECE_LOCK;
    e.pieceType = int(num(v, "typeId"));
    cells = v.find("blocks");
  } else if (type == "line_clear") {
    e.type = SimEvent::LINE_CLEAR;
    cells = v.find("clearCells");
  } else {
    e.type = type == "garbage_cancelled" ? SimEvent::GARBAGE_CANCELLED : type == "garbage_sent" ? SimEvent::GARBAGE_SENT : SimEvent::PLAYER_KO;
  }
  for (size_t i = 0; cells && i < cells->arr.size(); i++) e.cells.push({int8_t(cells->arr[i].arr[0].num), int8_t(cells->arr[i].arr[1].num)});
  return e;
}

// Plays the frames of a line. `onFrame` gets each frame's index and draws; an
// error ends the line.
template <class F>
std::string play(const Value& line, F onFrame) {
  const Value &surface = *line.find("surface"), &safe = *surface.find("safe");
  Host host(uint32_t(num(line, "seed")));
  const PlayerSpec none = {0, 1};
  auto game = std::make_unique<Game>(&none, 0, 0);
  SceneInput in;
  in.widthPx = num(surface, "w"); in.heightPx = num(surface, "h"); in.scale = num(surface, "scale");
  in.safeL = num(safe, "l"); in.safeT = num(safe, "t"); in.safeR = num(safe, "r"); in.safeB = num(safe, "b");
  in.reducedMotion = line.find("reducedMotion")->b;
  std::vector<Named> names;
  const AtlasPage* page = nullptr;

  const std::vector<Value>& frames = line.find("frames")->arr;
  for (size_t f = 0; f < frames.size(); f++) {
    const Value &frame = frames[f], &state = *frame.find("state");
    in.game = state.type == Value::OBJ ? game.get() : nullptr;
    if (in.game && !loadState(state, *game)) return "frame " + std::to_string(f) + ": not an engine state";
    const std::vector<Value>& seats = frame.find("seats")->arr;
    in.seatCount = int(seats.size());
    for (size_t i = 0; i < seats.size(); i++) {
      const Value& s = seats[i];
      in.seats[i] = {int(num(s, "id")), str(s, "name"), int(num(s, "color")), int(num(s, "level")), s.find("disconnected")->b, str(s, "claimUrl")};
      game->seats[i].board.gridVersion = uint32_t(frame.find("versions")->arr[i].num);
    }
    std::vector<SimEvent> events;
    for (const Value& e : frame.find("events")->arr) events.push_back(parseEvent(e));
    in.events = events.data();
    in.eventCount = events.size();
    const std::string& screen = str(frame, "screen");
    in.screen = screen == "results" ? Screen::Results : screen == "lobby" ? Screen::Lobby : Screen::Game;
    in.ambient = in.screen == Screen::Lobby;
    in.winnerId = -1;
    if (num(frame, "winnerId", -1) >= 0) in.winnerId = in.seats[int(num(frame, "winnerId"))].id;
    while (in.ambient && f && in.fxMs + 50 < num(frame, "fxMs")) {
      in.fxMs += 50;
      host.scene.build(in);
    }
    in.fxMs = num(frame, "fxMs");
    host.draw(in);

    if (page != host.scene.wantedAtlas()) names = namesOf(*(page = host.scene.wantedAtlas()));
    std::vector<Item> items;
    if (!readBack(host, *page, names, items)) return "frame " + std::to_string(f) + ": unreadable quads";
    const std::string error = onFrame(f, items);
    if (!error.empty()) return "frame " + std::to_string(f) + ": " + error;

    in.eventCount = 0;
    if (host.build(in)) return "frame " + std::to_string(f) + ": drawn again although nothing moved";
  }
  // The room goes on: no frame without news allocates.
  const size_t before = allocations;
  for (int i = 0; i < 60; i++) {
    in.fxMs += 16;
    host.scene.build(in);
  }
  if (allocations != before) return std::to_string(allocations - before) + " allocations in 60 steady frames";
  return "";
}

Value recompute(const Value& line) {
  Value out = line;
  const double k = num(*line.find("surface"), "scale");
  Value frames = Value::Arr();
  std::string previous[MAX_PLAYERS];
  const std::string error = play(line, [&](size_t f, const std::vector<Item>& items) {
    Value frame = line.find("frames")->arr[f], boards = Value::Arr();
    size_t pos = 0;
    for (size_t i = 0; i < frame.find("seats")->arr.size(); i++) {
      Value board = recordDraws(items, pos, int(i + 1), k);
      const std::string encoded = canonical_stringify(board);
      boards.push(previous[i] == encoded ? Value::Null() : std::move(board));
      previous[i] = encoded;
    }
    frame.set("draws", recordDraws(items, pos, BATCHES, k));
    frame.set("boards", std::move(boards));
    frames.push(std::move(frame));
    return std::string();
  });
  if (!error.empty()) std::fprintf(stderr, "--record: %s: %s\n", str(line, "name").c_str(), error.c_str());
  out.set("frames", frames);
  out.set("native", Value::Bool(true));   // the web's recording has no such field: KNOWN is over
  return out;
}

int replay(const std::string& path) {
  std::ifstream in(path);
  if (!in) { std::fprintf(stderr, "cannot open %s\n", path.c_str()); return 2; }
  int lines = 0, frames = 0, failures = 0;
  for (std::string text; std::getline(in, text);) {
    lines++;
    Value line;
    std::string err;
    if (!corpus::read_line(text, line, &err)) { std::fprintf(stderr, "line %d: %s\n", lines, err.c_str()); return 2; }
    const double k = num(*line.find("surface"), "scale");
    const std::string& name = str(line, "name");
    const std::vector<Value>& recorded = line.find("frames")->arr;
    std::vector<const Value*> boards(MAX_PLAYERS, nullptr);
    const std::string error = play(line, [&](size_t f, const std::vector<Item>& actual) {
      frames++;
      std::vector<Item> expected;
      const std::vector<Value>& settled = recorded[f].find("boards")->arr;
      for (size_t i = 0; i < settled.size(); i++) {
        if (settled[i].type == Value::ARR) boards[i] = &settled[i];
        parseDraws(*boards[i], k, expected);
      }
      parseDraws(*recorded[f].find("draws"), k, expected);
      settle(expected, num(*line.find("surface"), "w"));
      return compare(line, f, expected, actual);
    });
    if (error.empty()) continue;
    failures++;
    std::fprintf(stderr, "FAIL line %d (%s) %s\n", lines, name.c_str(), error.c_str());
  }
  std::printf("%s: %d scenarios, %d frames, %d failed\n", &CORPUS[1], lines, frames, failures);
  return lines == 0 || failures ? 1 : 0;
}

// ---- what the web cannot record ----------------------------------------------

int failed = 0;
#define EXPECT(condition) \
  do { if (!(condition)) { failed++; std::fprintf(stderr, "FAIL scene_check.cc:%d: %s\n", __LINE__, #condition); } } while (0)

SceneInput surface(double w, double h, double scale = 1) {
  SceneInput in;
  in.widthPx = w; in.heightPx = h; in.scale = scale; in.fxMs = 1000;
  return in;
}

// Falling pieces behind the TV lobby: there at once, due every 33 ms, off on request.
void ambient() {
  Host host(3);
  SceneInput in = surface(1920, 1080);
  in.ambient = true;
  host.draw(in);
  const Quads& q = host.batches[DYNAMIC];
  EXPECT(q.count() >= 15 * 3 && q.count() <= 15 * 4);
  size_t visible = 0;
  for (const Vertex& v : q.v) visible += v.y > -1 && v.y < 1;
  EXPECT(visible > q.v.size() / 4);
  std::map<uint32_t, int> sprites;
  for (const Vertex& v : q.v) sprites[uint32_t(v.u) << 16 | v.v]++;
  EXPECT(sprites.size() > 30);   // six types in many sizes
  // .14 to .22, behind the canvas' own .24.
  for (const Vertex& v : q.v) EXPECT(v.c[3] >= 8 && v.c[3] <= 14);
  const std::vector<Vertex> before = q.v;
  in.fxMs += 20;
  EXPECT(!host.build(in));
  in.fxMs += 20;
  EXPECT(host.build(in));
  for (size_t i = 0; i < before.size(); i++) EXPECT(q.v[i].x == before[i].x && q.v[i].y < before[i].y);
  const size_t allocated = allocations;
  for (int i = 0; i < 3000; i++) { in.fxMs += 40; host.scene.build(in); }   // long enough to start over at the top
  EXPECT(allocations == allocated && host.scene.batch(DYNAMIC).count() >= 15 * 3);
  in.reducedMotion = true;
  EXPECT(host.build(in) && q.count() == 0);
  in.fxMs += 100;
  EXPECT(!host.build(in));
}

// Every slot inside the texture and clear of the others, on any surface.
void slots() {
  const double surfaces[][3] = {{1920, 1080, 1}, {1280, 720, 1}, {3840, 2160, 2}, {3840, 2160, 1}, {2560, 1080, 1}, {1600, 1200, 1},
                                {768, 1024, 1}, {390, 844, 3}, {667, 375, 2}, {5120, 2880, 2}};
  for (const auto& s : surfaces) {
    for (int players = 1; players <= MAX_PLAYERS; players++) {
      Host host(1);
      SceneInput in = surface(s[0], s[1], s[2]);
      in.screen = Screen::Game;
      in.seatCount = players;
      for (int i = 0; i < players; i++) in.seats[i] = {i + 1, "Fabulous Chicken", i, 1, true, "https://hexstacker.com/ABCD"};
      host.draw(in);
      TextSlots& text = host.scene.text();
      EXPECT(text.requests.empty() && text.width <= 4096 && text.height <= text.width);
      EXPECT(int(host.texts.size()) == TextSlots::of(players, TextSlots::NAME));
      for (const Placed& a : host.texts) {
        EXPECT(uint32_t(a.at.x + a.at.w) < text.width && uint32_t(a.at.y + a.at.h) < text.height && a.at.x > 0 && a.at.y > 0);
        for (const Placed& b : host.texts)
          EXPECT(&a == &b || a.at.x + a.at.w < b.at.x || b.at.x + b.at.w < a.at.x || a.at.y + a.at.h < b.at.y || b.at.y + b.at.h < a.at.y);
      }
    }
  }
}

void requests() {
  Host host(1);
  SceneInput in = surface(1920, 1080);
  in.screen = Screen::Game;
  in.seatCount = 2;
  in.seats[0] = {1, "Ann", 0, 1, true, "https://hexstacker.com/ABCD?claim=1"};
  in.seats[1] = {2, "Ben", 1, 1, false, {}};
  host.draw(in);
  in.fxMs += 500;   // the boards fade in
  host.draw(in);
  TextSlots& text = host.scene.text();
  const size_t overlay = host.batches[OVERLAY_TEXT].count();

  // Another code must not leave the old one standing. The string that stands in for it needs no host.
  in.seats[0].claimUrl = "https://hexstacker.com/WXYZ?claim=1";
  EXPECT(host.build(in) && text.requests.size() == 1 && host.batches[OVERLAY_TEXT].count() == overlay - 1);
  const int id = text.requests[0].id;
  text.requests.clear();
  // An answer to a question since replaced.
  in.seats[0].claimUrl = "https://hexstacker.com/EFGH?claim=1";
  host.build(in);
  EXPECT(text.place(id, 10, 10, 0) == nullptr && text.place(text.requests[0].id, 10, 10, 0) != nullptr && text.place(0, 10, 10, 0) == nullptr);
  EXPECT(host.build(in) && host.batches[OVERLAY_TEXT].count() == overlay);
  text.requests.clear();

  // A name keeps its bitmap until the next one is there; one too big comes again, smaller.
  const size_t words = host.batches[STATIC_TEXT].count();
  in.seats[1].name = "Benjamin";
  EXPECT(!host.build(in) && text.requests.size() == 1 && host.batches[STATIC_TEXT].count() == words);
  const TextRequest name = text.requests[0];
  text.requests.clear();
  EXPECT(text.place(name.id, 4000, 90, 70) == nullptr && text.requests.size() == 1 && text.requests[0].px < name.px / 4);
  text.requests.clear();

  // A script whose font is taller than the slot settles for a smaller size.
  in.seats[0].name = "\u540d\u524d";
  int asked = 0;
  for (int i = 0; i < 40; i++) {
    host.build(in);
    for (const TextRequest& r : std::exchange(text.requests, {})) {
      asked++;
      text.place(r.id, uint32_t(r.px * 2), uint32_t(r.px * 1.9), int(r.px));
    }
  }
  EXPECT(asked > 1 && asked < 5);

  // The texture went with the surface, or the language changed.
  const uint32_t texture = text.texture;
  host.scene.resetText();
  host.scene.redraw();
  EXPECT(host.build(in) && text.texture != texture && text.requests.size() == size_t(TextSlots::of(2, TextSlots::NAME)) - 1);
  EXPECT(host.batches[STATIC_TEXT].count() == 0 && host.batches[OVERLAY_TEXT].count() == 0 && host.batches[0].count() > 0);
  host.scene.setAtlas(nullptr);
  EXPECT(host.build(in) && host.batches[0].count() == 0 && host.batches[DYNAMIC].count() == 0);
}

// Names of every length, and the stats beside them, are drawn from bitmaps close to
// their size. So are the short stats of the next match after long ones that had to shrink.
void fits() {
  for (const int players : {2, 4, 6, 8}) {
    PlayerSpec specs[MAX_PLAYERS];
    for (int i = 0; i < players; i++) specs[i] = {i + 1, 1};
    const auto game = std::make_unique<Game>(specs, players, 1);
    game->init();
    for (size_t length = 1; length < 40; length++) {
      const std::string name(length, 'a');
      Host host(1);
      SceneInput in = surface(1920, 1080);
      in.screen = Screen::Game;
      in.game = game.get();
      in.seatCount = players;
      for (int i = 0; i < players; i++) in.seats[i] = {i + 1, name, i, 1, false, {}};
      for (const int lines : {1040, 0}) {
        for (int i = 0; i < players; i++) game->seats[i].board.lines = lines;
        host.draw(in);
        for (const std::string& start : {name, std::string("Lv ")}) {
          const Quad quad = quadAt(host.batches[STATIC_TEXT], start == name ? 0 : 1);
          // A clock beside a name changes that seat's available width. The
          // same name can now have several bitmaps, so follow this quad's UV.
          const auto placed = std::find_if(host.texts.begin(), host.texts.end(), [&](const Placed& p) {
            return near(quad.c[0].uv.x, p.at.x + 1, .1) && near(quad.c[0].uv.y, p.at.y + 1, .1);
          });
          EXPECT(placed != host.texts.end());
          if (placed == host.texts.end()) continue;
          EXPECT(placed->text.rfind(start, 0) == 0);
          const double scale = (quad.c[3].at.y - quad.c[0].at.y) / (placed->at.h - 2);
          EXPECT(scale > .895 && scale < 1.015);
        }
      }
    }
  }
}

bool same(const Quads& a, const Quads& b) {
  return a.v.size() == b.v.size() && (a.v.empty() || !std::memcmp(a.v.data(), b.v.data(), a.v.size() * sizeof(Vertex)));
}

// A gap in the falling stack first blinks at its final position.
void gapAfterClear() {
  const PlayerSpec player = {1, 1};
  const auto game = std::make_unique<Game>(&player, 1, 1);
  game->init();
  Board& b = game->seats[0].board;
  SeatPicture picture;
  readSeat(*game, 0, picture);
  b.piece = Piece();
  for (int8_t col = 0; col < COLS; col++) {
    b.grid[TOTAL_ROWS - 1][col] = 1;
    b.clearingCells.push({col, TOTAL_ROWS - 1});
  }
  std::fill_n(b.grid[TOTAL_ROWS - 2], COLS - 1, uint8_t(1));
  b.gridVersion++;
  b.clearingTimer = LINE_CLEAR_DELAY_MS;
  Lock lock;
  b.tick(LINE_CLEAR_DELAY_MS - 1, lock);
  readSeat(*game, 0, picture);
  EXPECT(picture.nearClear.count == 0);
  b.tick(1, lock);
  readSeat(*game, 0, picture);
  EXPECT(picture.nearClear.count == 1);
  EXPECT(picture.nearClear[0].col == COLS - 1 && picture.nearClear[0].row == VISIBLE_ROWS - 1);
}

// One input at a time on boards where nothing else moves. It has to show at once,
// and every frame after it has to be what a forced redraw paints.
void changes() {
  using Change = std::function<void(Game&, SceneInput&)>;
  const Change nothing = [](Game&, SceneInput&) {};
  const auto gone = [](const char* url) {
    return [url](Game&, SceneInput& in) { in.seats[0].disconnected = true; in.seats[0].claimUrl = url; };
  };
  const auto before = [](Change change) {
    return [change](Game& g, SceneInput& in) { change(g, in); in.game = nullptr; };
  };
  const Change back = [](Game&, SceneInput& in) { in.seats[0].disconnected = false; in.seats[0].claimUrl = {}; };
  // `first` is on the screen already. `moves`: a clock moves it.
  struct Case { const char* name; Change first, change; bool moves = false; };
  const Case cases[] = {
      {"piece", nothing, [](Game& g, SceneInput&) { g.seats[0].board.piece.anchorCol--; }},
      {"grid", nothing, [](Game& g, SceneInput&) { g.seats[0].board.grid[TOTAL_ROWS - 1][0] = 1; g.seats[0].board.gridVersion++; }},
      {"hold", nothing, [](Game& g, SceneInput&) { g.seats[0].board.hold = 3; }},
      {"next", nothing, [](Game& g, SceneInput&) { uint8_t& type = g.seats[0].board.next[2]; type = type % PIECE_TYPES + 1; }},
      {"ready rows", nothing, [](Game& g, SceneInput&) { g.seats[0].board.pending.push({2, 0, 1, 0}); }},
      {"incoming", nothing, [](Game& g, SceneInput&) { g.seats[0].queue.push({2, 0, 1, 2000}); }},
      {"countdown", [](Game& g, SceneInput&) { g.seats[0].queue.push({2, 0, 1, 2000}); }, nothing, true},
      {"partly cancelled", [](Game& g, SceneInput&) { g.seats[0].board.pending.push({2, 0, 1, 0}); },
       [](Game& g, SceneInput&) { g.seats[0].board.pending[0].lines = 1; }},
      {"gap", [](Game& g, SceneInput&) {
         std::fill_n(g.seats[0].board.grid[TOTAL_ROWS - 1], COLS - 1, uint8_t(1));
         g.seats[0].board.gridVersion++;
       }, nothing, true},
      {"clear", [](Game& g, SceneInput&) {
         Board& b = g.seats[0].board;
         for (int8_t c = 0; c < COLS; c++) { b.grid[TOTAL_ROWS - 1][c] = 1; b.clearingCells.push({c, TOTAL_ROWS - 1}); }
         b.clearingTimer = LINE_CLEAR_DELAY_MS;
         b.gridVersion++;
       }, nothing, true},
      {"second", nothing, [](Game& g, SceneInput&) { g.elapsed += 1000; }},
      {"level", nothing, [](Game& g, SceneInput&) { g.seats[0].board.startLevel = 11; }},
      {"colour", nothing, [](Game&, SceneInput& in) { in.seats[0].color = 5; }},
      {"knocked out", [](Game& g, SceneInput&) { g.seats[0].board.piece.type = 0; }, [](Game& g, SceneInput&) { g.seats[0].board.alive = false; }},
      {"disconnected", nothing, gone("")},
      {"disconnected, code", nothing, gone("https://hexstacker.com/ABCD")},
      {"back", gone(""), back},
      {"disconnected before the match", before(nothing), gone("")},
      {"back before the match", before(gone("")), back},
      {"level before the match", before(nothing), [](Game&, SceneInput& in) { in.seats[1].level = 11; }},
      {"start", before(nothing), [](Game& g, SceneInput& in) { in.game = &g; }},
  };
  for (const Case& test : cases) {
    const PlayerSpec players[] = {{1, 1}, {2, 1}};
    const auto game = std::make_unique<Game>(players, 2, 1);
    game->init();
    Host host(1);
    SceneInput in = surface(1920, 1080);
    in.screen = Screen::Game;
    in.game = game.get();
    in.seatCount = 2;
    for (int i = 0; i < 2; i++) in.seats[i] = {i + 1, "Ann", i, 1, false, {}};
    const auto tick = [&] {
      in.fxMs += 16;
      game->elapsed += 16;
      for (GarbageBatch& g : game->seats[0].queue) g.msLeft -= 16;
      game->seats[0].board.clearingTimer -= 16;
    };
    test.first(*game, in);
    host.draw(in);
    if (!in.game) {   // the boards fade in
      in.fxMs += 500;
      host.draw(in);
    }
    tick();
    std::string error;
    if (host.build(in) != test.moves) error = test.moves ? "stands still" : "is no quiet board";
    test.change(*game, in);
    for (int frame = 0; frame < 20 && error.empty(); frame++) {
      tick();
      if (frame == 10) host.draw(in);   // the strings and codes it asked for
      if (!host.build(in) && frame == 0) error = "not drawn";
      host.scene.redraw();
      host.scene.build(in);
      for (int i = 0; i < BATCHES; i++) {
        if (!same(host.batches[size_t(i)], host.scene.batch(i))) error += " frame " + std::to_string(frame) + " has an old batch " + std::to_string(i);
      }
    }
    if (error.empty()) continue;
    failed++;
    std::fprintf(stderr, "FAIL changes: %s: %s\n", test.name, error.c_str());
  }
}

// A match that ends in the middle of everything leaves nothing behind: not in the
// results once they stand, not in the next match, whenever that starts. Without any
// results: a hidden display saw neither them nor the lobby.
void transitions() {
  const PlayerSpec players[] = {{1, 1}, {2, 1}};
  SimEvent triple;
  triple.type = SimEvent::LINE_CLEAR;
  triple.playerId = 1;
  triple.lines = 3;
  for (int8_t col = 0; col < COLS; col++) triple.cells.push({col, TOTAL_ROWS - 1});

  for (const int resultsMs : {0, 96, 960}) {
    const auto first = std::make_unique<Game>(players, 2, 1), second = std::make_unique<Game>(players, 2, 2);
    first->init();
    second->init();
    Host host(1), fresh(1);
    SceneInput in = surface(1920, 1080);
    in.screen = Screen::Game;
    in.game = first.get();
    in.seatCount = 2;
    for (int i = 0; i < 2; i++) in.seats[i] = {i + 1, "Ann", i, 1, false, {}};
    Board& board = first->seats[0].board;
    board.pending.push({2, 0, 1, 0});
    host.draw(in);
    // A rise, a tray on its way, confetti and TRIPLE!. Then the winner's tiles and the fade.
    board.pending.clear();
    board.grid[TOTAL_ROWS - 1][0] = GARBAGE_CELL;
    board.gridVersion++;
    board.hold = 3;
    in.fxMs += 16;
    in.events = &triple;
    in.eventCount = 1;
    host.draw(in);
    in.eventCount = 0;
    if (resultsMs) in.screen = Screen::Results;
    in.winnerId = 1;
    for (int ms = 0; ms < resultsMs; ms += 16) {
      in.fxMs += 16;
      EXPECT(host.build(in) || ms > 820);
    }
    if (resultsMs > 820) {
      in.fxMs += 16;
      EXPECT(!host.build(in));
      for (const Quads& q : host.batches) EXPECT(q.count() == 0);
    }

    in.screen = Screen::Game;
    in.winnerId = -1;
    for (int frame = 0; frame < 20; frame++) {
      in.game = frame < 3 ? nullptr : second.get();   // the countdown has no match yet
      in.fxMs += 16;
      host.draw(in);
      fresh.draw(in);
      for (int i = 0; i < BATCHES; i++) EXPECT(same(host.batches[size_t(i)], fresh.batches[size_t(i)]));
    }
  }
}

// The dim of a countdown is the host's and reaches the screen some frames after the
// boards. Whatever came before, nothing of them shows until then.
void fadesIn() {
  const PlayerSpec player = {1, 1};
  const auto last = std::make_unique<Game>(&player, 1, 1);
  last->init();
  for (const Screen before : {Screen::Lobby, Screen::Results, Screen::Game}) {
    Host host(1);
    SceneInput in = surface(1920, 1080);
    in.seatCount = 1;
    in.seats[0] = {1, "Ann", 0, 1, false, {}};
    if (before != Screen::Lobby) {
      in.screen = Screen::Game;
      in.game = last.get();
      host.draw(in);
    }
    in.screen = before;
    host.draw(in);
    in.fxMs += 600;
    host.draw(in);

    in.screen = Screen::Game;
    in.game = nullptr;
    in.fxMs += 16;
    EXPECT(host.build(in));
    for (const Quads& q : host.batches) EXPECT(q.count() == 0);
    int covered = 255;
    for (int ms = 16; ms < 500; ms += 16) {
      in.fxMs += 16;
      EXPECT(host.build(in));
      const Quads& q = host.batches[DYNAMIC];   // the cover comes last
      EXPECT(q.count() > 0 && host.batches[0].count() > 0);
      const int alpha = q.v.back().c[3];
      EXPECT(alpha <= covered && (ms > 100 || alpha > 250));
      covered = alpha;
    }
    EXPECT(covered < 30);
    in.fxMs += 16;
    EXPECT(host.build(in));
    in.fxMs += 16;
    EXPECT(!host.build(in));
  }

  // A hidden display draws no frames, but its countdown runs out: the match is not covered.
  Host host(1), fresh(1);
  SceneInput in = surface(1920, 1080);
  in.screen = Screen::Game;
  in.seatCount = 1;
  in.seats[0] = {1, "Ann", 0, 1, false, {}};
  host.draw(in);
  in.fxMs += 16;
  in.game = last.get();
  host.draw(in);
  fresh.draw(in);
  for (int i = 0; i < BATCHES; i++) EXPECT(same(host.batches[size_t(i)], fresh.batches[size_t(i)]));
}

// One page per surface, whoever joins.
void pages() {
  const auto pageOf = [](double w, double h, double scale, int players) {
    Host host(1);
    SceneInput in = surface(w, h, scale);
    in.screen = players ? Screen::Game : Screen::Lobby;
    in.seatCount = players;
    host.draw(in);
    return std::string(host.scene.wantedAtlas()->name);
  };
  for (const int players : {0, 1, 8}) {
    EXPECT(pageOf(1920, 1080, 1, players) == "atlas-1x");
    EXPECT(pageOf(3840, 2160, 2, players) == "atlas-full");
  }
  // A change in the board fit must not blur the one-pixel ghost outline.
  for (const Surface& s : {Surface{1920, 1080, 1, 0, 0, 0, 0}, Surface{1920, 1080, 1, 96, 54, 96, 54},
                           Surface{1920, 1080, 1, 80, 60, 80, 60}, Surface{3840, 2160, 2, 160, 120, 160, 120}}) {
    const auto& page = ATLAS_PAGES[s.scale == 2];
    Quads unused(1, 1, 1, 1, 0);
    Canvas canvas{unused, page, s.scale};
    for (int n = 1; n <= MAX_PLAYERS; n++) {
      const double height = computeLayout(s, n).tileH;
      const auto tile = canvas.tile(height);
      EXPECT(tile.scale == 1 && near(tile.rung.tile, height * s.scale, .75));
    }
  }
}

// The last flight frame and the first countdown frame must use the same
// sprite scale, including when a smaller atlas rung fits the stack best.
void garbageLanding() {
  const auto check = [](const Surface& s, int players) {
    const Layout layout = computeLayout(s, players);
    const AtlasPage& page = ATLAS_PAGES[0];
    Quads q(float(s.widthPx), float(s.heightPx), page.w, page.h, 1);
    Canvas canvas{q, page, s.scale};
    SeatPicture receiver;
    receiver.incoming.push({1, 0, GARBAGE_COUNTDOWN_MS});
    StackView stack;
    const int colors[MAX_PLAYERS] = {};
    const auto height = [&](double remaining) {
      q.clear();
      receiver.incoming[0].msLeft = remaining;
      drawStack(canvas, layout, 1, receiver, 0, colors, false, stack);
      EXPECT(q.count() == 1 && !q.dropped);
      if (!q.count()) return 0.;
      const Quad tile = quadAt(q, 0);
      return std::hypot(tile.c[3].at.x - tile.c[0].at.x, tile.c[3].at.y - tile.c[0].at.y);
    };
    const double flying = height(GARBAGE_COUNTDOWN_MS + .001);
    EXPECT(near(flying, height(GARBAGE_COUNTDOWN_MS), .01));
  };
  check({1280, 720, 1, 0, 0, 0, 0}, 3);
  check({1920, 1080, 1, 96, 54, 96, 54}, 8);
  check({1920, 1080, 1, 80, 60, 80, 60}, 8);
}

// Everything at once still fits the batches.
void capacity() {
  PlayerSpec players[MAX_PLAYERS];
  for (int i = 0; i < MAX_PLAYERS; i++) players[i] = {i + 1, 1};
  const auto game = std::make_unique<Game>(players, MAX_PLAYERS, 1);   // larger than emscripten's stack
  game->init();
  Host host(1);
  SceneInput in = surface(1920, 1080);
  in.screen = Screen::Game;
  in.game = game.get();
  in.seatCount = MAX_PLAYERS;
  std::vector<SimEvent> events;
  for (int i = 0; i < MAX_PLAYERS; i++) {
    in.seats[i] = {i + 1, "Ann", i, 1, true, "https://hexstacker.com/ABCD"};
    Seat& seat = game->seats[i];
    seat.board.alive = i == 0;
    std::fill(&seat.board.grid[0][0], &seat.board.grid[0][0] + TOTAL_ROWS * COLS, uint8_t(1));
    seat.board.gridVersion++;
    for (int n = 0; n < 9; n++) seat.queue.push({3, 0, 1, n % 2 ? 1500. : 3300.});
    SimEvent e;
    e.type = SimEvent::LINE_CLEAR;
    e.playerId = i + 1;
    e.lines = 3;
    for (int cell = 0; cell < 27; cell++) e.cells.push({int8_t(cell % COLS), int8_t(cell / COLS)});
    events.push_back(e);
  }
  in.events = events.data();
  in.eventCount = events.size();
  host.draw(in);
  in.screen = Screen::Results;
  in.winnerId = 1;
  host.draw(in);
  in.fxMs += 100;
  host.draw(in);
  for (const Quads& q : host.batches) EXPECT(q.dropped == 0);
  EXPECT(host.batches[DYNAMIC].count() > 2500);
}

}  // namespace

int main(int argc, char** argv) {
  std::string fixtures, out;
  if (corpus::wants_record(argc, argv, &fixtures, &out)) return corpus::record(fixtures + CORPUS, out + CORPUS, recompute);
  if (argc != 2) { std::fprintf(stderr, "usage: %s <fixtures>\n", argv[0]); return 2; }
  for (const auto check : {ambient, slots, requests, fits, gapAfterClear, changes, transitions, fadesIn, pages, garbageLanding, capacity}) check();
  return replay(argv[1] + std::string(CORPUS)) || failed ? 1 : 0;
}
