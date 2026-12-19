// Records tests/fixtures/fixtures-corpus.jsonl: the room, the match and the
// chrome document behind every gallery screen, as the real web display builds
// them from server/GalleryFixtures.js and public/display/DisplayTestHarness.js.
// The oracle of the native gallery fixtures.
//
// Usage:
//   node scripts/gen-fixtures-corpus.mjs            rewrite the fixture
//   node scripts/gen-fixtures-corpus.mjs --check    re-record, require the same bytes
//   --root <dir>                                    record the display of another checkout
//
// The first line is {ambient}: the frozen falling pieces behind the TVs' lobby and
// results, in a 1920x1080 space. Every other line is one screen. `fixture` is the
// input and names it, and is the JSON that hex_fixture() takes:
//
//   scenario     'playing', 'lobby', 'results', ...: the harness's own names
//   players      1..8 (the lobby also 0). A variant has its own count
//   variant      a named set of boards. Without it every board is at `level`
//   level        default 1. Above 1 it also is the level of every lobby badge
//   names        'long', or the list of names to use. Default: the short ones
//   host         the colour slot of the host. One that is not seated takes the last
//                seat. Default: the room elects
//   highscores   true: this display's board has scores
//   stacked      true: the attack of 'garbage-attack' gets a second one on top
//   t            ms since the screen's replay was started, in a match since its first
//                frame. Default: the still it shows before. A match runs in frames of
//                16 ms, and every t is a multiple of that
//
// The rest is expected:
//   rows         the keys in scripts/gallery/scenarios.json that show this screen, if any
//   chrome       chromeModel() (public/display/ChromeModel.js)
//   room         RoomCore.snapshot()
//   disconnected the lost seats, each with the text of its rejoin QR
//   state        the engine (scripts/lib/engine-state.mjs), null without a match. Only
//                the first line with a state has it in full, later ones have its hash
//   events       what the scene animates, `at` on the clock of t. 'winner' is the burst
//   globalBoards AirConsole's boards, which the page fills in beside the document
//
// Ids are relay peers, slot + 1: the page's are 'debug0' to 'debug7', and peer 0 is
// the display. The effect scenes are staged on the picture and not in the engine.
// Their state is the fixture's engine with that staging written into it, and the
// recorder demands that the engine then shows what the page draws. What the page
// does not tell: the gap of a batch is the one GalleryFixtures gives that seat,
// (slot * 3 + 5) % 9, and the timer of a clear runs down from LINE_CLEAR_DELAY_MS.
// The ghost is left out: the page keeps the one from before the staging.
//
// Not here: 'transitions' plays the real flow and 'bail-*' are toasts over 'welcome'.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { canonicalStringify, dumpState, fnv1a } from './lib/engine-state.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtureFile = join(repo, 'tests', 'fixtures', 'fixtures-corpus.jsonl');
const args = process.argv.slice(2);
const root = args.includes('--root') ? resolve(args[args.indexOf('--root') + 1]) : repo;

const FRAME_MS = 16;
const START = new Date('2026-01-15T12:00:00Z');

// ---------------------------------------------------------------------------
// The screens: [fixture without t, the times to record after its still]
// ---------------------------------------------------------------------------

const SEATS = [1, 2, 3, 4, 5, 6, 7, 8];
// Wide, narrow, right to left, combining, outside the BMP, and 16 code points.
const WORLD = ['Zoë Łukasz', 'Александра Петро', 'さくら', '李小龍', 'محمد', 'אורי', 'प्रिया', '🎉 Max 👩‍🚀'];
const full = { players: 8, host: 0 };

// What the rows show that only a TV has: the native pages and the focus are the shell's.
const TV_ROWS = {
  'pause-music': { scenario: 'pause', players: 4, host: 0 },
  about: { scenario: 'lobby', players: 0 },
  licenses: { scenario: 'lobby', players: 0 },
};

