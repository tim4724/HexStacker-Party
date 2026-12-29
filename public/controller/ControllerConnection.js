'use strict';

// =====================================================================
// Controller Connection — PartyConnection lifecycle, ping/pong
// Depends on: ControllerState.js (globals)
// Called by: controller.js (init, event handlers)
// =====================================================================

// Auto-reopen the fastlane after a watchdog teardown or any other
// channel-closed event while the WS is still alive. Without this, a
// transient WiFi blip that kills the fastlane silently leaves inputs on
// the WS for the rest of the session. Backs off exponentially up to 30 s.
// The delay resets only once a channel has STAYED up for FASTLANE_STABLE_MS:
// resetting on open let a channel that opens and is then killed by the
// watchdog restart every cycle at 2 s, renegotiating at the floor forever.
var FASTLANE_STABLE_MS = 10000;
var _fastlaneRetryTimer = null;
var _fastlaneRetryDelay = 0;
var _fastlaneStableTimer = null;

function scheduleFastlaneReopen() {
  if (gameCancelled) return;
  clearTimeout(_fastlaneStableTimer);   // it died before it proved stable
  _fastlaneStableTimer = null;
  if (_fastlaneRetryTimer) return;
  _fastlaneRetryDelay = _fastlaneRetryDelay ? Math.min(_fastlaneRetryDelay * 2, 30000) : 2000;
  _fastlaneRetryTimer = setTimeout(function () {
    _fastlaneRetryTimer = null;
    if (gameCancelled || peerIndex == null || !party || !fastlane) return;
    fastlane.open(0).catch(function () {
      // open() can reject when no DataChannel established within the ICE
      // window; onPeerClosed will fire again and re-arm the next retry.
    });
  }, _fastlaneRetryDelay);
}

function cancelFastlaneReopen() {
  if (_fastlaneRetryTimer) {
    clearTimeout(_fastlaneRetryTimer);
    _fastlaneRetryTimer = null;
  }
  clearTimeout(_fastlaneStableTimer);
  _fastlaneStableTimer = null;
  _fastlaneRetryDelay = 0;
}

// The channel opened: stop any pending retry, but hold the delay until the
// channel has proved itself.
function noteFastlaneOpen() {
  clearTimeout(_fastlaneRetryTimer);
  _fastlaneRetryTimer = null;
  clearTimeout(_fastlaneStableTimer);
  _fastlaneStableTimer = setTimeout(function () {
    _fastlaneStableTimer = null;
    _fastlaneRetryDelay = 0;
  }, FASTLANE_STABLE_MS);
}

// Send the user to the display root on any unrecoverable end state.
// `?bail=<reason>` carries optional context for the display's mobile
// overlay toast. The tab that replaced this one needs none.
function bailToWelcome(reason) {
  if (gameCancelled) return;
  gameCancelled = true;
  stopPing();
  cancelFastlaneReopen();
  if (fastlane) { fastlane.closeAll(); fastlane = null; }
  if (party) { party.close(); party = null; }
  location.replace(reason && reason !== 'replaced' ? '/?bail=' + encodeURIComponent(reason) : '/');
}

function missingRoom() {
  forgetRoomRecord();
  bailToWelcome(roomRecord.seated ? 'room_lost' : 'room_not_found');
}

function retryHello() {
  clearTimeout(helloTimer);
  helloTimer = setTimeout(function () {
    if (party && party.connected && !gameCancelled) sendHello();
  }, HELLO_RETRY_MS);
}

function sendHello() {
  retryHello();
  party.sendTo(0, {
    type: MSG.HELLO,
    name: playerName,
    autoName: !!playerNameIsAuto,
    // Persisted preferred color rides along so the display can honor it
    // at registration time; the first snapshot then already carries it
    // and reclaimPreferredColor's follow-up SET_COLOR round trip no-ops.
    // Omitted after an in-session swatch pick (the live pick outranks
    // the persisted one, mirroring reclaimPreferredColor's
    // userPickedColor gate) and while the AC storage shim is unhydrated
    // (readStoredColorIndex returns null; the onLoad reclaim in
    // controller-airconsole.js covers that case).
    colorIndex: userPickedColor ? null : readStoredColorIndex(),
    rejoinId: legacyRejoinId,
    rejoinToken: rejoinToken,
    deviceId: getDeviceId()
  });
}

