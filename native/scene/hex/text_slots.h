// The strings of the game screen. The host rasterises a string once and on change;
// the scene decides which, how big and where, and draws the bitmaps as quads.
//
// The bitmap that answers a request: the string in its final colour, premultiplied
// RGBA. Its width is the string's advance width rounded up, plus textMargin()
// transparent pixels on each side; it is as high as the font needs, plus the same
// margin. Above 1.5 px of height the string is asked for again, smaller. A QR code is exactly px by px, its quiet zone included.
#pragma once

#include <cmath>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "hex/constants.h"
#include "hex/quads.h"

namespace hex {

struct Layout;
struct Text;

// An i18n key with its number (-1: it has none), or a literal.
struct TextPart { const char* key = nullptr; int n = -1; std::string literal; };

struct TextRequest {
  int id = 0;                    // of this request, never used again
  std::vector<TextPart> parts;
  std::string qr;                // instead of parts
  double px = 0;                 // device pixels
  int weight = 0;                // 550, 650, 800 or 900
  uint32_t color = 0;
  double spacing = 0;            // between letters, in em
  double outline = 0;            // px around the glyphs, in theme::BG_BOARD
};
inline int textMargin(const TextRequest& r) { return 2 + int(std::ceil(r.outline)); }

class TextSlots {
 public:
  enum { HOLD, NEXT, EMPTY, KO, DISCONNECTED, SCAN, DOUBLE, TRIPLE, DIGITS, COLON = DIGITS + 10, SEATS };
  enum Item { NAME, STATS, QR, PER_SEAT };
  static int of(int seat, Item item) { return SEATS + seat * PER_SEAT + item; }

  std::vector<TextRequest> requests;   // the caller takes them
  uint32_t width = 0, height = 0;      // of the texture
  uint32_t texture = 0;                // moves when the texture has to be created anew, empty
  uint32_t revision = 0;               // moves with every bitmap placed or taken away

  // Sizes every slot for a layout and asks for everything that is not per seat.
  void reset(const Layout& layout, double scale, int seatCount);

  // Ask only when the content is new. A name or a stats line keeps its old bitmap
  // until the new one is there; a QR code that leads elsewhere does not.
  void setName(int seat, std::string_view name, uint32_t color);
  void setStats(int seat, int level, int lines);
  void setQr(int seat, std::string_view url);

  // Where the bitmap of a request goes, or null: the request is outdated, or the
  // bitmap is too big for its slot and has been asked for again, smaller.
  const Sprite* place(int id, uint32_t width, uint32_t height, int baseline);

  bool ready(int slot) const { return slots[slot].bitmap.w > 0; }
  // Width of a placed string at a size, in the unit of the size.
  double widthAt(int slot, double px) const { return slots[slot].advance * px; }
  // Asks again when a string is drawn at less than 90 % of its bitmap's size, or above it.
  void fit(int slot, double px);

  void draw(Quads& q, int slot, const Text& text, double scale, Color c = Color::opacity(1)) const;
  // Not on whole pixels: for text in motion. (x, y) is the middle of the line.
  void drawMoving(Quads& q, int slot, double x, double y, double px, Color c) const;
  void drawTimer(Quads& q, int seconds, const Text& text, double scale) const;
  void drawQr(Quads& q, int slot, double x, double y, Color c) const;

 private:
  struct Slot {
    Sprite area = {}, bitmap = {};   // bitmap.w is 0 while there is none
    int baseline = 0;
    double bitmapPx = 0, advance = 0;   // advance: em
    double maxPx = 1e9;               // once a bitmap of this string was too big for the slot
    int pending = 0;                  // id of the request under way
    TextRequest wanted;
    int level = 0, lines = -1;        // of a stats line
  };
  Slot slots[SEATS + MAX_PLAYERS * PER_SEAT];
  int lastId = 0;

  void ask(Slot& slot);
  void drop(Slot& slot);
  void put(Quads& q, const Slot& slot, double left, double baseline, double sx, double sy, bool snap, Color c) const;
};

}  // namespace hex
