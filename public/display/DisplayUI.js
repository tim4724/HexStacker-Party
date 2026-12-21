'use strict';

// =====================================================================
// Display UI: renderChrome (the chrome document applied to the DOM), QR rendering
// Depends on: DisplayState.js (globals)
// Called by: refreshChrome (DisplayState.js), display.js
// =====================================================================

// --- Chrome ---
// The document describes everything the chrome shows, whole every time. Both TV
// apps decode the same one, so a field means the same on every platform:
//
//   epoch      session resets so far (the web returns to its welcome screen)
//   screen     'lobby' | 'game' | 'results'
//   room       { code, joinHost, joinUrl }, null until the relay has made one;
//              joinUrl is what the QR encodes
//   joinable   phones nearby should find the room (the TVs advertise it)
//   relay      { region, rtt }, either null while unknown
//   link       { state, attempt, max }; state is 'connecting' | 'ok' |
//              'reconnecting' | 'gave_up' | 'replaced'
//   players    [{ id, name, color, level }] in join order. The lobby waits for
//              HELLO or its timeout. The colour slot also picks the player's piece.
//   hostColor  the colour slot of the effective host, or of the last one while the room
//              has none; null before the first
//   canStart   the lobby's Start is live
//   record     { name, lines }, the top of this display's highscore board
//   countdown  3 | 2 | 1 | 0 (GO), or null
//   pause      { reason, overlay }, or null; reason is 'manual' | 'auto' |
//              'connection', overlay is the pause overlay
//   muted
//   results    { solo, winner: { name, color }, rows, highscores }, or null
//              rows: [{ rank, id, name, color, lines, level, joining }], a late
//                joiner has joining true and no rank, lines or level
//              highscores: [{ rank, name, lines, best, color }], color set on
//                the rows this round's players hold, best on a new local #1
//
// renderChrome applies it to the DOM. `prev` is the document applied before it,
// null the first time. Only what changed is touched, and the fades, the join drop
// and the QR swap come out of the difference.
function renderChrome(doc, prev) {
  prev = prev || {};
  // A session reset takes the link overlay down at once.
  if (prev.epoch !== undefined && doc.epoch !== prev.epoch) {
    cancelFadeHide(reconnectOverlay);
    reconnectOverlay.classList.add('hidden');
  }

  var name = welcomeUp ? SCREEN.WELCOME : doc.screen;
  var switched = screenStale || name !== currentScreen;
  screenStale = false;
  if (switched) switchScreen(name);
  var lobbyShown = switched && name === SCREEN.LOBBY;

  // The action colour is the effective host's, temporary hosts during
  // disconnects included. It stays separate from the accents on cards and
  // score rows.
  var tint = PLAYER_COLORS[doc.hostColor];
  if (tint) document.body.style.setProperty('--action-color', tint);
  else document.body.style.removeProperty('--action-color');

  // Roster and Start button. A lobby that is fading out keeps what it shows;
  // showing it again renders them afresh.
  if (lobbyShown || (!lobbyScreen.classList.contains('closing')
      && !(sameChrome(doc.players, prev.players) && doc.canStart === prev.canStart))) {
    renderRoster(doc.players);
    startBtn.disabled = !doc.canStart;
    startBtn.textContent = t(doc.canStart ? 'lobby_start' : 'waiting_for_players');
  }

  var roomChanged = !sameChrome(doc.room, prev.room);
  if (roomChanged) renderJoinLine(doc.room, prev.room);
  // The QR sizes its canvas from the visible lobby, so a URL that changed
  // during play is painted when the lobby is shown.
  if (doc.room && currentScreen === SCREEN.LOBBY && (roomChanged || lobbyShown)) {
    renderQR(qrCode, buildQRMatrix(doc.room.joinUrl));
  }

  if (!sameChrome(doc.record, prev.record)) showLobbyRecords({ all: doc.record && [doc.record] });
  if (!sameChrome(doc.relay, prev.relay)) renderRelayChip(doc.relay);
  watchLatency(doc);
  // A screen switch dismisses the overlays. Back may have revealed the
  // lobby while the very same connection problem is still in effect.
  if (!welcomeUp && (switched || !sameChrome(doc.link, prev.link))) renderLinkOverlay(doc.link);
  renderCountdown(doc, prev);
  renderPause(doc, prev);

  if (doc.muted !== prev.muted) {
    muteBtn.querySelector('.sound-waves').style.display = doc.muted ? 'none' : '';
    muteBtn.setAttribute('aria-checked', doc.muted ? 'false' : 'true');
    if (music) music.setMuted(doc.muted);
  }

  var results = doc.results;
  if (results && !sameChrome(results, prev.results)) {
    if (!prev.results || !sameChrome(results.rows, prev.results.rows)) renderResultRows(results);
    // The local record can change without a change in the standings.
    const celebrate = results.rows[0]?.rank === 1 && (!results.solo || results.highscores[0]?.best);
    renderWinnerConfetti(celebrate ? results.winner.color : null);
    // Portrait stacks the two boards. Keep the contents current across rotation.
    if (!document.body.classList.contains('airconsole')) {
      if (results.highscores.length) renderGlobalBoard(results.highscores);
      else {
        resultsScreen.classList.remove('has-global');
        globalBoardList.textContent = '';
      }
    }
  }
}