// Nothing redials on its own any more.
function showDisconnected() {
  reconnectOverlay.classList.remove('hidden');
  reconnectHeading.textContent = t('disconnected');
  reconnectStatus.textContent = '';
  reconnectRejoinBtn.classList.remove('hidden');
}

// Only a confirmed miss ends the session. A failed route can still
// reach the same room through the relay's code-only discovery.
var latestLookup = 0;
async function retryRoomLookup(connection, { socketFailed = false } = {}) {
  const request = ++latestLookup;
  if (!instanceId) return;
  const path = '/' + encodeURIComponent(roomCode);
  function unpin() {
    instanceId = null;
    if (connection) connection.relayUrl = RELAY_URL + path;
  }
  // After a failed dial, let the next retry (or a tap on Reconnect) use the
  // room code even if this lookup stalls or returns 503.
  if (socketFailed) unpin();
  try {
    const response = await fetch(RELAY_URL.replace(/^ws/, 'http') + '/room' + path);
    if (gameCancelled || asleep || party !== connection || request !== latestLookup) return;
    if (response.status === 404) return missingRoom();
    // A failed socket already has its own backoff. Only a failed HTTP
    // probe can leave a live socket waiting on the old machine.
    if (!response.ok || socketFailed) return;
    unpin();
    if (connection) connection.reconnectNow();
  } catch (_) { /* The socket retries with backoff. */ }
}

