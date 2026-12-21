'use strict';

// =====================================================================
// AirConsole Display Bootstrap
// Loaded AFTER all normal display scripts but BEFORE display.js init runs.
// AirConsole takes the relay's place: what its SDK says reaches the core as
// relay frames, and the core's frames go out through the SDK.
// =====================================================================

// DisplayState.js already read muted from real localStorage before this
// bootstrap ran: AC starts unmuted regardless. The core ignores a stored mute
// on AirConsole too.
coreDoc.muted = false;

var airconsole = new AirConsole({
  orientation: AirConsole.ORIENTATION_LANDSCAPE,
  silence_inactive_players: false
});

// Use the same external link handler as the controller inside AirConsole.
document.querySelectorAll('#lobby-footer a').forEach(function (link) {
  link.onclick = function (event) {
    event.preventDefault();
    airconsole.openExternalUrl(link.href);
  };
});

// The display reads/writes no allowlisted keys (nothing is stored here), so the
// shim installs with an empty allowlist purely to no-op incidental
// localStorage calls inside the AC iframe storage partition.
AirConsoleStorage.install(airconsole, { allowlist: [] });

// Apply the AC-profile locale as soon as the SDK knows it. Part of the
// adapter's onReady hook so the kit stays i18n-agnostic.
function applyAcLocale() {
  if (typeof airconsole.getLanguage !== 'function') return;
  var acLang = airconsole.getLanguage();
  var acCode = acLang && acLang.toLowerCase().split('-')[0];
  if (!acCode || !LOCALES[acCode]) return;
  setLocale(acLang);
  translatePage();
  // What the chrome wrote itself: the cards are built once, the rest follows
  // from showing the lobby again.
  playerListEl.textContent = '';
  showScreen(SCREEN.LOBBY);
  DisplayCore.event(HEX_EV.RETEXT);
}

// The locale first, so the lobby's records line renders in it, then the
// boards for that line.
function onAcReady() {
  applyAcLocale();
  requestBoards(hsVersions());
}

// --- The relay's place ---

// The core's frames, which are only ever for one controller or for the
// retained snapshot. There is no socket, so it never asks for one.
const DisplaySocket = {
  send(text) {
    const frame = JSON.parse(text);
    if (frame.type === 'set_state') adapter.setState(frame.data);
    else adapter.sendTo(frame.to, frame.data);
  }
};

const adapter = new AirConsoleAdapter(airconsole, { role: 'display', onReady: onAcReady });
adapter.onProtocol = function(type, msg) { hear(Object.assign({ type: type }, msg)); };
adapter.onMessage = function(from, data) { hear({ type: 'message', from: from, data: data }); };

// The SDK says everything once, onReady included, and does not wait for the core
// to boot: what comes before that is kept here, in order.
let unheard = [];

function hear(frame) {
  if (unheard) unheard.push(frame);
  else tell(frame);
}

// The master can change with everyone who comes or goes. `master_changed` itself
// (a premium upgrade) is no frame the core knows, and it ignores it.
let master = null;

function tell(frame) {
  if (frame.type !== 'message' && adapter.getMasterPeerIndex() !== master) {
    master = adapter.getMasterPeerIndex();
    DisplayCore.event(HEX_EV.MASTER, master === null ? -1 : master);
  }
  DisplayCore.relay(JSON.stringify(frame));
}

const bootCore = DisplayCore.boot;
DisplayCore.boot = async function(urls, fixture) {
  await bootCore(urls, fixture);
  sendHold();
  const frames = unheard;
  unheard = null;
  frames.forEach(tell);
};

adapter.connect();

// The SDK can interrupt the lobby or results too. Remember both signals
// across rounds so a quick Start or Play Again cannot run behind an ad.
// The core freezes the round, and neither Continue nor a returning player gets
// past a hold. A manual pause remains the player's to lift once it is over.
var _acPaused = false;
var _adPaused = false;

function sendHold() {
  DisplayCore.event(HEX_EV.HOLD, _acPaused || _adPaused ? 1 : 0);
}

airconsole.onPause = function() { _acPaused = true; sendHold(); };
airconsole.onResume = function() { _acPaused = false; sendHold(); };
airconsole.onAdShow = function() { _adPaused = true; sendHold(); };
airconsole.onAdComplete = function() { _adPaused = false; sendHold(); };