function sameChrome(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function renderJoinLine(room, prev) {
  var hostEl = joinUrlEl.querySelector('.join-url__host');
  var codeEl = joinUrlEl.querySelector('.join-url__code');
  if (!room) {
    // A new lobby can open before the replacement room has arrived. Do not
    // leave a scannable code or a copy confirmation from the previous session.
    clearTimeout(copiedTimer);
    delete joinUrlEl.dataset.copied;
    delete joinUrlEl.dataset.joinUrl;
    joinUrlEl.removeAttribute('aria-label');
    hostEl.textContent = '';
    codeEl.textContent = '';
    delete qrCode.dataset.qrSig;
    qrCode.getContext('2d').clearRect(0, 0, qrCode.width, qrCode.height);
    return;
  }
  // Load fade (tvOS/Android parity): a rejoin can land in a fresh room and
  // swap the code in place, so the line fades instead of popping. The first
  // render stays instant (the lobby entrance carries it).
  if (prev && prev.joinUrl !== room.joinUrl) {
    joinUrlEl.classList.remove('qr-swap');
    void joinUrlEl.offsetWidth;   // restart the animation
    joinUrlEl.classList.add('qr-swap');
  }
  joinUrlEl.dataset.joinUrl = room.joinUrl;
  // The human-readable URL omits the scheme and relay instance; CSS scales
  // longer hosts (including local IP and port) to fit instead of hiding any
  // digits. The slash stays on the host span so it never wraps away from the
  // hostname onto the code line.
  hostEl.textContent = room.code ? room.joinHost + '/' : room.joinHost;
  codeEl.textContent = room.code;
  joinUrlEl.style.setProperty('--join-length', joinUrlEl.textContent.length);
  joinUrlEl.setAttribute('aria-label', t('copy_url') + ' ' + joinUrlEl.textContent);
}

// Click to copy the full join URL.
var copiedTimer = null;

function copyJoinUrl() {
  var room = chromeDoc.room;
  if (!room) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(room.joinUrl).then(showCopied, copyByCommand);
  } else {
    copyByCommand();
  }
  // Legacy fallback: an offscreen textarea. The toast only shows when the
  // copy actually landed.
  function copyByCommand() {
    var ta = document.createElement('textarea');
    ta.value = room.joinUrl;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
    if (ok) showCopied();
  }
}

function showCopied() {
  var copiedLabel = t('copied') || 'Copied';
  joinUrlEl.setAttribute('data-copied-label', copiedLabel);
  joinUrlEl.setAttribute('data-copied', '1');
  // Reflect the success state for screen readers — the ::after toast
  // is purely visual, so aria-label is the only cue they see.
  joinUrlEl.setAttribute('aria-label', copiedLabel);
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(function() {
    joinUrlEl.removeAttribute('data-copied');
    joinUrlEl.setAttribute('aria-label', t('copy_url') + ' ' + joinUrlEl.textContent);
  }, 1600);
}

joinUrlEl.setAttribute('role', 'button');
joinUrlEl.setAttribute('tabindex', '0');
joinUrlEl.addEventListener('click', copyJoinUrl);
joinUrlEl.addEventListener('keydown', function(e) {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copyJoinUrl(); }
});

function renderLinkOverlay(link) {
  if (link.state === 'ok') {
    fadeHide(reconnectOverlay, 200);
    return;
  }
  if (link.state === 'connecting') {
    // A first connect shows nothing. One started by the Reconnect button
    // keeps the overlay the button sits on.
    if (reconnectOverlay.classList.contains('hidden')) return;
  } else {
    cancelFadeHide(reconnectOverlay);
    reconnectOverlay.classList.remove('hidden');
  }
  var lost = link.state === 'gave_up' || link.state === 'replaced';
  reconnectHeading.textContent = t(lost ? 'disconnected' : 'reconnecting');
  reconnectStatus.textContent = link.state === 'connecting' ? t('connecting')
    : link.state === 'reconnecting' && link.attempt ? t('attempt_n_of_m', { attempt: link.attempt, max: link.max })
    : '';
  // 'replaced' is terminal and has no button: rejoining under the same
  // clientId would evict the display that took the room right back.
  reconnectBtn.classList.toggle('hidden', link.state !== 'gave_up');
}

var countdownDismissTimer = null;

function renderCountdown(doc, prev) {
  // A pause during GO's exit fade freezes the last digit too.
  if (doc.countdown !== prev.countdown || (doc.countdown === 0 && doc.pause && !prev.pause)) {
    if (doc.countdown !== null) {
      cancelFadeHide(countdownOverlay);
      countdownOverlay.classList.remove('hidden');
      countdownNumber.textContent = doc.countdown || 'GO';
    } else if (doc.screen === SCREEN.GAME && !countdownOverlay.classList.contains('closing')) {
      // The round starts mid-dismissal (the fade below arms at GO+400ms, play
      // begins at GO+500ms): an in-flight fade finishes instead of snapping
      // the scrim away. A countdown abandoned for another screen is left
      // alone: it fades out with the game screen.
      countdownOverlay.classList.add('hidden');
      countdownNumber.textContent = '';
    }
  }
  // GO holds for 400ms, then the number and scrim fade off together. A freeze
  // stops the hold and the thaw starts it again.
  var holding = doc.countdown === 0 && !doc.pause;
  var wasHolding = prev.countdown === 0 && !prev.pause;
  if (holding && !wasHolding) {
    countdownDismissTimer = setTimeout(function() {
      fadeHide(countdownOverlay, 250, function() { countdownNumber.textContent = ''; });
    }, 400);
  } else if (wasHolding && !holding) {
    clearTimeout(countdownDismissTimer);
  }
}