function connect() {
  // Gallery iframes load with ?scenario=; never open a real relay socket
  // for those, even if localStorage somehow holds a stored clientId for
  // room "GALLERY". Visual tests use ?test=1 alone and still need connect().
  if (new URLSearchParams(location.search).get('scenario')) return;

  wantsConnection = true;
  saveRoomRecord({ autoJoin: true });
  if (asleep) return;

  stopPing();
  clearDisplayGone();
  if (party) party.close();
  // closeAll fires onPeerClosed for any open peer → would schedule a retry.
  // Drop the fastlane first, then cancel any retry that just got scheduled.
  if (fastlane) { fastlane.closeAll(); fastlane = null; }
  cancelFastlaneReopen();

  // Path-routed WS so the relay can pin us to the instance the room lives on.
  var relayUrl = RELAY_URL + '/' + encodeURIComponent(roomCode)
    + (instanceId ? '?instance=' + encodeURIComponent(instanceId) : '');
  party = new PartyConnection(relayUrl, { clientId: roomRecord.clientId, attemptTimeoutMs: 8000 });
  inRoom = false;

  // Open a P2P DataChannel fastlane to the display (always slot 0) for
  // latency-sensitive input messages. The signaling envelopes ride on the
  // existing PartyConnection via party.sendTo. Skipped in AirConsole mode
  // (window.airconsole is set there and PartyConnection is replaced by
  // AirConsoleAdapter, which doesn't have a WS to piggyback on).
  // Also skipped when ?fastlane=0 is set — a debug toggle for A/B comparing
  // fastlane vs. pure-WS input latency from the same device.
  var fastlaneEnabled = new URLSearchParams(location.search).get('fastlane') !== '0';
  if (fastlaneEnabled && typeof PartyFastlane !== 'undefined' && !window.airconsole) {
    fastlane = new PartyFastlane({
      // First-party STUN — self-hosted on the same infra as hexstacker.com,
      // declared in protocol.js so both sides agree. Lets WebRTC gather
      // server-reflexive candidates for cross-network play; for same-LAN play
      // host candidates still win.
      iceServers: [{ urls: STUN_URL }],
      sendSignal: function (toIdx, data) { if (inRoom) party.sendTo(toIdx, data); },
      // No onInput: the display only sends acks back over fastlane, never
      // data packets, so onInput would never fire on the controller side.
      // Sender role: emit idle heartbeats so the RTT chip stays live when
      // there are no inputs flowing (lobby, between pieces). The display
      // doesn't reciprocate — it only emits acks in response to data.
      emitIdleHeartbeat: true,
      // onRtt fires on every inbound ack, carrying smoothed one-way latency
      // (srtt/2). This is the ONLY source of a P2P chip reading, and stamping
      // its arrival is what keeps fastlaneLive() honest: no acks, no claim.
      onRtt: function (peerIdx, rttHalf) {
        if (peerIdx !== 0) return;
        lastFastlaneRttAt = Date.now();
        updateLatencyDisplay(Math.round(rttHalf));
      },
      onPeerReady: function (peerIdx) {
        if (peerIdx === 0) noteFastlaneOpen();
      },
      // Watchdog teardown / connection failure → schedule a reopen with
      // exponential backoff. WS path takes over for inputs in the meantime.
      onPeerClosed: function (peerIdx) {
        if (peerIdx !== 0) return;
        // Input has ALREADY fallen back to the relay, so drop the P2P claim in
        // the same turn. Waiting for the next 1 Hz pong to repaint the chip left
        // the bolt lit over relay-routed input for up to a second (measured).
        lastFastlaneRttAt = 0;
        if (lastPongRttHalf != null) updateLatencyDisplay(lastPongRttHalf);
        else refreshFastlaneBadge();
        scheduleFastlaneReopen();
      },
    });
  }

  party.onOpen = function () {
    party.join(roomCode);
  };

  party.onProtocol = function (type, msg) {
    if (type === 'joined') {
      // Codes can be reused. Our room keeps both the slot for this clientId
      // and the URL set at creation. Check before sending our name or deviceId.
      if (!window.airconsole) {
        const url = msg.url || null;
        if (roomRecord.index == null) saveRoomRecord({ index: msg.index, url });
        else if (msg.index !== roomRecord.index || url !== roomRecord.url) return missingRoom();
      }
      inRoom = true;
      probeActive = false;
      latestLookup++;
      pendingLevel = null;
      peerIndex = msg.index;
      startPing();
      if (currentScreen !== 'game') haptic('button');
      sendHello();
      // Reopen fastlane on every (re)join — existing peer connections don't
      // survive a relay-side replacement, and the display may have rejoined
      // while we were offline so its peer state is fresh.
      if (fastlane) {
        fastlane.setSelfIndex(peerIndex);
        fastlane.closeAll();
        // closeAll fires onPeerClosed → arms a retry at whatever delay we'd
        // accumulated. Fresh join means we want to restart from 2 s baseline,
        // not inherit 30 s from a prior bad session.
        cancelFastlaneReopen();
        // Offer flows asynchronously; sendToDisplay falls back to WS until
        // the channel is open.
        fastlane.open(0).catch(function (err) {
          console.warn('[fastlane] open failed', err);
        });
      }
    } else if (type === 'peer_left') {
      if (msg.index === 0) onDisplayGone();
    } else if (type === 'peer_joined') {
      // Display is back on the relay, and may have missed our HELLO. The overlay
      // stays until its snapshot names us, which proves this session survived.
      if (msg.index === 0) sendHello();
      if (msg.index === 0 && fastlane) {
        // Display is back — re-establish the fastlane immediately rather
        // than waiting for the next watchdog or retry tick. Cancel any
        // pending retry first so it doesn't race with this fresh attempt
        // (would otherwise re-enter open() ~2 s into ICE).
        cancelFastlaneReopen();
        fastlane.open(0).catch(function (err) {
          console.warn('[fastlane] open failed', err);
        });
      }
    } else if (type === 'error') {
      if (msg.message === 'Room not found') {
        if (!inRoom && instanceId && !window.airconsole) party.failAttempt();
        else missingRoom();
      }
      else if (msg.message === 'Room is full') bailToWelcome('game_full');
      // We only ever unicast to slot 0, so this means the display's relay slot
      // is empty: a PING that raced the peer_left(0) broadcast, or a HELLO to a
      // room whose display is away.
      else if (msg.message === 'Target peer not found') onDisplayGone();
      // Refused for a reason that may pass, such as `Server full`. Once joined,
      // an error is about one message and never the end.
      else if (!inRoom) {
        party.close();
        showDisconnected();
      }
      // It may have been a SET_LEVEL, whose echo would then never come.
      else if (msg.message === 'Server busy' && pendingLevel !== null) {
        pendingLevel = null;
        startLevel = displayLevel;
        updateLevelDisplay();
        renderColorPicker();
      }
    }
  };

  party.onMessage = function (from, data) {
    // Intercept RTC signaling envelopes before app dispatch.
    if (fastlane && fastlane.handleSignal(from, data)) return;
    if (from === 0) {
      handleMessage(data);
    }
  };

  // The retained room snapshot: the controller's single source of truth.
  // Replayed right after `joined` on (re)join and pushed live on every display
  // update. Same callback name on the AirConsole adapter, so this one line
  // covers both transports.
  party.onState = onState;

  party.onClose = function (attempt, maxAttempts, meta) {
    if (touchInput) touchInput.cancel();
    stopPing();
    if (gameCancelled) return;
    if (meta && meta.replaced) {
      bailToWelcome('replaced');   // the newer tab goes on with the room record
      return;
    }
    if (meta && meta.roomClosed) {
      // The relay tore the room down (host closed it, or its hostless grace
      // expired): the party is over for good, so skip the reconnect flow.
      forgetRoomRecord();
      bailToWelcome('game_ended');
      return;
    }
    if (!inRoom && instanceId && !window.airconsole) retryRoomLookup(party, { socketFailed: true });
    inRoom = false;
    pendingLevel = null;
    clearTimeout(disconnectedTimer);
    clearDisplayGone();
    // onVisibilityChange() dials when the player is back.
    if (asleep) party.close();

    reconnectOverlay.classList.remove('hidden');
    if (attempt === 1) reconnectHeading.textContent = t('reconnecting');
    reconnectStatus.textContent = t('attempt_n_of_m', { attempt: Math.min(attempt, maxAttempts), max: maxAttempts });
    reconnectRejoinBtn.classList.add('hidden');
    if (attempt > maxAttempts) {
      disconnectedTimer = setTimeout(showDisconnected, 500);
    }
  };

  party.connect();
}

