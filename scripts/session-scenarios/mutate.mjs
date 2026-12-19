// Proves the session corpus can fail. Each mutation is one small edit to a temp
// copy of the display; recording that copy (gen-session-corpus.mjs --check
// --root) has to go red for every one. Prints the scenarios that catch it.
//
// Not listed, because no transcript can tell them apart from the original: the
// order of `lastResults` and the RESULTS transition in endMatch (both inside the
// frame's batch), of the PLAYING transition and runGameLocally (the participants
// are in join order already), `displayClientId = null` in resetToWelcome (a
// create mints one anyway) and the lastRoomCode guard of armCreateTimeout (only
// a create arms it).
//
// Usage: node scripts/session-scenarios/mutate.mjs [<text in a mutation>...]
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const generator = join(repo, 'scripts', 'gen-session-corpus.mjs');

// [file, text that occurs exactly once, replacement]
const MUTATIONS = [
  // timers
  ['server/constants.js', 'const COUNTDOWN_STEP_MS = 1000;', 'const COUNTDOWN_STEP_MS = 1016;'],
  ['server/constants.js', 'const COUNTDOWN_GO_HOLD_MS = 500;', 'const COUNTDOWN_GO_HOLD_MS = 516;'],
  ['server/constants.js', 'const LIVENESS_TIMEOUT_MS = 3000;', 'const LIVENESS_TIMEOUT_MS = 4000;'],
  ['server/constants.js', 'const LATE_JOINER_GRACE_MS = 5000;', 'const LATE_JOINER_GRACE_MS = 5010;'],
  ['server/constants.js', 'const SELF_HEARTBEAT_DEAD_MS = 6000;', 'const SELF_HEARTBEAT_DEAD_MS = 7000;'],
  ['server/constants.js', 'const MAX_FRAME_DELTA_MS = 50;', 'const MAX_FRAME_DELTA_MS = 60;'],
  ['server/RoomCore.js', 'var SNAPSHOT_THROTTLE_MS = 500;', 'var SNAPSHOT_THROTTLE_MS = 484;'],
  ['public/display/DisplayConnection.js', 'var CREATE_TIMEOUT_MS = 8000;', 'var CREATE_TIMEOUT_MS = 8016;'],
  ['public/display/DisplayLiveness.js', '  }, 1000);', '  }, 1016);'],
  ['public/display/DisplayConnection.js', '        refreshChrome();\n      }, 1000);', '        refreshChrome();\n      }, 1016);'],
  ['partyplug/PartyConnection.js', 'Math.pow(1.5, this.reconnectAttempt - 1), 5000)', 'Math.pow(1.5, this.reconnectAttempt - 1), 4000)'],
  ['partyplug/PartyConnection.js', 'Math.pow(1.5, this.reconnectAttempt - 1)', 'Math.pow(1.5, this.reconnectAttempt)'],
  ['partyplug/PartyFastlane.js', 'var WATCHDOG_MS = 3000;', 'var WATCHDOG_MS = 3016;'],

  // publishing: hints, folding, throttle
  ['server/RoomCore.js', 'publish: inLobby ? \'soon\' : \'none\'', 'publish: inLobby ? \'now\' : \'none\''],
  ['server/RoomCore.js', 'return { changed: true, colorIndex: idx, publish: \'soon\' };', 'return { changed: true, colorIndex: idx, publish: \'now\' };'],
  ['server/RoomCore.js', 'publish: wasVisible === (next === PAUSE_MANUAL) ? \'none\' : \'now\'', 'publish: \'now\''],
  ['public/display/DisplayConnection.js', '  _batchHint = floor;', '  _batchHint = PUBLISH.NONE;'],
  ['public/display/DisplayConnection.js', '  if (_batchHint !== null) {', '  if (false) {'],
  ['public/display/DisplayConnection.js', '  _lastPublishAt = Date.now();', ''],
  ['public/display/DisplayConnection.js', '  if (_publishTimer) { clearTimeout(_publishTimer); _publishTimer = null; }', ''],
  ['public/display/DisplayInput.js', '      if (getHostPeerIndex() !== host) publishAs(PUBLISH.NOW);', ''],
  ['public/display/DisplayLiveness.js', "      publishAs('now');", ''],

  // ordering
  ['public/display/DisplayGame.js', '  if (c.results) roomCore.enrichResults(c.results);', ''],
  ['public/display/DisplayGame.js', "    if (music && !music.playing) music.start();", ''],
  ['public/display/DisplayGame.js', '  roomCore.clearDisconnected(Date.now());\n  // The prune', '  roomCore.clearDisconnected();\n  // The prune'],
  ['public/display/display.js', "    try { party.closeRoom(); } catch (_) {}", ''],
  ['public/display/DisplayConnection.js', 'displayClientId = genDisplayClientId();', 'displayClientId = window.__id = window.__id || genDisplayClientId();'],
  ['public/display/display.js', '  chromeEpoch++;', ''],
  ['partyplug/PartyFastlane.js', 'for (var i = h.length - 1; i >= 0; i--) {', 'for (var i = 0; i < h.length; i++) {'],
  ['partyplug/PartyFastlane.js', '      if (es > peer.lastAppliedEs) {', '      if (es >= peer.lastAppliedEs) {'],

  // guards
  ['public/display/DisplayLiveness.js', '    if (!joinedRoom) return;', ''],
  ['public/display/DisplayConnection.js', '    joinedRoom = false;', ''],
  ['public/display/DisplayConnection.js', '    checkAllPlayersDisconnected();\n  });', '  });'],
  ['public/display/DisplayState.js', 'pauseOverlayUp && joinedRoom && linkState', 'pauseOverlayUp && linkState'],
  ['public/display/DisplayState.js', "pauseOverlayUp && joinedRoom && linkState.state !== 'reconnecting'", 'pauseOverlayUp'],
  ['public/display/DisplayGame.js', '    checkAllPlayersDisconnected();\n  });', '  });'],
  ['public/display/DisplayGame.js', '  if (roomState === ROOM_STATE.COUNTDOWN) clearCountdownTimers();', ''],
  ['public/display/DisplayGame.js', '    startCountdown(countdown.callback, countdown.remaining);', '    startCountdown(countdown.callback);'],
  ['public/display/DisplayGame.js', '  if (roomCore.graceTick(Date.now())) {', '  roomCore.graceTick(Date.now());\n  if (false) {'],
  ['public/display/DisplayInput.js', '        if (roomCore.isHost(fromId)) startGame();', '        startGame();'],
  ['public/display/DisplayInput.js', '        if (roomCore.isHost(fromId)) playAgain();', '        playAgain();'],
  ['public/display/DisplayInput.js', '        if (roomCore.isHost(fromId)) returnToLobby();', '        returnToLobby();'],
  ['public/display/DisplayInput.js', '  if (fromId !== hostId) {', '  if (false) {'],
  ['public/display/DisplayInput.js', '    setDisplayMuted(msg.muted === true);', '    setDisplayMuted(msg.muted);'],
  ['public/display/DisplayInput.js', '  if (roomState !== ROOM_STATE.PLAYING || paused) return;\n  if (!displayGame) return;\n  if (!VALID', '  if (roomState !== ROOM_STATE.PLAYING) return;\n  if (!displayGame) return;\n  if (!VALID'],
  ['public/display/DisplayInput.js', '  if (roomState !== ROOM_STATE.PLAYING || paused) return;\n  if (!displayGame) return;\n\n', '  if (!displayGame) return;\n\n'],
  ['public/display/DisplayInput.js', 'Math.min(Math.max(Math.trunc(msg.n) || 1, 1), GameConstants.INPUT_MAX_REPEAT)', 'Math.max(Math.trunc(msg.n) || 1, 1)'],
  ['public/display/DisplayInput.js', 'Math.trunc(msg.n) || 1', '1'],
  ['public/display/DisplayInput.js', 's >= 1 && s <= GameConstants.SOFT_DROP_MULTIPLIER ? s : null', 's >= 1 ? s : null'],
  ['public/display/DisplayInput.js', "typeof speed === 'number' ? Math.trunc(speed) : 0", 'Math.trunc(speed)'],
  ['public/display/DisplayInput.js', '  if (displayGame) displayGame.handleSoftDropEnd(fromId);', ''],
  ['public/display/DisplayInput.js', '  if (res.claimed) checkAutoResume();', ''],
  ['public/display/DisplayInput.js', '    if (wasDisconnected && playerOrder.indexOf(fromId) >= 0) checkAutoResume();', '    if (wasDisconnected) autoResume();'],
  ['public/display/DisplayConnection.js', '  cleanupPlayerInput(oldId);\n', ''],
  ['public/display/DisplayConnection.js', '  if (cd && cd.has(oldId)) { cd.set(newId, cd.get(oldId)); cd.delete(oldId); }', ''],
  ['public/display/DisplayConnection.js', '    party.resetReconnectCount();\n    setLinkState', '    setLinkState'],
  ['public/display/DisplayConnection.js', '  if (party) party.resetReconnectCount();', ''],
  ['public/display/DisplayConnection.js', 'attempt > maxAttempts', 'attempt >= maxAttempts'],
  ['public/display/DisplayConnection.js', "msg.message === 'Room not found' || msg.message === 'Room is full'", "msg.message === 'Room not found'"],
  ['public/display/DisplayConnection.js', "  if (party && lastInstance) {", '  if (false) {'],
  ['public/display/DisplayAudio.js', '  if (muted) return;', ''],
  ['public/display/display-airconsole.js', '(_adPaused || _acPaused)) autoPause();', 'false) autoPause();'],
  ['public/display/display-airconsole.js', '  if (!_adPaused && !_acPaused) _origResumeGame();', '  _origResumeGame();'],
  ['public/display/display-airconsole.js', '  if (!_adPaused && !_acPaused) _origCheckAutoResume();', '  _origCheckAutoResume();'],
  ['partyplug/RoomFlow.js', '      if (this.masterProvider) {', '      if (false) {'],
  ['partyplug/RoomFlow.js', '      if (nowMs >= this._graceDeadline)', '      if (nowMs > this._graceDeadline)'],
  ['public/display/DisplayLiveness.js', '  if (exhausted) return true;', ''],
  ['public/display/DisplayLiveness.js', ' || roomState === ROOM_STATE.COUNTDOWN', ''],
  ['public/display/display.js', '  stopLivenessCheck();', ''],
  ['partyplug/PartyFastlane.js', '      self._resetIdleTimer(peer, peerIdx);\n      self._resetWatchdog(peer, peerIdx);', '      self._resetIdleTimer(peer, peerIdx);'],
  ['public/display/DisplayConnection.js', '  cleanupPlayerInput(peerIndex);', ''],
  ['public/display/DisplayGame.js', 'return !window.airconsole && ', 'return '],
  ['public/display/DisplayConnection.js', '    connectionResume();\n', ''],
  ['public/display/DisplayGame.js', '      if (c.alive === false) publishAs(roomCore.setAlive(c.playerId, false).publish);', ''],
  ['partyplug/PartyConnection.js', '    if (this.reconnectAttempt <= this.maxReconnectAttempts) {', '    if (this.reconnectAttempt < this.maxReconnectAttempts) {'],
  ['public/display/DisplayConnection.js', '    preCreatedRoom = null;\n    clearTimeout(createTimeout);\n', '    preCreatedRoom = null;\n'],
  ['public/display/display.js', '  clearTimeout(disconnectedTimer);\n  preCreatedRoom = null;', '  preCreatedRoom = null;'],
  ['public/display/DisplayConnection.js', '  if (fastlane) fastlane.close(peerIndex);\n  if (!players.has(peerIndex)) return;', '  if (!players.has(peerIndex)) return;\n  if (fastlane) fastlane.close(peerIndex);'],
  ['public/display/ChromeModel.js', 'solo: rows.length === 1', 'solo: rows.filter(function (r) { return !r.joining; }).length === 1'],
];

