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
- `clip` makes the row a 5 s video (`<key>.mp4`) instead of a PNG, for reviewing a
  transition side by side. Every platform plays the same timeline: 1 s of the
  boards, then the round ends into results.

Everything else is an explicit "not captured" in the page until somebody captures
it. A new state is a row here plus its scene in `native/session/hex/fixtures.cc`;
only the Android JVM tests (`ComposeScreenshotTest`) need a line of their own, and
the row's chrome document in `tests/fixtures/fixtures-corpus.jsonl`.

## Regenerate locally

Any subset works. Everything lands in `shots/<platform>/<key>.png`, git-ignored
like the assembled page.

```bash
# web, with the real renderer (Playwright; ffmpeg for the clip)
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

# a real Android TV box or an emulator (tv-release.apk installed; ffmpeg for the clip)
node scripts/gallery/capture-android-device.mjs --serial <adb serial>

# Android TV without a device: the Compose chrome on the JVM, no boards
bash native/scripts/build-android.sh both                      # Gradle refuses a stale engine
(cd android && ./gradlew :tv:recordRoborazziDebug)             # needs ANDROID_HOME
bash scripts/gallery/encode-android-clip.sh                    # the clip's frames -> mp4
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
page on every push that can change a column. It captures the web fresh, waits for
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
