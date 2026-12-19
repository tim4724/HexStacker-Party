#!/usr/bin/env bash
# Film a clip row of scenarios.json from the installed tvOS app on a simulator,
# on the timeline of the web and Android clips: 5 s from the replay of its
# fixture, 1080p.
#
#   capture-tvos-clip.sh <simulator-udid> <key>.mp4
#
# Used by capture-tvos.sh locally and by the tvOS workflow in CI.
set -euo pipefail

DEV="$1"
OUT="$2"
KEY="$(basename "$OUT" .mp4)"
BUNDLE="com.hexstacker.tv"
TMP="$(mktemp -d)"
REC=""
# simctl takes --stdout for a path on the simulator's own disk.
LOG="$(xcrun simctl getenv "$DEV" SIMULATOR_SHARED_RESOURCES_DIRECTORY)/tmp/hexshot.log"
trap '[ -n "$REC" ] && kill "$REC" 2>/dev/null; rm -rf "$TMP"' EXIT

now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }
wait_for() { # $1 pattern, $2 file
  for _ in $(seq 1 400); do grep -q "$1" "$2" 2>/dev/null && return 0; sleep 0.05; done
  echo "timed out waiting for '$1' in $2" >&2
  cat "$2" >&2 || true
  return 1
}

xcrun simctl terminate "$DEV" "$BUNDLE" >/dev/null 2>&1 || true
: > "$LOG"
# The app holds the first frame for 5 s, the time the recorder has to start.
SIMCTL_CHILD_HEXSHOT="$KEY" SIMCTL_CHILD_HEXSILENT=1 \
  xcrun simctl launch --stdout=/tmp/hexshot.log "$DEV" "$BUNDLE" -AppleLanguages "(en)" -AppleLocale en_US >/dev/null
wait_for "HexShot: ready $KEY" "$LOG"

xcrun simctl io "$DEV" recordVideo --codec h264 --force "$TMP/raw.mov" > "$TMP/rec.log" 2>&1 &
REC=$!
wait_for 'Recording started' "$TMP/rec.log"
T0=$(now)
wait_for "HexShot: replay $KEY" "$LOG"
T1=$(now)
sleep 5.5
kill -INT "$REC"
wait "$REC" 2>/dev/null || true
REC=""

mkdir -p "$(dirname "$OUT")"
# avconvert ships with macOS (the CI runner has no ffmpeg): H.264 1080p mp4.
avconvert --source "$TMP/raw.mov" --preset Preset1920x1080 --output "$OUT" --replace \
  --start "$(perl -e "printf '%.3f', $T1 - $T0")" --duration 5 >/dev/null
xcrun simctl terminate "$DEV" "$BUNDLE" >/dev/null 2>&1 || true
echo "  recorded $KEY"
