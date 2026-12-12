'use strict';

// Canonical browser script load order for each web app entry, single-sourced so
// the build (concatenation) and the server (dev-mode injection of individual
// tags) can never disagree. These lists ARE the order; the app index.html files
// just carry a <!--CONTROLLER_SCRIPTS--> / <!--DISPLAY_SCRIPTS--> placeholder.
//
// Test and gallery scripts have their own load order. Each web entry can load
// its harness on request, so Playwright exercises the same app bundle as users.
// Keep each app entry last in its list so the dev server attaches the harness
// URLs to the script that starts the app.
//
// Paths are browser URL paths. resolveAsset() maps them to disk:
//   /engine/*    -> server/*      (UMD engine, also used by node --test)
//   /partyplug/* -> partyplug/*
//   /shared/*, /controller/*, /display/*  -> public/*

const path = require('path');
const ROOT = path.join(__dirname, '..');

const CONTROLLER_SCRIPTS = [
  '/engine/constants.js',
  '/engine/Piece.js',
  '/partyplug/PartyConnection.js',
  '/partyplug/PartyFastlane.js',
  '/partyplug/AirConsoleAdapter.js',
  '/partyplug/AirConsoleStorage.js',
  '/shared/protocol.js',
  '/shared/i18n.js',
  '/shared/i18n-fallback.js',
  // CanvasUtils before theme: theme.js eagerly calls ghostColor() (defined here)
  // under a `typeof ghostColor === 'function'` guard. As separate <script>s that
  // guard is false in the controller (CanvasUtils loaded later) and GHOST_COLORS
  // is filled lazily; concatenated, the function declaration hoists so the guard
  // passes and runs before CanvasUtils' _ghostColorCache Map is initialized. This
  // dependency-correct order (the one the display already uses) avoids that.
  '/shared/CanvasUtils.js',
  '/shared/theme.js',
  '/shared/WelcomeBackground.js',
  '/shared/share-helper.js',
  '/controller/TouchInput.js',
  '/controller/Audio.js',
  '/controller/Settings.js',
  '/controller/ControllerState.js',
  '/controller/ControllerConnection.js',
  '/controller/ControllerGame.js',
  // Temporary compat for displays older than the room snapshot (Apple TV
  // 4.6.0). Reads the page globals and calls onState, so it must follow
  // ControllerGame.js and precede controller.js, whose dispatcher calls it.
  // Removal steps are in the file header.
  '/controller/ControllerLegacyDisplay.js',
  // Paper Balloon shell bootstrap (Android/iOS launcher WebView). Self-gated on
  // window.PaperBalloonHost so it's inert everywhere else. Must follow
  // ControllerConnection/ControllerGame (wraps connect/bailToWelcome at load
  // time) and precede controller.js (whose init reads skipNameScreen). The
  // AirConsole generator strips it from the AC entry.
  '/controller/controller-paperballoon.js',
  '/controller/AppOffer.js',
  '/shared/load-test-harness.js',
  '/controller/controller.js',
];

const DISPLAY_SCRIPTS = [
  '/engine/constants.js',
  '/engine/Randomizer.js',
  '/engine/GarbageManager.js',
  '/engine/Piece.js',
  '/engine/PlayerBoard.js',
  '/engine/Game.js',
  '/engine/PartyCore.js',
  '/partyplug/PartyConnection.js',
  '/partyplug/PartyFastlane.js',
  '/partyplug/AirConsoleAdapter.js',
  '/partyplug/AirConsoleStorage.js',
  '/partyplug/RoomFlow.js',
  // Out of the /engine/ block on purpose: RoomCore composes RoomFlow and reads
  // window.RoomFlow at module-eval time, so the kit's IIFE has to have run first.
  '/engine/RoomCore.js',
  '/shared/protocol.js',
  '/shared/i18n.js',
  '/shared/i18n-fallback.js',
  '/shared/CanvasUtils.js',
  '/shared/theme.js',
  '/shared/WelcomeBackground.js',
  '/shared/share-helper.js',
  // Client-side QR encoder (display only — the controller renders no QR). Must
  // precede DisplayConnection.js, which calls its global `qrcode` in buildQRMatrix.
  '/shared/qrcode-generator.js',
  '/display/BoardRenderer.js',
  '/display/UIRenderer.js',
  '/display/Animations.js',
  '/display/Music.js',
  '/display/DisplayState.js',
  '/display/DisplayUI.js',
  '/display/DisplayConnection.js',
  '/display/DisplayAudio.js',
  '/display/DisplayGame.js',
  '/display/DisplayLiveness.js',
  '/display/DisplayInput.js',
  '/display/DisplayRender.js',
  '/shared/load-test-harness.js',
  '/display/display.js',
];

const CONTROLLER_HARNESS_SCRIPTS = ['/controller/ControllerTestHarness.js'];
const DISPLAY_HARNESS_SCRIPTS = ['/engine/GalleryFixtures.js', '/display/DisplayTestHarness.js'];

