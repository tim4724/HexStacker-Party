'use strict';

// =====================================================================
// Display Entry Point — init, event listeners
// Depends on: DisplayState.js (urlParams, debugCount), DisplayUI.js,
//             DisplayAudio.js, DisplayCore.js
// Loaded last; wires up event listeners and initializes
// =====================================================================

// =====================================================================
// The core's documents
// =====================================================================

// What moving from one document to the next means for the page around the
// chrome: the browser's history and the cursor.
function showDocument(doc) {
  // The lobby was never shown. Make a fresh room instead of showing the
  // displaced room's QR or trying to reclaim it from the other display.
  if (welcomeUp && !window.airconsole && doc.link.state === 'replaced') {
    DisplayCore.event(HEX_EV.RESET);
    return;
  }
  var prev = coreDoc;
  coreDoc = doc;
  if (doc.epoch !== prev.epoch && !window.airconsole) {
    // A fresh session behind the welcome screen.
    relayReportBtn.classList.add('hidden');
    popstateNavigating = false;
    if (welcomeUp) refreshChrome();   // Back has switched already: a second switch would cut the fade
    else showScreen(SCREEN.WELCOME);
  } else {
    if (doc.screen === SCREEN.GAME && prev.screen !== SCREEN.GAME) {
      // Results and all rematches share the one Back step to the lobby.
      if (prev.screen === SCREEN.LOBBY) history.pushState({ screen: SCREEN.GAME }, '');
      // Unless somebody is at the mouse: hiding the toolbar under them would
      // make its buttons unclickable.
      if (cursorTimer === null) {
        document.body.classList.add('cursor-hidden');
        gameToolbar.classList.add('toolbar-autohide');
      }
    } else if (doc.screen === SCREEN.LOBBY && prev.screen !== SCREEN.LOBBY) {
      if (!popstateNavigating) {
        suppressPopstate = true;
        history.back();
      }
      popstateNavigating = false;
    }
    refreshChrome();
  }
}

// The engine cannot run here, or has not arrived. Looks like a room that could
// not be made, and the button loads the page again.
var bootFailed = false;

function showBootFailure() {
  showDocument(Object.assign({}, coreDoc, { link: { state: 'gave_up', attempt: 0, max: 0 } }));
  renderLinkOverlay(coreDoc.link);   // a lobby opened again: the document is the same
}

// =====================================================================
// Cursor Auto-Hide
// =====================================================================

var cursorTimer = null;
function showCursor() {
  document.body.classList.remove('cursor-hidden');
  gameToolbar.classList.remove('toolbar-autohide');
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(function() {
    cursorTimer = null;
    document.body.classList.add('cursor-hidden');
    if (currentScreen === SCREEN.GAME) {
      gameToolbar.classList.add('toolbar-autohide');
    }
  }, 3000);
}
document.addEventListener('mousemove', showCursor);
showCursor();

// =====================================================================
// Initialize
// =====================================================================

window.addEventListener('resize', function() {
  bootAfterDeviceChoice();
  DisplayCore.resize();
  if (currentScreen === SCREEN.GAME) fitRelayChip();
  // The hidden background catches up once when showScreen restarts it.
  if (welcomeBg && welcomeBg.running) welcomeBg.resize(window.innerWidth, window.innerHeight);
  // The lobby's column count follows the orientation.
  if (currentScreen === SCREEN.LOBBY) renderRoster(chromeDoc.players);
  if (currentScreen === SCREEN.RESULTS) fitResultNames();
});

// --- Re-acquire Wake Lock on tab focus (browser releases it on visibility change) ---
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState !== 'visible') return;
  // The browser drops the lock whenever the tab hides, so re-take it for any
  // open room (not just a running match; the lobby needs it just as much).
  if (!wakeLock && chromeDoc.room) acquireWakeLock();
  // If returning to an already-shown results screen, skip replaying the
  // button fade — see the .results-screen--ready CSS rule.
  if (currentScreen === SCREEN.RESULTS && resultsScreen) {
    resultsScreen.classList.add('results-screen--ready');
  }
});

// --- Device Choice overlay ---
// Visibility on the display page is driven by html.device-choice-dismissed
// + the size-based media query in display.css. The element keeps its
// .hidden class permanently — dismiss/restore only toggle the root class.
var deviceChoice = document.getElementById('device-choice');
var deviceChoiceToast = document.getElementById('device-choice-toast');
var deviceChoiceShareBtn = document.getElementById('device-choice-share');
var deviceChoiceContinueBtn = document.getElementById('device-choice-continue');
var waitingForDeviceChoice = false;

