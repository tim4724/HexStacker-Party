// The scene on the host: what hex_core.cc draws with. It owns the one Scene,
// uploads what changed, presents, and starts over when the surface was rebuilt.
// No Filament here either, so it builds without an SDK like host.h.
//
// hex_surface and Android's cache directory go to host.h directly.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "hex/scene.h"

namespace hex::picture {

// One display frame. The surface fields of `in` are filled in here. Without a
// surface it draws nothing, and the events of `in` are lost. True when a frame was
// presented; one that Filament declined is presented by a later call.
// nowMs and simMs, the time the caller spent on the simulation, are for perf().
bool frame(double nowMs, double simMs, SceneInput in);

// What the host has to answer, each handed out once: the name of an atlas page
// (null: none) and the strings.
const char* takeAsset();
std::vector<TextRequest> takeText();

bool loadAtlas(const uint8_t* png, uint32_t length);   // false: not one of our pages
void placeText(int id, uint32_t width, uint32_t height, int baseline, const uint8_t* rgbaPremultiplied);
void retext();   // the language or the fonts changed: every string is asked for again

// Everything asked for has arrived and been on the surface for a few frames.
bool ready();

// Since the last call, as one JSON object. Times have p50 and p95; a frame is late
// when it came more than half a frame after its turn.
std::string perf();

}  // namespace hex::picture
