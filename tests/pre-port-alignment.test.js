'use strict';

// Display behaviour the C++ port records from the web, pinned on the page's own
// scripts: they run in a VM context over the real engine and room core. Only the
// relay, the DOM, the timers and the renderer are stubs.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { DISPLAY_SCRIPTS, resolveAsset } = require('../scripts/asset-manifest.js');
const { mulberry32 } = require('../server/Randomizer.js');
const { RoomCore } = require('../server/RoomCore.js');

const SCRIPTS = DISPLAY_SCRIPTS.filter((url) => url.startsWith('/engine/')
  || /\/(RoomFlow|protocol|ChromeModel|Display(State|Input|Connection|Liveness|Game))\.js$/.test(url));

const element = () => ({
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  dataset: {}, style: {}, setAttribute() {}, addEventListener() {},
});

function loadDisplay({ search = '', entropy = 1, harness = false } = {}) {
  const published = [];
  const ctx = vm.createContext({
    console, URLSearchParams,
    location: { search, origin: 'http://localhost' },
    document: { getElementById: element, body: element(), documentElement: element() },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: {}, history: { pushState() {}, back() {} },
    crypto: { getRandomValues: (a) => a.fill(entropy) },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    music: null, cursorTimer: 0, displayTestMode: false,
    renderChrome() {}, calculateLayout() {},
    PartyConnection: class {
      constructor() { this.maxReconnectAttempts = 5; }
      connect() {} sendTo() {} resetReconnectCount() {}
      setState(snap) { published.push(JSON.parse(JSON.stringify(snap))); }
    },
  });
  vm.runInContext('window = globalThis; innerWidth = 1280; innerHeight = 720;'
    + ' Math.random = () => { throw new Error("Math.random drawn"); }', ctx);
  const files = SCRIPTS.map(resolveAsset);
  if (harness) files.push(path.join(__dirname, '../public/display/DisplayTestHarness.js'));
  for (const file of files) vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  ctx.connectAndCreateRoom();
  ctx.showScreen = () => {};
  return { ctx, published };
}

// Ann (1, the host) and Bo (2) in a running match.
function startMatch(display) {
  const { ctx } = display;
  for (const [id, name] of [[1, 'Ann'], [2, 'Bo']]) ctx.handleControllerMessage(id, { type: 'hello', name });
  ctx.setRoomState('countdown');
  ctx.setRoomState('playing');
  ctx.runGameLocallyWithSeed(1);
  return display;
}

describe('player names', () => {
  const named = (name) => {
    const room = new RoomCore({ rngSeed: 1 });
    room.hello(1, { name }, 0);
    return room.get(1).playerName;
  };

  test('a character straddling the 16-unit limit is dropped whole', () => {
    assert.equal(named('fifteen units..\u{1F600}'), 'fifteen units..');
    assert.equal(named('fourteen units\u{1F600}!'), 'fourteen units\u{1F600}');
  });

  test('a half character the phone already cut is dropped', () => {
    assert.equal(named('fifteen units..\uD83D'), 'fifteen units..');
  });
});

describe('highscores', () => {
  test('rows merge by ASCII case only', () => {
    const { board } = new RoomCore({}).addHighscores(
      [{ name: '\u00C9mile', lines: 9 }, { name: 'ANN', lines: 5 }],
      [{ playerId: 1, playerName: '\u00E9mile', rank: 1, lines: 12 }, { playerId: 2, playerName: 'ann', rank: 2, lines: 7 }]);
    assert.deepEqual(board, [{ name: '\u00E9mile', lines: 12 }, { name: '\u00C9mile', lines: 9 }, { name: 'ann', lines: 7 }]);
  });
});

describe('soft drop speed', () => {
  const BAD = [0, -3, 0.5, 21, NaN, Infinity, -Infinity, 1e308, '7', '', null, undefined, true, {}, [5]];

  test('a malformed speed keeps the current one and the piece falls', () => {
    const { ctx } = startMatch(loadDisplay());
    const board = ctx.displayGame.boards.get(1);
    for (const speed of BAD) {
      ctx.endSoftDrop(1);
      ctx.handleControllerMessage(1, { type: 'soft_drop', speed });
      assert.equal(board.softDropSpeed, 20, 'default, sent ' + String(speed));
      ctx.handleControllerMessage(1, { type: 'soft_drop', speed: 5 });
      ctx.handleControllerMessage(1, { type: 'soft_drop', speed });
      assert.equal(board.softDropSpeed, 5, 'current, sent ' + String(speed));
    }
    ctx.endSoftDrop(1);
    const top = board.currentPiece.anchorRow;
    for (let i = 0; i < 10; i++) {
      ctx.handleControllerMessage(1, { type: 'soft_drop', speed: 0 });
      ctx.displayGame.update(16);
    }
    assert.ok(board.currentPiece.anchorRow > top);
  });

  test('a good speed lands as an integer from 1 to 20', () => {
    const { ctx } = startMatch(loadDisplay());
    const board = ctx.displayGame.boards.get(1);
    for (const [speed, want] of [[1, 1], [3.9, 3], [20, 20]]) {
      ctx.handleControllerMessage(1, { type: 'soft_drop', speed });
      assert.equal(board.softDropSpeed, want);
    }
  });
});

