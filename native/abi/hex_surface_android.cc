// hex_surface on Android: the ANativeWindow of the host's SurfaceView.
#include <android/native_window.h>

#include "hex.h"
#include "host.h"

namespace {
// Acquired: the buffer queue has to outlive the swap chain on it.
ANativeWindow* window = nullptr;
}

int32_t hex_surface(const void* nativeWindow, uint32_t widthPx, uint32_t heightPx, float scale,
                    float safeLeftPx, float safeTopPx, float safeRightPx, float safeBottomPx) {
  if (!nativeWindow) {
    hex::host::detach();
    if (window) ANativeWindow_release(window);
    window = nullptr;
    return 1;
  }
  const hex::Surface surface{double(widthPx), double(heightPx), scale, safeLeftPx, safeTopPx, safeRightPx, safeBottomPx};
  auto* next = static_cast<ANativeWindow*>(const_cast<void*>(nativeWindow));
  if (hex::host::attached()) {
    // A recreated surface is a new window; the engine would keep drawing into
    // the old one, so the host has to detach first.
    if (next != window) return hex::host::fail("another window is attached: detach first");
    hex::host::resize(surface);
    return 1;
  }
  if (!hex::host::attach(next, surface)) return hex::host::fail("Filament got no engine");
  window = next;
  ANativeWindow_acquire(window);
  return 1;
}