// Continue, Forward or a wider viewport can reveal the welcome screen.
// Leave the CSS in charge of visibility and start at most one room.
function bootAfterDeviceChoice() {
  if (!waitingForDeviceChoice || getComputedStyle(deviceChoice).display !== 'none') return;
  waitingForDeviceChoice = false;
  bootDisplay(null);
}

function dismissDeviceChoice() {
  document.documentElement.classList.add('device-choice-dismissed');
  bootAfterDeviceChoice();
  history.pushState({ dcDismissed: true }, '');
}

function restoreDeviceChoice() {
  document.documentElement.classList.remove('device-choice-dismissed');
  // Firefox returns null for offsetParent on position:fixed descendants,
  // so use getBoundingClientRect to detect visibility before focusing.
  if (deviceChoiceShareBtn &&
      deviceChoiceShareBtn.getBoundingClientRect().width > 0) {
    try { deviceChoiceShareBtn.focus(); } catch (_) { /* old browsers */ }
  }
}

if (deviceChoiceContinueBtn) {
  deviceChoiceContinueBtn.addEventListener('click', dismissDeviceChoice);
}

if (deviceChoiceShareBtn) {
  deviceChoiceShareBtn.addEventListener('click', function() {
    HexStacker.share(t('share_text'));
  });
}

// Show a bail toast inside the device-choice overlay. Auto-hides after
// 5s so the overlay doesn't keep advertising a stale reason after the
// user has had a chance to read it. Re-callable: each call resets the
// timer (used by the gallery replay button).
var _bailToastTimer = null;
function showBailToast(key) {
  if (!deviceChoiceToast) return;
  deviceChoiceToast.textContent = t(key);
  deviceChoiceToast.classList.remove('hidden');
  fitDeviceChoice();
  clearTimeout(_bailToastTimer);
  _bailToastTimer = setTimeout(function() {
    deviceChoiceToast.classList.add('hidden');
    fitDeviceChoice();
  }, 5000);
}

// Controller-side errors navigate here with `?bail=<i18n_key>` so the
// device-choice overlay (mobile-visible via CSS media query) surfaces
// context like "Room Not Found" or "Game ended". Desktop viewports hide
// the overlay, so populating the toast is a no-op there — the user just
// lands on the welcome screen silently, which is the intended behavior.
// The param is stripped via replaceState so a reload doesn't re-toast.
// Allow-list known keys so a crafted /?bail=<arbitrary text> URL can't
// inject a phishy message into the toast.
var BAIL_KEYS = ['room_not_found', 'room_lost', 'game_full', 'game_ended'];
(function applyBailToast() {
  var params = new URLSearchParams(location.search);
  var bailKey = params.get('bail');
  if (!bailKey || BAIL_KEYS.indexOf(bailKey) === -1) return;
  showBailToast(bailKey);
  params.delete('bail');
  var qs = params.toString();
  try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '')); } catch (_) { /* sandboxed */ }
  // Move focus into the overlay so keyboard / screen-reader users land on
  // the primary action when the bail lands them on the mobile overlay.
  // Only fires when the overlay is actually visible (getBoundingClientRect
  // width > 0), which is desktop-safe — the media query hides it there.
  restoreDeviceChoice();
})();

// Drop the overlay's optional content tier by tier (.fit-1 … .fit-6 in
// device-choice.css) until the column fits without scrolling. Re-fit
// whenever the overlay's box changes (viewport resize, shown/hidden) or
// its content does: web fonts and the store badges, whose width is
// unknown until they load, can change what wraps.
function fitDeviceChoice() {
  for (var i = 1; i <= 6; i++) deviceChoice.classList.remove('fit-' + i);
  var phones = deviceChoice.querySelector('[data-i18n="device_choice_phones"]');
  phones.style.width = '';
  for (var tier = 1; tier <= 6 && deviceChoice.scrollHeight > deviceChoice.clientHeight; tier++) {
    deviceChoice.classList.add('fit-' + tier);
  }
  // Wrapped text keeps its full-width box, stranding the centred lines away
  // from the icon beside them: shrink the box to the lines. Last, because a
  // tier can widen the column enough to unwrap it.
  var lines = document.createRange();
  lines.selectNodeContents(phones);
  phones.style.width = Math.ceil(lines.getBoundingClientRect().width) + 'px';
}
if (deviceChoice && typeof ResizeObserver === 'function') {
  // Border box: the fit's own padding change must not re-trigger the observer.
  new ResizeObserver(fitDeviceChoice).observe(deviceChoice, { box: 'border-box' });
  document.fonts.addEventListener('loadingdone', fitDeviceChoice);
  deviceChoice.querySelectorAll('.store-badge img').forEach(function(img) {
    img.addEventListener('load', fitDeviceChoice);
  });
}

