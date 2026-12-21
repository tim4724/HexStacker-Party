// What draws: the atlas page and the text texture on one surface, and the batches of
// hex::Scene over each other in the order of hex::Batch. It knows textures and
// vertices, nothing of the game. host.cc does it with Filament on the TVs,
// host_canvas.cc with a 2D canvas in a browser, and both give the same picture.
// Whatever the scene wants drawn is a quad, or it has to be written twice.
//
// Everything lives from attach() to detach(). After a rebuild atlas() is null
// and hasText() false until both are supplied again; batches without their
// texture draw nothing.
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

#include "hex/atlas_table.h"
#include "hex/layout.h"
#include "hex/quads.h"
#include "hex/scene.h"

namespace hex::host {

// ---- For abi/hex_surface_*.cc ----
// window: CAMetalLayer*, ANativeWindow*, or the CSS selector of a canvas.
bool attach(void* window, const Surface& surface);
void detach();
bool attached();
void resize(const Surface& surface);

// Android's codeCacheDir, before the first attach: linked GL programs are kept there.
void setCacheDir(std::string dir);

// Why hex_surface fails, for hex_error(). Returns the 0. Defined in abi/hex_core.cc.
int32_t fail(const char* why);

// Moves with every successful hex_surface, also one with unchanged arguments:
// the picture has to be drawn again.
uint32_t surfaceRevision();
const Surface& surface();

// ---- For picture.cc ----
// Prepare a page of ATLAS_PAGES. The TVs decode it, the browser paints it.
bool loadAtlas(const AtlasPage& page, const uint8_t* bytes, uint32_t length);
const AtlasPage* atlas();

// An empty text texture, replacing the previous one, and an upload into a part
// of it. Rows top down, premultiplied, copied.
void createText(uint32_t width, uint32_t height);
void uploadText(uint32_t x, uint32_t y, uint32_t width, uint32_t height, const uint8_t* rgbaPremultiplied);
bool hasText();

// Replaces the content of a batch; it is drawn until it is set again.
void setBatch(int batch, const Quads& quads);

// False when the frame was declined: the surface still shows the last one.
bool present();
// Of the newest frame the GPU has finished since the last call, or negative.
double gpuMs();

}  // namespace hex::host
