// An atlas page from the bytes of its PNG file, for the hosts.
#pragma once

#include <cstdint>

#include "hex/atlas_table.h"

namespace hex::host {

struct AtlasPixels {
  const AtlasPage* page = nullptr;   // null: the bytes are not a page of ATLAS_PAGES
  uint8_t* rgba = nullptr;           // not premultiplied, the caller's to free()
  int width = 0, height = 0;
};
AtlasPixels decodeAtlas(const uint8_t* png, uint32_t length);

}  // namespace hex::host