const wanted = process.argv.slice(2);
const chosen = MUTATIONS.filter((m) => !wanted.length || wanted.some((text) => m.join('\n').includes(text)));
const base = mkdtempSync(join(tmpdir(), 'hex-session-'));
const survivors = [];

async function tryOne([file, from, to], index) {
  const root = join(base, String(index));
  for (const part of ['server', 'public', 'partyplug', 'scripts', 'package.json']) cpSync(join(repo, part), join(root, part), { recursive: true });
  const source = readFileSync(join(root, file), 'utf8');
  if (source.split(from).length !== 2) throw new Error(file + ': not exactly one ' + JSON.stringify(from));
  writeFileSync(join(root, file), source.replace(from, () => to));
  const args = [generator, '--check', '--root', root];
  const { code, text } = await new Promise((done) => {
    execFile(process.execPath, args, (error, stdout, stderr) => done({ code: error ? error.code : 0, text: stderr }));
  });
  rmSync(root, { recursive: true });
  // A scenario that breaks or never gets where it wants to counts like one that differs.
  const caught = [...new Set([...text.matchAll(/^([a-z0-9-]+): /gm)].map((m) => m[1]))].filter((name) => name !== 'coverage');
  const label = file.split('/').pop() + ': ' + from.trim().split('\n')[0].slice(0, 90);
  if (!code || !caught.length) survivors.push(label);
  console.log((code && caught.length ? 'caught   ' : 'SURVIVED ') + label + '\n           ' + (caught.length > 8 ? caught.slice(0, 8).join(', ') + ' and ' + (caught.length - 8) + ' more' : caught.join(', ')));
}

try {
  const queue = chosen.map((mutation, index) => [mutation, index]);
  await Promise.all(Array.from({ length: 2 }, async () => {
    for (let next; (next = queue.shift());) await tryOne(...next);
  }));
} finally {
  rmSync(base, { recursive: true, force: true });
}
console.log(chosen.length + ' mutations, ' + survivors.length + ' survived');
if (survivors.length) process.exit(1);
