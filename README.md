# HexStacker Party

![HexStacker Party gameplay banner](artwork/gameplay-16x9.png)

Multiplayer hex stacker where phones become controllers and a shared screen shows the action.

**Play now at [hexstacker.com](https://hexstacker.com)**

**Gallery**: [main.hexstacker.com/gallery](https://main.hexstacker.com/gallery) — reference pages for the display and the phone · cross-platform comparison (web vs tvOS vs Android TV): [main.hexstacker.com/gallery-tv/](https://main.hexstacker.com/gallery-tv/)

## Overview

HexStacker Party supports 1 to 8 players on a single shared display. One browser window acts as the game screen (TV, monitor, or laptop), while each player joins by scanning a QR code with their phone. The display runs the authoritative game; the server only serves static files.

The display also ships as native apps for Apple TV and Android TV. Browser, AirConsole and TV apps all run the same C++ core. See [The shared core](#the-shared-core).

## Architecture

**Game events** — display broadcasts state to all controllers via the relay.

```mermaid
graph LR
    D[Display Browser] -- "game events (WebSocket)" --> R[Party-Sockets Relay]
    R -- "game events (WebSocket)" --> P[Phone Controllers]
```

**Controller input** — after WebRTC negotiation, input goes directly to the display over a DataChannel; the relay serves as signaling channel and input fallback.

```mermaid
graph LR
    P[Phone Controllers] <-- "signaling (WebSocket)" --> R[Party-Sockets Relay]
    R <-- "signaling (WebSocket)" --> D[Display Browser]
    P -- "input fallback (WebSocket)" --> R
    R -- "input fallback (WebSocket)" --> D
    P -- "input (DataChannel)" --> D
    linkStyle 2 stroke:#94a3b8,stroke-dasharray:4,stroke-width:1px
    linkStyle 3 stroke:#94a3b8,stroke-dasharray:4,stroke-width:1px
    linkStyle 4 stroke:#22c55e,stroke-width:2px
```

## Features

- 1–8 players on one shared screen
- QR code join – scan and play, no app install
- Touch gesture controls with haptic feedback (Android)
- Hexagonal grid with line clears and garbage attack
- Per-player level selection (1–15) and color picker in lobby
- Controller settings: audio, haptics, touch sensitivity
- Localized UI (11 languages)
- Highscores: each display keeps its own top 10, one row per name, and each phone its player's best
- AirConsole platform support, with global all-time and monthly highscores

## Quick Start

```bash
npm install                   # required once
npm run dev                   # serves individual scripts + restarts on change
```

`npm run dev` is the inner loop: no bundling step, and `node --watch` restarts the
server on every edit, so a browser reload is enough to see a change.

To run what the deployed hosts serve, build the image: it assembles `site/` and
serves it through Apache with `public/.htaccess`:

```bash
docker build -t hexstacker . && docker run --rm -p 4000:4000 hexstacker
```

1. Open `http://localhost:4000` on a big screen.
2. Players scan the QR code with their phones to join.
3. The first player to join is the host and starts the game.
4. Use touch gestures on your phone to control pieces. Last player standing wins.

## Controller Gestures

| Gesture | Action |
|---|---|
| Drag left/right | Move piece horizontally (ratcheting at 44 px steps) |
| Tap | Rotate clockwise |
| Flick down | Hard drop |
| Drag down + hold | Soft drop (variable speed based on drag distance) |
| Flick up | Hold piece |

All gestures provide haptic feedback on supported devices. The controller uses axis locking so horizontal and vertical movements do not interfere with each other.

## Project Structure

```
native/      # The shared C++ core: simulation, room, session, board renderer
server/      # Local dev server, and the piece tables the pages draw with
public/
  display/   # Display client: the host around the core, DOM chrome
  controller/# Phone touch controller
  shared/    # Protocol, relay connection, colors, theme, shared UI
partyplug/   # Reusable party-game transport/room kit (own README + tests)
appletv/     # Apple TV app around the core (SwiftUI, see appletv/README.md)
android/     # Android TV app around the core (Kotlin/Compose, Gradle)
scripts/     # build.js (esbuild bundles), asset-manifest.js (canonical script
             #   load order), AirConsole HTML generator, gallery/
tests/       # Unit tests (node:test), Playwright E2E, and the recordings the core is held to
dist/        # Build output (gitignored): web-manifest.json
site/        # Deployed web root (gitignored), from npm run build:site
artwork/     # Banner, favicon, icon and cover art generators (Playwright)
```

Browser script load order lives in `scripts/asset-manifest.js`; the app `index.html`
files use `<!--CONTROLLER_SCRIPTS-->` / `<!--DISPLAY_SCRIPTS-->` placeholders.
`scripts/build-site.js` expands them to one hashed startup bundle per app for
`site/`, with separate harness bundles loaded on demand for tests, gallery
scenarios, and recordings. Every deployed host serves `site/` through Apache
with `public/.htaccess` (routes, CSP, cache headers). The build precompresses
JavaScript, CSS, SVG and WebAssembly with Brotli and keeps the originals for
other clients. Locally, `server/index.js`
expands the placeholders per request to individual files (dev) or to bundles
(`SERVE_BUNDLES=1`, e2e).

On a small screen the device chooser can share the game link without loading
the display engine or creating a room. Both start when the welcome screen
appears. A QR join goes straight to the controller.

## The shared core

Every display runs the C++ core in `native/`: the rules, the room, the relay protocol
and the picture of the boards, which [Filament](https://github.com/google/filament) draws on
the TVs and a 2D canvas in the browser.
The browser gets it as WebAssembly, Apple TV and Android TV, which have no usable
browser for a display, link it. What is around it is native to the platform: DOM,
SwiftUI or Compose for the menus, and the sockets, audio and storage. Controllers are
web pages everywhere, so nothing changes for players.

```bash
npm run test:native            # the core against its recordings (cmake, a C++17 compiler)
npm run build:wasm             # force a rebuild of the browser engine
npm run build:atlas            # bake new sprites after changing a tile painter
npm run check:artifact         # check freshness without rebuilding
```

The browser engine is committed under `public/display/engine/`. An up-to-date
checkout needs only Node. Locally, `npm run dev` and `npm run test:watch` watch
the native sources. Reload the page after the rebuild finishes. `npm test` and
`npm run build` also check the source hash before starting, including when
invoked by the quick checks, E2E tests or site build.

A rebuild needs CMake and Ninja. The build script bootstraps the pinned
Emscripten SDK under `~/emsdk` on first use (override with `EMSDK`). Commit
the resulting engine files alongside the source change. CI checks the files
as committed. The TV apps link
the Filament commit named in `native/filament.pin`. The build scripts fetch it and build
its libraries on first use where they can, which takes long, and say what to do where they cannot.

The core selects a sprite sheet by tile size. Web and AirConsole paint only
the requested sheet on a canvas, using `public/display/DisplayAtlas.js`.
The TV build uses the same layout and painters to bake both sheets ahead
of time. At runtime the TVs decode `native/art/atlas-*.zst` with the Zstandard
library already linked by Filament.

After changing a tile painter or sheet layout, run `npm run build:atlas` and
`npm run build:wasm`. Include the regenerated TV sheets, layout table,
browser engine and build stamps in the same change.

### Building the TV apps

Android TV draws the boards at the app window’s actual resolution. A 4K panel
can still give the app a 1080p window. Keep both sprite sheets in the APK so
the engine can select the right size when the window changes. Run
`com.hexstacker.tv.BoardSurfaceTest` on both resolutions to check the surface
dimensions and visible tiles in the eight-player fixture.

Android TV uses OpenGL ES. CI builds Filament with `-v` to omit the unused
Vulkan backend. To match it locally, run the following in the pinned Filament
checkout with `ANDROID_HOME` set. The `-f` flag refreshes existing CMake options.

```bash
./build.sh -f -i -v -q armeabi-v7a,arm64-v8a -p android release
```

Build each app from the game repository root.

```bash
# Android TV: the engine for both ABIs, then the app
bash native/scripts/build-android.sh both
(cd android && ./gradlew :tv:assembleDebug :core:jvmTest :tv:testDebugUnitTest)

# Apple TV (Xcode, xcodegen): the engine and the project, see appletv/README.md
bash appletv/scripts/prepare-native.sh
(cd appletv && swift test)
```

Run the first step again after a change in `native/`. Differences between the platforms
are caught by the cross-platform screen gallery (`scripts/gallery/`).

Both TV apps have a test that drops the relay during a manual pause, ignores the
first rejoin and resumes with the remote after the next one succeeds. Both use a
WebSocket server on the local device. The tvOS workflow runs `LinkTests` in the
simulator. Android CI builds the test APK. To run it with one TV emulator attached,
build the Android engine as above, then run

```bash
(cd android && ./gradlew :tv:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.hexstacker.tv.LinkTest)
```

### Profiling a full game

The core measures itself on every platform: frame intervals and the time for simulating,
building and submitting a frame, as `HexPerf` lines, one a second. It also brings a
match to measure, the bench: recorded, offline, the same everywhere, up to eight boards.

- **Web**: `npm run build && SERVE_BUNDLES=1 node scripts/profile-web.js` plays it in
  Chromium at 1080p with 4x CPU throttling. In a browser, `?scenario=bench&players=8&perf=1`
  on a local server logs the same lines.
- **Apple TV**: `HEXDEMO=1` plays it, `HEXPERF=1` prints the lines
  ([how to launch](appletv/README.md#profiling-on-real-hardware)).
- **Android TV**: `hexShot` takes the key of a gallery row or a fixture as JSON, also in a
  release build, which is the one to measure:

  ```bash
  adb shell setprop debug.hex.perf 1      # read at launch
  adb shell "am start -S -n com.couchgames.stacker/com.hexstacker.tv.MainActivity \
    --es hexShot '{\"scenario\":\"bench\",\"players\":8}'"
  adb logcat -s HexPerf
  ```

`InputToDisplayLatencyTest` measures from a controller's packet to the frame that shows
it, as the system presented it. It needs an awake TV, and no other device connected,
because Gradle runs it on all of them:

```bash
(cd android && ./gradlew :tv:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.hexstacker.tv.InputToDisplayLatencyTest)
adb logcat -d -s HexPerf
```

Compare builds in turns on the same device, discard the first run, and look at p95 and
late frames. Simulators and emulators say nothing about a TV.

### Pointing a TV app at a branch preview

The web display derives its QR/join origin from `window.location`, so a preview
deploy retargets itself; the TV apps have no origin to read and default to
`https://hexstacker.com`. Both take a debug-only override at launch. The relay is
untouched, so the preview phone and the TV still meet in the same room:

```bash
# Apple TV: Edit Scheme > Run > Environment Variables
HEXHOST=preview-<branch>.hexstacker.com

# Android TV (debuggable builds only; a launcher start is always production)
adb shell am start -S -n com.couchgames.stacker/com.hexstacker.tv.MainActivity \
  --es hexHost preview-<branch>.hexstacker.com
```

A bare host, a full origin, or a pasted join URL all work (the origin is kept, the
rest dropped). The lobby shows the host next to the room code, so which build the
phones are about to load is visible on screen.

## Configuration

The display and controllers connect to a [Party-Sockets](https://github.com/tim4724/Party-Sockets) WebSocket relay for message forwarding. The relay URL is set in `public/shared/protocol.js`. If you run your own relay, update this value and the CSP `connect-src` directive in `public/.htaccess`.

Each room lives in memory on the relay machine that created it. After a drop,
the display and phones try that machine once. If the connection fails before
they rejoin, retries and **Reconnect** use the room code alone so the relay
can check whether the room still exists. If it's gone during a foreground
match, the display keeps the game state locally and creates a new room.
Players can scan the new QR codes on their boards to reclaim their seats.

The local server (`npm run dev`, e2e):

| Environment Variable | Default | Description |
|---|---|---|
| `PORT` | `4000` | HTTP server port |
| `BASE_URL` | Auto-detected LAN IP | Base URL for join links and QR codes |
| `SERVE_BUNDLES` | – | `1` serves the hashed bundles (run `npm run build` first) instead of the individual files; used by e2e |

`npm run build:site` (set by `hetzner-deploy.yml`; the preview image passes only `GIT_SHA`):

| Environment Variable | Default | Description |
|---|---|---|
| `APP_ENV` | – | `production` puts the bare version in the pages' version label; anything else appends the commit |
| `GIT_SHA` | – | The commit appended to the version label |

## Release version

Before tagging, update `package.json` and `package-lock.json` together.
The web, AirConsole and TV publishing workflows check that the version in the
tag matches both manifests. Run `node scripts/check-release-version.js X.Y.Z`
with the intended tag to check locally.

`X.Y.Z` releases everything. `X.Y.Z-web` releases only the web app and the
AirConsole ZIP, with `X.Y.Z` in both manifests. The TV apps then skip that
version.

## Testing

```bash
# Unit tests (no build needed)
npm test
npm run test:watch              # same suite, re-run on save

# Fast local feedback without a live relay or TV SDKs
npm run test:quick              # native replay + Node + bundled Chromium smoke tests
npm run test:e2e:all -- --grep @smoke   # just the browser subset, including mock AirConsole

# Both E2E projects — prefer this over running the two separately, which
# rebuilds and re-boots the test server twice
npm run test:e2e:all

# ...or one project at a time
npm run test:e2e                # lifecycle
npm run test:e2e:airconsole     # AirConsole (mock SDK)

# Relay load test (k6 — requires k6 installed)
k6 run scripts/relay-loadtest.k6.js
```

Unit tests use Node.js's built-in `node:test` runner with `node:assert/strict`. Locally, `npm test` rebuilds the browser engine if its sources changed. CI and `npm run check:artifact` verify the committed engine without rebuilding it. Run `npm run test:native` to check the core itself.

E2E tests use Playwright against a live server on port 4100, which the Playwright config builds and boots itself (`PW_PORT` moves it if the port is taken). Both projects share that one server, which is why `test:e2e:all` is meaningfully faster than two separate runs. UI regressions are caught via the live gallery at `/gallery`. The relay load test models 5-client rooms (1 display + 4 controllers) against the configured relay URL; see the script header for environment knobs.

## Tech Stack

- **Runtime**: Node.js
- **Relay**: [Party-Sockets](https://github.com/tim4724/Party-Sockets) WebSocket relay (signaling + game events)
- **P2P**: WebRTC DataChannels for low-latency controller input
- **Core**: C++17, drawn with [Filament](https://github.com/google/filament) on the TVs (Metal, OpenGL ES) and a 2D canvas on the web
- **Frontend**: Vanilla JavaScript
- **QR codes**: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT), vendored at `public/shared/qrcode-generator.js` and run client-side. The native ports use their platform's own encoder (CoreImage on tvOS, [ZXing](https://github.com/zxing/zxing) on Android TV)
- **TV apps**: Swift + SwiftUI (tvOS), Kotlin + Compose (Android TV)
- **Bundling**: esbuild (build-time devDep) for the production web bundles
- **Testing**: Node.js built-in test runner + Playwright
- **Runtime deps**: none — the server ships zero npm dependencies
