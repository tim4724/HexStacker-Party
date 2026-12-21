'use strict';

// =====================================================================
// Shared Display State — loaded first, all vars are globals
// =====================================================================

// --- Screen Constants ---
var SCREEN = { WELCOME: 'welcome', LOBBY: 'lobby', GAME: 'game', RESULTS: 'results' };

// --- URL Parameters ---
var urlParams = new URLSearchParams(window.location.search);
var debugCount = parseInt(urlParams.get('debug'), 10) || 0;

// --- State ---
var currentScreen = SCREEN.WELCOME;
var music = null;
var welcomeBg = null;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Seeds the core: the first 8 digits its random stream (auto-names and the match
// seed), the rest the ids it shows the relay. The test harness sets the first for ?seed=.
var displayEntropy = Array.from(crypto.getRandomValues(new Uint8Array(32)), function(b) {
  return (b < 16 ? '0' : '') + b.toString(16);
}).join('');

// Relay round trips the chip colours, and how long a bad one has to last until
// "report bad latency" is offered.
var RELAY_RTT_GOOD_MS = 100;
var RELAY_RTT_OK_MS = 200;
var RELAY_REPORT_AFTER_MS = 4000;

// --- Settings kept on this device ---
// What the core hands out to store, and gets back at the next boot.
var HIGHSCORES_KEY = 'stacker_highscores';
var MUTED_KEY = 'stacker_muted';

function storedSettings() {
  try {
    return { highscores: localStorage.getItem(HIGHSCORES_KEY) || '', muted: localStorage.getItem(MUTED_KEY) === '1' };
  } catch (e) { return {}; /* iframe sandbox */ }
}

function storeSettings(settings) {
  try {
    if (settings.highscores !== undefined) localStorage.setItem(HIGHSCORES_KEY, settings.highscores);
    if (settings.muted !== undefined) localStorage.setItem(MUTED_KEY, settings.muted ? '1' : '0');
  } catch (e) { /* iframe sandbox */ }
}

// =====================================================================
// Chrome
// Everything the 2D chrome shows is one document, put out by the core whenever
// it moves and applied to the DOM by renderChrome() (DisplayUI.js), which also
// explains it. The welcome screen is the web's own and lies over the lobby.
// =====================================================================

// What shows before the core has spoken.
var coreDoc = {
  epoch: 0, screen: SCREEN.LOBBY, room: null, joinable: false, relay: { region: null, rtt: null },
  link: { state: 'connecting', attempt: 0, max: 0 }, players: [], hostColor: null, canStart: false, record: null,
  countdown: null, pause: null, muted: !!storedSettings().muted, results: null
};
var chromeDoc = null;      // the document on screen
var welcomeUp = true;
var screenStale = false;   // showScreen() was called: re-apply the switch even if nothing moved

function refreshChrome() {
  // The room is made behind the welcome screen, but opens with the lobby.
  var doc = welcomeUp ? Object.assign({}, coreDoc, { room: null }) : coreDoc;
  var prev = chromeDoc;
  chromeDoc = doc;
  renderChrome(doc, prev);
  if (doc.room && !(prev && prev.room)) acquireWakeLock();
  else if (!doc.room) releaseWakeLock();
}

// Browser history navigation state
var popstateNavigating = false;
var suppressPopstate = false;

// Wake Lock: held for as long as a room is open, lobby included. A screensaver
// over the lobby hides the QR and the room code, and on a display that gets no
// input of its own that is a state the phones cannot recover from. The TV apps
// hold theirs for the same span.
var wakeLock = null;

function acquireWakeLock() {
  if (!navigator.wakeLock) return;
  navigator.wakeLock.request('screen').then(function(lock) {
    wakeLock = lock;
    lock.addEventListener('release', function() { wakeLock = null; });
  }).catch(function() {});
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(function() {});
    wakeLock = null;
  }
}

