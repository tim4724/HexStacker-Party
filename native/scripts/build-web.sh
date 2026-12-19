#!/usr/bin/env bash
# Build the browser engine, hexcore.js + hexcore.wasm, and copy it and the atlas
# pages into public/display/engine/.
#
# The artifact is CHECKED IN: every deploy and e2e run serves it with Node
# only. Rebuild and commit whenever native/ changes; tests/native-artifact.test.js
# compares the stamped source hash and fails when they drift.
#
# Layers, each produced on demand and then reused:
#   1. emsdk         the pinned emscripten (~/emsdk unless EMSDK)
#   2. Filament SDK  the fork commit of native/filament.pin, built for wasm
#   3. the module    native/ configured with -DFILAMENT_SDK; CMake compiles and
#                    embeds the material with the fork's own matc
#
# Env: FILAMENT_SRC (override; must sit at the pinned commit), EMSDK.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD="$ROOT/native/build/web"
OUTDIR="$ROOT/public/display/engine"
EMSDK_DIR="${EMSDK:-$HOME/emsdk}"
EMSDK_VERSION="6.0.9"   # bump deliberately, and REBUILD the Filament wasm SDK with it

if [ ! -f "$ROOT/native/abi/hex_surface_web.cc" ]; then
    echo "build-web.sh: no native/abi/hex_surface_web.cc yet, so there is no engine to ship" >&2
    exit 1
fi

# shellcheck disable=SC1091
source "$ROOT/native/scripts/filament-checkout.sh"   # sets FILAMENT_SRC + FILAMENT_COMMIT
require_local_install wasm-

# --- 1. emsdk ---------------------------------------------------------------
if [ ! -x "$EMSDK_DIR/emsdk" ]; then
    git clone https://github.com/emscripten-core/emsdk.git "$EMSDK_DIR"
fi
"$EMSDK_DIR/emsdk" install "$EMSDK_VERSION" > /dev/null
"$EMSDK_DIR/emsdk" activate "$EMSDK_VERSION" > /dev/null
# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" > /dev/null 2>&1

# --- 2. Filament wasm SDK ---------------------------------------------------
SDK="$FILAMENT_SRC/out/wasm-release/filament"
if [ ! -f "$SDK/include/filament/Engine.h" ] || [ ! -x "$FILAMENT_SRC/out/cmake-release/tools/matc/matc" ]; then
    echo "==> building the Filament wasm SDK (once; this is the slow part)"
    (cd "$FILAMENT_SRC" && ./build.sh -p wasm release)
    (cd "$FILAMENT_SRC" && ninja -C out/cmake-wasm-release install > /dev/null)
fi

# --- 3. the module ----------------------------------------------------------
emcmake cmake -S "$ROOT/native" -B "$BUILD" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DFILAMENT_SDK="$SDK" > /dev/null
cmake --build "$BUILD" --target hexcore_web --parallel

mkdir -p "$OUTDIR"
cp "$BUILD/hexcore.js" "$BUILD/hexcore.wasm" "$ROOT"/native/art/atlas-*.png "$OUTDIR/"

# Which sources these artifacts came from, for tests/native-artifact.test.js.
cat > "$OUTDIR/BUILD_STAMP.json" <<JSON
{
  "sourceHash": "$(node "$ROOT/native/scripts/source-hash.mjs")",
  "filament": "$FILAMENT_COMMIT",
  "emcc": "$(emcc --version | head -1)"
}
JSON

echo "==> $OUTDIR:"
ls -l "$OUTDIR" | awk 'NR>1 {print "    " $5 "\t" $9}'
