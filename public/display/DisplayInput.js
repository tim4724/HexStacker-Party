'use strict';

// =====================================================================
// Display Input — controller message handling and input validation
// Depends on: DisplayState.js, DisplayUI.js, DisplayConnection.js, DisplayGame.js
// =====================================================================

// Input validation: only accept known game actions (derived from protocol.js INPUT)
var VALID_ACTIONS = new Set(Object.values(INPUT));

function handleControllerMessage(fromId, msg) {
  try {
    if (!msg || !msg.type) return;

    // Any message from a controller proves it's alive
    var wasDisconnected = disconnectedQRs.has(fromId);
    disconnectedQRs.delete(fromId);
    if (wasDisconnected) {
      // Clearing the flag can hand the host role back to the sender.
      var host = getHostPeerIndex();
      roomCore.markReconnected(fromId);
      if (getHostPeerIndex() !== host) publishAs(PUBLISH.NOW);
    }
    roomCore.onSeen(fromId, Date.now());

    switch (msg.type) {
      case MSG.HELLO:
        onHello(fromId, msg);
        break;
      case MSG.INPUT:
        onInput(fromId, msg);
        break;
      case MSG.SOFT_DROP:
        onSoftDrop(fromId, msg.speed);
        break;
      case MSG.SOFT_DROP_END:
        endSoftDrop(fromId);
        break;
      case MSG.START_GAME:
        if (roomCore.isHost(fromId)) startGame();
        break;
      case MSG.PLAY_AGAIN:
        if (roomCore.isHost(fromId)) playAgain();
        break;
      case MSG.RETURN_TO_LOBBY:
        if (roomCore.isHost(fromId)) returnToLobby();
        break;
      case MSG.PAUSE_GAME:
        pauseGame();
        break;
      case MSG.RESUME_GAME:
        resumeGame();
        break;
      case MSG.SET_LEVEL:
        onSetLevel(fromId, msg);
        break;
      case MSG.SET_COLOR:
        onSetColor(fromId, msg);
        break;
      case MSG.SET_NAME:
        onSetName(fromId, msg);
        break;
      case MSG.LEAVE:
        onPeerLeft(fromId);
        break;
      case MSG.SET_DISPLAY_MUTE:
        onSetDisplayMute(fromId, msg);
        break;
      case MSG.PING:
        // PING/PONG measures relay-mediated RTT (WS). Input-path RTT is
        // measured separately via fastlane acks (PartyFastlane onRtt).
        party.sendTo(fromId, { type: MSG.PONG, t: msg.t });
        break;
    }

    // Auto-resume after processing the message, so the reconnecting controller
    // has already been sent a snapshot describing the paused game before the
    // resume publishes over the top of it.
    // The reconnect already dropped flow's disconnect flag (markReconnected
    // above), so allParticipantsDisconnected is now false and the next
    // graceTick clears the late-joiner deadline — no explicit cancel needed.
    // checkAutoResume no-ops unless the freeze really was an auto-pause.
    if (wasDisconnected && playerOrder.indexOf(fromId) >= 0) checkAutoResume();
  } catch (err) {
    console.error('[input] Error handling message from', fromId, ':', err);
  }
}

function onHello(fromId, msg) {
  // Everything a HELLO decides lives in the room core: the name (sanitized, with
  // empty and legacy P1-P8 submissions resolving to room-unique HX names), the
  // preferred colour (honoured right away, so the snapshot below already names
  // the colour the controller will keep, with no round trip through its own
  // reclaimPreferredColor), whether a cross-device rejoin claim is valid, and
  // whether the room is full.
  var res = roomCore.hello(fromId, msg, Date.now());

  // The room half of a claim moved inside; the game half is ours.
  if (res.claimed) applyReconnectClaim(res.oldPeerIndex, fromId);

  if (!res.accepted) {
    if (res.roomFull) party.sendTo(fromId, { type: MSG.ERROR, message: 'Room is full' });
    return;
  }

  // One publish settles everything a HELLO can move: this controller's own
  // identity (name, colour, level), the roster the others render, and the host,
  // since a reconnecting ex-host reclaims the role their pinned slot held
  // through the disconnect (or, in AirConsole mode, whatever getMasterPeerIndex
  // now dictates), so the temp host's Return-to-lobby button switches off in the
  // same update. A brand-new joiner needs it too: it is how they learn who they
  // are and which screen to show.
  publishAs(res.publish);
  if (res.claimed) checkAutoResume();
}

