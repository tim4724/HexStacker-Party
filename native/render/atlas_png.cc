#include "atlas_png.h"

#include <cstddef>

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"
#define STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_STATIC
#define STBI_ONLY_PNG
#include "stb_image.h"
#pragma clang diagnostic pop

namespace hex::host {

namespace {
uint32_t fnv1a32(const uint8_t* bytes, size_t length) {
  uint32_t h = 2166136261u;
  for (size_t i = 0; i < length; i++) h = (h ^ bytes[i]) * 16777619u;
  return h;
}
}  // namespace

AtlasPixels decodeAtlas(const uint8_t* png, uint32_t length) {
  const uint32_t hash = fnv1a32(png, length);
  for (const AtlasPage& page : ATLAS_PAGES) {
    if (page.fnv1a != hash) continue;
    AtlasPixels pixels;
    int channels;
    pixels.rgba = stbi_load_from_memory(png, int(length), &pixels.width, &pixels.height, &channels, 4);
    if (pixels.rgba) pixels.page = &page;
    return pixels;
  }
  return {};
}

}  // namespace hex::host
