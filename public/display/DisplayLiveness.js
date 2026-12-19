'use strict';

// =====================================================================
// Display Liveness — heartbeat monitoring for display and controllers
// Depends on: DisplayState.js (globals), DisplayConnection.js (showDisconnectQR),
//             DisplayGame.js (pauseGame, checkAllPlayersDisconnected,
//             returnToLobby)
// =====================================================================

// The display's own link check. Echoes a heartbeat off the relay and returns true
// once that echo has been silent long enough to call our socket dead, having
// already raised the reconnect UI and forced a reconnect. The caller stops its
// tick there: through a dead socket of ours, every controller looks silent.
//
// Deliberately NOT run in AirConsole, where there is no socket of ours to go
// silently dead. The platform owns the iframe's lifecycle and the adapter never
// fires onClose, so there is nothing here to detect and no reconnect to drive.
// Controller liveness is gated the same way (the enabledProvider closure in
// DisplayState.js), which is what leaves the SDK's onDisconnect as the single
// authority for anything vanishing in AC mode.
function selfLinkDead(now) {
  // Send heartbeat echo to self via relay. Stamp the send time so the
  // echo handler in DisplayConnection.js can compute relay RTT.
  lastHeartbeatSent = now;
  party.sendTo(0, { type: '_heartbeat' });

  // Check if our own connection is dead (no echo back within timeout).
  // Uses SELF_HEARTBEAT_DEAD_MS, not LIVENESS_TIMEOUT_MS: with fastlane the
  // WS carries only ~1 Hz traffic, so the self-loop is the lone canary and
  // needs a wider margin than the per-controller liveness check.
  var displayDead = heartbeatSent && (now - lastHeartbeatEcho > GameConstants.SELF_HEARTBEAT_DEAD_MS);
  heartbeatSent = true;
  if (!displayDead) return false;

  if (roomState === ROOM_STATE.PLAYING || roomState === ROOM_STATE.COUNTDOWN) {
    // Our own socket is silently dead, the same category as onClose.
    connectionPause();
    // Cross-fade with the reconnect overlay appearing above (see onClose).
    pauseOverlayUp = false;
  }
  // Show the overlay once, on first dead detection: RECONNECTING with no
  // attempt count yet. Later ticks leave alone the attempt text onClose sets,
  // and the DISCONNECTED state after attempts are exhausted.
  var exhausted = party.reconnectAttempt >= party.maxReconnectAttempts;
  if (!exhausted && linkState.state === 'ok') setLinkState('reconnecting', 0);
  refreshChrome();
  if (exhausted) return true;
  // Force reconnect. Subsequent ticks skip because party.connected is false
  // while the new WS is connecting.
  if (party.connected) {
    party.reconnectNow();
  }
  return true;
}

function startLivenessCheck() {
  stopLivenessCheck();
  lastHeartbeatEcho = Date.now();
  heartbeatSent = false;
  livenessInterval = setInterval(function() {
    var now = Date.now();

    if (!window.airconsole && selfLinkDead(now)) return;

    // Our link dropped and the rejoin hasn't landed: the relay routes nothing to
    // us, so every controller looks silent through no fault of its own.
    // selfLinkDead is NOT sufficient cover, because it needs
    // SELF_HEARTBEAT_DEAD_MS (6s) of self-echo silence while a controller expires
    // after LIVENESS_TIMEOUT_MS (3s), leaving a window that flagged the whole
    // roster, raised rejoin QRs, and (via checkAllPlayersDisconnected, with a
    // late joiner waiting) could grace-return a live match to the lobby.
    // Restored by 'created'/'joined' (see joinedRoom). selfLinkDead still runs
    // above, so the display's own reconnect detection is unaffected.
    if (!joinedRoom) return;

    // Check individual controller liveness. roomCore.expiredPeers already applies
    // the state!==LOBBY + not-already-disconnected gates and the AirConsole
    // no-op (its enabledProvider closure), so the SDK's onDisconnect
    // (→ peer_left → onPeerLeft) becomes the only disconnect trigger there.
    var newDisconnect = false;
    var expired = roomCore.expiredPeers(now);
    for (const id of expired) {
      showDisconnectQR(id);
      newDisconnect = true;
    }
    if (newDisconnect) {
      checkAllPlayersDisconnected();
      // A silent heartbeat timeout can take out the host — republish so the
      // handoff reaches the remaining controllers' isHost flags.
      publishAs('now');
    }
    // Poll the flow-owned late-joiner grace deadline (armed by
    // checkAllPlayersDisconnected on the event path). Replaces the old
    // setTimeout: fires within one tick of the 5s window elapsing, and
    // graceTick re-checks all-disconnected so a reconnect can't strand us. A
    // no-op if the event path already fired between ticks (deadline cleared).
    if (roomCore.graceTick(now)) returnToLobby();
  }, 1000);
}

function stopLivenessCheck() {
  if (livenessInterval) {
    clearInterval(livenessInterval);
    livenessInterval = null;
  }
}
