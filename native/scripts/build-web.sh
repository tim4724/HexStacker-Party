#!/usr/bin/env bash
# Build the browser engine, hexcore.js + hexcore.wasm, under public/display/engine/.
#
# The artifact is CHECKED IN: every deploy and e2e run serves it with Node
# only. Rebuild and commit whenever native/ changes; tests/native-artifact.test.js
# compares the stamped source hash and fails when they drift.
#
# Env: EMSDK, the checkout of the pinned emscripten (~/emsdk, made on demand).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD="$ROOT/native/build/web"
OUTDIR="$ROOT/public/display/engine"
EMSDK_DIR="${EMSDK:-$HOME/emsdk}"
EMSDK_VERSION="6.0.9"   # bump deliberately

if [ ! -x "$EMSDK_DIR/emsdk" ]; then
    git clone https://github.com/emscripten-core/emsdk.git "$EMSDK_DIR"
fi
"$EMSDK_DIR/emsdk" install "$EMSDK_VERSION" > /dev/null
"$EMSDK_DIR/emsdk" activate "$EMSDK_VERSION" > /dev/null
# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" > /dev/null 2>&1

emcmake cmake -S "$ROOT/native" -B "$BUILD" -G Ninja -U FILAMENT_SDK \
    -DCMAKE_BUILD_TYPE=Release > /dev/null
cmake --build "$BUILD" --target hexcore_web --parallel

mkdir -p "$OUTDIR"
cp "$BUILD/hexcore.js" "$BUILD/hexcore.wasm" "$OUTDIR/"
# Shipped alongside the browser module in both the site and AirConsole ZIP.
{
    printf 'double-conversion\n\n'
    cat "$ROOT/native/vendor/double-conversion/LICENSE"
    printf '\n\nEmscripten\n\n'
    cat "$EMSDK_DIR/upstream/emscripten/LICENSE"
    printf '\n\nmusl\n\n'
    cat "$EMSDK_DIR/upstream/emscripten/system/lib/libc/musl/COPYRIGHT"
} > "$OUTDIR/../engine-licenses.txt"

# Which sources these artifacts came from, for tests/native-artifact.test.js.
cat > "$OUTDIR/BUILD_STAMP.json" <<JSON
{
  "sourceHash": "$(node "$ROOT/native/scripts/source-hash.mjs")",
  "emcc": "$(emcc --version | head -1)"
}
JSON

wc -c "$OUTDIR/hexcore.js" "$OUTDIR/hexcore.wasm"