// =====================================================================
// Ping / Pong
// =====================================================================

function startPing() {
  stopPing();
  // AirConsole owns connection liveness via the SDK (onConnect/onDisconnect is
  // the authoritative disconnect signal), and the display's own liveness sweep
  // is a no-op there (the enabledProvider closure in DisplayState.js), so a PING
  // in AC mode would have no consumer at either end. No PING also means no PONG
  // RTT and no fastlane, so there is no latency to show; the chip is hidden via
  // CSS (body.airconsole #latency-display).
  if (window.airconsole) return;
  lastPongTime = Date.now();
  pingTimer = setInterval(function () {
    // Relay-liveness ping. Stays on WS — input-path RTT comes from fastlane
    // acks via onRtt. The display tracks each controller's lastPingTime for
    // its own liveness check (LIVENESS_TIMEOUT_MS), so this must keep firing
    // at 1 Hz unconditionally.
    sendToDisplay(MSG.PING, { t: Date.now() });
    // Surface "Bad Connection" when PONG is overdue. Skip while the fastlane is
    // LIVE — its own watchdog handles input-path health, and we don't want
    // WS-relay weather to nuke a chip currently showing real P2P RTT from
    // onRtt. A merely-open fastlane no longer counts: gating on readyState left
    // an open-but-silent channel suppressing this warning indefinitely.
    // Actual reconnect is handled by party.onClose.
    if (Date.now() - lastPongTime > PONG_TIMEOUT_MS && !fastlaneLive()) {
      updateLatencyDisplay(-1);
    }
  }, PING_INTERVAL_MS);
}

// The HELLO of this socket goes with them: only a `joined` may bring the next.
function stopPing() {
  if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  clearTimeout(helloTimer);
}

// The display's relay slot emptied out (peer_left(0), or a unicast to it
// bounced) without the room being torn down: crash, network loss, or a TV
// app backgrounded by the Home button. That's recoverable (the display rejoins
// the same slot and republishes the room snapshot), so wait on the reconnect
// overlay. A snapshot that names us clears the timer, hides the overlay, and
// restarts pings — see noteDisplayAlive. The end of the wait is the relay's to
// call, as is a deliberate display exit: it closes our socket with 4001
// (onClose meta.roomClosed).
function onDisplayGone() {
  if (touchInput) touchInput.cancel();
  // Stop pinging the empty slot: each PING would bounce as a relay error and
  // re-enter here. The display re-stamps everyone's liveness on rejoin, so
  // going quiet is safe.
  stopPing();
  if (fastlane) {
    fastlane.close(0);
    // Pending retries would just throw offers into the void. peer_joined(0)
    // opens a fresh one.
    cancelFastlaneReopen();
  }
  // Our own link is fine, and only a waiting socket hears the display return.
  if (party) party.resetReconnectCount();
  if (displayGoneTimer) return;
  reconnectOverlay.classList.remove('hidden');
  reconnectHeading.textContent = t('reconnecting');
  reconnectStatus.textContent = t('display_reconnecting');
  reconnectRejoinBtn.classList.add('hidden');
  displayGoneTimer = setTimeout(function () {
    // A screen that left has ended the AirConsole session, and nobody else says so.
    if (window.airconsole) bailToWelcome('game_ended');
    else reconnectRejoinBtn.classList.remove('hidden');
  }, DISPLAY_GONE_MS);
}