function renderPause(doc, prev) {
  var pause = doc.pause;
  var was = prev.pause || null;
  if (sameChrome(pause, was)) return;
  var inGame = currentScreen === SCREEN.GAME;
  // Toolbar chrome follows the reason: an auto-pause means nobody is at the
  // controllers, so the toolbar stops auto-hiding and the cursor comes back.
  if ((pause && pause.reason) !== (was && was.reason) && inGame && !document.body.classList.contains('airconsole')) {
    var isAuto = !!pause && pause.reason === 'auto';
    document.body.classList.toggle('cursor-hidden', !isAuto);
    gameToolbar.classList.toggle('toolbar-autohide', !isAuto);
  }
  var up = !!pause && pause.overlay;
  var wasUp = !!was && was.overlay;
  if (up && !wasUp) {
    cancelFadeHide(pauseOverlay);
    pauseOverlay.classList.remove('hidden');
    gameToolbar.classList.add('hidden');
    countdownOverlay.classList.add('paused');
  }
  if (!pause) {
    fadeHide(pauseOverlay, 200);
    if (inGame) gameToolbar.classList.remove('hidden');
    countdownOverlay.classList.remove('paused');
  } else if (wasUp && !up) {
    fadeHide(pauseOverlay, 200);
    // Dismissed by hand, the toolbar returns. Under the reconnect overlay
    // (a link drop took the pause scrim down) it stays away.
    if (inGame && doc.link.state === 'ok') gameToolbar.classList.remove('hidden');
  }
}

// Build the static "LEVEL" pill shown beneath the player name. The value
// span starts empty; renderRoster writes the player's level into it when the
// slot fills, and clears it when the slot empties.
function buildCardLevelLabel() {
  var lvl = document.createElement('div');
  lvl.className = 'card-level';
  // Static scaffold — translated string injected via textContent below.
  lvl.innerHTML = '<span class="card-level__pill"><span class="card-level__heading"></span><span class="card-level__value"></span></span>';
  lvl.querySelector('.card-level__heading').textContent = t('level_heading');
  return lvl;
}

// Static rounded flat-top hex path (precomputed): the socket opening, and
// the hex that drops into it on join.
var SOCKET_HEX_PATH = 'M16.4,-2.77 Q18,0 16.4,2.77 L10.6,12.82 Q9,15.59 5.8,15.59 L-5.8,15.59 Q-9,15.59 -10.6,12.82 '
  + 'L-16.4,2.77 Q-18,0 -16.4,-2.77 L-10.6,-12.82 Q-9,-15.59 -5.8,-15.59 L5.8,-15.59 Q9,-15.59 10.6,-12.82 Z';

function socketHexSvg(inner) {
  return '<svg viewBox="-20 -17.32 40 34.64" width="40" height="34.64" aria-hidden="true">' + inner + '</svg>';
}

// Faint hex opening shown inside empty-slot sockets. CSS shows it only on
// .empty cards and sizes it for 10-foot viewing.
function buildSocketOpening() {
  var opening = document.createElement('span');
  opening.className = 'player-card__opening';
  opening.innerHTML = socketHexSvg('<path d="' + SOCKET_HEX_PATH + '" '
    + 'fill="rgba(255,248,236,0.03)" stroke="rgba(247,241,232,0.45)" stroke-width="2"/>');
  return opening;
}

// Join drop: a hex in the player's colour falls into the empty socket's
// opening (4 hex heights, accelerating), a ring leaves the landing spot, and
// onLand fills the card (join-pop). The TV ports mirror this
// (LobbyView.swift / LobbyScreen.kt); keep them in sync. A hidden socket
// (lobby not shown yet, AirConsole) or Reduce Motion lands immediately.
// Landing runs on a timer, not animation events, so a lobby hidden mid-drop
// still fills the card. Returns the timer, or null if it landed.
var JOIN_DROP_MS = 200;
var JOIN_LAND_MS = 220;
var JOIN_RING_MS = 480;

function dropIntoSocket(slot, onLand) {
  if (!slot.offsetWidth || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    onLand();
    return null;
  }
  // The card, drop and ring share the slot's live colour, even when two
  // phones finish joining out of order or a player changes colour mid-drop.
  var drop = document.createElement('div');
  drop.className = 'join-drop';
  // Shading matches the pieces: lit top, darker lower half. Concurrent drops
  // repeat the gradient id; the definitions are identical, so any match works.
  drop.innerHTML = socketHexSvg('<defs><linearGradient id="join-drop-shade" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0" stop-color="#fff" stop-opacity="0.3"/><stop offset="0.5" stop-color="#fff" stop-opacity="0"/>'
    + '<stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.18"/>'
    + '</linearGradient></defs><path d="' + SOCKET_HEX_PATH + '" fill="currentColor"/>'
    + '<path d="' + SOCKET_HEX_PATH + '" fill="url(#join-drop-shade)"/>');
  slot.appendChild(drop);
  drop.animate([{ transform: 'translateY(-400%)' }, { transform: 'none' }],
    { duration: JOIN_DROP_MS, easing: 'cubic-bezier(0.55, 0, 1, 0.45)' });
  return setTimeout(function() {
    // The hex swells and fades while the card pops in around it.
    drop.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.6)', opacity: 0 }],
      { duration: JOIN_LAND_MS, easing: 'ease-out', fill: 'forwards' })
      .onfinish = function() { drop.remove(); };
    var ring = document.createElement('div');
    ring.className = 'join-drop';
    ring.innerHTML = socketHexSvg('<path d="' + SOCKET_HEX_PATH + '" fill="none" stroke="currentColor" stroke-width="2.4"/>');
    slot.appendChild(ring);
    ring.animate([{ transform: 'scale(1)', opacity: 0.9 }, { transform: 'scale(3.2)', opacity: 0 }],
      { duration: JOIN_RING_MS, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' })
      .onfinish = function() { ring.remove(); };
    onLand();
  }, JOIN_DROP_MS);
}

