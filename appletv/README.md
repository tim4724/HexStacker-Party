# HexStacker for Apple TV (tvOS)

Native tvOS port of the HexStacker party game. tvOS ships no web browser and no
`WKWebView`, so the web display cannot run on Apple TV. This target is the
**display** as a thin host around the shared C++ core (`../native/`), which every
display runs: the simulation, the room, the relay protocol and the boards' picture.

| Surface | Where |
| --- | --- |
| Simulation, room, link policy, controller protocol, boards | `../native/`, linked as one static library, called through `../native/abi/hex.h` |
| Relay socket, WebRTC, audio, storage, text and QR bitmaps, display link | `HexHost.swift` and the files it owns. It performs what `hex_drain` hands out and decides nothing |
| Lobby, countdown, pause, results, about, licenses | SwiftUI, rendered from the core's chrome document (explained above `renderChrome` in `../public/display/DisplayUI.js`) |
| Phone controllers, relay | The web's, unchanged |

## Layout

```
appletv/
  project.yml              XcodeGen spec of the app and its UI tests
  Package.swift            The part that needs no tvOS SDK, for `swift test`
  scripts/prepare-native.sh   Builds the core and generates the project
  Sources/HexStackerKit/   Socket, addresses, chrome document, UiModel
  Sources/HexStackerTV/    The host, the Metal view, SwiftUI chrome, audio, WebRTC
  Tests/HexStackerKitTests/
  UITests/                 Drive the app against a relay in the test process
```

## Build, run, test

Needs full Xcode, `brew install xcodegen`, and the Filament tvOS libraries of the
commit in `../native/filament.pin` (`../native/scripts/build-tvos.sh` says how to
build them when they are missing).

```bash
appletv/scripts/prepare-native.sh             # or only: simulator, device
open appletv/HexStacker.xcodeproj             # pick an Apple TV Simulator and Run

(cd appletv && swift test)
xcodebuild test -project appletv/HexStacker.xcodeproj -scheme HexStackerTV \
  -destination id=<simulator> -only-testing:HexStackerTVUITests/NavigationTests
```

Run `prepare-native.sh` again whenever `native/` or `project.yml` changed: Xcode
links the library it finds.

### Testing the full loop on your Mac

Only the display is native; controllers stay web pages. So you can test
end-to-end without extra hardware:

1. Run the app in the tvOS Simulator. It connects to the live relay.
2. Open the controller URL in a browser tab (or scan the on-screen QR with a
   phone) and join.

The Simulator is faithful for logic and connectivity; it is **not**
representative of real Apple TV GPU performance or Siri-Remote feel. Validate
those on hardware before shipping.

## Launch hooks

Environment variables of the Run scheme (`SIMCTL_CHILD_<name>` for
`simctl launch`, `--environment-variables` for `devicectl`).

| Variable | Effect |
| --- | --- |
| `HEXSHOT=<key>` | The frozen fixture of one `scripts/gallery/scenarios.json` row, offline. Prints `HexShot: ready <key>` once it is on the screen. A clip row holds its first frame for 5 s, then prints `HexShot: replay <key>` and plays |
| `HEXGALLERY=1` | All the stills in one launch, Play/Pause advances (drives `ScreenshotTests`) |
| `HEXTOUR=1` | Every screen change in a row, for `scripts/record-transitions-tvos.sh` |
| `HEXDEMO=1` | The bench match, offline, over and over. `HEXPLAYERS=<n>` sets the board count (8), `HEXLEVEL=<n>` the level (1) |
| `HEXPERF=1` | A line of `hex_perf` per second (see "Profiling on real hardware") |
| `HEXNOGPU=1` | No boards: CI simulators crash inside the renderer. For the UI tests set `TEST_RUNNER_HEXNOGPU=1` on `xcodebuild` |
| `HEXSILENT=1` | No audio session, music or beeps |
| `HEXHOST=<origin>` | Point the QR / join URL at another origin, e.g. `preview-<branch>.hexstacker.com` (see below) |
| `HEXRELAY=<url>` | Another relay, e.g. `ws://127.0.0.1:8080` |

### Testing against a branch preview

The web display gets its QR origin from `window.location`, so a preview deploy
retargets its own QR for free. The TV app has no origin to read, so it carries an
explicit knob: set `HEXHOST` in the Run scheme (Product > Scheme > Edit Scheme >
Run > Arguments > Environment Variables) to

```
HEXHOST = preview-<branch>.hexstacker.com     # bare host, https:// and a full join URL also work
```

and relaunch. The lobby then shows the preview host next to the room code, so
you can see which build the phones are about to load. Scheme env vars don't exist
on a TestFlight/App Store launch, so a shipped build is always production.

Only the controller page moves: both ends still meet on the production relay
(`RELAY_URL` is the same constant in the preview bundle), which is what makes a
preview phone and a prod-relay TV land in the same room. To test a *relay*
change, set `HEXRELAY` as well.

The web/tvOS/Android screenshot gallery lives at the repo root in
`scripts/gallery/` (`capture-tvos.sh` on a simulator; `ScreenshotTests`, which walks the `HEXGALLERY`
carousel, on an Apple TV and in CI).

## Brand assets

App Icon & Top Shelf art are generated: `node artwork/generate-tvos-icons.js`
and `node artwork/generate-tvos-topshelf.js`. The Outfit instances in
`Sources/HexStackerTV/Resources/fonts/` come from `scripts/gen-outfit-statics.sh`.

## Shipping / TestFlight

The Simulator runs unsigned. Manual App Store distribution signing is
committed in `project.yml` (see the comment there; local archives need the
"HexStacker tvOS App Store" profile in the login keychain). Pushing a
bare-semver tag runs `.github/workflows/release.yml`, which archives,
uploads straight to TestFlight and readies the App Store version with that
build (`scripts/prepare-release.js`); What's New and the submission stay in
App Store Connect.

## Profiling on real hardware

`HEXPERF=1` prints `HexPerf <json>` once a second, the numbers the core folds
(`picture.h`). The Simulator's numbers mean nothing here, run it on a device:

```bash
xcrun devicectl device install app --device <udid> \
  build/dd-device/Build/Products/Release-appletvos/HexStackerTV.app
xcrun devicectl device process launch --device <udid> --terminate-existing --console \
  --environment-variables '{"HEXDEMO":"1","HEXPLAYERS":"8","HEXPERF":"1"}' com.hexstacker.tv
```

### Repeating a live controller test

Launch a dedicated test installation with `HEXPERF=1` and no demo flags. Live
rounds can update the display's local scores. From the repository root, use
the empty room's join URL, fragment included: the console prints it.

```bash
npx playwright install chromium
HEXJOIN='<joinURL>' HEXPLAYERS=8 HEXCONTINUOUS=1 HEXROUNDS=3 node appletv/scripts/profile-live.js
```

The script serves this checkout's controller on loopback and opens an isolated
Chromium context per player. Each joins the real relay and waits for WebRTC
acknowledgments. Set `HEXRELAYONLY=1` to compare relay input. The optional
`HEXRECONNECT=1` test closes the last controller's socket during round two (round one
for a single match) and checks that the same slot reconnects. Use at least
two players for that test.

With eight players, `HEXCONTINUOUS=1` adds a hard drop every 300 ms in
round-robin order. The overlapping lock animations keep the scene in motion
between inputs. Omit it for movement and rotation alone.
Compare the logged continuous phase separately from simultaneous
hard drops and screen changes.
