# Cross-platform TV screen gallery

A screenshot mechanism modelled on the web `public/gallery.html`: render every
display state with deterministic fake data on **each platform that draws the
display** (web, native tvOS, native Android TV), capture each to a PNG, and
assemble a single page with the three renders side by side so visual gaps are
easy to spot and close.

All three platforms run the same C++ core (`native/`), which also draws the
boards, so a difference in this gallery is one of the chrome around them.

## The manifest

`scenarios.json` is the single source of truth: one row per canonical state
(`lobby`, `countdown`, `game-lv8`, `results`, ...). Its `fixture` is what every
platform hands to the core's `hex_fixture` (`native/session/hex/fixtures.h`), and
its `key` names the state everywhere: the apps' launch hooks, the screenshot
tests, the files.

- `tvOnly` marks a screen the web does not have: a page or a focus that takes the
  remote. The tvOS app goes there by the key, `capture-android-device.mjs` presses
  the keys.
- `webPage` marks a screen that is a page of its own on the web, not a state of the
  display.

Everything else is an explicit "not captured" in the page until somebody captures
it. A new state is a row here plus its scene in `native/session/hex/fixtures.cc`;
only the Android JVM tests (`ComposeScreenshotTest`) need a line of their own, and
the row's chrome document in `tests/fixtures/fixtures-corpus.jsonl`.

## Web and TV tours

The three silent 1080p recordings at the top of the gallery use the same
`tour.steps` in `scenarios.json`. Each `at` is in milliseconds. Use `shot` for a
gallery row, `fixture` for a running scene, and `chapter` for a button that seeks
all three videos. The license text opens the first entry on the licenses page.
At 0:13 the triple clear starts a two-player sequence that also shows the second
attack, countdown and garbage rise. At 1:01 the four-player round ends with
the local high scores. During the TV-only About and Licenses chapter the
web display shows its welcome screen.

Use **Play all** or a chapter to start the three tours together. The **0.25×**,
**0.5×** and **1×** buttons change all three speeds without moving the playheads.
The speed carries over when you pause, resume or jump to another chapter.

Record locally with Chromium and the two native renderers. The hosted tvOS simulator
runs with `HEXNOGPU`, and the Android screenshot job uses Robolectric. The gallery
workflow checks the committed videos with FFmpeg, tests the page in Chromium
(including playback when it supports H.264), and publishes them with the stills.
The captions flag changes to the timeline, shared engine or app sources since
capture. Each film keeps its own chapter times until replaced.

The web recorder uses Playwright to step the game and CSS clocks together
at 30 fps. It starts its own local server. The recorder and the gallery browser
test run the same timeline on one page and check each scene before the next
cut, including the return to an empty lobby after a failed create. To exercise
the whole tour without encoding a video, run
`npm run test:e2e -- tests/e2e/gallery.spec.js --grep "TV gallery tour"`.

When keeping a recording or checking a current cut, the media check compares
each repeated shot with its earlier appearance in that video. Older cuts
still get the decoding and duration checks, using their own recorded times.

Use a 1080p Apple TV Simulator and a 1080p Android TV emulator in English with
animations enabled. Build the apps from the commit you want to record. The
Android tour needs a debug build. Both start offline and allow five seconds
for the recorder before playing. Run one capture at a time for smoother motion.

```bash
# Web display at 1920 × 1080
npm run record:tour:web

# Apple TV. Build and install as in appletv/README.md, or use the build
# and recording wrapper with HEX_SIM set and take its file in recordings/.
bash scripts/gallery/capture-tour.sh tvos "$HEX_SIM"

# Android TV. Install tv-debug.apk on the selected emulator first.
bash scripts/gallery/capture-tour.sh android "$ANDROID_SERIAL"

# Review scripts/gallery/shots/<platform>/tour.mp4 before updating each copy.
node scripts/gallery/tours.mjs --keep web scripts/gallery/shots/web/tour.mp4
node scripts/gallery/tours.mjs --keep tvos scripts/gallery/shots/tvos/tour.mp4
node scripts/gallery/tours.mjs --keep android scripts/gallery/shots/android/tour.mp4
node scripts/gallery/tours.mjs --check
node scripts/gallery/gen-gallery.mjs
node scripts/gallery/check-tour-player.mjs
```