// --- Lobby UI ---
// One silhouette per player colour, so roster compaction keeps the art
// with its owner. Two rotated pieces complete the six-shape set.
const PLAYER_PIECES = [
  ['d',0], ['o',0], ['V3',0], ['T3',0],
  ['b',0], ['I3',0], ['V3',3], ['I3',2]
];

function playerPieceCells(index) {
  const [type, rotation] = PLAYER_PIECES[index];
  return PieceModule.PIECE_ROTATIONS[type][rotation].map(({q,r}) => [q,r]);
}

function updateCardPiece(card, index) {
  if (card.dataset.piece === String(index)) return;
  const art = centeredPieceArt(playerPieceCells(index),252,180);
  art.classList.add('card-piece');
  const old = card.querySelector('.card-piece');
  if (old) old.replaceWith(art);
  else card.appendChild(art);
  card.dataset.piece = index;
}

// list: the document's players, in join order.
function renderRoster(list) {
  // Build each slot once. CSS switches between the empty socket and
  // the player's name, level and decorative piece when the roster changes.
  while (playerListEl.children.length < GameConstants.MAX_PLAYERS) {
    var slot = document.createElement('div');
    slot.className = 'player-slot';
    var card = document.createElement('div');
    card.className = 'player-card empty';
    var topRow = document.createElement('div');
    topRow.className = 'player-card__top';
    var name = document.createElement('span');
    name.className = 'identity-name';
    topRow.appendChild(name);
    card.appendChild(topRow);
    card.appendChild(buildCardLevelLabel());
    card.appendChild(buildSocketOpening());
    slot.appendChild(card);
    playerListEl.appendChild(slot);
  }

  // Cards pack tightly: N players fill the first N slots. Ordering follows
  // join time so a player's seat is stable across color changes — color
  // picks recolor the card in place rather than swapping slots with a
  // neighbor. The boards stand in the same order.
  // The lobby has exactly two shapes, chosen by the roster alone and never
  // by viewport size: a 4-socket grid, opening to all 8 once a 5th player
  // joins. Empty sockets past the roster stay visible as "seats free".
  var visibleSlots = list.length > 4 ? GameConstants.MAX_PLAYERS : 4;

  // The QR-free lobby centres a solo player and uses a 2×2 grid up to
  // four. Larger groups use two rows of four on landscape displays.
  var isAirConsole = document.body.classList.contains('airconsole');
  var landscape = window.innerWidth > window.innerHeight;
  var cols = visibleSlots > 4 && landscape ? 4 : 2;
  if (isAirConsole && list.length < 2) cols = 1;
  playerListEl.classList.toggle('three-players', isAirConsole && list.length === 3);
  playerListEl.style.setProperty('--cols', cols);
  lobbyScreen.classList.toggle('full-roster', visibleSlots > 4);

  // Keep the card and any animation with its player. Move vacated sockets
  // to the end so the remaining cards close ranks without replaying a drop.
  const slots = Array.from(playerListEl.children);
  const ids = list.map(player => String(player.id));
  for (const slot of slots) {
    if (!slot.dataset.playerId || ids.includes(slot.dataset.playerId)) continue;
    const card = slot.querySelector('.player-card');
    clearTimeout(card._dropTimer);
    card._dropTimer = null;
    slot.querySelectorAll('.join-drop').forEach(el => el.remove());
    slot.style.removeProperty('--player-color');
    card.querySelector('.identity-name').textContent = '';
    card.querySelector('.card-level__value').textContent = '';
    card.classList.add('empty');
    card.classList.remove('join-pop');
    delete card.dataset.playerId;
    delete slot.dataset.playerId;
    playerListEl.appendChild(slot);
  }

  for (let j = 0; j < slots.length; j++) {
    const player = list[j];
    let slot = playerListEl.children[j];
    // A slower phone's HELLO or timeout can fill an earlier seat. Insert
    // an empty socket ahead of the player who answered first.
    if (player && slot.dataset.playerId && slot.dataset.playerId !== ids[j]) {
      const target = slots.find(s => s.dataset.playerId === ids[j]) || slots.find(s => !s.dataset.playerId);
      slot = playerListEl.insertBefore(target, slot);
    }
    slot.style.display = j < visibleSlots ? '' : 'none';
    if (!player) continue;

    const card = slot.querySelector('.player-card');
    slot.style.setProperty('--player-color', PLAYER_COLORS[player.color] || '#fff');
    updateCardPiece(card, player.color);
    card.querySelector('.identity-name').textContent = player.name || PLAYER_NAMES[player.color] || t('player');
    card.querySelector('.card-level__value').textContent = player.level;
    if (!slot.dataset.playerId) {
      card.dataset.playerId = slot.dataset.playerId = ids[j];
      card._dropTimer = dropIntoSocket(slot, function() {
        card._dropTimer = null;
        card.classList.remove('empty', 'join-pop');
        void card.offsetWidth;
        card.classList.add('join-pop');
        fitPlayerNames();
      });
    }
  }

  fitPlayerNames();
}

// Shrink-to-fit for names: CSS has no native "auto" font-size, so measure
// each name at its stylesheet size and scale it down only when it overflows
// its card (lobby: narrow viewports where the grid's minmax() squeezes the
// columns below --card-w; results: the room a row's stats and tag leave).
// Names that fit keep the default size untouched. Below the floor the existing ellipsis takes over:
// past that the name is too small to read from the couch, so truncating beats
// shrinking further.
// The lobby re-runs on every roster change and window resize (both funnel
// through renderRoster), results on every render, show and resize, and
// both once when the webfont finishes loading since fallback-font metrics
// under-measure Outfit.
// Kept in sync with the controller's NAME_FIT_MIN_SCALE (ControllerGame.js) —
// separate bundles, so the value is mirrored rather than shared.
var NAME_FIT_MIN_SCALE = 0.5;
function fitPlayerNames() {
  var names = playerListEl.querySelectorAll('.identity-name');
  fitNames(names);
  // The larger silhouette starts 57% across the card. Leave a gap
  // after the name's 8% inset or use the smaller mark below the name.
  for (const name of names) {
    const card = name.closest('.player-card');
    card.classList.toggle('roomy', name.offsetWidth < card.clientWidth * .45);
  }
}