function galleryRow({ key, web }) {
  if (!web) {
    if (!TV_ROWS[key]) throw new Error('no fixture known for the gallery row ' + key);
    return TV_ROWS[key];
  }
  const { highscores, ...params } = web.params ?? {};
  return { scenario: web.scenario, players: web.players, ...params, ...(highscores && { highscores: true }) };
}

const SCREENS = [
  ...SEATS.map((players) => [{ scenario: 'lobby', players, host: 0 }]),
  ...['long', WORLD].flatMap((names) => [
    [{ scenario: 'lobby', ...full, names, highscores: true }],
    [{ scenario: 'playing', players: 8, names }],
    [{ scenario: 'results', ...full, names, highscores: true }],
  ]),
  [{ scenario: 'lobby', players: 3 }],
  [{ scenario: 'lobby', players: 4, host: 2 }],
  [{ scenario: 'lobby', players: 4, host: 6 }],
  [{ scenario: 'lobby', players: 4, host: 0, level: 12 }],
  [{ scenario: 'lobby', players: 1, host: 0, highscores: true }],
  [{ scenario: 'welcome', players: 0 }],

  ...SEATS.map((players) => [{ scenario: 'countdown', players }]),
  [{ scenario: 'countdown', players: 4 }, [992, 1008, 1984, 2000, 2992, 3008]],

  ...SEATS.map((players) => [{ scenario: 'playing', players }]),
  ...[['solo', 1], ['lv1', 4], ['lv8', 4], ['lv12', 4], ['tiers', 3], ['2p', 2], ['garbage', 2], ['3p', 3], ['4p', 4], ['8p', 8]]
    .map(([variant, players]) => [{ scenario: 'playing', players, variant }]),
  [{ scenario: 'playing', players: 2, level: 8 }],

  [{ scenario: 'pause', players: 4, host: 2 }],
  [{ scenario: 'pause', players: 8, host: 0, variant: '8p' }],
  [{ scenario: 'pause', players: 4, host: 6 }],
  [{ scenario: 'disconnected', players: 4, host: 2 }],
  ...[2, 8].map((players) => [{ scenario: 'disconnected-controller', players }]),

  ...SEATS.flatMap((players) => [false, true].map((highscores) =>
    [{ scenario: 'results', players, host: 0, ...(highscores && { highscores }) }])),
  // The boards the Android shots have behind theirs.
  [{ scenario: 'results', players: 8, host: 0, variant: '8p' }],
  [{ scenario: 'results', players: 4, host: 6 }],
  [{ scenario: 'results-transition', players: 4, host: 0, variant: 'lv1' }, [992, 1008]],

  ...[1, 4, 8].flatMap((players) => [
    [{ scenario: 'airconsole-lobby', players, host: 0 }],
    [{ scenario: 'airconsole-results', players, host: 0 }],
  ]),
  [{ scenario: 'airconsole-results', ...full, names: 'long' }],

  // The replays: before the effects at 500, at their first frame, half-way, before
  // and after the rows go at 900, the landing at 1080, the countdown, the delivery at 4080.
  [{ scenario: 'effects-combo', players: 4 }, [496, 512, 704, 896, 912, 1072, 1088, 2400, 4064, 4080]],
  ...[1, 2, 3, 8].map((players) => [{ scenario: 'effects-combo', players }, [512, 912]]),
  ...[8, 12].map((level) => [{ scenario: 'effects-combo', players: 4, level }, [512]]),
  [{ scenario: 'line-clear', players: 1 }, [512, 704, 912]],
  [{ scenario: 'garbage-add', players: 2 }, [512, 2400, 4080]],
  [{ scenario: 'garbage-defend', players: 2 }, [512]],
  ...[1, 4].map((players) => [{ scenario: 'ko', players }]),

  // Real engines. The triple at 400, its rows go at 800, landing at 980, delivery at
  // 3980, the receiver's lock at 4240, standing still from 4840. Stacked: a turn at
  // 900, the double at 1400, delivery at 4980, a second lock at 5240, the end at 5840.
  [{ scenario: 'playing', players: 2, variant: 'garbage' }, [0, 400, 592, 784, 800, 976, 992, 2400, 3968, 3984, 4240, 4400, 4864, 5200]],
  [{ scenario: 'garbage-attack', players: 2 }, [400]],
  [{ scenario: 'garbage-attack', players: 2, stacked: true }, [912, 1408, 1808, 2400, 3984, 4240, 4992, 5248, 5856]],
];