describe('displayRng', () => {
  // Two auto-names, then the match seed, all off the one stream (Math.random
  // throws in this context).
  function draws(display) {
    const { ctx } = display;
    const seeds = [];
    ctx.runGameLocallyWithSeed = (seed) => seeds.push(seed);
    ctx.onPeerJoined(1);
    ctx.onPeerJoined(2);
    ctx.runGameLocally();
    return [ctx.players.get(1).playerName, ctx.players.get(2).playerName, seeds[0]];
  }

  function expected(seed) {
    const rng = mulberry32(seed);
    const room = new RoomCore({ rng });
    room.peerJoined(1, 0);
    room.peerJoined(2, 0);
    return [room.get(1).playerName, room.get(2).playerName, (rng() * 0xFFFFFFFF) >>> 0];
  }

  test('one stream, seeded by 32 bits of entropy, names the players and seeds the match', () => {
    assert.deepEqual(draws(loadDisplay({ entropy: 0xDEADBEEF })), expected(0xDEADBEEF));
  });

  test('the harness restarts it from ?seed, and effects do not shift it', () => {
    const display = loadDisplay({ search: '?seed=7', harness: true });
    vm.runInContext('Math.random(); Math.random()', display.ctx);
    assert.deepEqual(draws(display), expected(7));
  });
});

describe('a liveness-flagged host who speaks again', () => {
  const flag = (ctx, id) => { ctx.showDisconnectQR(id); ctx.publishAs('now'); };  // the 1 Hz sweep

  test('is the host again for every controller at once', () => {
    const { ctx, published } = startMatch(loadDisplay());
    flag(ctx, 1);
    assert.equal(published.at(-1).hostPeerIndex, 2);
    ctx.handleControllerMessage(1, { type: 'ping', t: 1 });
    assert.equal(ctx.getHostPeerIndex(), 1);
    assert.equal(published.at(-1).hostPeerIndex, 1);
  });

  test('publishes nothing when the host did not move', () => {
    const { ctx, published } = startMatch(loadDisplay());
    flag(ctx, 2);
    const before = published.length;
    ctx.handleControllerMessage(2, { type: 'ping', t: 1 });
    assert.equal(published.length, before);
  });
});

describe('a relay reconnect', () => {
  function blip(ctx) {
    ctx.party.onClose(1, 5, {});
    assert.equal(ctx.chromeInputs().pauseOverlay, false, 'the reconnect overlay has the screen');
    ctx.setLinkState('connecting', 0);  // the Reconnect button
    assert.equal(ctx.chromeInputs().pauseOverlay, false, 'and keeps it while connecting');
    ctx.party.onProtocol('joined', { room: 'TEST', peers: [1, 2] });
  }

  test('puts the overlay of a standing manual pause back up', () => {
    const { ctx } = startMatch(loadDisplay());
    ctx.pauseGame();
    blip(ctx);
    assert.equal(ctx.pauseReason, 'manual');
    assert.equal(ctx.chromeInputs().pauseOverlay, true);
  });

  test('ends a pause of its own without one', () => {
    const { ctx } = startMatch(loadDisplay());
    blip(ctx);
    assert.equal(ctx.paused, false);
    assert.equal(ctx.chromeInputs().pauseOverlay, false);
  });

  test('raises no overlay over the lobby or an auto-pause', () => {
    const lobby = loadDisplay().ctx;
    blip(lobby);
    assert.equal(lobby.chromeInputs().pauseOverlay, false);

    const { ctx } = startMatch(loadDisplay());
    ctx.autoPause();
    blip(ctx);
    assert.equal(ctx.pauseReason, 'auto');
    assert.equal(ctx.chromeInputs().pauseOverlay, false);
  });

  test('keeps the overlay an operator raised over an auto-pause', () => {
    const { ctx } = startMatch(loadDisplay());
    ctx.autoPause();
    ctx.showPauseOverlay();
    blip(ctx);
    assert.equal(ctx.chromeInputs().pauseOverlay, true);
  });

  test('auto-pauses when every participant left during the drop', () => {
    const { ctx } = startMatch(loadDisplay());
    ctx.onPeerJoined(3);  // a late joiner, who sits the round out
    ctx.party.onClose(1, 5, {});
    ctx.party.onProtocol('joined', { room: 'TEST', peers: [3] });
    assert.equal(ctx.pauseReason, 'auto');
  });
});

test('the JSON escape corpus is what JSON.stringify writes today', () => {
  execFileSync(process.execPath, [path.join(__dirname, '../scripts/gen-json-escape-corpus.mjs'), '--check'], { stdio: 'pipe' });
});
