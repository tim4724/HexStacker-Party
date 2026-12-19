#!/usr/bin/env bash
# Capture every tvOS display state to a PNG via the app's HEXSHOT render mode.
#
# Each state is the frozen fixture of its scenarios.json row (the cross-platform
# gallery manifest), so a Simulator screenshot captures exactly that screen. Output
# lands in scripts/gallery/shots/tvos/<key>.png, and the clips in <key>.mp4
# (capture-tvos-clip.sh).
#
#   capture-tvos.sh [key ...]     (default: every row, clips included)
#
# Env:
#   HEX_SIM        Simulator device UDID (xcrun simctl list devices)
#   HEX_DD         derivedData path (default: $TMPDIR/hexdd)
#   HEX_SKIP_BUILD =1 to reuse an existing build
#   HEX_LANG       app language (default en); any other language lands in
#                  shots/tvos-<lang>/, the input for artwork/store/screenshots.js
set -euo pipefail

DEV="${HEX_SIM:?the UDID of an Apple TV simulator}"
BUNDLE="com.hexstacker.tv"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
APPLETV="$ROOT/appletv"
APPLANG="${HEX_LANG:-en}"
OUT="$HERE/shots/tvos"
[ "$APPLANG" = en ] || OUT="$HERE/shots/tvos-$APPLANG"
DD="${HEX_DD:-$TMPDIR/hexdd}"
mkdir -p "$OUT"

SHOTS=("$@")
[ $# -gt 0 ] || while IFS= read -r key; do SHOTS+=("$key"); done < <(node -e '
  const { scenarios } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  for (const s of scenarios) if (!s.clip) console.log(s.key);
' "$HERE/scenarios.json")

if [ "${HEX_SKIP_BUILD:-0}" != "1" ]; then
  echo "building…"
  bash "$APPLETV/scripts/prepare-native.sh" simulator >/dev/null
  xcodebuild -project "$APPLETV/HexStacker.xcodeproj" -scheme HexStackerTV -configuration Debug \
    -destination "platform=tvOS Simulator,id=$DEV" -derivedDataPath "$DD" build >/dev/null
fi

# -print -quit instead of `| head -1`: head closing the pipe early would
# SIGPIPE find under pipefail if there were ever multiple matches.
APP="$(find "$DD/Build/Products" -maxdepth 3 -name 'HexStackerTV.app' -print -quit)"
[ -n "$APP" ] || { echo "no built .app under $DD"; exit 1; }
echo "app: $APP"

xcrun simctl boot "$DEV" 2>/dev/null || true
xcrun simctl install "$DEV" "$APP"

# simctl takes --stdout for a path on the simulator's own disk.
LOG="$(xcrun simctl getenv "$DEV" SIMULATOR_SHARED_RESOURCES_DIRECTORY)/tmp/hexshot.log"
for key in "${SHOTS[@]}"; do
  xcrun simctl terminate "$DEV" "$BUNDLE" >/dev/null 2>&1 || true
  : > "$LOG"
  # Pin the app language (English unless HEX_LANG says otherwise) so the column
  # is comparable with the web reference (captured with lang=en) and with CI
  # shots regardless of the host Mac's locale.
  LOCALE="$APPLANG"; [ "$APPLANG" = en ] && LOCALE=en_US
  SIMCTL_CHILD_HEXSHOT="$key" SIMCTL_CHILD_HEXSILENT=1 \
    xcrun simctl launch --stdout=/tmp/hexshot.log "$DEV" "$BUNDLE" -AppleLanguages "($APPLANG)" -AppleLocale "$LOCALE" >/dev/null
  # Printed once the boards are on the screen, every string included.
  for _ in $(seq 1 300); do grep -q "HexShot: ready $key" "$LOG" && break; sleep 0.1; done
  grep -q "HexShot: ready $key" "$LOG" || { echo "$key was never ready:" >&2; cat "$LOG" >&2; exit 1; }
  sleep 0.5   # the SwiftUI layer gives no such sign
  xcrun simctl io "$DEV" screenshot "$OUT/$key.png" >/dev/null
  echo "  captured $key"
done

# The clips (English only: they are for motion review, not the store).
if [ $# -eq 0 ] && [ "$APPLANG" = en ]; then
  for key in $(node -e '
    const { scenarios } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const s of scenarios) if (s.clip) console.log(s.key);
  ' "$HERE/scenarios.json"); do
    "$HERE/capture-tvos-clip.sh" "$DEV" "$OUT/$key.mp4"
  done
fi

xcrun simctl terminate "$DEV" "$BUNDLE" >/dev/null 2>&1 || true
echo "done -> $OUT"