function fitResultNames() {
  fitNames(resultsScreen.querySelectorAll('.result-name'));
  // The upper pieces reach up to 25% in from either edge, at 4:3. Leave a gap
  // for the winner's name, including when a translation makes it longer.
  const title = document.getElementById('round-winner');
  resultsScreen.classList.toggle('wide-winner', title.offsetWidth > innerWidth * .5);
}

function fitNames(names) {
  for (var i = 0; i < names.length; i++) {
    var el = names[i];
    el.style.fontSize = '';
    // clientWidth 0 = screen (or slot) hidden, nothing to measure; showing
    // the lobby renders the roster again, and switchScreen fits the results.
    if (!el.textContent || !el.clientWidth) continue;
    if (el.scrollWidth <= el.clientWidth) continue;
    var base = parseFloat(getComputedStyle(el).fontSize);
    // 0.98 fudge: scroll/client widths are integer-rounded, and without it
    // a hairline overflow survives the rescale and re-triggers the ellipsis.
    var scale = Math.max(NAME_FIT_MIN_SCALE, (el.clientWidth / el.scrollWidth) * 0.98);
    el.style.fontSize = (base * scale).toFixed(2) + 'px';
  }
}

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(function() { fitPlayerNames(); fitResultNames(); });
}

// --- Relay Region Chip ---
// Maps relay-supplied region codes to a city + flag. The relay (Party-Sockets)
// uses Fly.io 3-letter codes — see Party-Sockets/regions.ts for the canonical
// list. The chip shows the city for legibility ("Frankfurt 🇩🇪"); the IATA
// code stays in the tooltip and the report email so support has the
// unambiguous identifier. Unknown codes fall back to the raw uppercase code
// without a flag, so a relay-side region addition won't break the chip until
// this map catches up.
var RELAY_REGION_META = {
  ams: { city: 'Amsterdam',    flag: '🇳🇱' },
  arn: { city: 'Stockholm',    flag: '🇸🇪' },
  bom: { city: 'Mumbai',       flag: '🇮🇳' },
  cdg: { city: 'Paris',        flag: '🇫🇷' },
  dfw: { city: 'Dallas',       flag: '🇺🇸' },
  ewr: { city: 'New Jersey',   flag: '🇺🇸' },
  fra: { city: 'Frankfurt',    flag: '🇩🇪' },
  gru: { city: 'São Paulo',    flag: '🇧🇷' },
  iad: { city: 'Ashburn',      flag: '🇺🇸' },
  jnb: { city: 'Johannesburg', flag: '🇿🇦' },
  lax: { city: 'Los Angeles',  flag: '🇺🇸' },
  lhr: { city: 'London',       flag: '🇬🇧' },
  nrt: { city: 'Tokyo',        flag: '🇯🇵' },
  ord: { city: 'Chicago',      flag: '🇺🇸' },
  sin: { city: 'Singapore',    flag: '🇸🇬' },
  sjc: { city: 'San Jose',     flag: '🇺🇸' },
  syd: { city: 'Sydney',       flag: '🇦🇺' },
  yyz: { city: 'Toronto',      flag: '🇨🇦' }
};

function renderRelayChip(relay) {
  if (!relayChip) return;
  // AirConsole runs on its own network — our relay diagnostics don't apply.
  if (document.body.classList.contains('airconsole')) {
    relayChip.classList.add('hidden');
    return;
  }
  // Need at least a region or a measured RTT to show anything useful.
  if (!relay.region && relay.rtt === null) {
    relayChip.classList.add('hidden');
    return;
  }

  var rttText = relay.rtt !== null ? Math.round(relay.rtt) + ' ms' : 'measuring…';
  if (relay.region) {
    var code = String(relay.region).toLowerCase();
    var meta = RELAY_REGION_META[code];
    relayChipRegion.textContent = meta ? meta.city + ' ' + meta.flag : code.toUpperCase();
    relayChip.dataset.tooltip = code.toUpperCase() + ' · ' + rttText + ' RTT';
  } else {
    relayChipRegion.textContent = rttText;
    delete relayChip.dataset.tooltip;
  }
  relayChip.classList.remove('hidden');

  relayChipDot.classList.remove('ping-ok', 'ping-bad');
  if (relay.rtt === null) {
    // No measurement yet — keep the default good (mint) tint.
  } else if (relay.rtt > RELAY_RTT_OK_MS) {
    relayChipDot.classList.add('ping-bad');
  } else if (relay.rtt > RELAY_RTT_GOOD_MS) {
    relayChipDot.classList.add('ping-ok');
  }
}

// In a match the region shares the last board's lower right corner.
function fitRelayChip() {
  var layout = DisplayCore.state().layout || [];
  var last = layout.length ? layout[layout.length - 1].plate : null;
  relayChip.classList.toggle('obstructed',
    !!last && last.x + last.w > window.innerWidth - 120 && last.y + last.h > window.innerHeight - 20);
}

// The report button comes up once bad latency has lasted, not after a single
// spike. From then on it stays until the session ends, so it neither blinks with
// the RTT nor moves away from under a click.
var badLatencyTimer = null;