// --- DOM References ---
var welcomeScreen = document.getElementById('welcome-screen');
var newGameBtn = document.getElementById('new-game-btn');
var lobbyScreen = document.getElementById('lobby-screen');
var gameScreen = document.getElementById('game-screen');
var resultsScreen = document.getElementById('results-screen');
var qrCode = document.getElementById('qr-code');
var joinUrlEl = document.getElementById('join-url');
var playerListEl = document.getElementById('player-list');
var lobbyRecords = document.getElementById('lobby-records');
var startBtn = document.getElementById('start-btn');
var countdownOverlay = document.getElementById('countdown-overlay');
var countdownNumber = document.getElementById('countdown-number');
var resultsList = document.getElementById('results-list');
var globalBoard = document.getElementById('global-board');
var globalBoardList = document.getElementById('global-board-list');
var globalBoardTabs = document.getElementById('global-board-tabs');
var playAgainBtn = document.getElementById('play-again-btn');
var newGameResultsBtn = document.getElementById('new-game-results-btn');
var gameToolbar = document.getElementById('game-toolbar');
var fullscreenBtn = document.getElementById('fullscreen-btn');
var pauseBtn = document.getElementById('pause-btn');
var pauseOverlay = document.getElementById('pause-overlay');
var pauseContinueBtn = document.getElementById('pause-continue-btn');
var pauseNewGameBtn = document.getElementById('pause-newgame-btn');
var reconnectOverlay = document.getElementById('reconnect-overlay');
var reconnectHeading = document.getElementById('reconnect-heading');
var reconnectStatus = document.getElementById('reconnect-status');
var reconnectBtn = document.getElementById('reconnect-btn');
var muteBtn = document.getElementById('mute-btn');
var relayStatusBar = document.getElementById('relay-status-bar');
var relayChip = document.getElementById('relay-chip');
var relayChipRegion = document.getElementById('relay-chip-region');
var relayChipDot = document.getElementById('relay-chip-dot');
var relayReportBtn = document.getElementById('relay-report-btn');

// --- Overlay dismissal fade ---
// `.hidden` is display:none, so a pure-CSS exit fade is impossible: add
// `.closing` (CSS fadeOut) first, then flip to `.hidden` once the fade has
// played. Timer-based rather than animationend so a stripped animation
// (reduced-motion setups) can't strand an overlay visible forever. Every
// show site must call cancelFadeHide first, or a pending timer would
// re-hide the freshly shown element.
function fadeHide(el, ms, onHidden) {
  cancelFadeHide(el);
  el.classList.add('closing');
  el._closingTimer = setTimeout(function() {
    el._closingTimer = null;
    el.classList.remove('closing');
    el.classList.add('hidden');
    if (onHidden) onHidden();
  }, ms);
}

function cancelFadeHide(el) {
  if (el._closingTimer) {
    clearTimeout(el._closingTimer);
    el._closingTimer = null;
  }
  el.classList.remove('closing');
}

// --- Screen Management ---
// Full-screen swaps use a fade-through exit: the outgoing screen is promoted
// to a fixed layer (.closing in display.css lifts it out of flow) and fades
// out over the incoming screen, which is revealed synchronously beneath it.
// The synchronous reveal matters: callers measure the incoming screen right
// after showScreen returns (renderQR reads the canvas box), so only the
// departing screen is on a timer. Entrances are untouched; this adds the
// missing exit half. Overlay edges keep their cross-fades: GAME → RESULTS
// fades the results screen in over the live boards, and leaving RESULTS
// fades it out over the revealed target below.
var SCREEN_EXIT_MS = 180; // mirrors the .closing fadeOut in display.css

function showScreen(name) {
  welcomeUp = name === SCREEN.WELCOME;
  screenStale = true;
  refreshChrome();
  if (!welcomeUp) DisplayCore.welcomeLeft();
}