// AirConsole variants: the same load order minus modules that are dead inside
// the AC iframe, with the AC bootstrap spliced in just before the app entry
// (the bootstrap wraps globals like connect/showScreen at load time and must
// run after everything it wraps, before the entry's init reads them). These
// lists feed the AC bundles (scripts/build.js) and the expansion of the
// <!--AC_*_SCRIPTS--> markers that generate-airconsole-html.js leaves in
// screen.html / controller.html (server: dev tags or the AC bundle;
// finalize-airconsole-html.js: the relative AC bundle tag for the ZIP).
const AC_DEAD = [
  // The AC bootstrap replaces the global PartyConnection with an
  // AirConsoleAdapter factory before any caller constructs one, and
  // PartyFastlane is gated on !window.airconsole at both call sites.
  '/partyplug/PartyConnection.js',
  '/partyplug/PartyFastlane.js',
  // Only caller is the device-choice share banner, CSS-hidden in AC mode.
  '/shared/share-helper.js',
  // AC players join from the AirConsole app, never by scanning: the AC display
  // bootstrap stubs buildQRMatrix to return null, so the encoder is never
  // called. Dropping it also keeps third-party (MIT) code out of the AC ZIP.
  '/shared/qrcode-generator.js',
  // Paper Balloon shell bootstrap, self-gated on window.PaperBalloonHost, never set in AC.
  '/controller/controller-paperballoon.js',
  // The browser app offer: AC sets skipNameScreen, so the offer never shows.
  '/controller/AppOffer.js',
  // An AC display ships in the same ZIP as its controller, so it can never be
  // older than it: there is no version skew for the legacy shim to cover.
  '/controller/ControllerLegacyDisplay.js',
  '/shared/load-test-harness.js',
];

// AC_DEAD only ever FILTERS, so a path that matches nothing fails silently: rename
// a file without updating this list and it stops excluding anything, shipping the
// module into the AC bundles and the ZIP with no error anywhere.
// Checked at load rather than in a test so no build can produce a bundle from a
// stale list; the suite gets it too, through the modules that import this one. An
// entry lives in one list or the other, so being in neither is the failure.
const staleAcDead = AC_DEAD.filter(function (s) {
  return CONTROLLER_SCRIPTS.indexOf(s) === -1 && DISPLAY_SCRIPTS.indexOf(s) === -1;
});
if (staleAcDead.length) {
  throw new Error('asset-manifest: AC_DEAD lists scripts that are in neither load '
    + 'order, so they exclude nothing (renamed or deleted?): ' + staleAcDead.join(', '));
}

function airconsoleVariant(scripts, bootstrap, entry) {
  const out = scripts.filter(function (s) { return AC_DEAD.indexOf(s) === -1; });
  const at = out.indexOf(entry);
  if (at === -1) throw new Error('airconsoleVariant: entry ' + entry + ' missing from script list');
  out.splice(at, 0, bootstrap);
  return out;
}

const AC_CONTROLLER_SCRIPTS = airconsoleVariant(CONTROLLER_SCRIPTS, '/controller/controller-airconsole.js', '/controller/controller.js');
const AC_DISPLAY_SCRIPTS = airconsoleVariant(DISPLAY_SCRIPTS, '/display/display-airconsole.js', '/display/display.js');

// Canonical CSS load order per app, bundled the same way as the scripts above.
// The two @font-face stylesheets (/shared/fonts/*.css) are deliberately NOT
// here: they carry relative url() references to their woff2 siblings that a
// concatenated bundle served from /controller/ or /display/ would resolve
// against the wrong directory. They stay as their own <link>s in the HTML
// (tiny, effectively immutable). Every file below is url()-free (display.css's
// lone url() is a self-contained data: SVG), so concatenation is path-safe.
// Order preserves the cascade: theme -> results -> (device-choice) -> app.
const CONTROLLER_STYLES = [
  '/shared/theme.css',
  '/shared/results.css',
  '/controller/controller.css',
];

const DISPLAY_STYLES = [
  '/shared/theme.css',
  '/shared/results.css',
  '/shared/device-choice.css',
  '/display/display.css',
];

function resolveAsset(urlPath) {
  if (urlPath.indexOf('/engine/') === 0) {
    return path.join(ROOT, 'server', urlPath.slice('/engine/'.length));
  }
  if (urlPath.indexOf('/partyplug/') === 0) {
    return path.join(ROOT, urlPath.slice(1));
  }
  return path.join(ROOT, 'public', urlPath.slice(1));
}

module.exports = {
  ROOT: ROOT,
  CONTROLLER_SCRIPTS: CONTROLLER_SCRIPTS,
  DISPLAY_SCRIPTS: DISPLAY_SCRIPTS,
  CONTROLLER_HARNESS_SCRIPTS: CONTROLLER_HARNESS_SCRIPTS,
  DISPLAY_HARNESS_SCRIPTS: DISPLAY_HARNESS_SCRIPTS,
  AC_CONTROLLER_SCRIPTS: AC_CONTROLLER_SCRIPTS,
  AC_DISPLAY_SCRIPTS: AC_DISPLAY_SCRIPTS,
  CONTROLLER_STYLES: CONTROLLER_STYLES,
  DISPLAY_STYLES: DISPLAY_STYLES,
  resolveAsset: resolveAsset,
};