function watchLatency(doc) {
  if (doc.link.state !== 'ok' || !(doc.relay.rtt > RELAY_RTT_OK_MS)) {
    clearTimeout(badLatencyTimer);
    badLatencyTimer = null;
  } else if (!badLatencyTimer) {
    badLatencyTimer = setTimeout(function() { relayReportBtn.classList.remove('hidden'); }, RELAY_REPORT_AFTER_MS);
  }
}

function buildRelayReportMailto() {
  var subject = 'HexStacker Party: bad latency report';
  var bodyLines = [
    'Hi, I\'m seeing bad latency in HexStacker Party. Details below:',
    '',
    'My location (city/country): ',
    '',
    'Server region: ' + (chromeDoc.relay.region || 'unknown'),
    'App version: ' + (document.getElementById('lobby-version-label')?.textContent || 'unknown'),
    'Timestamp: ' + new Date().toISOString(),
    '',
    'Notes (optional): '
  ];
  return 'mailto:info@paperballoon.games'
    + '?subject=' + encodeURIComponent(subject)
    + '&body=' + encodeURIComponent(bodyLines.join('\n'));
}

if (relayReportBtn) {
  relayReportBtn.addEventListener('click', function() {
    window.location.href = buildRelayReportMailto();
  });
}

// --- QR Code Rendering ---
// Build the join-QR module matrix in-browser via the vendored qrcode-generator
// (EC level L, 1-module quiet zone — same shape the server used to return over
// /api/qr). Returns { size, modules } where modules[row*size+col] & 1 is a dark
// module, or null on failure so callers/renderQR degrade to a blank QR. The
// AirConsole entry overrides this to null (players join via the AC app, not a scan).
function buildQRMatrix(text) {
  try {
    var qr = qrcode(0, 'L'); // typeNumber 0 = smallest version that fits
    qr.addData(text);
    qr.make();
    var count = qr.getModuleCount();
    var quiet = 1;
    var size = count + quiet * 2;
    var modules = new Array(size * size).fill(0);
    for (var row = 0; row < count; row++) {
      for (var col = 0; col < count; col++) {
        if (qr.isDark(row, col)) modules[(row + quiet) * size + (col + quiet)] = 1;
      }
    }
    return { size: size, modules: modules };
  } catch (e) {
    return null;
  }
}

function renderQR(canvas, qrMatrix, targetCssSize) {
  if (!qrMatrix || !qrMatrix.modules) return;
  var size = qrMatrix.size;
  var modules = qrMatrix.modules;

  // Load fade (tvOS/Android parity): repainting a DIFFERENT code while the
  // canvas is already on screen (a display rejoin that landed in a fresh
  // room) fades the new pattern in instead of popping. The FIRST paint is
  // deliberately instant — the lobby is revealed with its QR already
  // painted and the entrance stagger carries it. The
  // signature samples the matrix diagonal: enough to detect a code change.
  var sig = String(size);
  for (var d = 0; d < size; d++) sig += (modules[d * size + d] & 1) ? '1' : '0';
  if (canvas.dataset.qrSig && canvas.dataset.qrSig !== sig) {
    canvas.classList.remove('qr-swap');
    void canvas.offsetWidth;   // restart the animation
    canvas.classList.add('qr-swap');
  }
  canvas.dataset.qrSig = sig;

  var dpr = window.devicePixelRatio || 1;
  var rect = canvas.getBoundingClientRect();
  var cssSize = targetCssSize || Math.min(rect.width, rect.height) || 180;
  var cellPx = Math.floor((cssSize * dpr) / size);
  var totalPx = cellPx * size;

  canvas.width = totalPx;
  canvas.height = totalPx;

  var qrCtx = canvas.getContext('2d');
  qrCtx.clearRect(0, 0, totalPx, totalPx);

  qrCtx.fillStyle = THEME.color.text.white;
  qrCtx.fillRect(0, 0, totalPx, totalPx);

  // Unstyled: standard black square modules, edge-to-edge, for maximum scan
  // reliability (no rounded corners / inset gap / brand tint).
  qrCtx.fillStyle = '#000000';
  for (var row = 0; row < size; row++) {
    for (var col = 0; col < size; col++) {
      var idx = row * size + col;
      if (!(modules[idx] & 1)) continue;
      qrCtx.fillRect(col * cellPx, row * cellPx, cellPx, cellPx);
    }
  }
}

// --- Results Rendering ---
// Static decoration stays after the brief burst from the winning board.
// Each side has its own coordinates (% across, % down, angle, tile colour).
// Zero marks a small hexagon among the tilted strips.
const WINNER_CONFETTI = [
  [[32,27,0,3], [71,13,10,4], [66,65,-35,2], [86,77,0,3],
   [33,78,9,6], [81,21,-18,6], [37,56,-24,4], [79,31,0,4]],
  [[16,23,30,3], [63,61,-9,4], [44,19,7,2], [14,75,-10,2],
   [37,69,0,6], [67,81,-18,3], [30,51,20,6], [79,54,0,4]]
];

// Spread scraps across the whole screen, including behind both lists.
// Keep the bottom centre clear for the buttons even with a single score.
const HIGHSCORE_CONFETTI = [
  [6,9,21,2], [12,16,0,6], [24,5,-27,4], [31,13,16,3],
  [69,14,-27,4], [75,6,0,6], [89,15,19,2],
  [3,26,0,4], [4,43,-17,6], [2,60,21,2], [5,74,0,3],
  [49.5,23,-19,6], [50.3,36,0,2], [50.5,49,-14,3], [49.6,61,27,4],
  [97,31,-16,3], [96,47,0,6], [98,63,17,4], [95,76,-21,2],
  [24,31,-25,2], [33,37,0,6], [19,44,13,4], [28,51,32,3],
  [21,57,-27,4], [34,64,16,2], [16,77,17,6], [29,79,0,4],
  [72,33,23,4], [84,41,-19,3], [65,46,0,2], [77,51,31,6],
  [69,59,-14,3], [83,65,0,4], [64,64,22,6], [75,76,-27,2],
  [6,87,-23,4], [14,94,0,2], [27,92,23,3], [73,88,0,6],
  [75,95,-18,2], [86,86,24,4], [92,91,0,3]
];