var trailerModal = document.getElementById('trailer-modal');
var trailerVideo = document.getElementById('trailer-video');
var trailerCloseBtn = document.getElementById('trailer-close-btn');
var watchTrailerBtn = document.getElementById('watch-trailer-btn');

function openTrailer() {
  if (!trailerModal.classList.contains('hidden')) return;
  trailerModal.classList.remove('hidden');
  trailerModal.removeAttribute('inert');
  if (!trailerVideo.poster && trailerVideo.dataset.poster) trailerVideo.poster = trailerVideo.dataset.poster;
  // play() may reject if the browser blocks autoplay without user gesture;
  // the click itself counts as a gesture so this normally succeeds.
  var p = trailerVideo.play();
  if (p && typeof p.catch === 'function') p.catch(function() {});
  document.addEventListener('keydown', onTrailerKeydown);
  trailerCloseBtn.focus();
}

function closeTrailer() {
  trailerModal.classList.add('hidden');
  trailerModal.setAttribute('inert', '');
  trailerVideo.pause();
  trailerVideo.currentTime = 0;
  document.removeEventListener('keydown', onTrailerKeydown);
  // WCAG 2.4.3 — return focus to the trigger when the dialog closes.
  watchTrailerBtn.focus();
}

function onTrailerKeydown(e) {
  if (e.key === 'Escape') closeTrailer();
}

if (watchTrailerBtn) {
  watchTrailerBtn.addEventListener('click', openTrailer);
  trailerCloseBtn.addEventListener('click', closeTrailer);
  trailerModal.addEventListener('click', function(e) {
    if (e.target === trailerModal) closeTrailer();
  });
}

document.querySelectorAll('.store-badge img').forEach(function(img) {
  img.src = img.dataset.src.replace('{lang}', getLocale());
});

// --- Button Event Listeners ---
newGameBtn.addEventListener('click', function() {
  // Trailer modal is fixed-position and not focus-trapped, so a keyboard
  // user can Shift+Tab past it and activate START underneath. Close it so
  // it doesn't float over the lobby.
  closeTrailer();
  initMusic();
  if (!document.fullscreenElement) {
    enterFullscreen();
  }

  // With the room, if the relay has answered by now.
  showScreen(SCREEN.LOBBY);
  bootAfterDeviceChoice();   // a keyboard can activate New game under the chooser
  if (bootFailed) showBootFailure();
  // Trouble stayed silent behind the welcome screen: start over.
  else if (coreDoc.link.state !== 'ok' && coreDoc.link.state !== 'connecting') DisplayCore.event(HEX_EV.RECONNECT);

  history.pushState({ screen: SCREEN.LOBBY }, '');
});

window.addEventListener('popstate', function(e) {
  if (suppressPopstate) {
    suppressPopstate = false;
    return;
  }

  // Sync the device-choice overlay with history state.
  var wasDismissed = document.documentElement.classList.contains('device-choice-dismissed');
  var nowDismissed = !!(e.state && e.state.dcDismissed);
  if (wasDismissed && !nowDismissed) {
    restoreDeviceChoice();
  } else if (!wasDismissed && nowDismissed) {
    document.documentElement.classList.add('device-choice-dismissed');
    bootAfterDeviceChoice();
  }

  var target = e.state && e.state.screen;
  if (currentScreen === SCREEN.WELCOME && target === SCREEN.LOBBY) {
    suppressPopstate = true;
    history.back();
  } else if (currentScreen === SCREEN.LOBBY) {
    if (target === SCREEN.GAME) {
      suppressPopstate = true;
      history.back();
    } else {
      showScreen(SCREEN.WELCOME);   // by itself: the core may not run yet, or not at all
      // Back abandons this party permanently. Flush close_room on the
      // current socket before the reset asks the host for a replacement.
      DisplayCore.event(HEX_EV.QUIT);
      DisplayCore.event(HEX_EV.RESET);
    }
  } else if (currentScreen === SCREEN.GAME || currentScreen === SCREEN.RESULTS) {
    popstateNavigating = true;
    DisplayCore.event(HEX_EV.LOBBY);
  }
});

startBtn.addEventListener('click', function() {
  if (startBtn.disabled) return;
  initMusic();
  DisplayCore.event(HEX_EV.START);
});

playAgainBtn.addEventListener('click', function() {
  initMusic();
  DisplayCore.event(HEX_EV.START);
});

newGameResultsBtn.addEventListener('click', function() {
  DisplayCore.event(HEX_EV.LOBBY);
});