// As the results open: request the ad break, once and before the next countdown,
// and lay out the global board, empty, in the same task (before they paint), so it
// fills in later without anything moving. After the standings render, which times
// its entrance.
const renderCoreChrome = renderChrome;
renderChrome = function(doc, prev) {
  renderCoreChrome(doc, prev);
  const was = prev && prev.screen;
  if (doc.screen === was) return;
  if (doc.screen === SCREEN.RESULTS) {
    try { airconsole.showAd(); } catch (e) {}
    reserveGlobalBoard();
    storeHighScores(doc.results.rows);
  } else if (was === SCREEN.RESULTS) {
    stopGlobalBoards();
  }
};

// =====================================================================
// Global highscores (AirConsole High Score API)
// Every round offers each player's lines to two boards: all-time and the
// current UTC month. AirConsole has no time ranges, so the month rides in
// level_version. The results screen then shows each board's global top 10
// beside the standings, rotating between the two. Entries are public and
// carry the AirConsole nickname, so they are personal data: the privacy
// policy covers them (paperballoon.games/privacy, AirConsole section).
// =====================================================================

var HS_LEVEL = 'HexStacker Party';  // shown in AirConsole's share image
var HS_SCHEMA = 'v1-';              // scoring schema: bump it to fork both boards

// The SDK posts every store and request to the platform as a keyed `set`, and
// its callbacks don't say which call they answer, so the calls run one at a
// time. Stores queue first, so the requests read this round's scores.
var _hsQueue = [];
var _hsOp = null;      // the call awaiting its callback
var _hsPlayers = {};   // uid -> playerId, so this round's players stand out
var _hsBoards = {};    // board -> top 10, absent while the board is empty
var _hsMine = {};      // board -> playerId -> { lines, rank, best }, for the phones
var _hsNewBest = {};   // 'board|uid' -> true when this round set a new best

function hsRun(op) {
  _hsQueue.push(op);
  hsNext();
}

function hsNext() {
  if (_hsOp || !_hsQueue.length) return;
  var op = _hsOp = _hsQueue.shift();
  if (op.store) {
    airconsole.storeHighScore(HS_LEVEL, op.version, op.lines, op.uid, undefined, op.lines + ' lines');
  } else {
    // The top 10, plus this round's players wherever they rank (for their phones).
    var uids = Object.keys(_hsPlayers);
    airconsole.requestHighScores(HS_LEVEL, op.version, uids, ['world'], 10 + uids.length, 10);
  }
}

function hsVersions() {
  var d = new Date();
  var m = d.getUTCMonth() + 1;
  return { all: HS_SCHEMA + 'all', month: HS_SCHEMA + d.getUTCFullYear() + '-' + (m < 10 ? '0' : '') + m };
}

// Both boards' top 10: for the lobby line on ready, and for the results after
// each round's stores.
function requestBoards(versions) {
  hsRun({ board: 'all', version: versions.all });
  hsRun({ board: 'month', version: versions.month });
}

// rows: the standings of the core's document.
function storeHighScores(rows) {
  var versions = hsVersions();
  // The SDK callback has no request id. Let an outstanding operation
  // finish before issuing another, and keep queued writes from older rounds.
  if (_hsOp) _hsOp.obsolete = true;
  _hsQueue = _hsQueue.filter(function(op) { return op.store; });
  for (const op of _hsQueue) op.obsolete = true;
  _hsPlayers = {};
  _hsBoards = {};
  _hsMine = {};
  _hsNewBest = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r.joining) continue;  // sat this round out
    var uid = airconsole.getUID(r.id);
    if (!uid) continue;       // gone, no account to file it under
    _hsPlayers[uid] = r.id;
    if (!(r.lines > 0)) continue;  // a 0 would only add an empty entry
    // Month first: onHighScoreStored may drop the all-time store.
    hsRun({ store: true, board: 'month', version: versions.month, uid: uid, lines: r.lines });
    hsRun({ store: true, board: 'all', version: versions.all, uid: uid, lines: r.lines });
  }
  requestBoards(versions);
}

// Called with the stored entry when it is the player's new best, else null.
// Every score goes to both boards, so one that isn't the player's best this
// month can't be their all-time best either: that store is dropped.
airconsole.onHighScoreStored = function(highScore) {
  if (!_hsOp || !_hsOp.store) return;
  var op = _hsOp;
  _hsOp = null;
  if (op.obsolete) return hsNext();
  if (highScore) {
    _hsNewBest[op.board + '|' + op.uid] = true;
  } else if (op.board === 'month') {
    _hsQueue = _hsQueue.filter(function(q) { return !(q.board === 'all' && q.uid === op.uid); });
  }
  hsNext();
};