function addConfetti(layer, scraps) {
  for (const [x, y, angle, color] of scraps) {
    const scrap = document.createElement('i');
    scrap.style.left = x + '%';
    scrap.style.top = y + '%';
    scrap.style.backgroundColor = TILE_COLORS[color];
    if (angle) scrap.style.transform = 'rotate(' + angle + 'deg)';
    else scrap.className = 'hex';
    layer.appendChild(scrap);
  }
}

function renderWinnerConfetti(index) {
  const layer = resultsScreen.querySelector('.winner-confetti');
  layer.textContent = '';
  if (!PLAYER_PIECES[index]) return;

  layer.style.color = PLAYER_COLORS[index];
  const piece = centeredPieceArt(playerPieceCells(index), 260, 260);
  for (const scraps of WINNER_CONFETTI) {
    const side = document.createElement('div');
    side.append(piece.cloneNode(true), piece.cloneNode(true));
    addConfetti(side, scraps);
    layer.appendChild(side);
  }
  addConfetti(layer, HIGHSCORE_CONFETTI);
}

// results: the document's results.
function renderResultRows(results) {
  var rows = results.rows;
  resultsList.innerHTML = '';
  if (!rows.length) return;

  var winner = results.winner;
  var title = document.getElementById('round-winner');
  title.style.color = PLAYER_COLORS[winner.color] || '#ffd700';
  var winnerName = winner.name || t('player');

  var solo = results.solo;
  title.textContent = solo ? winnerName : t('round_winner', {name:winnerName});
  // Row height is shared out in CSS from the row count.
  resultsList.style.setProperty('--n', rows.length);
  resultsScreen.classList.toggle('dense', rows.length > 4);
  // The board's heading persists across renders, so its delay is set once per
  // round: changing it mid-animation would jump the running entrance.
  var lead = globalBoardLead(rows.length);
  globalBoardEnterAt = performance.now() + lead * 1000;
  globalBoard.style.setProperty('--board-delay', lead + 's');

  for (var i = 0; i < rows.length; i++) {
    var res = rows[i];
    var row = document.createElement('div');
    row.className = 'result-row';
    if (!solo && !res.joining) row.className += ' rank-' + res.rank;
    if (res.joining) row.className += ' result-row--joining';
    row.style.setProperty('--row-delay', (0.2 + i * 0.08) + 's');

    if (res.color !== null) row.style.setProperty('--player-color', PLAYER_COLORS[res.color]);

    if (!solo) {
      var rank = document.createElement('span');
      rank.className = 'result-rank';
      rank.textContent = res.joining ? '–' : String(res.rank);
      row.appendChild(rank);
    }

    var info = document.createElement('div');
    info.className = 'result-info';

    var nameEl = document.createElement('span');
    nameEl.className = 'result-name';
    nameEl.textContent = res.name || t('player');

    var stats = document.createElement('div');
    stats.className = 'result-stats';
    if (res.joining) {
      var statusSpan = document.createElement('span');
      statusSpan.textContent = t('new_player');
      stats.appendChild(statusSpan);
    } else {
      var linesSpan = document.createElement('span');
      linesSpan.textContent = t('n_lines', { count: res.lines });
      var levelSpan = document.createElement('span');
      levelSpan.textContent = t('level_n', { level: res.level });
      stats.appendChild(linesSpan);
      stats.appendChild(levelSpan);
    }

    info.appendChild(nameEl);
    info.appendChild(stats);
    row.appendChild(info);
    resultsList.appendChild(row);
  }
  fitResultNames();
}

// --- Highscore Boards ---
// The top 10 beside the standings: AirConsole's global boards, fed by
// display-airconsole.js, or this display's own, which renderChrome hands to
// renderGlobalBoard from the document: one board, nothing to rotate.
// boards: { all, month }, each [{ rank, name, lines, playerId, best }] or
// missing while empty; playerId is set on this round's players so their row
// takes their colour, best on a new personal best from this round (a local
// board: on a new #1). Shows the first board with scores and rotates once
// both have them. Called again as boards arrive; stopGlobalBoards ends the
// rotation.
var GLOBAL_BOARD_ROTATE_MS = 6000;
var globalBoardShown = null;
var globalBoardTimer = null;

// The board enters after the round's standings: its heading and first row a
// beat after the last standing (rows 0.2 + i*0.08s), then its rows 0.06s
// apart. A board that arrives or rotates later starts at once.
var GLOBAL_BOARD_ROW_STAGGER = 0.06;
var globalBoardEnterAt = 0;

function globalBoardLead(rows) {
  return 0.2 + rows * 0.08 + 0.12;
}