// Screens by the page that shows them, each fixture once, the gallery's rows first.
function plan() {
  const { scenarios } = JSON.parse(readFileSync(join(root, 'scripts', 'gallery', 'scenarios.json'), 'utf8'));
  if (!scenarios.length) throw new Error('the gallery has no rows');
  const pages = new Map();
  const page = (fixture) => {
    const key = canonicalStringify(fixture);
    if (!pages.has(key)) pages.set(key, { fixture, rows: [], times: new Set() });
    return pages.get(key);
  };
  for (const row of scenarios) page(galleryRow(row)).rows.push(row.key);
  for (const [fixture, times = []] of SCREENS) {
    const { times: all } = page(fixture);
    for (const t of times) all.add(t);
  }
  return [...pages.values()].map((p) => ({ ...p, times: [...p.times].sort((a, b) => a - b) }));
}

// ---------------------------------------------------------------------------
// In the page
// ---------------------------------------------------------------------------

// Serialised into the page before its scripts run: it can only use its argument,
// the page's globals and window.dumpState.
function installRecorder({ names }) {
  const demand = (ok, what) => { if (!ok) throw new Error('recorder: ' + what); };
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const rec = window.__rec = {};
  let events = [];
  const builtFor = new WeakMap();   // GalleryFixtures snapshot -> the engine behind it
  let played = null;                // the last match that ran on the page
  let clearing = 0;                 // when the staged clear began
  let globalBoards = null;

  // Runs when the harness is loaded and no scenario has started.
  function watch() {
    rec.start = performance.now();
    const { PartyCore, Game, GalleryFixtures } = GameEngine;
    if (names) GalleryFixtures.NAMES.splice(0, names.length, ...names);

    const { snapshot } = PartyCore.prototype;
    PartyCore.prototype.snapshot = function () {
      const picture = snapshot.call(this);
      builtFor.set(picture, this.game);
      return picture;
    };
    // Garbage never goes to a player 0, so a builder that cleared lines would
    // depend on the ids counting from there.
    const { handleLineClear } = Game.prototype;
    Game.prototype.handleLineClear = function (id, ...rest) {
      demand(typeof id === 'string', 'a fixture cleared a line while it was built');
      return handleLineClear.call(this, id, ...rest);
    };

    const log = (event) => events.push({ at: performance.now(), ...copy(event) });
    const { addHexCellClear, addHexLockFlash, addDefence } = Animations.prototype;
    Animations.prototype.addHexCellClear = function (br, cells, lines) {
      clearing = performance.now();
      log({ type: 'line_clear', playerId: playerOrder[boardRenderers.indexOf(br)], cells, lines });
      return addHexCellClear.call(this, br, cells, lines);
    };
    Animations.prototype.addHexLockFlash = function (br, cells, color) {
      log({ type: 'piece_lock', playerId: playerOrder[boardRenderers.indexOf(br)], cells, pieceType: +Object.keys(TILE_COLORS).find((id) => TILE_COLORS[id] === color) });
      return addHexLockFlash.call(this, br, cells, color);
    };
    Animations.prototype.addDefence = function (stack, lines) {
      log({ type: 'garbage_cancelled', playerId: playerOrder[uiRenderers.findIndex((ui) => ui.garbageStack === stack)], lines });
      return addDefence.call(this, stack, lines);
    };
    const celebrate = celebrateWinner;
    window.celebrateWinner = (br, grid) => {
      log({ type: 'winner', playerId: playerOrder[boardRenderers.indexOf(br)] });
      return celebrate(br, grid);
    };

    // A QR code remembers its text.
    const matrix = buildQRMatrix, draw = renderQR;
    window.buildQRMatrix = (text) => Object.assign(matrix(text), { text });
    window.renderQR = (canvas, qr, ...rest) => {
      canvas.qrText = qr && qr.text;
      return draw(canvas, qr, ...rest);
    };

    for (const name of ['showGlobalBoards', 'showLobbyRecords']) {
      const show = window[name];
      window[name] = (boards) => {
        if (boards.month) globalBoards = boards;
        return show(boards);
      };
    }
  }
  let harness;
  Object.defineProperty(window, '__TEST__', {
    configurable: true,
    get: () => harness,
    set(value) { harness = value; watch(); },
  });

  // Writes the picture on screen into the engine it was taken from.
  function staged(game, picture) {
    picture.players.forEach((p, i) => {
      const id = game.playerIds[i], b = game.boards.get(id), queue = game.garbageManager.queues.get(id);
      b.grid = b.grid.map((row, r) => (r < GameConstants.BUFFER_ROWS ? row : p.grid[r - GameConstants.BUFFER_ROWS].slice()));
      b.alive = p.alive;
      b.clearingCells = p.clearingCells && p.clearingCells.map(([c, r]) => [c, r + GameConstants.BUFFER_ROWS]);
      b.clearingTimer = p.clearingCells ? GameConstants.LINE_CLEAR_DELAY_MS - (performance.now() - clearing) : null;
      b._visibleClearingCellsCache = b.clearingCells && b._computeVisibleClearingCells();

      const batches = p.garbageQueue || [], gapColumn = (i * 3 + 5) % GameConstants.COLS;
      queue.length = 0;
      for (const { lines, senderId, msLeft } of batches) queue.push({ lines, gapColumn, senderId, msLeft });
      const queued = batches.reduce((sum, g) => sum + g.lines, 0), ready = p.garbageReady ?? p.pendingGarbage - queued;
      game.garbageManager._pendingTotals.set(id, queued);
      if (b.pendingLines() !== ready) b.pendingGarbage = ready ? [{ lines: ready, gapColumn }] : [];
      b.gridVersion++;
    });
    game.elapsed = picture.elapsed;
    game._aliveCount = picture.players.filter((p) => p.alive).length;

    game.getSnapshot().players.forEach(({ id, gridVersion, ghost, ...shown }, i) => {
      for (const key of Object.keys(shown)) {
        demand(JSON.stringify(shown[key]) === JSON.stringify(picture.players[i][key]), `board ${i} of the engine has another ${key} than the page`);
      }
    });
    return game;
  }

  // Relay peers for the page's ids, as keys and as values.
  function peers(value) {
    return JSON.parse(JSON.stringify(value)
      .replace(/"debug(\d)":/g, (_, slot) => `"${+slot + 1}":`)
      .replace(/"debug(\d)"/g, (_, slot) => +slot + 1)
      .replace(/claim=debug(\d)/g, (_, slot) => 'claim=' + (+slot + 1)));
  }
  function engineState() {
    if (displayGame) played = displayGame;
    if (!gameState) return null;
    const state = dumpState(played || staged(builtFor.get(gameState), gameState));
    for (const b of state.boards) if (typeof b.id === 'number') b.id = 'debug' + b.id;
    return state;
  }

  rec.read = () => peers({
    chrome: chromeModel(chromeInputs()),
    room: roomCore.snapshot(),
    disconnected: Object.fromEntries(Array.from(disconnectedQRs, ([id, qr]) => [id, qr.qrText])),
    state: engineState(),
    events: events.map(({ at, ...event }) => ({ at: at - rec.start, ...event })),
    ...(globalBoards && { globalBoards }),
  });
  rec.replay = () => {
    events = [];
    rec.start = performance.now();
    if (window.__TEST__.replay) window.__TEST__.replay();
  };
}

