# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm test                       # Unit tests (node:test), needs no build
npm run test:watch             # Same suite, re-run on save
node --test tests/room-snapshot.test.js  # Single unit test
npm run dev                    # Inner loop: individual scripts + node --watch restart
npm run build                  # esbuild: the web app bundles
npm run build:site             # site/: the static files every deployed host serves
npm run test:e2e:all           # BOTH Playwright projects on one shared webServer, prefer this
npm run test:e2e               # Playwright E2E lifecycle tests (runs against the prod bundle)
npm run test:e2e:webkit        # The specs of lost links, in the engine of every iPhone
npm run test:e2e:airconsole    # Playwright E2E AirConsole tests

npm run test:native            # The C++ checks on this machine (needs cmake, not Filament)
npm run test:native:wasm       # The same checks under emscripten
npm run build:wasm             # Force a browser engine rebuild
npm run build:atlas            # Bake the tile sprites after changing a painter
bash native/scripts/build-android.sh both     # The engine Gradle packs
bash appletv/scripts/prepare-native.sh        # The engine and the Xcode project
```

Running `test:e2e` and `test:e2e:airconsole` back to back rebuilds and re-boots the
test server twice; `test:e2e:all` shares one.

## Key Rules

- One C++ core (`native/`) runs every display: web and AirConsole as wasm, Apple TV and Android TV linked in. It owns the simulation (`sim/`), the room (`room/`), the session around them with link, liveness, pause, countdown and gallery fixtures (`session/`), and the picture of the boards (`scene/`, a list of quads). `render/` draws those, with Filament on the TVs and a 2D canvas on the web, and knows nothing of the game: graphics are changed in `scene/` or the atlas, once for all. `native/abi/hex.h` is its only door. Change a rule there, never in a shell: a decision made per platform is the drift the core exists to stop. Traps: `native/CLAUDE.md`
- The shells are the host around it: socket, WebRTC, audio, storage, rasterised text, and the chrome (DOM, SwiftUI, Compose) drawn from the core's chrome document. They perform what `hex_drain` hands out and decide nothing. Still JavaScript: the web shell, the whole phone controller, the kit, and the tables the pages draw pieces with (`server/constants.js`, `server/Piece.js`, held to the core by `tests/native-tables.test.js`)
- The recorded corpora in `tests/fixtures/` are the contract of the core. Each `native/test/*_check.cc` replays one and its header describes the format. To change behaviour on purpose: change the C++, `npm run test:native -- --record <name>`, and read the diff of the fixture. A new case is a line with its inputs only, then a record. Corpora of the kit are recorded from the kit instead (`scripts/gen-*-corpus.mjs`)
- The browser's engine is committed (`public/display/engine/`). Local builds and `npm test` rebuild stale WebAssembly automatically through `scripts/ensure-wasm.mjs`. Dev and test watch mode also watch native inputs. Commit the rebuilt files, including `BUILD_STAMP.json`. CI and `npm run check:artifact` check freshness without rebuilding. On a merge conflict take either side and rebuild. The TV engines are never committed
- UI regressions are caught via the gallery (`public/gallery.html` live web review; `scripts/gallery/` cross-platform web/tvOS/Android comparison, deployed at `<preview-host>/gallery-tv/` and main.hexstacker.com/gallery-tv/), not visual snapshots. Every platform shows the same screens through `hex_fixture` (`native/session/hex/fixtures.cc`, scenario map: `scripts/gallery/scenarios.json`)
- Browser script load order is single-sourced in `scripts/asset-manifest.js`; the app `index.html` files carry `<!--CONTROLLER_SCRIPTS-->` / `<!--DISPLAY_SCRIPTS-->` placeholders. Add/remove/reorder a browser script there, NOT in the HTML
- Web bundling (`scripts/build.js`, esbuild): deployed hosts serve one content-hashed, immutably-cached bundle per app from `site/` (`scripts/build-site.js`); dev serves the individual files for instant edits. Because the bundle concatenates files into one script, mind cross-file load order: a top-level `typeof fn === 'function'` guard on a function declared in a LATER file flips to true (declarations hoist across the whole script) and can run before that file's top-level initializers — order so dependencies' initializers run first. e2e runs against the bundle via `SERVE_BUNDLES=1`. The AirConsole ZIP ships AC bundle variants (`controller-ac`/`display-ac`: web load order minus AC-dead modules, plus the AC-only modules and bootstrap — derived in `scripts/asset-manifest.js`); the AC e2e suite runs against them too
- Room state has ONE implementation, `native/room/hex/room_core.h` (roster, auto-naming, colour slots, host election, pause, mute, results) on top of the game-agnostic `room_flow.h`, the C++ twin of `partyplug/RoomFlow.js`. Mutators answer how urgently the room has to be published, and the session throttles
- The web display's only view into the core for tests is `window.__TEST__` (`public/display/DisplayTestHarness.js`)
- Deployed hosts are Apache serving `site/` with `public/.htaccess` (routes, CSP, cache headers): the Dockerfile's httpd image on k8s (branch previews), and Hetzner Webhosting, which runs the same `.htaccess` (`hetzner-deploy.yml`: main.hexstacker.com on every push to main, hexstacker.com on a release tag). `server/index.js` is only the local dev/e2e server: it mirrors the routes but sends no CSP, so a violation first shows on the branch preview
- Relay URL configured in `public/shared/protocol.js`
- CI: the branch → preview slug/namespace/host mapping is `.github/actions/branch-slug` and the per-branch k8s namespace setup is `.github/actions/preview-namespace`. Never inline either again (four inlined copies had drifted into two behaviours, leaking namespaces). Node version lives in `.nvmrc`, read by every workflow via `node-version-file` and mirrored into the Dockerfile. Both gated by `tests/ci-config-parity.test.js`. Playwright's browsers are installed from the npm package (cached), never a version-pinned container image. The TV workflows restore Filament, pinned in `native/filament.pin`, through `.github/actions/filament-*-sdk`; `filament-cache.yml` keeps those caches warm on main. Xcode is chosen only in `.github/actions/select-xcode`. `actionlint` (config: `.github/actionlint.yaml`) validates workflow changes locally
- Controller input uses WebRTC DataChannels (`partyplug/PartyFastlane.js`) with the relay as signaling channel and input fallback. Everything the display says about the ROOM rides one retained snapshot (`set_state`, built by `RoomCore::snapshot()`), which the relay pushes live and replays after `joined` — controllers derive their whole UI from it, screen routing included. Only per-player telemetry (`player_state`), `pong` and `error` are still messages
- Controller buttons activate via `bindTap()` (`ControllerState.js`), never `addEventListener('click')`: phones withhold the synthesized click for the first tap after a message-driven screen swap (e.g. results arriving), silently swallowing it. Display buttons keep `click` (mouse/remote platforms)
- PartyPlug (`partyplug/`) is the reusable party-game framework (transport layer) shared across games, served under `/partyplug/`. Relay/STUN config lives in `public/shared/protocol.js` and is injected into the kit at construction; the kit reads no game globals
