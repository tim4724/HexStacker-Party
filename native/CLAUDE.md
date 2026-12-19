# native/

Traps. Everything else is in the code.

- PowerVR fence queries, GE9215 workarounds and draw-range reuse come with the pin; add no lock or workaround.
- `sprite.mat` samples with the bare `getUV0()` varying and has no control flow; after any edit run it once on
  the Streamer (the GE9215 rejected a valid material before).
- `featureLevel : 0` in it keeps Android TV boxes with OpenGL ES 2.0: without it Filament aborts there. Test on an
  emulator whose app runs on ANGLE, with `setprop debug.filament.es2 1`.
- Never `-sFULL_ES3`, never `matc -Os`, never a Filament assert as a guard on the 32-bit boxes.
- Automatic instancing off on Android GL; UBO batching left at the fork default.
- GL program binaries are persisted (`persistGlPrograms`).
- The display link is paused in background; the Choreographer callback is removed before the host is destroyed.
- A Choreographer callback is not a present: `HEX_PRESENTED` only when `beginFrame` accepted.
- `bgra8Unorm`, never `_sRGB`; the Metal view is owned by the host, not SwiftUI.
- Inbound text never goes through `cwrap`: one malloc'd buffer, length checked before the call.
- Strings cross JNI as `ByteArray`; `org.json` returns the string "null", decode with `kotlinx.serialization`.
- Ninja trusts mtimes: `touch` what you restore. ccache uses `CCACHE_BASEDIR=$HOME CCACHE_NOHASHDIR=1`.
- Never `./gradlew install<Variant>`: install with `adb -s $SERIAL`.
- Perf method: release builds, arms interleaved, first run discarded, judge p95 and late frames.
- A gate nobody has watched fail is not yet a gate.
- Corpora are re-recorded, never hand-edited: `npm run test:native -- --record <name>`, then read the diff. An
  unexplained replay failure is a defect in the change, never in the fixture.
- A source hash over every byte guards the committed wasm, so a comment costs a `npm run build:wasm` too.
- The bench tape is presses only. After a change of the rules it plays another match: if `fixtures_check` finds
  too little happening in it, it needs a new one. The recorder and its placement AI played the old JS engine
  (`git show 991236c6:scripts/gen-bench-tape.mjs`, `scripts/lib/corpus-ai.mjs`): port them to the C++ core.
- Outputs queued where no frame follows (background, quit, a stopped pump) are drained by the caller at once.
- The emscripten glue is never the first file of the web bundle (it carries no `'use strict'`).
- `hex_scene` never includes a session or room header: everything it draws arrives in `SceneInput`.
