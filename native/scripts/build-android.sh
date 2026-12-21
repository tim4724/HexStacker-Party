#!/usr/bin/env bash
# The engine for Android TV: libhexcore.so per ABI, stripped into
# android/tv/src/main/jniLibs/. Build output, never committed.
#
# BOTH ABIS are wanted, and armeabi-v7a is not a legacy fallback: Android TV
# boxes ship 32-bit userspace (a Google TV Streamer has no linker64 at all).
#
#   build-android.sh [armeabi-v7a|arm64-v8a|both]     (default: both)
set -euo pipefail

WHICH="${1:-both}"
NATIVE="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$NATIVE/.." && pwd)"

# shellcheck disable=SC1091
source "$NATIVE/scripts/filament-checkout.sh"   # sets FILAMENT_SRC at the pinned commit
require_local_install android-

: "${ANDROID_HOME:=$HOME/Library/Android/sdk}"
# The NDK the FORK pins, not the newest installed one: two NDKs are two libc++
# builds on one link line. android/tv/build.gradle.kts names the same version.
NDK_VERSION="$(grep GITHUB_NDK_VERSION "$FILAMENT_SRC/build/common/versions" | cut -d= -f2)"
NDK="$ANDROID_HOME/ndk/$NDK_VERSION"
if [ ! -d "$NDK" ]; then
  echo "build-android.sh: no NDK $NDK_VERSION at $NDK" >&2
  echo "  \$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager 'ndk;$NDK_VERSION'" >&2
  exit 1
fi

SDK_ROOT="$FILAMENT_SRC/out/android-release/filament"
JNILIBS="$ROOT/android/tv/src/main/jniLibs"
SYMBOLS="$NATIVE/build/android-symbols"
LLVM_BIN="$NDK/toolchains/llvm/prebuilt/$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64/bin"

print_sdk_build() {
  printf '    cd %q\n' "$FILAMENT_SRC" >&2
  printf '    ANDROID_HOME=%q ./build.sh -f -i -v -q %s -p android release\n' "$ANDROID_HOME" "$1" >&2
}

build_abi() {
  local abi="$1"
  local dir="$NATIVE/build/android-$abi"

  # Both ABIs install under ONE root, so the root existing says nothing about
  # this slice.
  if [ ! -f "$SDK_ROOT/lib/$abi/libfilament.a" ]; then
    echo "build-android.sh: no Filament $abi slice under $SDK_ROOT" >&2
    echo "  Build it in the pinned checkout (about 25 min):" >&2
    print_sdk_build "$abi"
    exit 1
  fi

  # A build directory keeps the compiler of its first configure. After a pin
  # bump that moved the NDK it would link the old libc++ against the new
  # Filament, so a directory from another NDK is started over.
  if [ -f "$dir/CMakeCache.txt" ] && ! grep -q "^CMAKE_AR:FILEPATH=$NDK/" "$dir/CMakeCache.txt"; then
    echo "==> $abi build directory was configured with another NDK, starting it over"
    rm -rf "$dir"
  fi

  echo "==> $abi"
  cmake -S "$NATIVE" -B "$dir" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$abi" \
    -DANDROID_PLATFORM=android-25 \
    -DANDROID_STL=c++_static \
    -DFILAMENT_SDK="$SDK_ROOT" >/dev/null
  cmake --build "$dir" --target hexcore_android --parallel

  # A shared SDK can include Vulkan even at the right pin. An old archive
  # can also survive a rebuild, so check the linked driver before stripping.
  if "$LLVM_BIN/llvm-nm" --defined-only "$dir/libhexcore.so" | grep -F 'VulkanDriver' >/dev/null; then
    echo "build-android.sh: $abi includes unused Vulkan code. To match the smaller CI build, run:" >&2
    print_sdk_build "$abi"
  fi

  # STRIPPED on the way in: unstripped it carries Filament's debug symbols.
  mkdir -p "$JNILIBS/$abi"
  "$LLVM_BIN/llvm-strip" -o "$JNILIBS/$abi/libhexcore.so" "$dir/libhexcore.so"
  wc -c "$JNILIBS/$abi/libhexcore.so"

  # The unstripped copy, kept by build id: the .so exports JNI_OnLoad only, so
  # a tombstone's frames need it.
  #   ndk-stack -sym native/build/android-symbols -i tombstone.txt
  local id
  id=$("$LLVM_BIN/llvm-readelf" -n "$dir/libhexcore.so" | awk '/Build ID:/ {print $3}')
  mkdir -p "$SYMBOLS"
  cp "$dir/libhexcore.so" "$SYMBOLS/libhexcore-$abi-$id.so"
  # shellcheck disable=SC2012  # names are ours: no spaces, no newlines
  ls -t "$SYMBOLS" | tail -n +5 | while read -r old; do rm -f "$SYMBOLS/$old"; done
  echo "    symbols  $SYMBOLS/libhexcore-$abi-$id.so"
}

case "$WHICH" in
  armeabi-v7a|arm64-v8a) build_abi "$WHICH" ;;
  both) build_abi armeabi-v7a; build_abi arm64-v8a ;;
  *) echo "usage: build-android.sh [armeabi-v7a|arm64-v8a|both]" >&2; exit 2 ;;
esac