airconsole.onHighScores = function(list) {
  if (!_hsOp || _hsOp.store) return;
  var op = _hsOp;
  var board = op.board;
  _hsOp = null;
  hsNext();  // first, so an odd entry can't stop the queue
  if (op.obsolete) return;
  hsIngest(board, list || []);
  // The month is requested last. A month holding exactly the all-time entries
  // (the game's first month) would only repeat it, so only all-time shows.
  if (board === 'month') {
    if (hsSameBoard(_hsBoards.all, _hsBoards.month)) delete _hsBoards.month;
    showLobbyRecords(_hsBoards);  // once both have answered: built in one go
    if (coreDoc.screen === SCREEN.RESULTS) sendMyHighScores();
  }
  if (coreDoc.screen === SCREEN.RESULTS) showGlobalBoards(_hsBoards);
};

// Each of this round's players gets their own entries on their phone. The
// month is left out where it only repeats all-time (same lines and rank).
function sendMyHighScores() {
  for (var uid in _hsPlayers) {
    var playerId = _hsPlayers[uid];
    var all = _hsMine.all && _hsMine.all[playerId];
    var month = _hsMine.month && _hsMine.month[playerId];
    if (all && month && all.lines === month.lines && all.rank === month.rank) month = undefined;
    if (all || month) adapter.sendTo(playerId, { type: MSG.HIGHSCORE, all: all, month: month });
  }
}

function hsSameBoard(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i].name !== b[i].name || a[i].lines !== b[i].lines) return false;
  }
  return true;
}

// Documented as '|'-joined strings, sent as arrays by the live SDK. Our
// scores are single-player, so the first entry is the one.
function hsFirst(v) {
  return Array.isArray(v) ? v[0] : String(v || '').split('|')[0];
}

// The list holds the top 10 and this round's players (a player in the top 10
// may come twice): the board keeps the top 10, the phones their own entries.
function hsIngest(board, list) {
  var seen = {};
  var entries = [];
  var mine = {};
  for (var i = 0; i < list.length; i++) {
    var uid = hsFirst(list[i].uids);
    if (seen[uid]) continue;
    seen[uid] = true;
    var e = {
      rank: list[i].ranks.world,
      name: hsFirst(list[i].nicknames),
      lines: list[i].score,
      playerId: _hsPlayers[uid],
      best: !!_hsNewBest[board + '|' + uid]
    };
    entries.push(e);
    if (e.playerId !== undefined) mine[e.playerId] = { lines: e.lines, rank: e.rank, best: e.best };
  }
  entries.sort(function(a, b) { return a.rank - b.rank; });
  _hsMine[board] = mine;
  // An empty board drops the old one: a new month starts empty.
  if (entries.length) _hsBoards[board] = entries.slice(0, 10);
  else delete _hsBoards[board];
}

// AirConsole players join via the AC app, not by scanning — suppress the QR so
// callers see qrMatrix=null (renderQR already null-guards on its own).
buildQRMatrix = function() { return null; };

// Init music with the round's first cue: AirConsole's iframe has allow="autoplay",
// so we don't need a user gesture. In standalone mode, initMusic() is called on
// button click.
const playCoreCue = playCue;
playCue = function(cue) {
  initMusic();
  playCoreCue(cue);
};

// No welcome screen: straight to the lobby, which the first render switches to.
welcomeUp = false;

injectVersionLabel('lobby-version-label');

function appVersion() {
  var meta = document.querySelector('meta[name="app-version"]');
  return meta ? meta.getAttribute('content') : '';
}

function injectVersionLabel(elementId) {
  var el = document.getElementById(elementId);
  if (el) el.textContent = appVersion();
}

// Don't touch session history in the AC iframe. The standalone web build
// pushes {screen:'game'} on countdown and pops it with history.back() on
// returnToLobby so the browser back button moves between lobby/game/results;
// inside AirConsole the platform watches the screen iframe's history and
// interprets history.back() as "game ended, reset the master controller",
// which tears down the master controller's iframe (observed in the
// simulator: the new-host late-joiner lands on about:blank on NEW GAME).
// Neutralize pushState so nothing ever lands on the stack, back so
// showDocument's cleanup is a no-op, replaceState for good measure.
// Compare controller-airconsole.js which no-ops only pushState — the
// controller never calls history.back() from our code, so the simulator
// kill doesn't reach it.
history.pushState = function() {};
history.replaceState = function() {};
history.back = function() {};