Commit the MP4, poster and JSON in each updated `shots-device/<platform>/`.
The optional third argument to `capture-tour.sh` selects another output path.
`HEX_KEEP_RAW=1` also keeps the untrimmed recording. The media checks require
`ffmpeg` and `ffprobe`, and the player check requires the Playwright browser.

## Regenerate locally

Any subset works. Everything lands in `shots/<platform>/<key>.png`, git-ignored
like the assembled page.

```bash
# web, with the real renderer (Playwright)
node scripts/build-licenses.js
PORT=8770 node server/index.js &
node scripts/gallery/capture-web.mjs http://localhost:8770

# tvOS simulator, boards included (builds and installs the app; what that needs: appletv/README.md)
HEX_SIM=<udid> bash scripts/gallery/capture-tvos.sh            # or: ... game-8p results
#    reuse the last build with:  HEX_SKIP_BUILD=1
#    another app language with:  HEX_LANG=de  (-> shots/tvos-de/, for artwork/store/)

# a real Apple TV, stills only: ScreenshotTests on the device (devicectl takes no pictures of every model)
bash appletv/scripts/prepare-native.sh device
xcodebuild test -project appletv/HexStacker.xcodeproj -scheme HexStackerTV -destination id=<udid> \
  -only-testing:HexStackerTVUITests/ScreenshotTests -resultBundlePath /tmp/shots.xcresult -allowProvisioningUpdates \
  DEVELOPMENT_TEAM=<team> CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development" PROVISIONING_PROFILE_SPECIFIER=
xcrun xcresulttool export attachments --path /tmp/shots.xcresult --output-path /tmp/shots
node scripts/gallery/collect-shots.mjs tvos /tmp/shots

# a real Android TV box or an emulator (tv-release.apk installed)
node scripts/gallery/capture-android-device.mjs --serial <adb serial>

# Android TV without a device: the Compose chrome on the JVM, no boards
bash native/scripts/build-android.sh both                      # Gradle refuses a stale engine
(cd android && ./gradlew :tv:recordRoborazziDebug)             # needs ANDROID_HOME
node scripts/gallery/collect-shots.mjs android

# assemble the page
node scripts/gallery/gen-gallery.mjs
open http://localhost:8770/gallery-tv/                         # the dev server from above
```

## Committed device shots

CI cannot draw the boards of the TV apps, so those pictures come from a device and
are committed under `shots-device/<platform>/`. After a device capture:

```bash
node scripts/gallery/collect-shots.mjs device android "Fire TV Stick 4K"     # or only some rows: ... game-8p
```

The page shows them wherever a column has no shot of its own, under the name of the
device. When the sources under `native/` have changed since, they also carry a
`captured at <sha>` badge: a reminder to capture again, never a failure.

## CI

The `TV Gallery` workflow (`.github/workflows/tv-gallery.yml`) assembles the same
page on every push that can change a column. The page shows its build revision,
and each still has a content hash in its URL so revisiting the gallery loads
changed images immediately. It captures the web fresh, waits for
the screenshots of this commit's `Android TV` and `tvOS` runs, and takes the
branch's or main's latest for a platform the push did not touch; a line at the top
of the page then names the commit they come from.

It ships two ways (the PR's preview comment carries the links):

- **Browsable deployment**: `https://<preview-host>/gallery-tv/` (i.e.
  `preview-<branch>.hexstacker.com/gallery-tv/`; main's is uploaded to
  `main.hexstacker.com/gallery-tv/` on Hetzner instead). A tiny static
  nginx image (`Dockerfile` here) path-routed onto the preview host from the same
  `cg-<branch>` Kubernetes namespace, so builds stay decoupled from the app image.
  Torn down with the namespace by the `Preview Cleanup` workflow on branch delete.
- **Artifact fallback**: the `tv-gallery` artifact (unzip, open
  `gallery.html`), for when the deploy is unavailable or expired runs are
  being compared.

That nginx image also hosts the LIVE web gallery entry pages (`public/gallery*`,
served at `/gallery` on the same host), with the images they show. Production
builds ship no review tooling (`scripts/build-site.js`); main serves the
galleries from its own upload on Hetzner. Their iframes use absolute paths that
route to the app preview pod, so they still drive the real display app. Locally the
dev server serves `public/gallery*` from disk.
