#include "hex/text_slots.h"

#include <algorithm>

#include "hex/layout.h"
#include "hex/theme.h"

namespace hex {

namespace {

// Where a canvas's other baselines lie above the alphabetic one, in em: Outfit's
// ascent of 1 and descent of .26, scaled to one em.
constexpr double EM_TOP = 1 / 1.26, EM_MIDDLE = EM_TOP - .5;

// The popups are rasterised at the peak of their animation.
constexpr double POPUP_PEAK = 1.2;

TextRequest string(const char* key, double px, int weight, uint32_t color, double spacing = 0, double outline = 0) {
  TextRequest r;
  r.parts = {{key, -1, {}}};
  r.px = px;
  r.weight = weight;
  r.color = color;
  r.spacing = spacing;
  r.outline = outline;
  return r;
}

}  // namespace

void TextSlots::ask(Slot& s) {
  s.pending = s.wanted.id = ++lastId;
  requests.push_back(s.wanted);
}

void TextSlots::drop(Slot& s) {
  if (s.bitmap.w) revision++;
  s.bitmap = {};
}

void TextSlots::reset(const Layout& l, double k, int seatCount) {
  requests.clear();
  for (Slot& s : slots) s = Slot();
  const BoardRects& b = l.boards[0];
  const Header header = fitHeader(l, b, 1, 1);

  // A slot holds its string at 90 % of the size it shrinks to, or squeezed to half;
  // what is longer comes smaller.
  struct Box { int slot, w, h; };
  std::vector<Box> boxes;
  const auto reserve = [&](int slot, double w, double px) {
    const int margin = 2 * textMargin(slots[slot].wanted);
    boxes.push_back({slot, int(std::ceil(w * k)) + margin, int(std::ceil(px * k * 1.5)) + margin});
  };
  const auto fixed = [&](int slot, double w, double px, TextRequest r) {
    r.px *= k;
    r.outline *= k;
    slots[slot].wanted = std::move(r);
    reserve(slot, w, px);
  };
  const auto squeezed = [&](int slot, const Text& t, int weight, uint32_t color, double spacing = 0) {
    static const char* const KEYS[] = {"hud_hold", "hud_next", "hud_empty", "ko", "disconnected", "scan_to_rejoin"};
    fixed(slot, std::min(t.maxWidth > 0 ? t.maxWidth * 2 : 1e9, t.px * (slot == KO ? 3.5 : 12)), t.px,
          string(KEYS[slot], t.px, weight, color, spacing));
  };
  squeezed(HOLD, b.holdLabel, 650, theme::TEXT_PRIMARY);
  squeezed(NEXT, b.nextLabel, 650, theme::TEXT_PRIMARY);
  squeezed(EMPTY, b.holdEmpty, 550, theme::TEXT_SECONDARY);
  squeezed(KO, b.ko, 800, theme::KO_TEXT);
  // White: drawn in the colour of the player.
  squeezed(DISCONNECTED, b.disconnected, 650, theme::TEXT_WHITE, .1);
  squeezed(SCAN, b.qrLabel, 650, theme::TEXT_WHITE, .1);

  const double popup = l.popupPx * POPUP_PEAK, outline = l.cellSize * .07 * POPUP_PEAK;
  fixed(DOUBLE, popup * 8, popup, string("double", popup, 900, theme::TEXT_PRIMARY, 0, outline));
  fixed(TRIPLE, popup * 8, popup, string("triple", popup, 900, theme::TRIPLE, 0, outline));
  for (int i = DIGITS; i <= COLON; i++) {
    TextRequest r = string(nullptr, l.timer.px, 800, theme::TEXT_PRIMARY);
    r.parts[0].literal = i == COLON ? ":" : std::string(1, char('0' + i - DIGITS));
    fixed(i, l.timer.px, l.timer.px, std::move(r));
  }
  for (int seat = 0; seat < seatCount; seat++) {
    for (const Item item : {NAME, STATS}) {
      const double px = (item == NAME ? header.name : header.stats).px;
      const bool narrow = item == STATS && l.mode != Mode::Compact;
      slots[of(seat, item)].wanted.px = px * k;
      reserve(of(seat, item), l.boards[seat].headerWidth * (narrow ? .47 : 1) / .9, px);
    }
    const int code = int(b.qrCode.w * k + .5);
    slots[of(seat, QR)].wanted.px = code;
    boxes.push_back({of(seat, QR), code, code});
  }

  // Shelves, the tallest boxes first, a pixel apart. Some texture is always wide enough.
  std::stable_sort(boxes.begin(), boxes.end(), [](const Box& a, const Box& b) { return a.h > b.h; });
  for (width = 1024;; width *= 2) {
    int x = 1, y = 1, shelf = 0;
    bool fits = true;
    for (const Box& box : boxes) {
      if (x + box.w + 1 > int(width)) { x = 1; y += shelf + 1; shelf = 0; }
      fits &= x + box.w + 1 <= int(width);
      slots[box.slot].area = {uint16_t(x), uint16_t(y), uint16_t(box.w), uint16_t(box.h)};
      x += box.w + 1;
      shelf = std::max(shelf, box.h);
    }
    height = std::max<uint32_t>(1024, uint32_t(y + shelf + 1));
    if (fits && height <= width) break;
  }
  texture++;
  revision++;
  for (int i = 0; i < SEATS; i++) ask(slots[i]);
}

void TextSlots::setName(int seat, std::string_view name, uint32_t color) {
  Slot& s = slots[of(seat, NAME)];
  TextRequest& r = s.wanted;
  if (!r.parts.empty() && r.parts[0].literal == name && r.color == color) return;
  s.maxPx = 1e9;
  r.parts = {{nullptr, -1, std::string(name)}};
  r.weight = 800;
  r.color = color;
  ask(s);
}

void TextSlots::setStats(int seat, int level, int lines) {
  Slot& s = slots[of(seat, STATS)];
  if (s.level == level && s.lines == lines) return;
  s.level = level;
  s.lines = lines;
  s.maxPx = 1e9;
  TextRequest& r = s.wanted;
  r.parts = {{"hud_level", level, {}}, {nullptr, -1, "  \u00b7  "}, {"n_lines", lines, {}}};
  r.weight = 550;
  r.color = theme::TEXT_SECONDARY;
  ask(s);
}

void TextSlots::setQr(int seat, std::string_view url) {
  Slot& s = slots[of(seat, QR)];
  if (s.wanted.qr == url) return;
  s.wanted.qr = std::string(url);
  s.pending = 0;
  drop(s);
  if (!url.empty() && s.wanted.px > 0) ask(s);
}

const Sprite* TextSlots::place(int id, uint32_t w, uint32_t h, int baseline) {
  for (Slot& s : slots) {
    if (!id || s.pending != id) continue;
    s.pending = 0;
    if (w > s.area.w || h > s.area.h) {
      if (s.wanted.qr.empty() && s.wanted.px > 4) {
        s.maxPx = s.wanted.px *= .98 * std::min({1., double(s.area.w) / w, double(s.area.h) / h});
        ask(s);
      }
      return nullptr;
    }
    s.bitmap = {s.area.x, s.area.y, uint16_t(w), uint16_t(h)};
    s.baseline = baseline;
    s.bitmapPx = s.wanted.px;
    s.advance = (w - 2. * textMargin(s.wanted)) / s.wanted.px;
    revision++;
    return &s.bitmap;
  }
  return nullptr;
}

void TextSlots::fit(int slot, double px) {
  Slot& s = slots[slot];
  px = std::min(px, s.maxPx);
  if (s.pending || (px >= s.wanted.px * .9 && px <= s.wanted.px * 1.01)) return;
  s.wanted.px = px;
  ask(s);
}

// `left`: of the string; the bitmap starts its margin earlier. The outermost texels
// are left out, so no sample reaches past the bitmap.
void TextSlots::put(Quads& q, const Slot& s, double left, double baseline, double sx, double sy, bool snap, Color c) const {
  double x = left - textMargin(s.wanted) * sx, y = baseline - s.baseline * sy;
  if (snap) {
    x = std::floor(x + .5);
    y = std::floor(y + .5);
  }
  const Sprite& b = s.bitmap;
  q.rect(float(x + sx), float(y + sy), float(x + (b.w - 1) * sx), float(y + (b.h - 1) * sy),
         b.x + 1.f, b.y + 1.f, b.x + b.w - 1.f, b.y + b.h - 1.f, c);
}

void TextSlots::draw(Quads& q, int slot, const Text& t, double k, Color c) const {
  const Slot& s = slots[slot];
  if (!s.bitmap.w) return;
  const double px = t.px * k, natural = s.advance * px;
  if (!(natural > 0)) return;   // a zero-width name has no ink to fit
  const double w = t.maxWidth > 0 ? std::min(natural, t.maxWidth * k) : natural;
  const double left = t.x * k - (t.align == Align::Left ? 0 : t.align == Align::Center ? w / 2 : w);
  const double up = t.baseline == Baseline::Middle ? EM_MIDDLE : t.baseline == Baseline::Top ? EM_TOP : 0;
  const double scale = px / s.bitmapPx;
  put(q, s, left, t.y * k + up * px, scale * w / natural, scale, true, c);
}

void TextSlots::drawMoving(Quads& q, int slot, double x, double y, double px, Color c) const {
  const Slot& s = slots[slot];
  if (s.bitmap.w) put(q, s, x - s.advance * px / 2, y + EM_MIDDLE * px, px / s.bitmapPx, px / s.bitmapPx, false, c);
}

// Glyph by glyph, so the clock needs no new bitmap each second.
void TextSlots::drawTimer(Quads& q, int seconds, const Text& t, double k) const {
  for (int i = DIGITS; i <= COLON; i++) {
    if (!slots[i].bitmap.w) return;
  }
  int glyphs[12], count = 0;
  const auto number = [&](int n) {   // two digits at least, last one first
    for (int i = 0; i < 2 || n > 0; i++, n /= 10) glyphs[count++] = DIGITS + n % 10;
  };
  number(seconds % 60);
  glyphs[count++] = COLON;
  number(seconds / 60);

  const double px = t.px * k;
  double width = 0;
  for (int i = 0; i < count; i++) width += slots[glyphs[i]].advance;
  if (!(width > 0)) return;
  // Long rounds can add a third minute digit. Keep it inside the same
  // plate, centred on the same line as the two-digit clock.
  const double fit = std::min(1., t.maxWidth * k / (width * px));
  const double baseline = t.y * k - (1 - fit) * px * .335;
  double x = t.x * k - width * px * fit / 2;
  while (count > 0) {
    const Slot& s = slots[glyphs[--count]];
    put(q, s, x, baseline, fit, fit, true, Color::opacity(1));
    x += s.advance * px * fit;
  }
}

void TextSlots::drawQr(Quads& q, int slot, double x, double y, Color c) const {
  q.image(slots[slot].bitmap, float(x), float(y), 1, c);
}

}  // namespace hex
