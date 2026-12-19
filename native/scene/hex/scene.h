// The game screen, and the ambient of the TV lobby: turns a SceneInput into the
// quads of eleven batches and asks for the strings it needs. No Filament.
//
// A host draws a frame like this:
//   scene.setAtlas(the page it holds)          wantedAtlas() is the one to load
//   if (scene.build(input)) upload the batches in changed(), then present
//   take scene.text().requests, rasterise, and place() each answer
// build() returns false, and costs next to nothing, while the picture stands still.
#pragma once

#include <memory>

#include "hex/atlas_table.h"
#include "hex/quads.h"
#include "hex/scene_input.h"
#include "hex/text_slots.h"

namespace hex {

// In paint order, as the host's batch table has them: a static batch per board
// first. STATIC_TEXT and OVERLAY_TEXT sample the text texture, the others the atlas.
enum Batch { STATIC_TEXT = MAX_PLAYERS, DYNAMIC, OVERLAY_TEXT, BATCHES };
inline constexpr size_t BATCH_QUADS[BATCHES] = {512, 512, 512, 512, 512, 512, 512, 512, 512, 4096, 512};

class Scene {
 public:
  explicit Scene(uint32_t seed = 1);   // of the confetti and the ambient
  ~Scene();

  bool build(const SceneInput& in);    // true when there is something new to present
  const Quads& batch(int i) const;
  uint32_t changed() const;            // bit i: batch i has new content since the last build

  // Null while the host holds no page: the batches that need one stay empty.
  void setAtlas(const AtlasPage* page);
  const AtlasPage* wantedAtlas() const;   // for the surface of the last build

  TextSlots& text();
  void resetText();   // the text texture got lost, or the language changed
  void redraw();      // every batch at the next build, whatever the input
 private:
  struct State;
  std::unique_ptr<State> s;
};

}  // namespace hex
