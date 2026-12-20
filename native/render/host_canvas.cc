// render/host.h in a browser: a 2D canvas, painted by canvas.js. Measured as fast as
// Filament there, at a third of the download, and it also runs without WebGL.
#include "host.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <vector>

#include "atlas_png.h"
#include "hex/theme.h"

extern "C" {
int hexCanvasAttach(const char* selector);
void hexCanvasDetach();
void hexCanvasSheet(int index, uint32_t width, uint32_t height);
void hexCanvasPixels(int index, uint32_t x, uint32_t y, uint32_t width, uint32_t height, const uint8_t* rgba);
void hexCanvasClear(uint32_t rgb);
void hexCanvasDraw(int index, const hex::Vertex* quads, size_t count);
void hexCanvasLayer(int layer, const hex::Vertex* quads, size_t count, size_t same, int left, int top, int width, int height);
void hexCanvasStamp(int layer);
}

namespace hex::host {
namespace {

enum Sheet { ATLAS, TEXT };
Sheet sheetOf(int batch) { return batch == STATIC_TEXT || batch == OVERLAY_TEXT ? TEXT : ATLAS; }

bool live = false, text = false;
const AtlasPage* page = nullptr;
std::vector<Vertex> batches[BATCHES];
size_t steady[STATIC_TEXT] = {};   // the quads a board has begun with ever since, the well above all
Surface current{};
uint32_t revision = 0;

// A board at rest, on a canvas as large as it is.
void paintLayer(int batch) {
  const std::vector<Vertex>& quads = batches[batch];
  float x0 = 1, y0 = 1, x1 = -1, y1 = -1;
  for (const Vertex& v : quads) {
    x0 = std::min(x0, v.x), x1 = std::max(x1, v.x);
    y0 = std::min(y0, v.y), y1 = std::max(y1, v.y);
  }
  const auto x = [](float clip) { return (clip + 1) / 2 * current.widthPx; };
  const auto y = [](float clip) { return (1 - clip) / 2 * current.heightPx; };
  const int left = int(std::floor(x(x0))), top = int(std::floor(y(y1)));
  hexCanvasLayer(batch, quads.data(), quads.size() / 4, steady[batch], left, top, int(std::ceil(x(x1))) - left + 1, int(std::ceil(y(y0))) - top + 1);
}

}  // namespace

bool attach(void* selector, const Surface& surface) {
  if (!hexCanvasAttach(static_cast<const char*>(selector))) return false;
  live = true;
  resize(surface);
  return true;
}

void detach() {
  live = text = false;
  page = nullptr;
  for (std::vector<Vertex>& batch : batches) batch.clear();
  hexCanvasDetach();
}

bool attached() { return live; }

void resize(const Surface& surface) {
  current = surface;
  revision++;
}

void setCacheDir(std::string) {}
uint32_t surfaceRevision() { return revision; }
const Surface& surface() { return current; }

bool loadAtlas(const uint8_t* png, uint32_t length) {
  if (!live) return false;
  const AtlasPixels pixels = decodeAtlas(png, length);
  if (!pixels.page) return false;
  hexCanvasSheet(ATLAS, uint32_t(pixels.width), uint32_t(pixels.height));
  hexCanvasPixels(ATLAS, 0, 0, uint32_t(pixels.width), uint32_t(pixels.height), pixels.rgba);
  std::free(pixels.rgba);
  page = pixels.page;
  return true;
}

const AtlasPage* atlas() { return page; }

void createText(uint32_t width, uint32_t height) {
  if (!live) return;
  hexCanvasSheet(TEXT, width, height);
  text = true;
}

void uploadText(uint32_t x, uint32_t y, uint32_t width, uint32_t height, const uint8_t* rgbaPremultiplied) {
  if (!text) return;
  std::vector<uint8_t> rgba(rgbaPremultiplied, rgbaPremultiplied + size_t(width) * height * 4);
  for (size_t i = 0; i < rgba.size(); i += 4)
    for (int c = 0; rgba[i + 3] && c < 3; c++) rgba[i + c] = uint8_t((rgba[i + c] * 255 + rgba[i + 3] / 2) / rgba[i + 3]);
  hexCanvasPixels(TEXT, x, y, width, height, rgba.data());
}

bool hasText() { return text; }

void setBatch(int batch, const Quads& quads) {
  if (!live) return;
  if (batch < STATIC_TEXT) {
    const std::vector<Vertex>& old = batches[batch];
    size_t same = 0;
    while (same < std::min(old.size(), quads.v.size()) / 4 && !std::memcmp(&old[same * 4], &quads.v[same * 4], 4 * sizeof(Vertex))) same++;
    steady[batch] = steady[batch] ? std::min(steady[batch], same) : same;
  }
  if (sheetOf(batch) == TEXT ? text : page != nullptr) batches[batch] = quads.v;
  else batches[batch].clear();
  if (batch < STATIC_TEXT && !batches[batch].empty()) paintLayer(batch);
}

bool present() {
  if (!live) return false;
  hexCanvasClear(theme::BG_PRIMARY);
  for (int i = 0; i < BATCHES; i++) {
    if (batches[i].empty()) continue;
    if (i < STATIC_TEXT) hexCanvasStamp(i);
    else hexCanvasDraw(sheetOf(i), batches[i].data(), batches[i].size() / 4);
  }
  return true;
}

double gpuMs() { return -1; }

}  // namespace hex::host
