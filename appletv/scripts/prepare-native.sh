#!/usr/bin/env bash
# Makes the Xcode project for one SDK slice. Run it before every xcodebuild: each
# step is incremental, and skipping one links the app against an old engine, or
# builds an old project, without any error.
#
#   prepare-native.sh [device|simulator]     (default: device)
set -euo pipefail

WHICH="${1:-device}"
case "$WHICH" in
  device|simulator) ;;
  *) echo "usage: prepare-native.sh [device|simulator]" >&2; exit 2 ;;
esac

APPLETV="$(cd "$(dirname "$0")/.." && pwd)"
NATIVE="$APPLETV/../native"

bash "$NATIVE/scripts/build-tvos.sh" "$WHICH"

# The Filament tree the engine was just built against. project.yml reads it from
# here, so the app cannot link another one.
# shellcheck disable=SC1091
source "$NATIVE/scripts/filament-checkout.sh"   # sets FILAMENT_SRC
mkdir -p "$APPLETV/Generated"
cat > "$APPLETV/Generated/filament.xcconfig" <<XCCONFIG
// Written by scripts/prepare-native.sh from native/filament.pin.
FILAMENT_TVOS_OUT = $FILAMENT_SRC/out/tvos-release
XCCONFIG

xcodegen generate --spec "$APPLETV/project.yml" --project "$APPLETV" --quiet