// ---------------------------------------------------------------------------

const query = ({ names, highscores, stacked, ...params }) => new URLSearchParams({
  test: 1, lang: 'en', ...params,
  ...(names === 'long' && { names }), ...(highscores && { highscores: 1 }), ...(stacked && { stacked: 1 }),
});

// One screen: its still, then its times. The clock stands unless it is told to run.
async function record(browser, origin, { fixture, rows, times }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US', reducedMotion: 'no-preference' });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.stack));
    // Paused before it is installed: in between, the clock would follow real time.
    await page.clock.pauseAt(START);
    await page.clock.install({ time: START });
    await page.clock.runFor(FRAME_MS);
    await page.addInitScript(`window.dumpState = ${dumpState}; (${installRecorder})(${JSON.stringify({ names: Array.isArray(fixture.names) && fixture.names })})`);
    await page.goto(origin + '/?' + query(fixture));
    await page.waitForFunction(() => window.__TEST__ && chromeDoc && (currentScreen !== SCREEN.WELCOME || urlParams.get('scenario') === 'welcome'), null, { polling: 20 });

    const read = async (t) => ({ fixture: t === undefined ? fixture : { ...fixture, t }, ...await page.evaluate(() => window.__rec.read()) });
    const lines = [{ ...(rows.length && { rows }), ...await read() }];
    if (times.length) {
      // A match draws its first frame one frame after the start.
      const match = fixture.scenario === 'garbage-attack' || fixture.variant === 'garbage';
      await page.evaluate(() => window.__rec.replay());
      if (match) {
        await page.clock.runFor(FRAME_MS);
        await page.evaluate(() => { window.__rec.start = performance.now(); });
      }
      let now = 0;
      for (const t of times) {
        if (t % FRAME_MS) throw new Error('no frame at t=' + t);
        if (t > now) await page.clock.runFor(t - now);
        now = t;
        lines.push(await read(t));
      }
    }
    if (errors.length) throw new Error(errors.join('\n'));
    return lines;
  } catch (error) {
    throw new Error(canonicalStringify(fixture) + ': ' + error.message);
  } finally {
    await context.close();
  }
}

