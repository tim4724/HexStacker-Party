#!/bin/bash
# Build an AirConsole-ready ZIP package for upload to airconsole.com/developers
#
# AirConsole expects screen.html and controller.html at the root of the ZIP,
# with all assets referenced via relative paths.
#
# Each app ships one content-hashed JS bundle defined in scripts/asset-manifest.js
# and shares its CSS bundle with the web app. A single script tag prevents
# partial loads on the AC CDN from cascading into ReferenceErrors. The build
# already minifies the scripts and targets ES2017.

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
BUILD_DIR="$PROJECT_DIR/build/airconsole"
APP_VERSION=$(node -e "console.log(require('$PROJECT_DIR/package.json').version)")
ZIP_FILE="$PROJECT_DIR/build/hexstacker-party-airconsole-$APP_VERSION.zip"

echo "Building AirConsole package..."

# Fresh bundles (incl. the AC variants + dist/web-manifest.json) and the AC
# HTML entry points with their script/style markers.
node "$SCRIPT_DIR/build.js"
node "$SCRIPT_DIR/generate-airconsole-html.js"
node "$SCRIPT_DIR/build-licenses.js"

# Clean previous build
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

# Copy public asset trees (shared, display, controller). Favicons are
# intentionally not copied — they belong to the top-level document and the
# AC iframe can't surface them to the browser tab.
cp -r "$PROJECT_DIR/public/shared" "$BUILD_DIR/shared"
cp -r "$PROJECT_DIR/public/display" "$BUILD_DIR/display"
cp -r "$PROJECT_DIR/public/controller" "$BUILD_DIR/controller"
cp "$PROJECT_DIR/public/licenses.html" "$BUILD_DIR/"

# Drop everything the bundles replace: all source JS, plus the web bundle
# artifacts and sourcemaps the tree copy picked up.
find "$BUILD_DIR" -type f \( -name '*.js' -o -name '*.js.map' \) -delete
# The bundles include all stylesheets, including the font faces.
find "$BUILD_DIR" -type f -name '*.css' -delete
# The engine ships as the hashed copies build.js wrote beside the bundles.
rm -rf "$BUILD_DIR/display/engine"
# generate-airconsole-html.js strips the browser-only offer and chooser images.
rm -f "$BUILD_DIR/shared/paperballoon-controller.webp" "$BUILD_DIR/shared/device-setup.svg"

# Copy the content-hashed bundles this build produced (names from the build
# manifest). JS: the AC variants; CSS: the same bundles the web serves.
CTRL_JS=$(node -p "require('$PROJECT_DIR/dist/web-manifest.json')['controller-ac'].js")
DISP_JS=$(node -p "require('$PROJECT_DIR/dist/web-manifest.json')['display-ac'].js")
CTRL_CSS=$(node -p "require('$PROJECT_DIR/dist/web-manifest.json').controller.css")
DISP_CSS=$(node -p "require('$PROJECT_DIR/dist/web-manifest.json').display.css")
cp "$PROJECT_DIR/public/controller/$CTRL_JS" "$BUILD_DIR/controller/"
cp "$PROJECT_DIR/public/display/$DISP_JS" "$BUILD_DIR/display/"
cp "$PROJECT_DIR/public/controller/$CTRL_CSS" "$BUILD_DIR/controller/"
cp "$PROJECT_DIR/public/display/$DISP_CSS" "$BUILD_DIR/display/"

# AirConsole entry points at the zip root: expand the AC markers to relative
# bundle tags and bake the version.
node "$SCRIPT_DIR/finalize-airconsole-html.js" "$BUILD_DIR"

# Remove standalone-only entry points and the duplicate AC HTML from subdirs
rm -f "$BUILD_DIR/display/index.html"
rm -f "$BUILD_DIR/controller/index.html"
rm -f "$BUILD_DIR/display/screen.html"
rm -f "$BUILD_DIR/controller/controller.html"

# Create ZIP
cd "$BUILD_DIR"
rm -f "$ZIP_FILE"
zip -r "$ZIP_FILE" . -x '*.DS_Store'

echo ""
echo "AirConsole package built: $ZIP_FILE"
echo "Upload to: https://www.airconsole.com/developers"
