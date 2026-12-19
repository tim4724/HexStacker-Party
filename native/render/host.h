// The Filament host: one engine on one surface, the atlas page and the text
// texture, and a fixed list of quad batches. It knows textures and vertices,
// nothing of the game.
//
// No Filament type appears here: abi/hex_core.cc includes this in builds
// without an SDK too.
//
// Everything lives from attach() to detach(). After a rebuild atlas() is null
// and hasText() false until both are supplied again; batches without their
// texture draw nothing.
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

#include "hex/atlas_table.h"
#include "hex/quads.h"

namespace hex::host {

// What hex_surface was told: device pixels, scale = device pixels per layout unit.
struct Surface {
  uint32_t widthPx, heightPx;
  float scale, safeLeftPx, safeTopPx, safeRightPx, safeBottomPx;
};

// Drawn in this order, one draw call each.
struct BatchSpec { size_t quads; bool text; };   // capacity, and which texture it samples
inline constexpr int STATIC_TEXT = 8, DYNAMIC = 9, OVERLAY_TEXT = 10, BATCH_COUNT = 11;
inline constexpr BatchSpec BATCHES[BATCH_COUNT] = {
    {512, false}, {512, false}, {512, false}, {512, false},   // one static batch per board
    {512, false}, {512, false}, {512, false}, {512, false},
    {512, true}, {4096, false}, {512, true}};

// ---- For abi/hex_surface_*.cc ----
// window: CAMetalLayer*, ANativeWindow*, or null for the current WebGL context.
bool attach(void* window, const Surface& surface);
void detach();
bool attached();
void resize(const Surface& surface);

// ---- For abi/hex_core.cc ----
// Android's codeCacheDir, before the first attach: linked GL programs are kept there.
void setCacheDir(std::string dir);

// Moves with every successful hex_surface, also one with unchanged arguments:
// the picture has to be drawn again.
uint32_t surfaceRevision();
const Surface& surface();

// Decodes and uploads a page. False when the bytes are not a page of ATLAS_PAGES.
bool loadAtlas(const uint8_t* png, uint32_t length);
const AtlasPage* atlas();

// An empty text texture, replacing the previous one, and an upload into a part
// of it. Rows top down, premultiplied, copied.
void createText(uint32_t width, uint32_t height);
void uploadText(uint32_t x, uint32_t y, uint32_t width, uint32_t height, const uint8_t* rgbaPremultiplied);
bool hasText();

// Replaces the content of a batch; it is drawn until it is set again.
void setBatch(int batch, const Quads& quads);

// False when Filament declined the frame: the surface still shows the last one.
bool present();

}  // namespace hex::host