async function recordAll() {
  const require = createRequire(import.meta.url);
  const { server } = require(join(root, 'server', 'index.js'));
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  const browser = await chromium.launch();
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const pages = plan(), recorded = [], queue = [...pages.keys()];
    await Promise.all(Array.from({ length: Math.min(6, cpus().length) }, async () => {
      for (let i; (i = queue.shift()) !== undefined;) recorded[i] = await record(browser, origin, pages[i]);
    }));

    const { GalleryFixtures } = require(join(root, 'server', 'GalleryFixtures.js'));
    const states = new Set();
    return [{ ambient: GalleryFixtures.ambientPieces() }, ...recorded.flat().map((line) => {
      if (!line.state) return line;
      const hash = fnv1a(canonicalStringify(line.state));
      if (states.has(hash)) return { ...line, state: hash };
      states.add(hash);
      return line;
    })];
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
}

const lines = await recordAll();
const recorded = lines.map(canonicalStringify).join('\n') + '\n';
const size = `${lines.length} lines, ${Math.round(Buffer.byteLength(recorded) / 1000)} kB`;
if (args.includes('--check')) {
  const committed = existsSync(fixtureFile) ? readFileSync(fixtureFile, 'utf8') : '';
  if (committed !== recorded) {
    const was = committed.split('\n');
    const at = recorded.split('\n').findIndex((line, i) => line !== was[i]);
    console.error(`${fixtureFile} differs from a fresh recording, first at line ${at + 1} (${canonicalStringify(lines[at]?.fixture ?? null)})`);
    process.exit(1);
  }
  console.log(`fixtures corpus matches (${size})`);
} else {
  writeFileSync(fixtureFile, recorded);
  console.log(`wrote ${fixtureFile} (${size})`);
}
