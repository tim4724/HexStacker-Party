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

// A surface with a size. A page in an iframe that is not displayed has one without,
// which is as good as none.
bool visible();

// One display frame. The surface fields of `in` are filled in here. Without a
// surface it draws nothing, and the events of `in` are lost. True when a frame was
// presented; one that Filament declined is presented by a later call.
// nowMs and simMs, the time the caller spent on the simulation, are for perf().
bool frame(double nowMs, double simMs, SceneInput in);

// Lets the scene see a moment that is not presented by itself: an effect starts in the
// frame of its event, and a fixture can begin in the middle of one.
void pass(SceneInput in);

// Another session: the next frame owes nothing to the ones before it, and whatever
// the host had not answered is asked for again.
void restart();

// What the host has to answer, each handed out once: the name of an atlas page
// (null: none) and the strings.
const char* takeAsset();
std::vector<TextRequest> takeText();

bool loadAtlas(const uint8_t* png, uint32_t length);   // false: not one of our pages
void placeText(int id, uint32_t width, uint32_t height, int baseline, const uint8_t* rgbaPremultiplied);
void retext();   // the language or the fonts changed: every string is asked for again

// Everything asked for has arrived and been on the surface for a few frames.
bool ready();

// The match took a player's press. perf() has the time until its picture, if the next
// frame has one: a move against the wall shows nothing.
void inputArrived(double nowMs);

// Since the last call, as one JSON object. Times have p50 and p95; a frame is late
// when it came more than half a frame after its turn.
std::string perf();

}  // namespace hex::picture