// --- Mute ---
muteBtn.addEventListener('click', function() {
  DisplayCore.event(HEX_EV.MUTE, coreDoc.muted ? 0 : 1);
});

// --- Fullscreen ---
// iPhone Safari ships no element Fullscreen API, so the method is missing
// rather than failing: it throws on call instead of returning a rejecting
// promise, and .catch() never gets the chance to swallow it.
function enterFullscreen() {
  if (!document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen().catch(function() {});
}
function leaveFullscreen() {
  if (!document.exitFullscreen) return;
  document.exitFullscreen().catch(function() {});
}
fullscreenBtn.addEventListener('click', function() {
  if (!document.fullscreenElement) {
    enterFullscreen();
  } else {
    leaveFullscreen();
  }
});
document.addEventListener('fullscreenchange', function() {
  fullscreenBtn.setAttribute('aria-checked', document.fullscreenElement ? 'true' : 'false');
});

// --- Pause (display-side buttons) ---
// Both are the same event: the core pauses, resumes or, while nobody is there to
// play, only moves the overlay. Raising that one is what puts New Game within
// reach of a mouse; the TVs bind that action to a remote button instead.
pauseBtn.addEventListener('click', function() {
  DisplayCore.event(HEX_EV.PAUSE);
});

pauseContinueBtn.addEventListener('click', function() {
  // It keeps the keyboard focus while the overlay fades: a second Enter would pause again.
  if (coreDoc.pause && coreDoc.pause.overlay) DisplayCore.event(HEX_EV.PAUSE);
});

pauseNewGameBtn.addEventListener('click', function() {
  DisplayCore.event(HEX_EV.LOBBY);
});

reconnectBtn.addEventListener('click', function() {
  if (bootFailed) location.reload();
  else DisplayCore.event(HEX_EV.RECONNECT);
});

// --- Version ---
// Read the build version from the <meta name="app-version"> tag baked into
// the HTML by server/index.js (web flow) or build-airconsole.sh (AC zip).
// Skipped in AirConsole — display-airconsole.js handles its own label via
// injectVersionLabel.
if (!document.body.classList.contains('airconsole')) {
  var versionMeta = document.querySelector('meta[name="app-version"]');
  var label = versionMeta ? versionMeta.getAttribute('content') : '';
  var welcomeVersion = document.getElementById('welcome-version-label');
  if (welcomeVersion) welcomeVersion.textContent = label;
  var lobbyVersion = document.getElementById('lobby-version-label');
  if (lobbyVersion) lobbyVersion.textContent = label;
}

// Piece centres and tile heights on the 1440 × 810 design. Position
// proportionally, but constrain tile scale on both axes to keep hexes regular.
function menuPiece(type,x,y,height,angle) {
  const art = centeredPieceArt(PieceModule.PIECES[type],400,400);
  art.classList.add('menu-piece');
  art.style.color = TILE_COLORS[GameConstants.PIECE_TYPE_TO_ID[type]];
  art.style.setProperty('--angle', angle + 'deg');
  const size = height * art.viewBox.baseVal.width / (50*Math.sqrt(3));
  art.style.width = 'min(' + size/14.4 + 'vw, ' + size/8.1 + 'vh)';
  art.style.left = x/14.4 + '%';
  art.style.top = y/8.1 + '%';
  return art;
}

function decorateWelcome() {
  const scatter = welcomeScreen.querySelector('.welcome-scatter');
  const pieces = [
    ['V3',164,196,74,-12], ['T3',1258,172,56,16],
    ['o',208,555,62,-14], ['b',1254,541,78,12]
  ];
  for (const [type,x,y,height,angle] of pieces) {
    const art = menuPiece(type,x,y,height,angle);
    if (y<300) art.classList.add('scatter-top');
    scatter.appendChild(art);
  }
}

function initializeDisplayBackground() {
  var bgCanvas = document.getElementById('bg-canvas');
  if (!bgCanvas || (urlParams.get('test') === '1' && urlParams.get('bg') !== '1')) return;
  // Read theme colors from CSS at runtime so the canvas edge always matches
  // the body's --bg-primary (which is what shows while the canvas is still
  // loading / mounting).
  var rootStyle = getComputedStyle(document.documentElement);
  // Accepts both `R, G, B` and the modern space-separated `R G B` CSS syntax;
  // falls back to black (visible, not silent) if the var is missing or malformed.
  var rgbVar = function(name) {
    var v = rootStyle.getPropertyValue(name).trim().split(/[\s,]+/).map(Number);
    if (v.length !== 3 || v.some(isNaN)) {
      console.warn('rgbVar: invalid value for', name, '→', rootStyle.getPropertyValue(name));
      return [0, 0, 0];
    }
    return v;
  };
  // Bake the radial tint into the canvas with Bayer dithering — CSS's
  // radial-gradient at this low alpha (~0.06 over the plum bg) bands visibly
  // on 8-bit displays because each channel step spans ~100px.
  // Suppress the tint in adclip captures: the radial glow reads as a
  // distracting coloured halo behind the lobby chrome and JPEG/H.264
  // re-introduces banding the encoder can't be talked out of. A flat
  // backdrop with the falling pieces is cleaner for the trailer.
  var adclipMode = urlParams.get('adclip') === '1';
  welcomeBg = new WelcomeBackground(bgCanvas, 15, {
    cx: 0.5, cy: 0.3,
    tint: rgbVar('--accent-primary-rgb'),
    bg:   rgbVar('--bg-primary-rgb'),
    alpha: adclipMode ? 0 : 0.06,
    stopEnd: 0.55,
  }, true);
  // On phones the opaque device-choice overlay (z-index 100) is the first
  // screen and covers the canvas entirely, yet the drift kept repainting the
  // full viewport every frame behind it (~25% of the main thread). Its
  // visibility comes from a media query plus two root classes, so watch the
  // box itself: display:none reports a zero-size rect. The first answer is
  // read up front (a style lookup, no layout) so the gradient bake in
  // resize() is skipped too, not just the frames after it.
  if (deviceChoice && typeof ResizeObserver === 'function') {
    welcomeBg.setOccluded(getComputedStyle(deviceChoice).display !== 'none');
  }
  syncDisplayBackground();
  reducedMotion.addEventListener('change', function() {
    if (currentScreen === SCREEN.LOBBY) syncDisplayBackground();
  });

  if (deviceChoice && typeof ResizeObserver === 'function') {
    // As with fitDeviceChoice, ignore changes to the overlay's own padding.
    new ResizeObserver(function(entries) {
      var r = entries[entries.length - 1].contentRect;
      welcomeBg.setOccluded(r.width > 0 && r.height > 0);
    }).observe(deviceChoice, { box: 'border-box' });
  }

  function interactiveBackground() {
    return currentScreen === SCREEN.WELCOME || (currentScreen === SCREEN.LOBBY && welcomeBg.running);
  }
  document.addEventListener('pointermove', function(e) {
    if (e.pointerType !== 'mouse') return;
    if (interactiveBackground()) welcomeBg.setPointer(e.clientX, e.clientY);
    else welcomeBg.setPointer(null);
  });
  document.documentElement.addEventListener('mouseleave', function() {
    welcomeBg.setPointer(null);
  });
  document.addEventListener('pointerdown', function(e) {
    if (e.button !== 0 || !e.isPrimary || !interactiveBackground()) return;
    if (currentScreen === SCREEN.WELCOME && e.pointerType !== 'mouse') return;
    if (e.target.closest('button, a, input, select, video, #qr-container, .player-card, #relay-status-bar, #trailer-modal, #device-choice')) return;
    welcomeBg.spawnAt(e.clientX, e.clientY);
  });
}

var displayTestMode = urlParams.get('test') === '1' || debugCount > 0
  || !!urlParams.get('scenario') || urlParams.get('adclip') === '1';

// The attribute sits on the script that runs last, this one or the bundle.
var wasmUrl = document.currentScript.dataset.engine;

function initializeDisplay() {
  // The first document: the stored mute state reaches the toolbar before it
  // is revealed.
  refreshChrome();
  if (!window.airconsole) decorateWelcome();
  initializeDisplayBackground();
  var fixture = window.__TEST__ ? window.__TEST__.requestedFixture() : null;
  // A phone may only share the link. Wait to fetch Wasm and open a room
  // until the player chooses to host. Gallery fixtures still boot immediately.
  if (!fixture && !window.airconsole && deviceChoice && getComputedStyle(deviceChoice).display !== 'none') {
    waitingForDeviceChoice = true;
    return;
  }
  bootDisplay(fixture);
}

function bootDisplay(fixture) {
  DisplayCore.boot(wasmUrl, fixture).then(function() {
    if (window.__TEST__) window.__TEST__.booted();
  }, function(err) {
    console.error('[core] boot failed:', err);
    bootFailed = true;
    if (!welcomeUp) showBootFailure();
  });
}

// Install the test API and any seeded randomness before startup.
if (typeof loadTestHarness === 'function' && (displayTestMode || urlParams.has('seed'))) {
  loadTestHarness(document.currentScript, initializeDisplay);
} else {
  initializeDisplay();
}