function onInput(fromId, msg) {
  if (roomState !== ROOM_STATE.PLAYING || paused) return;
  if (!displayGame) return;
  if (!VALID_ACTIONS.has(msg.action)) return;

  // A drag fast enough to cross several ratchet steps inside one pointermove
  // arrives as ONE message carrying the step count (TouchInput._onPointerMove),
  // because AirConsole caps a controller at 25 messages/sec and the steps can't
  // each get their own. Absent, malformed or hostile n means one step; the clamp
  // keeps an off-wire number out of the loop bound.
  var n = Math.min(Math.max(Math.trunc(msg.n) || 1, 1), GameConstants.INPUT_MAX_REPEAT);
  // The engine owns hard-drop rate-limiting and soft-drop supersede.
  for (var i = 0; i < n; i++) displayGame.processInput(fromId, msg.action);
}

function onSoftDrop(fromId, speed) {
  if (roomState !== ROOM_STATE.PLAYING || paused) return;
  if (!displayGame) return;

  // The engine arms its own auto-end fallback in case the explicit
  // SOFT_DROP_END is lost (PlayerBoard.softDropDeadlineMs). It divides gravity by
  // the speed, so a malformed one (a 0 stalls the piece) keeps the current speed.
  var s = typeof speed === 'number' ? Math.trunc(speed) : 0;
  displayGame.handleSoftDropStart(fromId, s >= 1 && s <= GameConstants.SOFT_DROP_MULTIPLIER ? s : null);
}

// End a player's soft drop now: stop the accelerated fall. Driven by the
// explicit SOFT_DROP_END message (immediate on touch-up) or disconnect
// cleanup. The engine's own deadline still covers a lost SOFT_DROP_END.
function endSoftDrop(fromId) {
  if (displayGame) displayGame.handleSoftDropEnd(fromId);
}

function onSetDisplayMute(fromId, msg) {
  // Host-only: non-host controllers can't mute the shared display.
  var hostId = getHostPeerIndex();
  if (fromId !== hostId) {
    console.warn('[input] non-host SET_DISPLAY_MUTE rejected from', fromId);
    return;
  }
  if (typeof setDisplayMuted === 'function') {
    setDisplayMuted(msg.muted === true);
  }
}

function onSetLevel(fromId, msg) {
  // Held-finger control: the room core's 'soon' hint routes this through the 500ms
  // throttle, so a burst of +/- taps collapses to at most ~2 publishes per
  // second and the trailing one always carries the final level. Outside the
  // lobby the stepper is unreachable and the hint is 'none'.
  var res = roomCore.setLevel(fromId, msg.level);
  if (!res.changed) return;
  refreshChrome();
  publishAs(res.publish);
}

// Re-claim a palette slot. The room core silently rejects collisions so concurrent
// picks don't spam the sender with errors; the next snapshot carries the truth.
function onSetColor(fromId, msg) {
  var res = roomCore.setColor(fromId, msg.colorIndex);
  if (!res.changed) return;
  // Colour changes can be throttled on the network. Update the UI now.
  refreshChrome();
  publishAs(res.publish);
}

// Live rename from an already-registered controller (e.g. an AirConsole profile
// edit). Unlike SET_COLOR this is allowed in every state, including mid-game,
// because it only relabels the player and never touches game state.
function onSetName(fromId, msg) {
  var res = roomCore.setName(fromId, msg.name);
  if (!res.changed) return;
  refreshChrome();
  publishAs(res.publish);
}

function cleanupPlayerInput(clientId) {
  endSoftDrop(clientId);
}
