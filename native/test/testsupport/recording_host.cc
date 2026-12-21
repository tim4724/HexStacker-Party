#include "recording_host.h"

#include <utility>

namespace hex::host {

Recording recording;

namespace {
bool live = false, text = false;
Surface current{};
uint32_t revision = 0;
const AtlasPage* page = nullptr;
}  // namespace

bool attach(void*, const Surface& surface) {
  live = true;
  resize(surface);
  return true;
}

void detach() {
  live = text = false;
  page = nullptr;
  for (int i = 0; i < BATCHES; i++) {
    recording.batches[i].clear();
    recording.onSurface[i].clear();
  }
}

bool attached() { return live; }

void resize(const Surface& surface) {
  current = surface;
  revision++;
}

void setCacheDir(std::string dir) { recording.cacheDir = std::move(dir); }
uint32_t surfaceRevision() { return revision; }
const Surface& surface() { return current; }

// Here each page's file is just its index in ATLAS_PAGES.
bool loadAtlas(const AtlasPage& wanted, const uint8_t* bytes, uint32_t length) {
  if (!live || length != 1 || !bytes || *bytes >= std::size(ATLAS_PAGES) || &ATLAS_PAGES[*bytes] != &wanted) return false;
  page = &wanted;
  return true;
}

const AtlasPage* atlas() { return page; }

void createText(uint32_t, uint32_t) {
  text = true;
  recording.textures++;
}

void uploadText(uint32_t, uint32_t, uint32_t, uint32_t, const uint8_t*) { recording.uploads++; }
bool hasText() { return text; }

// Like the real one: without its texture a batch draws nothing.
void setBatch(int batch, const Quads& quads) {
  recording.sets++;
  const bool textured = batch == STATIC_TEXT || batch == OVERLAY_TEXT ? text : page != nullptr;
  if (textured) recording.batches[batch] = quads.v;
  else recording.batches[batch].clear();
}

bool present() {
  if (recording.decline) {
    recording.declined++;
    return false;
  }
  recording.presented++;
  for (int i = 0; i < BATCHES; i++) recording.onSurface[i] = recording.batches[i];
  return true;
}

double gpuMs() { return -1; }

}  // namespace hex::host
