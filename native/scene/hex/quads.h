// The quad sink of the scene: sprites placed in device pixels in, the vertices
// of one batch out. No Filament, no platform. render/host.cc uploads `v` as it
// is: 4 vertices per quad, drawn through one shared index buffer (0,1,2, 0,2,3).
#pragma once

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <vector>

namespace hex {

// Clip-space position (the material's vertexDomain is device), texel
// coordinate normalised to 0..65535, premultiplied sRGB bytes. The swap chain
// is not sRGB and post-processing is off, so blending equals a 2D canvas.
struct Vertex { float x, y; uint16_t u, v; uint8_t c[4]; };
static_assert(sizeof(Vertex) == 16, "the host declares 16-byte vertices");

// A texel rect in the texture its batch binds (an atlas page or the text texture).
struct Sprite { uint16_t x, y, w, h; };

struct Color {
  uint8_t c[4];
  // The sprite's own colours at opacity a.
  static Color opacity(float a) {
    const uint8_t v = uint8_t(a * 255 + .5f);
    return {{v, v, v, v}};
  }
  // A tint for a white sprite.
  static Color rgb(uint8_t r, uint8_t g, uint8_t b, float a = 1) {
    return {{uint8_t(r * a + .5f), uint8_t(g * a + .5f), uint8_t(b * a + .5f), uint8_t(a * 255 + .5f)}};
  }
};

struct Quads {
  float surfaceW, surfaceH;   // device pixels
  float textureW, textureH;   // texels of the bound texture
  size_t capacity;            // quads the host's vertex buffer holds
  std::vector<Vertex> v;
  uint32_t dropped = 0;       // quads past capacity: the tail is dropped, hex_perf reports it

  Quads(float surfaceW, float surfaceH, float textureW, float textureH, size_t capacity)
      : surfaceW(surfaceW), surfaceH(surfaceH), textureW(textureW), textureH(textureH), capacity(capacity) {}

  size_t count() const { return v.size() / 4; }
  void clear() { v.clear(); }

  // Four corners, clockwise from the top left, each with its texel.
  void quad(const float xy[4][2], const float uv[4][2], Color c) {
    if (count() >= capacity) { dropped++; return; }
    for (int i = 0; i < 4; i++)
      v.push_back({xy[i][0] / surfaceW * 2 - 1, 1 - xy[i][1] / surfaceH * 2,
                   uint16_t(uv[i][0] / textureW * 65535 + .5f),
                   uint16_t(uv[i][1] / textureH * 65535 + .5f),
                   {c.c[0], c.c[1], c.c[2], c.c[3]}});
  }
  void rect(float x0, float y0, float x1, float y1, float u0, float v0, float u1, float v1, Color c) {
    const float xy[4][2] = {{x0, y0}, {x1, y0}, {x1, y1}, {x0, y1}};
    const float uv[4][2] = {{u0, v0}, {u1, v0}, {u1, v1}, {u0, v1}};
    quad(xy, uv, c);
  }

  // The rows between the fractions t0 and t1 of a sprite's height, the sprite
  // scaled uniformly around (cx, cy) with its top left corner on a whole pixel.
  // Two calls split one tile at a moving line.
  void clipV(const Sprite& s, float cx, float cy, float scale, float t0, float t1, Color c) {
    if (t1 <= t0) return;
    const float w = s.w * scale, h = s.h * scale;
    const float x = std::floor(cx - w * .5f + .5f), y = std::floor(cy - h * .5f + .5f);
    rect(x, y + h * t0, x + w, y + h * t1, s.x, s.y + s.h * t0, s.x + s.w, s.y + s.h * t1, c);
  }
  // Whole and on whole pixels, so a tile at scale 1 is as sharp as its bitmap.
  void image(const Sprite& s, float cx, float cy, float scale = 1, Color c = Color::opacity(1)) {
    clipV(s, cx, cy, scale, 0, 1, c);
  }
  // The same placement, cut off below the line y = bottom.
  void clipBottom(const Sprite& s, float cx, float cy, float scale, float bottom, Color c = Color::opacity(1)) {
    const float h = s.h * scale, y = std::floor(cy - h * .5f + .5f);
    clipV(s, cx, cy, scale, 0, std::min(1.f, (bottom - y) / h), c);
  }

  // Scaled, rotated (radians, clockwise on screen) and tinted; not snapped.
  void imageAt(const Sprite& s, float cx, float cy, float sx, float sy, float rot, Color c) {
    const float hw = s.w * sx * .5f, hh = s.h * sy * .5f, co = std::cos(rot), si = std::sin(rot);
    const float k[4][2] = {{-1, -1}, {1, -1}, {1, 1}, {-1, 1}};
    float xy[4][2], uv[4][2];
    for (int i = 0; i < 4; i++) {
      const float px = k[i][0] * hw, py = k[i][1] * hh;
      xy[i][0] = cx + px * co - py * si;
      xy[i][1] = cy + px * si + py * co;
      uv[i][0] = s.x + (k[i][0] + 1) * .5f * s.w;
      uv[i][1] = s.y + (k[i][1] + 1) * .5f * s.h;
    }
    quad(xy, uv, c);
  }

  // A rounded rectangle as nine slices of a white disc. The disc is painted
  // centred in its sprite with a radius of discRadius texels; the corners scale
  // it to `radius`, which is clamped to half the shorter side.
  void rounded(float x, float y, float w, float h, float radius, const Sprite& disc, float discRadius, Color c) {
    radius = std::min(radius, std::min(w, h) * .5f);
    if (radius <= 0) return;
    const float e = disc.w * .5f * radius / discRadius;   // one corner slice on screen, the sprite's margin included
    const float o = e - radius;
    x -= o; y -= o; w += 2 * o; h += 2 * o;
    const float xs[4] = {x, x + e, x + w - e, x + w}, ys[4] = {y, y + e, y + h - e, y + h};
    const float um = disc.x + disc.w * .5f, vm = disc.y + disc.h * .5f;
    const float us[4] = {float(disc.x), um, um, float(disc.x + disc.w)};
    const float vs[4] = {float(disc.y), vm, vm, float(disc.y + disc.h)};
    for (int j = 0; j < 3; j++)
      for (int i = 0; i < 3; i++)
        rect(xs[i], ys[j], xs[i + 1], ys[j + 1], us[i], vs[j], us[i + 1], vs[j + 1], c);
  }

  // A sharp flat-top hexagon as two trapezoids on the white texel. The caller
  // passes the lattice lines (x0 < x1 < x2 < x3 across, top < mid < bottom), so
  // neighbours that pass the same values share their edges exactly and a
  // translucent dim over many cells has neither seams nor twice-blended pixels.
  void hexFill(const Sprite& white, float x0, float x1, float x2, float x3,
               float top, float mid, float bottom, Color c) {
    const float u = white.x + white.w * .5f, t = white.y + white.h * .5f;
    const float uv[4][2] = {{u, t}, {u, t}, {u, t}, {u, t}};
    const float upper[4][2] = {{x1, top}, {x2, top}, {x3, mid}, {x0, mid}};
    const float lower[4][2] = {{x0, mid}, {x3, mid}, {x2, bottom}, {x1, bottom}};
    quad(upper, uv, c);
    quad(lower, uv, c);
  }
};

}  // namespace hex