// The switch itself, run by renderChrome. The lobby's content is rendered
// there too, right after this returns.
function switchScreen(name) {
  var prev = currentScreen;
  currentScreen = name;
  relayStatusBar.classList.toggle('in-game', name === SCREEN.GAME);
  // The upper-left corner belongs to the clock in odd-player matches.
  if (name === SCREEN.GAME) gameToolbar.prepend(relayReportBtn);
  else if (prev === SCREEN.GAME) relayStatusBar.appendChild(relayReportBtn);
  // Suppress the mobile-hint overlay once the user is past the welcome
  // screen. Without this, narrowing a desktop browser during an active
  // lobby/game/results session would re-fire the size-based media query
  // in display.css and cover the board. Returning to WELCOME clears it
  // so the overlay can reappear for the next visitor on that device.
  document.documentElement.classList.toggle('in-session', name !== SCREEN.WELCOME);
  // The outgoing screen for the exit fade. GAME → RESULTS is excluded (the
  // boards stay visible beneath the results overlay), and leaving RESULTS
  // is the results cross-fade below.
  var exitEl = null;
  if (prev !== name) {
    if (prev === SCREEN.WELCOME) exitEl = welcomeScreen;
    else if (prev === SCREEN.LOBBY) exitEl = lobbyScreen;
    else if (prev === SCREEN.GAME && name !== SCREEN.RESULTS) exitEl = gameScreen;
  }
  // Per the fadeHide contract, every show site cancels a leftover exit fade
  // before unhiding (a pending timer would re-hide the screen). The exit
  // screen skips its instant hide; fadeHide flips it to .hidden at the end.
  if (exitEl === welcomeScreen) {
    fadeHide(welcomeScreen, SCREEN_EXIT_MS);
  } else {
    cancelFadeHide(welcomeScreen);
    welcomeScreen.classList.toggle('hidden', name !== SCREEN.WELCOME);
  }
  if (exitEl === lobbyScreen) {
    fadeHide(lobbyScreen, SCREEN_EXIT_MS);
  } else {
    cancelFadeHide(lobbyScreen);
    lobbyScreen.classList.toggle('hidden', name !== SCREEN.LOBBY);
  }
  // Match start from the lobby fades boards + countdown in as one unit
  // (.screen-enter replays on unhide). Re-entry from RESULTS keeps the
  // already-visible boards still and lets the countdown fade in alone.
  if (name === SCREEN.GAME && prev === SCREEN.LOBBY) {
    gameScreen.classList.add('screen-enter');
  } else if (name === SCREEN.GAME && prev === SCREEN.RESULTS) {
    gameScreen.classList.remove('screen-enter');
  }
  if (exitEl === gameScreen) {
    // The higher-specificity #game-screen.screen-enter animation would beat
    // .closing and hold the screen at full opacity, so it goes first (the
    // match presentation is over either way).
    gameScreen.classList.remove('screen-enter');
    fadeHide(gameScreen, SCREEN_EXIT_MS);
  } else {
    cancelFadeHide(gameScreen);
    gameScreen.classList.toggle('hidden', name !== SCREEN.GAME && name !== SCREEN.RESULTS);
  }
  if (prev === SCREEN.RESULTS && (name === SCREEN.GAME || name === SCREEN.LOBBY)) {
    // Leaving results is always a cross-fade. PLAY AGAIN: results fade out
    // while the countdown scrim fades in over the boards beneath. NEW GAME:
    // same fade over the entering lobby; the overlay is near-opaque, so the
    // boards hiding beneath it at the same instant stay invisible.
    fadeHide(resultsScreen, 300);
  } else {
    cancelFadeHide(resultsScreen);
    resultsScreen.classList.toggle('hidden', name !== SCREEN.RESULTS);
  }
  // Replay the results button fade on fresh entry. Re-entering
  // RESULTS from itself preserves the --ready class added by
  // visibilitychange.
  if (name === SCREEN.RESULTS && prev !== SCREEN.RESULTS) {
    resultsScreen.classList.remove('results-screen--ready');
  }
  // The rows render while the screen is still hidden, with nothing to measure.
  if (name === SCREEN.RESULTS) fitResultNames();
  if (name === SCREEN.GAME) fitRelayChip();
  gameToolbar.classList.toggle('hidden', name === SCREEN.WELCOME);
  // Hide mute on lobby in AirConsole mode only — it would overlap with the
  // version label shown in that mode.
  muteBtn.classList.toggle(
    'hidden',
    name === SCREEN.LOBBY && document.body.classList.contains('airconsole')
  );
  pauseBtn.classList.toggle('hidden', name !== SCREEN.GAME);
  if (name !== SCREEN.GAME) {
    // A game-screen exit fade uncovers these gradually, so a visible overlay
    // fades out alongside it (200ms, the standard overlay dismissal). On
    // every other path they're covered by the incoming screen: instant, and
    // cancelling clears any in-flight dismissal timer/class.
    var dismissOverlay = function(el) {
      if (exitEl === gameScreen && !el.classList.contains('hidden')) {
        fadeHide(el, 200);
      } else {
        cancelFadeHide(el);
        el.classList.add('hidden');
      }
    };
    dismissOverlay(pauseOverlay);
    dismissOverlay(reconnectOverlay);
    gameToolbar.classList.remove('toolbar-autohide');
  }
  syncDisplayBackground();
}

function syncDisplayBackground() {
  if (!welcomeBg) return;
  const welcome = currentScreen === SCREEN.WELCOME;
  const lobby = currentScreen === SCREEN.LOBBY && !reducedMotion.matches;
  welcomeBg.canvas.classList.toggle('hidden', !welcome && !lobby);
  if (welcome || lobby) {
    welcomeBg.resize(window.innerWidth, window.innerHeight);
    welcomeBg.start(lobby);
  } else {
    welcomeBg.stop();
  }
}
