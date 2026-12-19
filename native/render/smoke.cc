// Temporary, until hex_frame draws the scene: one still picture through every
// path of the host, for public/engine-smoke.html.
#include "hex.h"
#include "host.h"

using namespace hex;

extern "C" HEX_ABI int32_t hex_smoke(const uint8_t* atlasPng, uint32_t length) {
  if (!host::atlas() && !host::loadAtlas(atlasPng, length)) return 0;
  const float w = float(host::surface().widthPx), h = float(host::surface().heightPx);
  const AtlasPage& page = *host::atlas();

  Quads board(w, h, page.w, page.h, host::BATCHES[0].quads);
  board.image({0, 0, 256, 256}, 160, 160);
  board.hexFill(page.white, 340, 370, 430, 460, 50, 100, 150, Color::rgb(0xFF, 0xCF, 0x55));
  host::setBatch(0, board);

  // Over the right half of the hexagon.
  Quads dim(w, h, page.w, page.h, host::BATCHES[host::DYNAMIC].quads);
  dim.hexFill(page.white, 400, 400, 460, 460, 50, 100, 150, Color::rgb(0, 0, 0, .5f));
  host::setBatch(host::DYNAMIC, dim);

  // A bitmap of white rows over red ones.
  constexpr uint32_t SIZE = 64;
  if (!host::hasText()) {
    uint8_t bitmap[SIZE * SIZE * 4];
    for (uint32_t i = 0; i < SIZE * SIZE; i++) {
      const uint8_t v = i < SIZE * SIZE / 2 ? 0xFF : 0x44;
      const uint8_t rgba[4] = {0xFF, v, v, 0xFF};
      for (int c = 0; c < 4; c++) bitmap[i * 4 + c] = rgba[c];
    }
    host::createText(1024, 1024);
    host::uploadText(128, 256, SIZE, SIZE, bitmap);
  }
  Quads text(w, h, 1024, 1024, host::BATCHES[host::OVERLAY_TEXT].quads);
  text.image({128, 256, SIZE, SIZE}, 400, 252);
  host::setBatch(host::OVERLAY_TEXT, text);

  return host::present();
}
