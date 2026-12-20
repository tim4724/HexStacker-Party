#!/usr/bin/env bash
# The engine for Apple TV: native/build/tvos-<platform>/libhexcore_tvos.a, the
# one static library the Xcode app links beside the Filament archives.
#
# TWO SLICES. Apple TV device and simulator are both arm64, so `lipo` cannot
# combine them: each SDK gets its own configure and its own build directory,
# named after $(PLATFORM_NAME). Build output, never committed.
#
#   build-tvos.sh [device|simulator|both]     (default: both)
set -euo pipefail

WHICH="${1:-both}"
NATIVE="$(cd "$(dirname "$0")/.." && pwd)"

# shellcheck disable=SC1091
source "$NATIVE/scripts/filament-checkout.sh"   # sets FILAMENT_SRC at the pinned commit
require_local_install tvos-
# Filament's own tvOS floor. Left to the SDK it is whatever Xcode ships, a
# silent App Store restriction.
TVOS_MIN="${TVOS_MIN:-17.0}"

build_slice() {
  local platform="$1"
  # The PER-SDK install tree, never out/tvos-release/filament (the xcframework
  # root): under that root FilamentSdk.cmake would find both slices.
  local sdk="$FILAMENT_SRC/out/tvos-release/filament-$platform"
  local dir="$NATIVE/build/tvos-$platform"

  if [ ! -f "$sdk/include/filament/Engine.h" ]; then
    echo "build-tvos.sh: no Filament tvOS SDK at $sdk" >&2
    echo "  Build it in the pinned checkout. TWO steps, the second easy to miss:" >&2
    echo "    cd $FILAMENT_SRC" >&2
    echo "    ./build.sh -s -i -a -p tvos release        # about 25 min" >&2
    echo "    cmake --install out/cmake-tvos-release-arm64-$platform \\" >&2
    echo "          --prefix out/tvos-release/filament-$platform" >&2
    exit 1
  fi

  echo "==> $platform"
  cmake -S "$NATIVE" -B "$dir" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_SYSTEM_NAME=tvOS \
    -DCMAKE_OSX_SYSROOT="$platform" \
    -DCMAKE_OSX_ARCHITECTURES=arm64 \
    -DCMAKE_OSX_DEPLOYMENT_TARGET="$TVOS_MIN" \
    -DCMAKE_MACOSX_BUNDLE=OFF \
    -DFILAMENT_SDK="$sdk" >/dev/null
  cmake --build "$dir" --target hexcore_tvos --parallel
  ls -l "$dir/libhexcore_tvos.a" | awk '{printf "    %s  %s\n", $5, $9}'
}

case "$WHICH" in
  device)    build_slice appletvos ;;
  simulator) build_slice appletvsimulator ;;
  both)      build_slice appletvos; build_slice appletvsimulator ;;
  *) echo "usage: build-tvos.sh [device|simulator|both]" >&2; exit 2 ;;
esac
