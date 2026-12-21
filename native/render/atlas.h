// One Zstandard frame containing a page of straight RGBA pixels.
#pragma once

#include <cstdint>

#include "hex/atlas_table.h"

namespace hex::host {

// Straight RGBA, the caller's to free(). Null if the data does not match the page.
uint8_t* decodeAtlas(const AtlasPage& page, const uint8_t* bytes, uint32_t length);

}  // namespace hex::host
