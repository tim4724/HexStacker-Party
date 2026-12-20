#!/usr/bin/env bash
# ctest emulator shim for a real Android TV box: `<serial> <executable> [args...]`.
# Never called by hand. `npm run test:native:device` passes it as
# CMAKE_CROSSCOMPILING_EMULATOR (a CMake list, the serial baked in at configure
# time), and ctest then drives the whole suite on the box as the wasm leg drives
# it under Node. armeabi-v7a ships and no CI leg executes it.
#
# adb shares neither the executable nor the fixtures with the host, and ctest
# passes ABSOLUTE HOST PATHS as arguments. So this mirrors host paths under a
# device root and rewrites the arguments to match. `adb push --sync` makes the
# repeat cost a stat instead of a copy.
#
# The build must be ANDROID_STL=c++_static: a c++_shared build needs
# libc++_shared.so beside every binary, and a missing one fails as a loader
# error that reads nothing like a conformance failure.
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "usage: android-device-spawn.sh <serial> <executable> [args...]" >&2
  exit 2
fi

SERIAL="$1"; shift
ADB="${ADB:-adb}"
ROOT="/data/local/tmp/hex"

# adb copies a directory INTO a destination that exists and AS a destination
# that does not. Aimed at the parent, a directory lands on the same path on the
# first and on every later run; a file is aimed at itself.
push() {  # push <host-path>; mirrors it under $ROOT and echoes the device path
  local host="$1" dev="$ROOT$1"
  $ADB -s "$SERIAL" shell "mkdir -p '$(dirname "$dev")'" >/dev/null
  if [ -d "$host" ]; then
    $ADB -s "$SERIAL" push --sync "$host" "$(dirname "$dev")" >/dev/null
  else
    $ADB -s "$SERIAL" push --sync "$host" "$dev" >/dev/null
  fi
  printf '%s' "$dev"
}

EXE="$1"; shift
DEV_EXE="$(push "$EXE")"
$ADB -s "$SERIAL" shell "chmod 755 '$DEV_EXE'" >/dev/null

# Rewrite the arguments. Three shapes appear in the ctest entries:
#   an existing file or directory   -> push it, use the device path
#   --out=<host path>               -> start it empty, remember it, pull back
#   anything else (flags, numbers)  -> passed through untouched
ARGS=()
PULL=()
for arg in "$@"; do
  case "$arg" in
    --out=*)
      host="${arg#--out=}"
      $ADB -s "$SERIAL" shell "rm -rf '$ROOT$host' && mkdir -p '$(dirname "$ROOT$host")'" >/dev/null
      PULL+=("$host")
      ARGS+=("--out=$ROOT$host")
      ;;
    /*)
      if [ -e "$arg" ]; then ARGS+=("$(push "$arg")"); else ARGS+=("$arg"); fi
      ;;
    *)
      ARGS+=("$arg")
      ;;
  esac
done

# `adb shell` does NOT propagate the child's exit status, which ctest reads,
# so the status is echoed and parsed back. Without this every test passes.
# ${a[@]+"${a[@]}"} and not "${a[@]}": macOS ships bash 3.2, where an EMPTY
# array expanded under `set -u` is an unbound-variable error.
printf -v CMD '%q ' "$DEV_EXE" ${ARGS[@]+"${ARGS[@]}"}
OUT="$($ADB -s "$SERIAL" shell "cd '$ROOT' && $CMD; echo \"__rc=\$?\"")"
RC="$(printf '%s' "$OUT" | sed -n 's/.*__rc=\([0-9]*\).*/\1/p' | tail -1)"
printf '%s\n' "$(printf '%s' "$OUT" | sed 's/__rc=[0-9]*//')"

# record_* replays and compares what --record wrote from the HOST, so anything
# written on the device has to come back before ctest looks at it.
# Into the parent, for the reason push() gives. A check without a corpus writes
# nothing, so a missing path is not an error.
for host in ${PULL[@]+"${PULL[@]}"}; do
  mkdir -p "$(dirname "$host")"
  $ADB -s "$SERIAL" pull "$ROOT$host" "$(dirname "$host")" >/dev/null 2>&1 || true
done

exit "${RC:-1}"