function clearDisplayGone() {
  clearTimeout(displayGoneTimer);
  displayGoneTimer = null;
}

// Is the fastlane actually carrying input AND reporting its own latency? Both
// halves matter, and the transport's readyState only answers the first: an open
// channel whose acks have stopped still routes input into it (enqueue and
// isOpen test the same thing), but nothing is measuring that path any more, so
// the chip must stop claiming a P2P number for it. Everything the chip does —
// the bolt, the pong stand-down, the bad-connection suppression — keys on this
// rather than isOpen(0), so the claim and the evidence can't drift apart.
function fastlaneLive() {
  return !!(fastlane && fastlane.isOpen(0) &&
            Date.now() - lastFastlaneRttAt < FASTLANE_RTT_STALE_MS);
}

// The bolt alone, for the edges that change the P2P claim without producing a
// new latency sample (peer teardown).
function refreshFastlaneBadge() {
  if (!latencyDisplay) return;
  // The icon element is added at startup by ensureLatencyMarkup(); leaving it
  // always-present in the DOM avoids re-creating it on every ping tick.
  latencyDisplay.classList.toggle('latency-display--fastlane', fastlaneLive());
}

function updateLatencyDisplay(ms) {
  if (!latencyDisplay) return;
  latencyDisplay.classList.remove('ping-good', 'ping-ok', 'ping-bad');
  refreshFastlaneBadge();
  var textEl = latencyDisplay.querySelector('.latency-display__text') || latencyDisplay;
  if (ms < 0) {
    textEl.textContent = t('bad_connection');
    latencyDisplay.classList.add('ping-bad');
  } else {
    textEl.textContent = ms + ' ms';
    latencyDisplay.classList.add(ms < 50 ? 'ping-good' : ms < 100 ? 'ping-ok' : 'ping-bad');
  }
}

// =====================================================================
// Send Helper
// =====================================================================

// Latency-sensitive message types — enqueued to the fastlane's rolling-
// window send loop when the DataChannel is open, otherwise sent reliably
// over the WebSocket. PING/PONG stays on WS now (relay-liveness check);
// input-path RTT comes from fastlane acks via onRtt. Keyed by MSG
// constants so a rename in protocol.js is caught automatically.
var FASTLANE_TYPES = { [MSG.INPUT]: true, [MSG.SOFT_DROP]: true, [MSG.SOFT_DROP_END]: true };

// AirConsole caps a device at 25 msg/sec, enforced platform-side and visible
// only in its dev console (System-Rate-Limiter). Soft drop is bounded at its
// source (TouchInput's 10 Hz keepalive) and taps by the finger, but a fast drag
// is not: the ratchet sends one left/right per frame. So the AC path spends a
// token bucket sized to keep any one-second window under the cap and, only once
// it is empty, queues sends in order, merging same-direction steps into n. Soft drop never
// waits: holding its ticks widens the wire gap against SOFT_DROP_TIMEOUT_MS.
// A finger resting on the dead-zone edge can't toggle it per pointermove:
// TouchInput ends a soft drop only a still finger's drift above the line.
var AC_SEND_BURST = 8;
var AC_SEND_RATE = 15; // tokens per second
var AC_QUEUE_MAX = 3;
var acTokens = AC_SEND_BURST;
var acTokensAt = 0;
var acQueue = [];
var acTimer = null;

function acRefill() {
  var now = performance.now();
  acTokens = Math.min(AC_SEND_BURST, acTokens + (now - acTokensAt) * AC_SEND_RATE / 1000);
  acTokensAt = now;
}

function acSend(msg) {
  acRefill();
  acTokens -= 1;
  party.sendTo(0, msg);
}

function acDrain() {
  acTimer = null;
  if (!party) { acQueue = []; return; }
  acRefill();
  while (acQueue.length && acTokens >= 1) acSend(acQueue.shift());
  if (acQueue.length) acTimer = setTimeout(acDrain, Math.ceil((1 - acTokens) * 1000 / AC_SEND_RATE));
}

