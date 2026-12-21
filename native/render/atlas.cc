#include "atlas.h"

#include <cstddef>
#include <cstdlib>

// The Filament TV SDKs provide libzstd without the headers.
extern "C" size_t ZSTD_decompress(void* dst, size_t capacity, const void* src, size_t length);

namespace hex::host {

namespace {
uint32_t fnv1a32(const uint8_t* bytes, size_t length) {
  uint32_t h = 2166136261u;
  for (size_t i = 0; i < length; i++) h = (h ^ bytes[i]) * 16777619u;
  return h;
}
}  // namespace

uint8_t* decodeAtlas(const AtlasPage& page, const uint8_t* bytes, uint32_t length) {
  if (!bytes || page.fnv1a != fnv1a32(bytes, length)) return nullptr;
  // The baked dimensions bound the allocation and the decoder. A partial
  // frame cannot become a texture, even if its compressed hash matched.
  const size_t size = size_t(page.w) * page.h * 4;
  auto* rgba = static_cast<uint8_t*>(std::malloc(size));
  if (!rgba) return nullptr;
  if (ZSTD_decompress(rgba, size, bytes, length) == size) return rgba;
  std::free(rgba);
  return nullptr;
}

}  // namespace hex::host
