#!/usr/bin/env bash
# Capture the installed TV app at 1080p on its own renderer.
#   bash scripts/gallery/capture-tour.sh <tvos|android> <UDID or adb serial> [output.mp4]
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PLATFORM="${1:?tvos or android}"
DEV="${2:?simulator UDID or emulator serial}"
OUT="${3:-$HERE/shots/$PLATFORM/tour.mp4}"
SECONDS_TO_FILM="$(node -p "require('$HERE/scenarios.json').tour.durationMs / 1000")"
TMP="$(mktemp -d)"
REC=""
cleanup() {
  if [ -n "$REC" ]; then kill -INT "$REC" 2>/dev/null || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

wait_for() {
  for _ in {1..600}; do
    if grep -q "$1" "$2" 2>/dev/null; then return; fi
    sleep 0.05
  done
  echo "No $1 in $2" >&2
  exit 1
}
now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }

if [ "$PLATFORM" = tvos ]; then
  BUNDLE=com.hexstacker.tv
  xcrun simctl bootstatus "$DEV" -b >/dev/null
  LOG="$(xcrun simctl getenv "$DEV" SIMULATOR_SHARED_RESOURCES_DIRECTORY)/tmp/hextour.log"
  xcrun simctl terminate "$DEV" "$BUNDLE" >/dev/null 2>&1 || true
  : > "$LOG"
  SIMCTL_CHILD_HEXTOUR=1 SIMCTL_CHILD_HEXSILENT=1 xcrun simctl launch --stdout=/tmp/hextour.log \
    "$DEV" "$BUNDLE" -AppleLanguages "(en)" -AppleLocale en_US
  wait_for 'HexShot: ready tour' "$LOG"
  xcrun simctl io "$DEV" recordVideo --codec h264 --force "$TMP/raw.mov" > "$TMP/rec.log" 2>&1 &
  REC=$!
  wait_for 'Recording started' "$TMP/rec.log"
  T0=$(now)
  wait_for 'HexTour: start' "$LOG"
  T1=$(now)
  sleep "$((SECONDS_TO_FILM + 4))"
  kill -INT "$REC"
  wait "$REC" || true
  REC=""
  xcrun simctl terminate "$DEV" "$BUNDLE"
  grep -q 'HexTour: last' "$LOG"
elif [ "$PLATFORM" = android ]; then
  PACKAGE="${HEX_ANDROID_PACKAGE:-com.couchgames.stacker}"
  device() { adb -s "$DEV" "$@"; }
  device shell am start -W -S -n "$PACKAGE/com.hexstacker.tv.MainActivity" --ez hexTour true
  PID="$(device shell pidof "$PACKAGE" | tr -d '\r')"
  tour_log() { device logcat -d --pid="$PID" -v epoch -s HexShot:I HexTour:I; }
  for _ in {1..120}; do
    if tour_log | grep 'ready tour' >/dev/null; then break; fi
    sleep 0.2
  done
  tour_log | grep 'ready tour'
  RAW="/sdcard/hextour-$$.mp4"
  device shell "date +%s.%N; exec screenrecord --size 1920x1080 --bit-rate 20000000 --time-limit $((SECONDS_TO_FILM + 8)) $RAW" > "$TMP/start"
  device pull "$RAW" "$TMP/raw.mov"
  device shell rm "$RAW"
  tour_log > "$TMP/tour.log"
  device shell am force-stop "$PACKAGE"
  grep 'HexTour *: last' "$TMP/tour.log"
  # date runs just before the encoder starts. Account for the first frame's
  # startup time (about 90 ms on the 1080p emulator).
  T0="$(awk 'NR == 1 {printf "%.3f", $1 + 0.09}' "$TMP/start")"
  T1="$(awk '/HexTour *: start/{print $1; exit}' "$TMP/tour.log")"
else
  echo "Unknown platform: $PLATFORM" >&2
  exit 2
fi

LEAD="$(node -e 'const t = +process.argv[2] - +process.argv[1]; if (!(t > 0 && t < 8)) throw Error("Recorder missed start"); console.log(t.toFixed(3))' "$T0" "$T1")"
echo "Trimming ${LEAD}s from the $PLATFORM recording"
mkdir -p "$(dirname "$OUT")"
if [ "${HEX_KEEP_RAW:-0}" = 1 ]; then cp "$TMP/raw.mov" "${OUT%.mp4}.raw.mov"; fi
# The simulator can give two frames the same presentation time. Ignore decode
# timestamps then, or FFmpeg can jump ahead by seconds after a static scene.
# Start at zero and allow only a short hold after the final lobby entrance.
# Tag every tour as sRGB, like the web's: Chrome shows bt709 a shade lighter.
ffmpeg -v error -y -fflags +igndts -ss "$LEAD" -i "$TMP/raw.mov" -t "$SECONDS_TO_FILM" -an \
  -vf 'fps=30:start_time=0,tpad=stop_mode=clone:stop_duration=2,scale=1920:1080:flags=lanczos:out_color_matrix=bt709,setsar=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709' \
  -c:v libx264 -preset medium -crf 20 -g 60 -movflags +faststart "$TMP/tour.mp4"
# The simulator recorder can exit successfully with a truncated file.
FRAMES="$(ffprobe -v error -select_streams v:0 -show_entries stream=nb_frames -of csv=p=0 "$TMP/tour.mp4")"
if [ "$FRAMES" != "$((SECONDS_TO_FILM * 30))" ]; then
  echo "Incomplete video ($FRAMES frames)" >&2
  exit 1
fi
mv "$TMP/tour.mp4" "$OUT"
echo "Recorded $OUT"