function acSendToDisplay(msg) {
  if (msg.type === MSG.SOFT_DROP || msg.type === MSG.SOFT_DROP_END) { acSend(msg); return; }
  var tail = acQueue[acQueue.length - 1];
  if (tail && tail.type === MSG.INPUT && msg.type === MSG.INPUT && tail.action === msg.action &&
      (msg.action === INPUT.LEFT || msg.action === INPUT.RIGHT)) {
    // Steps past INPUT_MAX_REPEAT one way only push into the wall.
    tail.n = Math.min((tail.n || 1) + (msg.n || 1), GameConstants.INPUT_MAX_REPEAT);
    return;
  }
  acQueue.push(msg);
  // A queue this deep means input that can't merge (a finger reversing every
  // frame); arriving late would cost more than the cap does, so send it all,
  // and forgive the debt so it doesn't stall what follows.
  if (acQueue.length > AC_QUEUE_MAX) {
    clearTimeout(acTimer);
    acTimer = null;
    while (acQueue.length) acSend(acQueue.shift());
    acTokens = Math.max(acTokens, 0);
  } else if (!acTimer) {
    acDrain();
  }
}

// Note: mutates payload by adding .type, so callers must pass a fresh object.
function sendToDisplay(type, payload) {
  if (!party) return;
  var msg = payload || {};
  msg.type = type;
  if (window.airconsole) { acSendToDisplay(msg); return; }
  if (!inRoom) return;   // not proved ours yet; the HELLO will bring name and colour
  if (fastlane && FASTLANE_TYPES[type] && fastlane.enqueue(0, msg) === 'p2p') return;
  party.sendTo(0, msg);
}

// =====================================================================
// Disconnect / Error States
// =====================================================================

// Leave the room for the name screen: the leave buttons and the browser's
// back gesture. The Paper Balloon bootstrap replaces it to close the web view.
function performDisconnect() {
  wantsConnection = false;
  // Joining again gets the same slot, but a reload does not join by itself.
  saveRoomRecord({ autoJoin: false });
  clearTimeout(disconnectedTimer);
  clearDisplayGone();
  stopPing();
  if (fastlane) { fastlane.closeAll(); fastlane = null; }
  cancelFastlaneReopen();
  if (party) {
    try { party.sendTo(0, { type: MSG.LEAVE }); } catch (_) {}
    party.close();
    party = null;
  }
  var params = new URLSearchParams(location.search);
  params.delete('rejoin');
  params.delete('claim');
  var qs = params.toString();
  history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
  legacyRejoinId = null;
  rejoinToken = null;
  playerColor = null;
  playerColorIndex = null;
  document.body.style.removeProperty('--action-color');
  peerIndex = null;
  takenColorIndices = [];
  // Reset session-scoped pick flags. Without this, a user who picked a
  // color, bailed back to name, and rejoined would skip reclaimPreferredColor
  // (gated on !userPickedColor) and end up stuck on the display-assigned
  // default instead of their persisted favorite.
  userPickedColor = false;
  pendingColorPick = null;
  // The rejoin builds a fresh player record at level 1, which would never match
  // a level left unacked by the bail, so applyOwnIdentity would go on ignoring
  // every snapshot for the rest of the session.
  pendingLevel = null;
  reclaimedPreferredColor = false;
  // If the picker is open when the user bails (e.g. tap "back" before the
  // 350ms backdrop-enable timer fires), the overlay would never get
  // .hidden re-applied — and on the next lobby visit openColorPicker's
  // "already open" guard would short-circuit, leaving the overlay
  // permanently visible with no way to dismiss it.
  if (typeof closeColorPicker === 'function') closeColorPicker();
  closeSettingsOverlay();
  gameCancelled = false;
  // Prefill from the persisted user-typed name (localStorage is the single
  // source of truth) — not `playerName`, which may have been replaced by
  // the display's generated fallback (e.g. "HX-27").
  var storedName = '';
  try { storedName = localStorage.getItem('stacker_player_name') || ''; } catch (e) { /* iframe sandbox */ }
  playerNameIsAuto = !storedName;
  nameInput.value = storedName;
  nameJoinBtn.disabled = false;
  nameJoinBtn.textContent = t('join');
  nameInput.disabled = false;
  reconnectOverlay.classList.add('hidden');
  // No focus: the field is prefilled, and a focus from the leave tap would
  // raise the phone keyboard over a screen the player may only be passing.
  showScreen('name');
}
