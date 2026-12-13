#!/usr/bin/env bash
# Film the tvOS gallery clip (scenarios.json `results-transition`): launch the
# installed app in its HEXCLIP mode on the simulator, record the screen, and
# cut the web and Android clips' timeline out of it: 1s of the boards before
# the switch to results, 5s in all, 1080p.
#
#   capture-tvos-clip.sh <simulator-udid> <out.mp4>
#
# Used by capture-tvos.sh locally and by the tvOS workflow in CI.
set -euo pipefail

DEV="$1"
OUT="$2"
BUNDLE="com.hexstacker.tv"
TMP="$(mktemp -d)"
REC=""
APP_PID=""
trap '[ -n "$REC" ] && kill "$REC" 2>/dev/null; [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null; rm -rf "$TMP"' EXIT

now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }
wait_for() { # $1 pattern, $2 file
  for _ in $(seq 1 400); do grep -q "$1" "$2" 2>/dev/null && return 0; sleep 0.05; done
  echo "timed out waiting for '$1' in $2" >&2
  cat "$2" >&2 || true
  return 1
}

xcrun simctl terminate "$DEV" "$BUNDLE" >/dev/null 2>&1 || true
# The app holds the boards for 5s after launch, then prints the switch marker.
SIMCTL_CHILD_HEXCLIP=1 xcrun simctl launch --console-pty "$DEV" "$BUNDLE" \
  -AppleLanguages "(en)" -AppleLocale en_US > "$TMP/app.log" 2>&1 &
APP_PID=$!
wait_for '\[HEXCLIP\] game' "$TMP/app.log"

xcrun simctl io "$DEV" recordVideo --codec h264 --force "$TMP/raw.mov" > "$TMP/rec.log" 2>&1 &
REC=$!
wait_for 'Recording started' "$TMP/rec.log"
T0=$(now)
wait_for '\[HEXCLIP\] results' "$TMP/app.log"
T1=$(now)
sleep 4.5
kill -INT "$REC"
wait "$REC" 2>/dev/null || true
REC=""

# The clip needs 1s of boards on film before the switch.
START=$(perl -e "printf '%.3f', $T1 - $T0 - 1")
if perl -e "exit($START >= 0 ? 1 : 0)"; then
  echo "the recorder started too late (${START}s): no clip" >&2
  exit 1
fi
mkdir -p "$(dirname "$OUT")"
# avconvert ships with macOS (the CI runner has no ffmpeg): H.264 1080p mp4.
avconvert --source "$TMP/raw.mov" --preset Preset1920x1080 --output "$OUT" --replace \
  --start "$START" --duration 5 >/dev/null
xcrun simctl terminate "$DEV" "$BUNDLE" >/dev/null 2>&1 || true
echo "  recorded $(basename "$OUT" .mp4)"
