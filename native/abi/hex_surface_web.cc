// hex_surface in a browser: a WebGL2 context on the canvas the selector names.
#include <emscripten/em_js.h>
#include <emscripten/html5_webgl.h>

#include "hex.h"
#include "host.h"

// The browser counts a context against its limit until the canvas is collected,
// unless the page loses it on purpose. The canvas is spent after that.
EM_JS(void, loseCurrentContext, (), { GLctx.getExtension('WEBGL_lose_context')?.loseContext(); });

namespace {

constexpr const char* LOST = "the WebGL context of that canvas is lost";

EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context = 0;

void destroyContext() {
  loseCurrentContext();
  emscripten_webgl_destroy_context(context);
  context = 0;
}

bool createContext(const char* selector) {
  EmscriptenWebGLContextAttributes attributes;
  emscripten_webgl_init_context_attributes(&attributes);
  attributes.majorVersion = 2;
  attributes.alpha = attributes.depth = attributes.stencil = attributes.antialias = false;
  attributes.powerPreference = EM_WEBGL_POWER_PREFERENCE_HIGH_PERFORMANCE;
  context = emscripten_webgl_create_context(selector, &attributes);
  if (context > 0) return emscripten_webgl_make_context_current(context) == EMSCRIPTEN_RESULT_SUCCESS;
  context = 0;
  return false;
}

}  // namespace

// Fails on a canvas whose context is lost. Building an engine there aborts the
// module, and the session in it: the host detaches, replaces the canvas element
// and attaches again.
int32_t hex_surface(const void* selector, uint32_t widthPx, uint32_t heightPx, float scale,
                    float safeLeftPx, float safeTopPx, float safeRightPx, float safeBottomPx) {
  if (!selector) {
    hex::host::detach();
    if (context) destroyContext();
    return 1;
  }
  const hex::Surface surface{double(widthPx), double(heightPx), scale, safeLeftPx, safeTopPx, safeRightPx, safeBottomPx};
  if (hex::host::attached()) {
    if (emscripten_is_webgl_context_lost(context)) return hex::host::fail(LOST);
    hex::host::resize(surface);
    return 1;
  }
  const char* why = !createContext(static_cast<const char*>(selector)) ? "no WebGL2 context on that canvas"
      : emscripten_is_webgl_context_lost(context) ? LOST
      : !hex::host::attach(nullptr, surface) ? "Filament got no engine" : nullptr;
  if (!why) return 1;
  if (context) destroyContext();
  return hex::host::fail(why);
}
