# Cross-platform TV screen gallery

A screenshot mechanism modelled on the web `public/gallery.html`: render every
display state with deterministic fake data on **each platform that draws the
display** (web, native tvOS, native Android TV), capture each to a PNG, and
assemble a single page with the three renders side by side so visual gaps are
easy to spot and close.

All three platforms run the same C++ core (`native/`), which also draws the
boards, so a difference in this gallery is one of the chrome around them.

## The manifest

`scenarios.json` is the single source of truth: one entry per canonical state
(`lobby`, `countdown`, `game-lv8`, `results`, ...). Its `fixture` is what the
core's `hex_fixture` loads (`native/session/hex/fixtures.cc`), and the rest
says which platforms show it and how they reach it:

- `web`: `capture-web.mjs` passes the `fixture` to the display test harness
- `tvos`: the row's key as `HEXSHOT` for `capture-tvos.sh` (the same states
  `appletv/UITests/ScreenshotTests.swift` captures in CI)
- `android`: the Roborazzi PNG name emitted by the `:tv` screenshot tests
  (`android/tv/src/test/.../screenshot/`), normalized by `collect-shots.mjs`

A platform without a mapping shows "no equivalent yet" in the gallery; a
mapping without a captured PNG shows "not captured". Add new states to the
manifest first, then teach each platform to render them.

An entry with `"clip": true` is a 5s video (`<key>.mp4`) instead of a PNG, for
reviewing a transition side by side. Every platform plays the same timeline: 1s
of the boards, then the round ends into results. The web clip is shot
frame by frame on a stopped page clock, the tvOS one from the simulator
(`capture-tvos-clip.sh`, the app's `HEXCLIP` mode), and Android's frame by frame
on the Compose test clock (`ComposeScreenshotTest.resultsTransitionClip`), whose
frames `encode-android-clip.sh` turns into the mp4. The web and Android clips
need `ffmpeg`.

## Regenerate locally

```bash
# web reference shots (needs the server running + Playwright)
PORT=8770 node server/index.js &                 # from the repo root
node scripts/gallery/capture-web.mjs http://localhost:8770

# Android TV shots (headless JVM via Robolectric/Roborazzi, no emulator)
npm run build:core                                # :tv preBuild needs dist/partycore.js
(cd android && ./gradlew :tv:recordRoborazziDebug)
bash scripts/gallery/encode-android-clip.sh       # the clip's frames -> mp4
# fresh worktrees have no android/local.properties — prefix with
# ANDROID_HOME="$HOME/Library/Android/sdk" if the SDK isn't found
node scripts/gallery/collect-shots.mjs android

# tvOS shots (builds, installs to the Apple TV sim, captures all states)
bash scripts/gallery/capture-tvos.sh
#    reuse an existing build with: HEX_SKIP_BUILD=1
#    pick a sim with:              HEX_SIM=<udid>
#    another app language with:    HEX_LANG=de  (-> shots/tvos-de/, for artwork/store/)

# assemble the page
node scripts/gallery/gen-gallery.mjs
# view via the dev server (nav links resolve there; plain `open` works too)
open http://localhost:8770/gallery-tv/
```

Any subset works — the page renders explicit gaps for platforms you skipped.
Captured PNGs and `gallery.html` are git-ignored (regenerable artifacts).

## CI

The `TV Gallery` workflow (`.github/workflows/tv-gallery.yml`) assembles the
same page on every PR that touches TV-relevant code: it runs whenever the
`Android TV` or `tvOS` workflow finishes, downloads their
screenshot artifacts, captures fresh web references, and assembles the page.
Whichever platform workflow finishes last produces the complete three-column
page.

It ships two ways (the PR's preview comment carries the links):

- **Browsable deployment**: `https://<preview-host>/gallery-tv/` (i.e.
  `preview-<branch>.hexstacker.com/gallery-tv/`; main's is uploaded to
  `main.hexstacker.com/gallery-tv/` on Hetzner instead). A tiny static nginx image (`Dockerfile` here) path-routed onto
  the preview host from the same `cg-<branch>` Kubernetes namespace, so builds
  stay decoupled from the app image. Torn down with the namespace by the
  `Preview Cleanup` workflow on branch delete.
- **Artifact fallback**: the `tv-gallery` artifact (unzip, open
  `gallery.html`), for when the deploy is unavailable or expired runs are
  being compared.

That nginx image also hosts the LIVE web gallery entry pages (`public/gallery*`,
served at `/gallery` on the same host), with the images they show. Production
builds ship no review tooling (`scripts/build-site.js`); main serves the
galleries from its own upload on Hetzner. Their iframes use absolute paths that
route to the app preview pod, so they still drive the real display app. (The display test harness itself does ship in the app bundle: it is inert
without its URL params, and e2e depends on it.) Hence the workflow runs on plain
web pushes too, not just after the TV screenshot workflows. Locally nothing
changes: the dev server serves `public/gallery*` from disk.
