// hex_surface on Apple TV: the CAMetalLayer of the host's view. The view sets
// its pixelFormat (bgra8Unorm, never _sRGB: the quads already carry sRGB bytes)
// and its drawableSize, which has to be widthPx by heightPx.
#import <QuartzCore/CAMetalLayer.h>

#include "hex.h"
#include "host.h"

namespace {
const void* attachedLayer = nullptr;
}

int32_t hex_surface(const void* layer, uint32_t widthPx, uint32_t heightPx, float scale,
                    float safeLeftPx, float safeTopPx, float safeRightPx, float safeBottomPx) {
  if (!layer) {
    hex::host::detach();
    return 1;
  }
  const hex::Surface surface{double(widthPx), double(heightPx), scale, safeLeftPx, safeTopPx, safeRightPx, safeBottomPx};
  if (hex::host::attached()) {
    // The engine would keep drawing into the old layer: detach first.
    if (layer != attachedLayer) return hex::host::fail("another layer is attached: detach first");
    hex::host::resize(surface);
    return 1;
  }
  void* window = const_cast<void*>(layer);
  // Filament aborts on any other class.
  if (![(__bridge id)window isKindOfClass:CAMetalLayer.class]) return hex::host::fail("the surface is no CAMetalLayer");
  if (!hex::host::attach(window, surface)) return hex::host::fail("Filament got no engine");
  attachedLayer = layer;
  return 1;
}
