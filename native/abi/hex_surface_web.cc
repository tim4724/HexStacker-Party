// hex_surface in a browser: the canvas the selector names.
#include "hex.h"
#include "host.h"

int32_t hex_surface(const void* selector, uint32_t widthPx, uint32_t heightPx, float scale,
                    float safeLeftPx, float safeTopPx, float safeRightPx, float safeBottomPx) {
  if (!selector) {
    hex::host::detach();
    return 1;
  }
  const hex::Surface surface{double(widthPx), double(heightPx), scale, safeLeftPx, safeTopPx, safeRightPx, safeBottomPx};
  if (hex::host::attached()) hex::host::resize(surface);
  else if (!hex::host::attach(const_cast<void*>(selector), surface)) return hex::host::fail("no 2D context on that canvas");
  return 1;
}
