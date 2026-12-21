#ifndef HEX_H
#define HEX_H
#include <stdint.h>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define HEX_ABI EMSCRIPTEN_KEEPALIVE      /* the declaration IS the export list */
#else
#define HEX_ABI
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Rules
 *  - One display per process, no handles. ONE thread makes every call. Nothing ever calls host code.
 *  - nowMs is any monotonic millisecond clock, the same one in every call that takes it.
 *  - uint32_t results are flags; hex_in adds the reply length in the low 16 bits.
 *  - int32_t results: non-zero is success, hex_error() explains a zero.
 *  - const char* results are NUL-terminated UTF-8 in one scratch buffer, valid until the next hex_* call:
 *    copy or decode completely before calling anything else.
 *  - Inbound bytes are not NUL terminated and never retained. */

#define HEX_REPLY_LEN(result) ((result) & 0xFFFFu)
enum {
  HEX_OUT       = 1u << 16,   /* outputs are queued: hex_drain() after this frame's hex_frame, or at once
                                 when no frame is coming (section 2.3)                                  */
  HEX_PRESENTED = 1u << 17    /* hex_frame only: a frame was submitted to the surface */
};

enum HexSrc {
  HEX_SRC_RELAY  = 0,   /* one relay WebSocket text frame, verbatim. reply: a pong to write to the socket    */
  HEX_SRC_LANE   = 1    /* one DataChannel packet from `peer`, verbatim. reply: the ack for that channel      */
};

enum HexEvent {
  HEX_EV_TICK           = 0,   /* timers only, no simulation, no render (the web's interval, when rAF stopped) */
  HEX_EV_SOCKET_OPEN    = 1,   /* the socket asked for by the last link "open" is open                        */
  HEX_EV_SOCKET_CLOSED  = 2,   /* arg = WebSocket close code, 0 when there is none                            */
  HEX_EV_LANE_RESET     = 3,   /* arg = peer: a new DataChannel for that peer opened (dedup restarts)         */
  HEX_EV_LANE_CLOSED    = 4,   /* arg = peer                                                                  */
  HEX_EV_START          = 5,   /* display button or remote: start the match / play again, by state            */
  HEX_EV_LOBBY          = 6,   /* "New game": back to the lobby                                               */
  HEX_EV_PAUSE          = 7,   /* pause button, Menu, Continue: pause, resume or overlay toggle, by state     */
  HEX_EV_PLAY_PAUSE     = 8,   /* remote Play/Pause: start, pause or resume, by state                         */
  HEX_EV_MUTE           = 9,   /* arg = 0 | 1                                                                 */
  HEX_EV_RECONNECT      = 10,  /* RECONNECT button, or reachability came back                                 */
  HEX_EV_BACKGROUND     = 11,  /* TV app left the foreground: suspend, the party survives. Drain at once      */
  HEX_EV_FOREGROUND     = 12,  /* back in front: rejoin                                                       */
  HEX_EV_QUIT           = 13,  /* the display ends for good: close_room, then close. Drain at once            */
  HEX_EV_RESET          = 14,  /* the host abandoned the room and wants a fresh one (web: back to welcome)    */
  HEX_EV_HOLD           = 15,  /* arg = 0 | 1: AirConsole ad or platform pause                                */
  HEX_EV_MASTER         = 16,  /* arg = peer or -1: AirConsole master controller                              */
  HEX_EV_RETEXT         = 17,  /* locale or fonts changed: every text is requested again                      */
  HEX_EV_REDUCED_MOTION = 18   /* arg = 0 | 1                                                                 */
};

/* lifecycle: config JSON, section 2.2 */
HEX_ABI int32_t     hex_boot(const char* configJson);

/* Attach, resize, or detach (surface = NULL). surface: a CSS selector (web), a CAMetalLayer* (tvOS), an
   ANativeWindow* (Android). scale: device pixels per layout unit. safe*: insets in device pixels. */
HEX_ABI int32_t     hex_surface(const void* surface, uint32_t widthPx, uint32_t heightPx, float scale,
                                float safeLeftPx, float safeTopPx, float safeRightPx, float safeBottomPx);

/* An atlas page the drain asked for ("atlas-1x" | "atlas-full"). TV hosts pass
   the .zst bytes. The browser passes NULL, 0 to paint that page on its canvas. */
HEX_ABI int32_t     hex_asset(const char* name, const uint8_t* bytes, uint32_t length);

/* THE per-frame call. */
HEX_ABI uint32_t    hex_frame(double nowMs);

/* THE inbound call. A same-channel answer (fastlane ack, relay pong) is written to `reply`. Both are bounded
   far below 4096 bytes, the capacity every host passes; a smaller capacity is a host bug and fails the call. */
HEX_ABI uint32_t    hex_in(int32_t src, int32_t peer, const uint8_t* bytes, uint32_t length, double nowMs,
                           uint8_t* reply, uint32_t replyCapacity);

/* Scalar host events. */
HEX_ABI uint32_t    hex_event(int32_t event, int32_t arg, double nowMs);

/* Everything the host must act on since the last drain, as one canonical JSON object ("{}" when empty). */
HEX_ABI const char* hex_drain(void);

/* The answer to a "text" request of the drain: premultiplied RGBA8, row 0 on top; baseline = y of the
   alphabetic baseline inside the bitmap (0 for a QR). */
HEX_ABI void        hex_text(int32_t id, uint32_t width, uint32_t height, int32_t baseline,
                             const uint8_t* rgbaPremultiplied);

/* Gallery, tests, perf. Never on the steady path. */
HEX_ABI int32_t     hex_fixture(const char* scenarioJson);
HEX_ABI const char* hex_state(void);
HEX_ABI const char* hex_perf(void);
HEX_ABI const char* hex_error(void);

#ifdef __cplusplus
}
#endif
#endif