function showGlobalBoards(boards) {
  // The rows renderGlobalBoard takes: this round's players in their colour.
  function rows(entries) {
    return entries.map(function(e) {
      var player = chromeDoc.players.find(function(p) { return p.id === e.playerId; });
      return { rank: e.rank, name: e.name, lines: e.lines, best: e.best, color: player ? player.color : null };
    });
  }
  if (!globalBoardShown) {
    globalBoardShown = boards.all ? 'all' : boards.month ? 'month' : null;
    if (!globalBoardShown) return;
    renderGlobalBoard(rows(boards[globalBoardShown]));
  }
  if (boards.all && boards.month && !globalBoardTimer) {
    globalBoard.style.setProperty('--board-rotate', GLOBAL_BOARD_ROTATE_MS + 'ms');
    globalBoardTimer = setInterval(function() {
      globalBoardShown = globalBoardShown === 'all' ? 'month' : 'all';
      renderGlobalBoard(rows(boards[globalBoardShown]));
    }, GLOBAL_BOARD_ROTATE_MS);
    markGlobalBoardTabs();
  }
}

// The labels only show while the boards rotate: a single list (one board
// with scores, or a month that only repeated all-time) is just "Highscores".
// The shown board's label is underlined, filling up until the switch.
function markGlobalBoardTabs() {
  var rotating = globalBoardTimer !== null;
  globalBoardTabs.classList.toggle('hidden', !rotating);
  var tabs = globalBoardTabs.querySelectorAll('.global-board-tab');
  for (var j = 0; j < tabs.length; j++) {
    var shown = tabs[j].getAttribute('data-board') === globalBoardShown;
    tabs[j].classList.toggle('active', shown);
    tabs[j].classList.toggle('timed', shown && rotating);
  }
}

// entries: [{ rank, name, lines, best, color }], the document's highscores.
function renderGlobalBoard(entries) {
  globalBoardList.innerHTML = '';
  var lead = Math.max(0, (globalBoardEnterAt - performance.now()) / 1000);
  for (var i = 0; i < entries.length; i++) {
    var e = entries[i];
    var row = document.createElement('li');
    row.className = e.best ? 'result-row new-best' : 'result-row';
    row.style.setProperty('--row-delay', (lead + i * GLOBAL_BOARD_ROW_STAGGER) + 's');
    if (e.color !== null) row.style.setProperty('--player-color', PLAYER_COLORS[e.color]);

    var rank = document.createElement('span');
    rank.className = 'result-rank';
    rank.textContent = String(e.rank);

    var info = document.createElement('div');
    info.className = 'result-info';
    var nameEl = document.createElement('span');
    nameEl.className = 'result-name';
    nameEl.textContent = e.name || t('player');
    var stats = document.createElement('span');
    stats.className = 'result-stats';
    stats.textContent = t('n_lines', { count: e.lines });

    info.appendChild(nameEl);
    if (e.best) {
      var best = document.createElement('span');
      best.className = 'global-board-best';
      best.textContent = t('leaderboard_new_best');
      info.appendChild(best);
    }
    info.appendChild(stats);
    row.appendChild(rank);
    row.appendChild(info);
    globalBoardList.appendChild(row);
  }
  // AirConsole's ranks nobody holds yet (a young month) as empty slots, so
  // it reads as ten. A local board only shows the names it has: a home TV
  // sees a few people, and nine empty slots would read as a contest.
  var slots = document.body.classList.contains('airconsole') ? 10 : 0;
  // Row height is shared out in CSS from the row count, as for the round's.
  globalBoardList.style.setProperty('--n', Math.max(entries.length, slots, 1));
  for (var r = entries.length + 1; r <= slots; r++) {
    var slot = document.createElement('li');
    slot.className = 'result-row global-board-empty';
    slot.style.setProperty('--row-delay', (lead + (r - 1) * GLOBAL_BOARD_ROW_STAGGER) + 's');
    var slotRank = document.createElement('span');
    slotRank.className = 'result-rank';
    slotRank.textContent = String(r);
    var slotName = document.createElement('span');
    slotName.className = 'result-name';
    slotName.textContent = '–';
    slot.appendChild(slotRank);
    slot.appendChild(slotName);
    globalBoardList.appendChild(slot);
  }
  markGlobalBoardTabs();
  globalBoard.querySelector('h2').textContent = t(window.airconsole || document.body.classList.contains('airconsole')
    ? 'leaderboard_heading' : 'local_scores');
  resultsScreen.classList.add('has-global');
  fitResultNames();
}

// Lobby: each board's #1 on one line, the score to beat. Same boards object
// as showGlobalBoards (only the top entry's name and lines are read); a board
// without scores is left out.
function showLobbyRecords(boards) {
  lobbyRecords.innerHTML = '';
  ['all', 'month'].forEach(function(key) {
    var top = boards[key] && boards[key][0];
    if (!top) return;
    var record = document.createElement('span');
    record.className = 'lobby-record';
    var label = document.createElement('span');
    label.className = 'lobby-record__label';
    // A local board is all-time only, so its one record needs no board name.
    label.textContent = document.body.classList.contains('airconsole')
      ? t(key === 'all' ? 'leaderboard_alltime' : 'leaderboard_monthly') + ' #1'
      : t('leaderboard_record');
    var name = document.createElement('span');
    name.className = 'lobby-record__name';
    name.textContent = top.name || t('player');
    var lines = document.createElement('span');
    lines.className = 'lobby-record__lines';
    lines.textContent = t('n_lines', { count: top.lines });
    record.appendChild(label);
    record.appendChild(name);
    record.appendChild(lines);
    lobbyRecords.appendChild(record);
  });
  lobbyRecords.classList.toggle('hidden', !lobbyRecords.firstChild);
}

// As results open, before the boards arrive: the panel enters with the
// standings as ten empty slots, which the boards fill in when they land.
function reserveGlobalBoard() {
  stopGlobalBoards();
  renderGlobalBoard([]);
}

// As results close: only the rotation stops, so the screen stays still
// while it fades out.
function stopGlobalBoards() {
  clearInterval(globalBoardTimer);
  globalBoardTimer = null;
  globalBoardShown = null;
}
