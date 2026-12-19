// Records tests/fixtures/engine/: the conformance corpus the C++ simulation
// replays, taken from the unmodified JS engine (server/constants, Piece,
// Randomizer, PlayerBoard, GarbageManager, Game, and the frame clock and command
// mapping of PartyCore).
//
//   vectors.jsonl      one {"kind":...} line per table or pure-function case
//   <scenario>.jsonl   a header, then one line per op:
//                        {"events":[...],"hash":"8 hex","op":[...],"state":{...}}
//                      `hash` is FNV-1a 32 of the canonical state after the op
//                      (scripts/lib/engine-state.mjs). `state` is on every
//                      header.stateEvery-th line and, in the scripted scenarios,
//                      on every line with events. `frame` lines also carry
//                      "commands": PartyCore.toCommands over every event since
//                      the previous frame op.
//
// Ops (player ids are integers):
//   ["init"]                     Game.init
//   ["update", deltaMs]          Game.update
//   ["frame", nowMs]             PartyCore.frame: prime, clamp to [0, 50], no update at 0
//   ["resetClock"]               PartyCore.resetFrameClock
//   ["input", id, action]        left | right | rotate_cw | hard_drop | hold
//   ["soft", id, speed]          soft drop start; speed null = keep the current speed
//   ["softEnd", id]
//   ["pause"] ["resume"]
//   ["rekey", oldId, newId]
//   ["seat", state]              load a full canonical state; the RNG streams go on
//   ["garbage", id, lines, gap]  board.addPendingGarbage on a live board
//
// Usage:
//   node scripts/gen-engine-corpus.mjs                    record
//   node scripts/gen-engine-corpus.mjs --check            re-record in memory, require byte identity
//   node scripts/gen-engine-corpus.mjs --state NAME N     print the full state after op N of a scenario
//   node scripts/gen-engine-corpus.mjs --replay --engine DIR
//                                                         replay the committed files against another copy
//                                                         of the engine (scripts/mutate-engine.mjs)
//
// Recording and --check fail unless the corpus reaches every count in MINIMUMS
// and executes every block of the six engine files outside UNREACHED.

import fs from 'node:fs';
import path from 'node:path';
import inspector from 'node:inspector';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalStringify, fnv1a, dumpState, loadState } from './lib/engine-state.mjs';
import { createPlayer, makeRng, STEADY, STACKER } from './lib/corpus-ai.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CORPUS_DIR = path.join(ROOT, 'tests/fixtures/engine');
const SIM_FILES = ['constants', 'Piece', 'Randomizer', 'PlayerBoard', 'GarbageManager', 'Game'];
export const ENGINE_FILES = [...SIM_FILES, 'PartyCore'].map((name) => name + '.js');

export function loadEngine(dir = path.join(ROOT, 'server')) {
  const require = createRequire(path.join(dir, 'x'));
  const engine = { dir };
  for (const file of ENGINE_FILES) engine[file.slice(0, -3)] = require('./' + file);
  return engine;
}

// ---------------------------------------------------------------------------
// Trace: apply ops, write lines
// ---------------------------------------------------------------------------

function openTrace(engine, header) {
  let events = [];
  let pc, game;
  function open(players) {
    pc = new engine.PartyCore.PartyCore(new Map(players.map((p) => [p.id, { startLevel: p.startLevel }])), header.seed);
    game = pc.game;
    const { onEvent, onGameEnd } = game.callbacks;
    game.callbacks.onEvent = (e) => { events.push(e); onEvent(e); };
    game.callbacks.onGameEnd = (r) => {
      events.push({ type: 'game_end', elapsed: r.elapsed, results: r.results });
      onGameEnd(r);
    };
  }
  open(header.players);

  function run(op) {
    switch (op[0]) {
      case 'init': pc.init(); return;
      case 'update': pc.update(op[1]); return;
      case 'frame': return pc.frame(op[1]).commands;
      case 'resetClock': pc.resetFrameClock(); return;
      case 'input': pc.processInput(op[1], op[2]); return;
      case 'soft': pc.handleSoftDropStart(op[1], op[2]); return;
      case 'softEnd': pc.handleSoftDropEnd(op[1]); return;
      case 'pause': pc.pause(); return;
      case 'resume': pc.resume(); return;
      case 'rekey': pc.rekeyPlayer(op[1], op[2]); return;
      case 'seat': loadState(game, op[1], engine.Piece.Piece); return;
      case 'garbage': {
        const board = game.boards.get(op[1]);
        if (board && board.alive) uncounted(() => board.addPendingGarbage(op[2], op[3]));
        return;
      }
      default: throw new Error('unknown op ' + op[0]);
    }
  }

  return {
    get game() { return game; },
    // Apply one op. `withState(events)` decides whether the line carries the state.
    apply(op, withState) {
      events = [];
      const commands = run(op);
      const state = JSON.stringify(dumpState(game));
      const line = '{' + (commands ? '"commands":' + canonicalStringify(commands) + ',' : '') +
        '"events":' + canonicalStringify(events) + ',"hash":"' + fnv1a(state) + '","op":' + canonicalStringify(op) +
        (withState(events) ? ',"state":' + state : '') + '}';
      return { line, events };
    },
    // Move the match into a newly built game through dumpState and loadState. What
    // travels beside the state is what the state leaves out by design: the RNG
    // streams, and PartyCore's frame clock and undrained events.
    transplant() {
      const old = pc;
      const state = dumpState(game);
      open(state.boards);
      pc.init();
      loadState(game, state, engine.Piece.Piece);
      for (const [id, board] of game.boards) board.randomizer.rng = old.game.boards.get(id).randomizer.rng;
      game.garbageManager.rng = old.game.garbageManager.rng;
      pc._prevNowMs = old._prevNowMs;
      pc._buf = old._buf;
    }
  };
}

// Replay a committed scenario file: the ops come from the file, everything else
// is recomputed and must match byte for byte. Returns null or the first mismatch.
// `afterOp(index, trace)` runs after every op that matched.
export function replay(engine, text, afterOp) {
  const lines = text.split('\n');
  const trace = openTrace(engine, JSON.parse(lines[0]));
  for (let i = 1; i < lines.length - 1; i++) {
    const want = JSON.parse(lines[i]);
    const got = trace.apply(want.op, () => 'state' in want).line;
    if (got !== lines[i]) return { line: i + 1, op: want.op, want: lines[i], got };
    if (afterOp) afterOp(i - 1, trace);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Counts: what the recorded ops made the engine do
// ---------------------------------------------------------------------------

// The corpus must reach each of these. A count is taken by watching the engine's
// own methods from outside (`watch`), so it is true of the recorded ops and of
// nothing the AI tried while searching.
export const MINIMUMS = {
  gravityLocks: 200, hardDropLocks: 200, tenResets: 1, resetRefused: 1, timerCleared: 1,
  singles: 30, doubles: 30, triples: 10, quads: 1, garbageSent: 30, rises: 20,
  boardCancelPartial: 1, boardCancelWhole: 1, queueCancelPartial: 1, queueCancelWhole: 1, cancelAndSend: 1,
  gapShifted: 1, riseOverflow: 1, riseClamped: 1, garbageDropped: 1, noTarget: 1,
  level1: 1, level2: 1, level3: 1, level4: 1, level5: 1, level6: 1, level7: 1, level8: 1, level9: 1,
  level10: 1, level11: 1, level12: 1, level13: 1, level14: 1, level15: 1, levelPast15: 1,
  dropCapHits: 5, graceDrops: 5, blockedDrops: 5,
  kick0: 20, kick1: 20, kick2: 20, kick3: 20, kick4: 20, kick5: 20, kick6: 20, kick7: 20, kick8: 20, rotateBlocked: 1,
  movePrimary: 1, moveFallback: 1, moveBlocked: 1, moveWall: 1,
  holdFirst: 1, holdSwap: 1, holdRefused: 1, holdKO: 1,
  softSpeed3: 1, softSpeed4: 1, softSpeed5: 1, softSpeed6: 1, softSpeed7: 1, softSpeed8: 1, softSpeed9: 1,
  softSpeed10: 1, softSpeed20: 1, softKeepSpeed: 1, softExpired: 1, hardDropThrottled: 1,
  rekeys: 3, rekeysRefused: 3, inputUnknownId: 1, inputDead: 1, inputAfterEnd: 1,
  ko: 10, deferredKO: 1, simultaneousKO: 1, resultTies: 1, gameEnds: 10,
  framePrime: 2, frameZero: 10, frameClamped: 1, frameBackward: 1, pausedUpdates: 1, zeroUpdates: 1,
  players1: 1, players2: 1, players3: 1, players4: 1, players5: 1, players6: 1, players7: 1, players8: 1
};

let counts = null;
function count(key, n = 1) {
  if (counts) counts[key] = (counts[key] || 0) + n;
}
// Run `fn` with counting off: the AI's search uses the board's real move and
// rotate methods, and none of that is recorded.
function uncounted(fn) {
  const saved = counts;
  counts = null;
  try { return fn(); } finally { counts = saved; }
}

function watch(engine) {
  const around = (proto, name, fn) => {
    const inner = proto[name];
    proto[name] = function (...args) { return fn(this, () => inner.apply(this, args), args); };
  };
  const { KICKS } = engine.Piece;
  const { GARBAGE_TABLE, MAX_DROPS_PER_TICK, MAX_LOCK_RESETS, TOTAL_ROWS } = engine.constants;
  const board = engine.PlayerBoard.PlayerBoard.prototype;
  const manager = engine.GarbageManager.GarbageManager.prototype;
  const game = engine.Game.Game.prototype;

  around(board, 'tick', (b, inner) => {
    const piece = b.clearingCells === null ? b.currentPiece : null;
    const row = piece && piece.anchorRow;
    const rotated = b.rotatedSinceLastDrop, soft = b.softDropping, speed = b.softDropSpeed, counter = b.gravityCounter;
    if (b.alive && piece) {
      const level = b.getLevel();
      count(level > 15 ? 'levelPast15' : 'level' + level);
    }
    const result = inner();
    if (result) count('gravityLocks');
    if (soft && !b.softDropping) count('softExpired');
    if (b.alive && piece) {
      const drops = piece.anchorRow - row;
      if (soft && drops > 0) count('softSpeed' + speed);
      if (drops >= MAX_DROPS_PER_TICK) count('dropCapHits');
      if (rotated && drops > 0) count('graceDrops');
      if (drops === 0 && counter > 0 && b.gravityCounter === 0 && b.currentPiece === piece) count('blockedDrops');
    }
    return result;
  });
  around(board, '_tryRotate', (b, inner) => {
    const test = b.currentPiece.clone();
    test.rotateCW();
    test._adjustAnchorRow();
    const ok = inner();
    const p = b.currentPiece;
    count(ok
      ? 'kick' + KICKS.findIndex((k) => test.anchorCol + k[0] === p.anchorCol && test.anchorRow + k[1] === p.anchorRow)
      : 'rotateBlocked');
    return ok;
  });
  around(board, '_move', (b, inner, [dir]) => {
    const p = b.currentPiece;
    const y = 2 * p.anchorRow + (p.anchorCol & 1);
    const above = y < p._anchorY;
    const col = p.anchorCol + dir;
    const ok = inner();
    if (col < 0 || col >= COLS) count('moveWall');
    else if (!ok) count('moveBlocked');
    else count(2 * p.anchorRow + (p.anchorCol & 1) - y === (above ? 1 : -1) ? 'movePrimary' : 'moveFallback');
    return ok;
  });
  around(board, '_resetLockTimerIfOnSurface', (b, inner) => {
    const resets = b.lockResets, timer = b.lockTimer;
    inner();
    if (resets === MAX_LOCK_RESETS - 1 && b.lockResets === MAX_LOCK_RESETS) count('tenResets');
    if (resets === MAX_LOCK_RESETS && b._isOnSurface()) count('resetRefused');
    if (timer !== null && b.lockTimer === null) count('timerCleared');
  });
  around(board, 'hold', (b, inner) => {
    const had = b.holdPiece, alive = b.alive;
    const ok = inner();
    count(ok ? (had ? 'holdSwap' : 'holdFirst') : alive && !b.alive ? 'holdKO' : 'holdRefused');
    return ok;
  });
  around(board, 'softDropStart', (b, inner, [speed]) => {
    if (speed == null) count('softKeepSpeed');
    inner();
  });
  around(board, 'hardDrop', (b, inner) => {
    const result = inner();
    if (result) count('hardDropLocks');
    return result;
  });
  around(board, 'applyGarbage', (b, inner, [lines, gap]) => {
    count('rises');
    if (lines > TOTAL_ROWS) count('riseClamped');
    if (b.grid.slice(0, Math.min(lines, TOTAL_ROWS)).some((row) => row.some((cell) => cell !== 0))) count('riseOverflow');
    inner();
    if (b.grid[TOTAL_ROWS - 1][gap] !== 0) count('gapShifted');
  });
  around(board, 'addPendingGarbage', (b, inner) => { count('garbageLanded'); inner(); });
  around(manager, 'tick', (m, inner) => {
    const ready = inner();
    count('garbageReady', ready.length);
    return ready;
  });
  around(manager, 'processLineClear', (m, inner, [senderId, lines]) => {
    const queue = m.queues.get(senderId);
    const front = queue[0], had = front && front.lines, length = queue.length;
    const result = inner();
    if (queue.length < length) count('queueCancelWhole');
    if (front && queue[0] === front && front.lines < had) count('queueCancelPartial');
    if (GARBAGE_TABLE[lines] - result.cancelled > 0 && result.sent === 0) count('noTarget');
    return result;
  });
  around(game, 'handleLineClear', (g, inner, [id]) => {
    const pending = g.boards.get(id).pendingGarbage;
    const front = pending[0], had = front && front.lines, length = pending.length;
    inner();
    if (pending.length < length) count('boardCancelWhole');
    if (front && pending[0] === front && front.lines < had) count('boardCancelPartial');
  });
  around(game, 'rekeyPlayer', (g, inner) => {
    const ok = inner();
    count(ok ? 'rekeys' : 'rekeysRefused');
    return ok;
  });
  around(game, 'processInput', (g, inner, [id, action]) => {
    const b = g.boards.get(id);
    if (!b) count('inputUnknownId');
    else if (g.ended) count('inputAfterEnd');
    else if (!b.alive) count('inputDead');
    else if (action === 'hard_drop' && g._hardDropCooldownMs.get(id) > 0) count('hardDropThrottled');
    inner();
  });
  around(game, 'update', (g, inner, [deltaMs]) => {
    if (g.paused && !g.ended) count('pausedUpdates');
    else if (!g.ended) {
      if (deltaMs === 0) count('zeroUpdates');
      for (const b of g.boards.values()) if (!b.alive && !b._koEmitted) count('deferredKO');
    }
    inner();
  });
}

// What one recorded line adds to the counts beyond what `watch` sees.
function countLine(op, events, clock) {
  const types = events.map((e) => e.type);
  const n = (type) => types.filter((t) => t === type).length;
  for (const e of events) if (e.type === 'line_clear') count(['', 'singles', 'doubles', 'triples', 'quads'][e.lines]);
  count('garbageSent', n('garbage_sent'));
  count('ko', n('player_ko'));
  count('gameEnds', n('game_end'));
  if (n('player_ko') > 1) count('simultaneousKO');
  if (events.some((e) => e.type === 'garbage_cancelled' &&
      events.some((s) => s.type === 'garbage_sent' && s.senderId === e.playerId))) count('cancelAndSend');
  for (const e of events) {
    if (e.type === 'game_end' && e.results.some((r, i) => i > 0 &&
        r.alive === e.results[i - 1].alive && r.lines === e.results[i - 1].lines)) count('resultTies');
  }
  if (op[0] === 'resetClock') clock.prev = null;
  if (op[0] === 'frame') {
    if (clock.prev === null) count('framePrime');
    else if (op[1] === clock.prev) count('frameZero');
    else if (op[1] < clock.prev) count('frameBackward');
    else if (op[1] - clock.prev > 50) count('frameClamped');
    clock.prev = op[1];
  }
}

// ---------------------------------------------------------------------------
// Recorder
// ---------------------------------------------------------------------------

const F = 1000 / 60;
const COLS = 9, ROWS = 19, FLOOR = 18;
const EMPTY = '0'.repeat(COLS * ROWS);
const TYPES = ['I3', 'V3', 'T3', 'o', 'd', 'b'];

function record(engine, scenario) {
  const header = {
    corpus: 'engine',
    version: 1,
    seed: scenario.seed,
    players: scenario.levels.map((startLevel, i) => ({ id: i + 1, startLevel })),
    stateEvery: scenario.stateEvery
  };
  const trace = openTrace(engine, header);
  const lines = [canonicalStringify(header)];
  const clock = { prev: null };
  count('players' + header.players.length);
  const t = {
    game: trace.game,
    engine,
    rng: makeRng(scenario.seed ^ 0x5eed),
    op(...op) {
      const index = lines.length - 1;
      const { line, events } = trace.apply(op, (ev) => index % header.stateEvery === 0 || (!scenario.sparse && ev.length > 0));
      lines.push(line);
      countLine(op, events, clock);
      return events;
    },
    update(deltaMs = F) { return t.op('update', deltaMs); },
    updates(n, deltaMs = F) { for (let i = 0; i < n; i++) t.op('update', deltaMs); },
    // Update until `done(events)`; a scenario that never gets there is broken.
    until(done, deltaMs = F, max = 4000) {
      for (let i = 0; i < max; i++) if (done(t.op('update', deltaMs))) return;
      throw new Error(scenario.name + ': until() ran out');
    },
    input(id, ...actions) { for (const action of actions) t.op('input', id, action); },
    // Edit the current state and load it back as a `seat` op.
    seat(edit) {
      const state = dumpState(trace.game);
      edit(state.boards, state);
      for (const b of state.boards) b.level = Math.floor(b.lines / 10) + b.startLevel;
      t.op('seat', state);
    }
  };
  t.op('init');
  scenario.play(t);
  return lines.join('\n') + '\n';
}

// ---- state editing helpers (pure) ----

function pieceBlocks(engine, piece) {
  const p = new engine.Piece.Piece(piece.type);
  for (let i = 0; i < piece.rot; i++) p.rotateCW();
  p.anchorCol = piece.anchorCol;
  p.anchorRow = piece.anchorRow;
  return p.getAbsoluteBlocks();
}

function pieceAt(type, rot, anchorCol, anchorRow) {
  return { anchorCol, anchorRow, anchorY: 2 * anchorRow + (anchorCol & 1), rot, type };
}

// The piece with its lowest block on `bottomRow`.
function pieceOn(engine, type, rot, anchorCol, bottomRow) {
  const blocks = pieceBlocks(engine, pieceAt(type, rot, anchorCol, 0));
  return pieceAt(type, rot, anchorCol, bottomRow - Math.max(...blocks.map((b) => b[1])));
}

function setCells(grid, cells, digit) {
  const out = grid.split('');
  for (const [col, row] of cells) out[row * COLS + col] = String(digit);
  return out.join('');
}

function fillRows(grid, rows, digit = 9) {
  return setCells(grid, rows.flatMap((row) => Array.from({ length: COLS }, (_, col) => [col, row])), digit);
}

function fillCols(grid, cols, topRow, digit = 9) {
  const cells = [];
  for (const col of cols) for (let row = topRow; row < ROWS; row++) cells.push([col, row]);
  return setCells(grid, cells, digit);
}

// Back to a board with nothing in progress; the piece queue, hold and lines stay.
function blank(b) {
  Object.assign(b, {
    alive: true, clearingCells: null, clearingTimer: null, cooldown: 0, gravityCounter: 0, grid: EMPTY,
    holdUsed: false, koEmitted: false, lockResets: 0, lockTimer: null, pending: [], queue: [],
    rotatedSinceLastDrop: false, softDropDeadlineMs: 0, softDropSpeed: 20, softDropping: false
  });
}

function reset(boards, state) {
  boards.forEach(blank);
  state.aliveCount = boards.length;
  state.ended = false;
}

// Seat a piece on the floor in a board whose rows are full except for the piece's
// own cells, so a hard drop locks it in place and clears exactly those rows:
// V3 rot 0 at an odd column is a single, I3 rot 0 a double, I3 rot 1 a triple.
const SINGLE = ['V3', 0, 3], DOUBLE = ['I3', 0, 4], TRIPLE = ['I3', 1, 4];
function seatClear(engine, b, [type, rot, col], digit = 9) {
  const piece = pieceOn(engine, type, rot, col, FLOOR);
  const blocks = pieceBlocks(engine, piece);
  b.grid = setCells(fillRows(b.grid, [...new Set(blocks.map((c) => c[1]))], digit), blocks, 0);
  b.piece = piece;
}

// A stack that blocks the spawn cells but completes no line, with the two left
// columns free for a piece to rest in.
const TOPPED_OUT = fillCols(EMPTY, [2, 3, 4, 5, 6], 0);
const IN_THE_CORNER = ['T3', 0, 0];

// ---------------------------------------------------------------------------
// Scripted scenarios
// ---------------------------------------------------------------------------

// The timeline of tests/helpers/engine-golden-script.js (two players, 90 turns of
// shove left, step right, rotate, sometimes hold, hard drop), with integer ids.
function goldenTimeline(clock) {
  return (t) => {
    const DELTAS = [16, 16, 33, 16, 50];
    let di = 0, now = 0, postEnd = 0;
    const msSince = { 1: 1e9, 2: 1e9 };
    const step = () => {
      const d = DELTAS[di++ % DELTAS.length];
      msSince[1] += d;
      msSince[2] += d;
      if (clock === 'frame') t.op('frame', now += d); else t.update(d);
      return t.game.ended && ++postEnd >= 5;
    };
    if (clock === 'frame') t.op('frame', 0);
    for (let turn = 0; turn < 90; turn++) {
      const id = 1 + turn % 2;
      if (turn === 9) t.op('garbage', 1, 2, 4);
      if (turn === 12) t.op('garbage', 2, 3, 1);
      for (let k = 0; k < COLS; k++) t.input(id, 'left');
      for (let k = 0; k < (Math.floor(turn / 2) * 2) % COLS; k++) t.input(id, 'right');
      for (let k = 0; k < turn % 3; k++) t.input(id, 'rotate_cw');
      if (turn % 11 === 5) t.input(id, 'hold');
      if (msSince[id] >= 200) {
        t.input(id, 'hard_drop');
        msSince[id] = 0;
      }
      for (let f = 0; f < 5; f++) if (step()) return;
    }
    for (let f = 0; f < 200; f++) if (step()) return;
  };
}

function gravityLevels(t) {
  // A single takes the board over each ten-line mark; then one piece falls six
  // rows at the new level under gravity alone and locks. Half the levels run on
  // 20 ms frames, which add 1.2000000000000002 to the counter each, so `>=` is
  // not `>`.
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 30].forEach((level, i) => {
    t.seat(([b]) => {
      blank(b);
      b.lines = (level - 1) * 10 - (level > 1 ? 1 : 0);
      seatClear(t.engine, b, SINGLE);
    });
    t.input(1, 'hard_drop');
    t.updates(9, 50);
    t.seat(([b]) => { b.grid = EMPTY; b.piece = pieceAt(TYPES[i % 6], 0, 4, 12); });
    t.until((events) => events.length > 0, i % 2 ? 20 : F);
  });
}

function gravityLock(t) {
  const lockedBy = (events) => events.some((e) => e.type === 'piece_lock');
  // A piece seated on the floor: the first failed drop arms the 500 ms lock delay.
  t.seat(([b]) => { blank(b); b.piece = pieceOn(t.engine, 'T3', 0, 4, FLOOR); });
  t.until(lockedBy, 20);

  // Ten resets, then none: T3 flips in place on the floor.
  t.seat(([b]) => { blank(b); b.piece = pieceOn(t.engine, 'T3', 0, 4, FLOOR); });
  for (let i = 0; i < 14; i++) {
    t.input(1, 'rotate_cw');
    t.updates(3);
  }
  t.until(lockedBy);

  // Lateral presses on the floor leave the surface and come back.
  t.seat(([b]) => { blank(b); b.piece = pieceOn(t.engine, 'o', 0, 4, FLOOR); });
  for (let i = 0; i < 26; i++) {
    t.input(1, i % 4 < 2 ? 'left' : 'right');
    t.updates(2);
  }
  t.until(lockedBy);

  // Stepping off a ledge clears the running lock timer.
  t.seat(([b]) => {
    blank(b);
    b.grid = fillCols(EMPTY, [3, 4, 5], 12);
    b.piece = pieceOn(t.engine, 'T3', 0, 5, 11);
  });
  t.updates(40);
  t.input(1, 'right', 'right');
  t.until(lockedBy);

  // A rotation doubles the wait for the next drop only.
  t.seat(([b]) => { blank(b); b.piece = pieceAt('V3', 0, 4, 6); });
  t.updates(20);
  t.input(1, 'rotate_cw');
  t.updates(60);
  t.input(1, 'rotate_cw', 'rotate_cw');
  t.updates(80);

  // ...the first row only, also when one update brings several: soft drop at
  // 50 ms a frame.
  t.seat(([b]) => { blank(b); b.piece = pieceAt('b', 0, 4, 5); });
  t.op('soft', 1, 20);
  for (let i = 0; i < 4; i++) {
    t.input(1, 'rotate_cw');
    t.op('soft', 1, 20);
    t.updates(2, 50);
  }
  t.op('softEnd', 1);

  // Five rows per update at most, then the counter is dropped.
  for (const [level, deltaMs] of [[15, 1000], [15, 100], [9, 500], [1, 3000], [15, 50]]) {
    t.seat(([b]) => { blank(b); b.lines = (level - 1) * 10; b.piece = pieceAt('I3', 0, 4, 4); });
    t.updates(3, deltaMs);
  }
  t.seat(([b]) => { blank(b); b.piece = pieceAt('d', 0, 4, 4); });
  t.op('soft', 1, 20);
  t.updates(2, 100);
  t.updates(2, 50);
}

function softDrop(t) {
  const ids = [1, 2, 3];
  const clearGrids = () => t.seat((boards) => { for (const b of boards) b.grid = EMPTY; });
  // Every speed at start levels 1, 7 and 15, re-sent every 100 ms as a held finger does.
  for (const speed of [3, 4, 5, 6, 7, 8, 9, 10, 20, 1, 2, 15]) {
    clearGrids();
    const falling = new Set(ids);
    for (let n = 0; falling.size > 0; n++) {
      if (n % 5 === 0) for (const id of falling) t.op('soft', id, speed);
      for (const e of t.update(20)) {
        if (e.type === 'piece_lock') {
          falling.delete(e.playerId);
          t.op('softEnd', e.playerId);
        }
      }
    }
  }
  clearGrids();
  // Not re-sent: it ends by itself on the update that brings the 300 ms to zero.
  t.op('soft', 1, 5);
  t.updates(16, 20);
  // A re-send keeps the gravity counter; only off to on resets it.
  t.op('soft', 2, 6);
  t.updates(2, 20);
  t.op('soft', 2, 6);
  t.updates(2, 20);
  // No speed keeps the current one, and 20 once the drop has ended.
  t.op('soft', 3, 7);
  t.op('soft', 3, null);
  t.updates(3, 20);
  t.op('softEnd', 3);
  t.op('soft', 3, null);
  t.updates(3, 20);
  t.op('softEnd', 3);
  t.op('softEnd', 3);
  // A hard drop ends the soft drop first, so the next piece falls at its own pace.
  t.op('soft', 1, 4);
  t.update(20);
  t.input(1, 'hard_drop');
  t.updates(10, 20);
  // The deadline runs on through a clear hold, and a re-send during the hold
  // carries the drop over to the next piece.
  clearGrids();
  t.seat((boards) => {
    for (const b of boards) { seatClear(t.engine, b, SINGLE); b.lockTimer = 30; }
  });
  t.op('soft', 1, 3);
  t.op('soft', 2, 3);
  for (let n = 1; n <= 30; n++) {
    if (n % 5 === 0) t.op('soft', 2, 3);
    t.update(20);
  }
  // Accepted while paused (the hosts gate that), with the deadline frozen.
  t.op('pause');
  t.op('soft', 3, 9);
  t.updates(20, 20);
  t.op('resume');
  t.updates(16, 20);
}

function rotations(t) {
  // Every piece through its whole cycle and one step more: in the open at an
  // even and an odd column, pushed against either wall, and standing on the floor.
  for (const type of TYPES) {
    for (const [col, row, ...push] of [[4, 8], [3, 8], [4, 8, 'left'], [4, 8, 'right'], [4, FLOOR], [4, FLOOR, 'left'], [4, FLOOR, 'right']]) {
      t.seat(([b]) => {
        blank(b);
        b.piece = row === FLOOR ? pieceOn(t.engine, type, 0, col, FLOOR) : pieceAt(type, 0, col, row);
      });
      for (const action of push) t.input(1, ...Array(5).fill(action));
      t.input(1, ...Array(7).fill('rotate_cw'));
    }
  }
  // Under the ceiling: a stack that stops the spawn pre-drop leaves the piece
  // where a rotation would poke out of the top and has to come down first.
  for (const type of TYPES) {
    t.seat(([b]) => {
      blank(b);
      b.grid = fillCols(EMPTY, [0, 1, 2, 3, 4, 5, 6, 7], 3);
      b.piece = pieceAt(type, 0, 4, new t.engine.Piece.Piece(type).anchorRow);
    });
    t.input(1, ...Array(7).fill('rotate_cw'), 'left', 'left', 'rotate_cw', 'rotate_cw', ...Array(5).fill('right'), 'rotate_cw', 'rotate_cw');
  }
  // Every kick of every rotation of every piece that can be built: for kick k,
  // one cell of each earlier kick's footprint is blocked. Then again in the top
  // two rows, where the rotated piece is first moved down onto the board and
  // the kicks start from there.
  const { KICKS, PIECE_ROTATIONS, Piece } = t.engine.Piece;
  const inside = ([col, row]) => col >= 0 && col < COLS && row >= 0 && row < ROWS;
  const key = (cell) => cell.join();
  const kick = (type, rot, k, col, row, ceiling) => {
    const piece = pieceAt(type, rot, col, row);
    const next = (rot + 1) % PIECE_ROTATIONS[type].length;
    const turned = new Piece(type);
    for (let i = 0; i < next; i++) turned.rotateCW();
    turned.anchorCol = col;
    turned.anchorRow = row;
    turned._adjustAnchorRow();
    if (ceiling !== (turned.anchorRow !== row)) return false;
    const feet = KICKS.map(([dc, dr]) => pieceBlocks(t.engine, pieceAt(type, next, col + dc, turned.anchorRow + dr)));
    if (!pieceBlocks(t.engine, piece).every(inside) || !feet[k].every(inside)) return false;
    const keep = new Set([...pieceBlocks(t.engine, piece), ...feet[k]].map(key));
    const blockers = feet.slice(0, k).filter((foot) => foot.every(inside)).map((foot) => foot.find((cell) => !keep.has(key(cell))));
    if (blockers.includes(undefined)) return false;
    t.seat(([b]) => { blank(b); b.grid = setCells(EMPTY, blockers, 9); b.piece = piece; });
    t.input(1, 'rotate_cw');
    return true;
  };
  const open = [10, 17, 18, 16].flatMap((row) => [4, 3, 0, 8, 1, 7].map((col) => [col, row]));
  const top = [0, 1].flatMap((row) => [4, 3, 0, 8].map((col) => [col, row]));
  for (const type of TYPES) {
    for (let rot = 0; rot < PIECE_ROTATIONS[type].length; rot++) {
      for (let k = 0; k < KICKS.length; k++) {
        open.some(([col, row]) => kick(type, rot, k, col, row, false));
        top.some(([col, row]) => kick(type, rot, k, col, row, true));
      }
    }
  }
  // Boxed in: nothing fits, nothing changes.
  t.seat(([b]) => {
    blank(b);
    b.piece = pieceOn(t.engine, 'I3', 1, 4, FLOOR);
    b.grid = setCells(fillRows(EMPTY, [14, 15, 16, 17, 18], 3), pieceBlocks(t.engine, b.piece), 0);
  });
  t.input(1, 'rotate_cw', 'left', 'right');
}

function moves(t) {
  // Wall to wall and back at the spawn row, in the middle and on the floor, with
  // a gravity drop and a rotation in between to move the up-bias baseline.
  for (const type of TYPES) {
    for (const row of [3, 9]) {
      t.seat(([b]) => { blank(b); b.piece = pieceAt(type, 0, 4, row); });
      t.input(1, ...Array(6).fill('left'), ...Array(10).fill('right'));
      t.updates(40);
      t.input(1, ...Array(5).fill('left'), 'rotate_cw', ...Array(4).fill('left'), ...Array(9).fill('right'));
    }
    t.seat(([b]) => { blank(b); b.piece = pieceOn(t.engine, type, 0, 4, FLOOR); });
    t.input(1, ...Array(6).fill('left'), ...Array(10).fill('right'));
  }
  // Up a staircase: where the diagonal up is blocked the move falls back to the
  // other diagonal, and where both are blocked it does not happen.
  t.seat(([b]) => {
    blank(b);
    let grid = EMPTY;
    for (let col = 0; col < COLS; col++) grid = fillCols(grid, [col], 18 - col * 2);
    b.grid = grid;
    b.piece = pieceAt('T3', 0, 0, 10);
  });
  t.input(1, ...Array(9).fill('right'), ...Array(9).fill('left'));
}

function hold(t) {
  t.input(1, 'hold');          // first hold: the queue is one short until the next spawn
  t.input(1, 'hold');          // refused, once per piece
  t.updates(5);
  t.input(1, 'rotate_cw', 'left', 'hard_drop');
  t.input(1, 'hold');          // swap
  t.updates(12);
  t.input(1, 'hard_drop');
  // Holding on the floor with the lock timer running starts the new piece clean.
  t.seat(([b]) => {
    blank(b);
    b.piece = pieceOn(t.engine, 'd', 2, 2, FLOOR);
    b.lockTimer = 120;
    b.lockResets = 7;
    b.rotatedSinceLastDrop = true;
  });
  t.input(1, 'hold');
  t.updates(10);
  // A swap brings the held type back in its spawn rotation.
  t.input(1, 'hard_drop');
  t.updates(12);
  t.input(1, 'rotate_cw', 'rotate_cw', 'hold');
  t.updates(3);
  t.input(1, 'hard_drop');
  t.updates(12);
  t.input(1, 'hold');
  t.updates(3);
}

function clears(t) {
  const e = t.engine;
  const evens = [0, 2, 4, 6, 8].map((col) => [col, 0]), odds = [1, 3, 5, 7].map((col) => [col, 0]);
  const at = (cells, row) => cells.map(([col]) => [col, row]);
  const clear = (grid, piece, lines) => {
    t.seat(([b]) => { blank(b); b.grid = setCells(grid, pieceBlocks(e, piece), 0); b.piece = piece; });
    const events = t.op('input', 1, 'hard_drop');
    if (events[1].lines !== lines) throw new Error(`clears: expected ${lines} lines, got ${events[1].lines}`);
    t.updates(9, 50);
  };
  const v = pieceOn(e, 'V3', 0, 4, FLOOR);
  // The zigzag that points up: even columns on the floor row, odd columns one up.
  const up = (row) => [...at(evens, row), ...at(odds, row - 1)];
  clear(setCells(EMPTY, up(18), 2), v, 1);
  // Two of them stacked.
  clear(setCells(EMPTY, [...up(18), ...up(17)], 3), v, 2);
  // Rows 17 and 18 full with the odd columns one higher: both straight lines go,
  // the zigzags that share their cells do not, and what is left comes down.
  clear(setCells(fillRows(EMPTY, [17, 18], 4), at(odds, 16), 5), pieceOn(e, ...DOUBLE, FLOOR), 2);
  // Everything above a clear comes down column by column, holes and all.
  let stack = fillRows(EMPTY, [16, 17, 18], 6);
  for (let col = 0; col < COLS; col++) {
    for (let row = 5 + col % 3; row < 16; row++) if (t.rng() > 0.3) stack = setCells(stack, [[col, row]], 1 + (row + col) % 6);
  }
  clear(stack, pieceOn(e, ...TRIPLE, FLOOR), 3);
  // A column that reaches the very top row comes down too.
  clear(fillCols(fillRows(EMPTY, [17, 18]), [0, 8], 0), pieceOn(e, ...DOUBLE, FLOOR), 2);
  // A lock at the top of the board: the cells in the buffer rows are left out of
  // the events, and the first visible row is row 0.
  clear(setCells(fillCols(EMPTY, [0, 1, 2, 3, 4, 5, 6, 7], 4, 3), [[8, 4]], 3), pieceAt('I3', 1, 4, 3), 1);
}

function hardDrop(t) {
  // 150 ms between hard drops: repeats inside the window are swallowed, and the
  // one on the update that brings the cooldown to zero is taken.
  t.input(1, 'hard_drop', 'hard_drop');
  t.updates(2, 50);
  t.input(1, 'hard_drop');
  t.update(50);
  t.input(1, 'hard_drop');
  t.updates(4, 50);
  // During a clear hold there is no piece to drop, and the attempt still starts
  // the cooldown.
  t.seat(([b]) => { blank(b); seatClear(t.engine, b, SINGLE); });
  t.input(1, 'hard_drop');
  t.updates(3, 50);
  t.input(1, 'hard_drop');
  t.updates(2, 50);
  t.input(1, 'hard_drop');
  t.updates(4, 50);
  // From the lock delay, resets used up: it locks at once.
  t.seat(([b]) => {
    blank(b);
    b.piece = pieceOn(t.engine, 'b', 3, 6, FLOOR);
    b.lockTimer = 480;
    b.lockResets = 10;
  });
  t.input(1, 'hard_drop');
  t.updates(4, 50);
  // With no piece to drop it still ends a soft drop.
  t.seat(([b]) => { blank(b); seatClear(t.engine, b, SINGLE); });
  t.input(1, 'hard_drop');
  t.op('soft', 1, 5);
  t.updates(3, 50);
  t.input(1, 'hard_drop');
  t.updates(6, 50);
}

function ko(t) {
  const e = t.engine;
  t.seat((boards, state) => {
    reset(boards, state);
    [5, 7, 5, 2].forEach((lines, i) => { boards[i].lines = lines; });
    // 1 locks under gravity into a topped-out stack: KO in the same update.
    boards[0].grid = TOPPED_OUT;
    boards[0].piece = pieceOn(e, ...IN_THE_CORNER, FLOOR);
    boards[0].lockTimer = 30;
    // 2 and 3 are topped out too, with a piece still in hand.
    for (const b of [boards[1], boards[2]]) {
      b.grid = TOPPED_OUT;
      b.piece = pieceOn(e, ...IN_THE_CORNER, 10);
    }
  });
  t.updates(3);
  // A hard drop that tops out: the lock is reported now, the KO with the next update.
  t.input(2, 'hard_drop');
  t.input(2, 'left', 'hold');
  t.op('soft', 2, 5);
  t.update();
  // A hold that tops out says nothing at all until the next update, even one of
  // 0 ms. It leaves one player standing: the game ends, ranked alive first, then
  // lines, then seat order.
  t.input(3, 'hold');
  t.update(0);
  t.updates(2);
  t.input(4, 'hard_drop');
  t.op('soft', 4, 5);
  t.op('softEnd', 4);
  t.op('pause');
  t.op('resume');
  t.update();
  // A release for a board that topped out with the soft drop held changes nothing.
  t.seat((boards, state) => {
    reset(boards, state);
    Object.assign(boards[1], {
      grid: TOPPED_OUT, piece: pieceOn(e, ...IN_THE_CORNER, FLOOR), lockTimer: 10,
      softDropping: true, softDropSpeed: 5, softDropDeadlineMs: 300
    });
  });
  t.update();
  t.op('softEnd', 2);
}

function koSimultaneous(t) {
  const e = t.engine;
  t.seat((boards, state) => {
    reset(boards, state);
    for (const b of [boards[0], boards[1]]) {
      b.grid = TOPPED_OUT;
      b.piece = pieceOn(e, ...IN_THE_CORNER, FLOOR);
    }
    boards[1].lockTimer = 10;
  });
  // 1 dies from its own hard drop, 2 under gravity: both KOs come with one update.
  t.input(1, 'hard_drop');
  t.updates(3);
}

function koDraw(t) {
  const e = t.engine;
  t.seat((boards, state) => {
    reset(boards, state);
    for (const b of boards) {
      b.grid = TOPPED_OUT;
      b.piece = pieceOn(e, ...IN_THE_CORNER, FLOOR);
      b.lockTimer = 10;
      b.lines = 4;
    }
  });
  t.updates(3);
}

function koSolo(t) {
  t.seat(([b]) => { b.grid = TOPPED_OUT; b.piece = pieceOn(t.engine, ...IN_THE_CORNER, 12); });
  t.until((events) => events.some((ev) => ev.type === 'game_end'), 20);
  t.updates(2);
}

function pause(t) {
  // 1 is in a clear hold with its hard drop cooldown running; 2 is soft-dropping
  // with a batch on its way.
  t.seat((boards) => {
    seatClear(t.engine, boards[0], SINGLE);
    boards[1].queue = [{ gap: 2, lines: 1, msLeft: 300, senderId: 1 }];
  });
  t.input(1, 'hard_drop');
  t.op('soft', 2, 6);
  t.updates(2);
  t.op('pause');
  t.op('pause');
  // Time stands still: gravity, the clear hold, the soft drop deadline, the hard
  // drop cooldown, the garbage queue, the clock.
  t.updates(30);
  // Inputs are not gated on pause in the engine (the hosts do that).
  t.input(1, 'hard_drop');
  t.input(2, 'hold', 'left', 'rotate_cw', 'hard_drop', 'hard_drop');
  t.updates(5, 50);
  t.op('resume');
  t.op('resume');
  t.updates(30);
  t.input(2, 'hard_drop');
  t.updates(10);
}

function rekey(t) {
  const e = t.engine;
  // 1 sends a double at 2 and still has its hard drop cooldown running.
  t.seat((boards, state) => { reset(boards, state); seatClear(e, boards[0], DOUBLE); });
  t.input(1, 'hard_drop');
  t.updates(3);
  t.op('rekey', 1, 11);        // the sender: 2's batch now names 11
  t.input(1, 'left');          // the old id owns nothing any more
  t.input(11, 'left', 'hard_drop');
  t.op('rekey', 2, 12);        // the target: its queue moves with it
  t.op('rekey', 11, 11);       // refused: same id
  t.op('rekey', 3, 12);        // refused: taken
  t.op('rekey', 99, 5);        // refused: nobody
  t.updates(30);
  // 12 answers with a triple while the batch is still in flight.
  t.seat((boards) => { seatClear(e, boards[1], TRIPLE); });
  t.input(12, 'hard_drop');
  t.op('rekey', 3, 1);         // a freed id can be taken again
  t.op('rekey', 11, 2);
  t.until(() => t.game.boards.get(2).pendingGarbage.length > 0);
  t.input(2, 'hard_drop');
  t.updates(5);
}

function lateJoin(t) {
  // The engine seats nobody mid-match: an id without a board changes nothing.
  t.updates(5);
  for (const id of [3, 0, -1]) {
    t.input(id, 'left', 'rotate_cw', 'hard_drop', 'hold');
    t.op('soft', id, 5);
    t.update();
    t.op('softEnd', id);
    t.op('garbage', id, 2, 4);
    t.op('rekey', id, 7);
  }
  t.input(1, 'hard_drop');
  t.updates(5);
  // A rekey takes the hard drop cooldown along: whoever gets the freed id next
  // does not inherit it.
  t.op('rekey', 1, 5);
  t.op('rekey', 2, 1);
  t.input(1, 'hard_drop');
}

function frameClock(t) {
  const e = t.engine;
  t.op('frame', 1000.5);       // prime: no time passes
  t.op('frame', 1017.2);
  t.op('frame', 1017.2);       // same timestamp: no update at all
  t.op('frame', 1010);         // backwards: clamped to 0, and the clock follows it back
  t.op('frame', 1026.7);
  t.op('frame', 1200);         // a stall: 50 ms at most
  t.op('frame', 1250);         // exactly the cap
  t.op('frame', 1300.000001);
  // Events of inputs wait for the next frame, even a 0 ms one.
  t.input(1, 'hard_drop');
  t.op('frame', 1300.000001);
  t.op('resetClock');
  t.op('frame', 9000);         // primed again: the gap is not played
  t.op('frame', 9016.666666666666);
  t.op('pause');
  t.op('frame', 9033.333333333332);
  t.op('frame', 9050);
  t.op('resume');
  t.op('frame', 9066.666666666666);
  // A clear: lineClear, then playerState from the state after the update.
  t.seat((boards, state) => { reset(boards, state); seatClear(e, boards[0], TRIPLE); });
  t.input(1, 'hard_drop');
  let now = 9083;
  for (; now < 9600; now += 16.7) t.op('frame', now);
  // 2 tops out by a hold: unseen by a 0 ms frame, reported by the next real one,
  // together with the end of the game.
  t.seat((boards) => { boards[1].grid = TOPPED_OUT; boards[1].piece = pieceOn(e, ...IN_THE_CORNER, 10); });
  t.op('frame', now);
  t.input(2, 'hold');
  t.op('frame', now);
  t.op('frame', now + 16.7);
  t.op('frame', now + 33.4);
  t.op('frame', now + 33.4);
}

function garbageAttack(t) {
  const e = t.engine;
  const low = fillCols(EMPTY, [0], 17), high = fillCols(EMPTY, [0, 1], 15);
  const attack = (setup) => {
    t.seat((boards, state) => { reset(boards, state); setup(boards, state); });
    t.input(1, 'hard_drop');
    t.updates(30);
  };
  // All stacks level: the first other seat is the target.
  attack((boards) => seatClear(e, boards[0], DOUBLE));
  // The lowest stack is the target.
  attack((boards) => {
    seatClear(e, boards[0], TRIPLE);
    boards[1].grid = high;
    boards[2].grid = low;
  });
  // One cell is a stack: the empty board next to it is lower.
  attack((boards) => {
    seatClear(e, boards[0], DOUBLE);
    boards[1].grid = fillCols(EMPTY, [8], FLOOR);
  });
  // Equal stacks: the earlier seat.
  attack((boards) => {
    seatClear(e, boards[0], DOUBLE);
    boards[1].grid = high;
    boards[2].grid = low;
    boards[3].grid = fillCols(EMPTY, [7], 17);
  });
  // A dead seat is never the target, however low its stack.
  attack((boards, state) => {
    seatClear(e, boards[0], TRIPLE);
    boards[1].alive = false;
    boards[1].koEmitted = true;
    state.aliveCount = 3;
    boards[2].grid = low;
    boards[3].grid = high;
  });
  // The whole pipeline: 580 ms flight and 3000 ms countdown in the queue, then
  // pending on the board, then up with the target's next lock.
  t.seat((boards, state) => { reset(boards, state); seatClear(e, boards[0], TRIPLE); });
  t.input(1, 'hard_drop');
  t.updates(60);
  t.seat((boards) => seatClear(e, boards[0], DOUBLE));
  t.input(1, 'hard_drop');
  t.until(() => t.game.boards.get(2).pendingGarbage.length === 2);
  t.input(2, 'hard_drop');
  t.updates(20);
  // A batch that lands during the target's clear hold rises when the hold ends.
  // It lands on the update that brings its time to exactly zero.
  t.seat((boards, state) => {
    reset(boards, state);
    seatClear(e, boards[1], SINGLE);
    boards[1].queue = [{ gap: 3, lines: 3, msLeft: 200, senderId: 1 }];
  });
  t.input(2, 'hard_drop');
  t.updates(30, 20);
  // Two batches landing with the same update stay in the order they were sent.
  t.seat((boards, state) => {
    reset(boards, state);
    boards[0].queue = [{ gap: 1, lines: 1, msLeft: 10, senderId: 2 }, { gap: 5, lines: 2, msLeft: 12, senderId: 3 }];
  });
  t.update();
  // A batch for a seat that died in the meantime is dropped.
  t.seat((boards, state) => {
    reset(boards, state);
    boards[2].grid = TOPPED_OUT;
    boards[2].piece = pieceOn(e, ...IN_THE_CORNER, FLOOR);
    boards[2].lockTimer = 20;
    boards[2].queue = [{ gap: 0, lines: 3, msLeft: 60, senderId: 4 }];
  });
  t.updates(8);
  // A single brings a full hidden row down into view, where it waits for the next
  // lock: a triple then clears, and sends, four lines.
  t.seat((boards, state) => {
    reset(boards, state);
    boards[0].grid = fillRows(EMPTY, [3]);
    seatClear(e, boards[0], SINGLE);
  });
  t.input(1, 'hard_drop');
  t.updates(30);
  t.seat((boards) => seatClear(e, boards[0], TRIPLE));
  t.input(1, 'hard_drop');
  t.updates(30);
  // Every other seat already topped out by its own input, the KOs still owed:
  // there is no target, so nothing is sent and no gap is drawn.
  t.seat((boards, state) => {
    reset(boards, state);
    seatClear(e, boards[0], TRIPLE);
    for (const b of boards.slice(1)) b.alive = false;
  });
  t.input(1, 'hard_drop');
  // Seated back to life, the next attack gets the gap the unsent one would have had.
  t.seat((boards, state) => { reset(boards, state); seatClear(e, boards[0], DOUBLE); });
  t.input(1, 'hard_drop');
  t.seat((boards) => { for (const b of boards.slice(1)) b.alive = false; });
  t.updates(3);
}

function garbageDefence(t) {
  const e = t.engine;
  const pending = (...lines) => lines.map((n, i) => ({ gap: (2 + 3 * i) % COLS, lines: n }));
  const queue = (...lines) => lines.map((n, i) => ({ gap: (1 + 4 * i) % COLS, lines: n, msLeft: 1500 + 700 * i, senderId: 2 + i % 2 }));
  const defend = (clear, edit) => {
    t.seat((boards, state) => {
      reset(boards, state);
      seatClear(e, boards[0], clear);
      edit(boards[0]);
    });
    t.input(1, 'hard_drop');
    t.updates(30);
  };
  // Garbage already pending on the board is cancelled first, front first, and
  // does not weaken the attack...
  defend(SINGLE, (b) => { b.pending = pending(2, 3); });
  defend(DOUBLE, (b) => { b.pending = pending(1, 3); });
  defend(DOUBLE, (b) => { b.pending = pending(5); });
  defend(TRIPLE, (b) => { b.pending = pending(3); });
  defend(TRIPLE, (b) => { b.pending = pending(1, 1, 1, 2); });
  // ...while garbage still in the queue is cancelled next, and does.
  defend(SINGLE, (b) => { b.queue = queue(2, 3); });
  defend(DOUBLE, (b) => { b.queue = queue(1, 3); });
  defend(DOUBLE, (b) => { b.queue = queue(2); });
  defend(TRIPLE, (b) => { b.queue = queue(3); });
  defend(TRIPLE, (b) => { b.queue = queue(1); });
  defend(TRIPLE, (b) => { b.queue = queue(1, 3); });
  defend(TRIPLE, (b) => { b.queue = queue(5); });
  // Both at once: the board's share of the defence is spent first.
  defend(TRIPLE, (b) => { b.pending = pending(1); b.queue = queue(1, 2); });
  defend(TRIPLE, (b) => { b.pending = pending(2); b.queue = queue(3); });
  defend(DOUBLE, (b) => { b.pending = pending(1); b.queue = queue(1, 1); });
  defend(SINGLE, (b) => { b.pending = pending(1); b.queue = queue(2); });
}

function garbageRise(t) {
  const e = t.engine;
  // Odd columns one cell high: a garbage row under them completes a zigzag when
  // its gap is in an odd column, so the gap moves one column on.
  const comb = fillCols(EMPTY, [1, 3, 5, 7], FLOOR);
  const rise = (grid, pending) => {
    t.seat((boards, state) => {
      reset(boards, state);
      boards[0].grid = grid;
      boards[0].pending = pending;
    });
    t.input(1, 'right', 'right', 'right', 'hard_drop');
    t.updates(10);
  };
  for (let gap = 0; gap < COLS; gap++) rise(comb, [{ gap, lines: 1 }]);
  for (const gap of [3, 4, 7]) rise(comb, [{ gap, lines: 3 }]);
  // Batches rise in the order they landed, each against the grid the last one left.
  rise(comb, [{ gap: 1, lines: 1 }, { gap: 6, lines: 2 }, { gap: 6, lines: 1 }]);
  rise(fillCols(EMPTY, [0, 2, 4, 6, 8], FLOOR), [{ gap: 5, lines: 2 }, { gap: 8, lines: 1 }]);
  // Under a tall stack the top rows are pushed off the board and lost.
  t.seat((boards, state) => {
    reset(boards, state);
    boards[0].grid = fillCols(EMPTY, [0, 1, 2, 6, 7], 4);
    boards[0].pending = [{ gap: 4, lines: 3 }, { gap: 2, lines: 3 }];
    boards[0].piece = pieceOn(e, 'I3', 1, 4, FLOOR);
  });
  t.input(1, 'hard_drop');
  t.updates(10);
  // More lines than the board has rows.
  t.op('garbage', 2, 25, 3);
  t.input(2, 'hard_drop');
  t.updates(3);
  // A full row in the buffer is no clear, so it does not count when the gap is
  // chosen.
  t.seat((boards, state) => {
    reset(boards, state);
    boards[0].grid = fillRows(comb, [3]);
    boards[0].pending = [{ gap: 1, lines: 1 }];
    boards[0].piece = pieceOn(e, ...IN_THE_CORNER, 10);
  });
  t.input(1, 'hard_drop');
  t.updates(3);
  // At the end of a clear hold the garbage rises first and the piece spawns into
  // what is left: here it tops out.
  t.seat((boards, state) => {
    reset(boards, state);
    boards[0].grid = fillCols(EMPTY, [3, 4, 5], 2);
    seatClear(e, boards[0], SINGLE);
    boards[0].pending = [{ gap: 0, lines: 3 }];
  });
  t.input(1, 'hard_drop');
  t.updates(9, 50);
}

// Random reachable-looking states, random presses. No lines to speak of, but
// every odd corner of moving, kicking, locking and rising.
function fuzz(t) {
  const { rng, engine } = t;
  const int = (n) => Math.floor(rng() * n);
  const fits = (grid, blocks) => blocks.every(([col, row]) =>
    col >= 0 && col < COLS && row >= 0 && row < ROWS && grid[row * COLS + col] === '0');
  const ids = t.game.playerIds;
  for (let episode = 0; episode < 220; episode++) {
    t.seat((boards, state) => {
      reset(boards, state);
      for (const b of boards) {
        const cells = [];
        for (let col = 0; col < COLS; col++) {
          for (let row = ROWS - int(episode % 4 === 0 ? 17 : 9); row < ROWS; row++) if (rng() > 0.15) cells.push([col, row]);
        }
        b.grid = setCells(EMPTY, cells, rng() < 0.3 ? 9 : 1 + int(6));
        do {
          const type = TYPES[int(6)];
          b.piece = pieceAt(type, int(engine.Piece.PIECE_ROTATIONS[type].length), int(COLS), int(18));
        } while (!fits(b.grid, pieceBlocks(engine, b.piece)));
        b.piece.anchorY += int(2);
        const grounded = !fits(b.grid, pieceBlocks(engine, { ...b.piece, anchorRow: b.piece.anchorRow + 1 }));
        b.lockTimer = grounded && rng() < 0.7 ? 1 + int(500) : null;
        b.lockResets = int(11);
        b.gravityCounter = Math.round(rng() * 4000) / 1000;
        b.rotatedSinceLastDrop = rng() < 0.3;
        b.hold = rng() < 0.5 ? TYPES[int(6)] : null;
        b.holdUsed = rng() < 0.3;
        b.lines = int(170);
        b.cooldown = rng() < 0.3 ? 1 + int(150) : 0;
        if (rng() < 0.3) Object.assign(b, { softDropping: true, softDropSpeed: 1 + int(20), softDropDeadlineMs: 1 + int(300) });
        b.pending = Array.from({ length: int(3) }, () => ({ gap: int(COLS), lines: 1 + int(3) }));
        b.queue = Array.from({ length: int(3) }, (_, i) => ({
          gap: int(COLS), lines: 1 + int(3), msLeft: 1 + i * 1500 + int(1500), senderId: ids.find((id) => id !== b.id)
        }));
      }
    });
    for (let n = 15 + int(25); n > 0; n--) {
      const id = ids[int(ids.length)];
      const r = rng();
      if (r < 0.2) t.input(id, 'left');
      else if (r < 0.4) t.input(id, 'right');
      else if (r < 0.62) t.input(id, 'rotate_cw');
      else if (r < 0.66) t.input(id, 'hold');
      else if (r < 0.71) t.input(id, 'hard_drop');
      else if (r < 0.75) t.op('soft', id, rng() < 0.2 ? null : 1 + int(20));
      else if (r < 0.77) t.op('softEnd', id);
      else t.update([0, 4.2, 1000 / 120, F, 16.667, 20, 33.3, 50][int(8)]);
    }
  }
}

// ---------------------------------------------------------------------------
// AI-played matches
// ---------------------------------------------------------------------------

const style = (o) => ({ weights: STEADY, think: 0, step: 0, drops: ['hard'], speeds: [20], hold: 0, noise: 0, giveUpAt: Infinity, ...o });
const ALL_SPEEDS = [3, 4, 5, 6, 7, 8, 9, 10, 20, null];
const HUMAN = { think: 6, step: 3, drops: ['hard', 'soft', 'soft', 'softOnce', 'softHard', 'wait'], speeds: ALL_SPEEDS, hold: 0.08 };

const DELTAS = {
  sixty: () => () => F,
  fifty: () => () => 20,
  hitches: () => { let i = 0; return () => [16, 16, 33, 16, 50][i++ % 5]; },
  jitter: (rng) => () => Math.round((16.667 + (rng() - 0.5) * 3) * 1000) / 1000,
  fast: () => () => 1000 / 120
};

// Play until the game ends. `at` maps a frame number to something that happens
// before that frame's presses: a rekey, a pause.
function match({ styles, delta, clock = 'update', at = {} }) {
  return (t) => {
    const { game, engine } = t;
    const players = styles.map((s, i) => createPlayer(i + 1, s, t.rng() * 0x100000000));
    const nextDelta = DELTAS[delta](t.rng);
    const seen = (events) => {
      for (const e of events) {
        if (e.type === 'piece_lock') players.find((p) => p.id === e.playerId).pieceLocked();
      }
    };
    let now = 5000.4;
    const step = (frame) => {
      if (clock === 'update') return seen(t.update(nextDelta()));
      // A display's frame timestamps: 0.1 ms steps, now and then a repeat, one
      // that runs backwards, or a stall.
      now += frame % 53 === 52 ? 0 : frame % 211 === 210 ? -5 : frame % 97 === 96 ? 180 : 16.6 + Math.floor(t.rng() * 3) / 10;
      seen(t.op('frame', now));
    };
    if (clock === 'frame') t.op('frame', now);
    for (let frame = 0; !game.ended; frame++) {
      if (frame > 30000) throw new Error('match never ended');
      if (at[frame]) at[frame](t, players);
      for (const player of players) {
        for (const op of uncounted(() => player.act(game, engine))) seen(t.op(...op));
      }
      step(frame);
    }
    for (let frame = 0; frame < 3; frame++) step(frame);
  };
}

const rekeyAt = (index, newId) => (t, players) => {
  t.op('rekey', players[index].id, newId);
  players[index].id = newId;
};
const pauseFor = (frames) => (t) => {
  t.op('pause');
  for (let i = 0; i < frames; i++) t.update();
  t.op('resume');
};

// ---------------------------------------------------------------------------
// The corpus
// ---------------------------------------------------------------------------

// `levels` are the start levels of seats 1..n. `sparse` leaves the state off the
// lines with events: the long traces carry it every stateEvery-th line only.
const SCENARIOS = [
  { name: 'golden-updates', seed: 534, levels: [1, 1], stateEvery: 25, play: goldenTimeline('update') },
  { name: 'golden-frames', seed: 534, levels: [1, 1], stateEvery: 25, play: goldenTimeline('frame') },
  { name: 'gravity-levels', seed: 3, levels: [1], stateEvery: 50, play: gravityLevels },
  { name: 'gravity-lock', seed: 7, levels: [1], stateEvery: 20, play: gravityLock },
  { name: 'soft-drop', seed: 42, levels: [1, 7, 15], stateEvery: 20, play: softDrop },
  { name: 'rotations', seed: 1, levels: [1], stateEvery: 10, play: rotations },
  { name: 'moves', seed: 12345, levels: [1], stateEvery: 10, play: moves },
  { name: 'hold', seed: 0xC0FFEE, levels: [1], stateEvery: 1, play: hold },
  { name: 'hard-drop', seed: 534, levels: [1], stateEvery: 1, play: hardDrop },
  { name: 'clears', seed: 7, levels: [1], stateEvery: 5, play: clears },
  { name: 'ko', seed: 7, levels: [1, 1, 1, 1], stateEvery: 1, play: ko },
  { name: 'ko-simultaneous', seed: 0, levels: [1, 1, 1], stateEvery: 1, play: koSimultaneous },
  { name: 'ko-draw', seed: 0x80000000, levels: [1, 1], stateEvery: 1, play: koDraw },
  { name: 'ko-solo', seed: 0xFFFFFFFF, levels: [9], stateEvery: 20, play: koSolo },
  { name: 'pause', seed: 42, levels: [1, 3], stateEvery: 5, play: pause },
  { name: 'rekey', seed: 7, levels: [1, 1, 1], stateEvery: 10, play: rekey },
  { name: 'late-join', seed: 1, levels: [1, 1], stateEvery: 1, play: lateJoin },
  { name: 'frame-clock', seed: 534, levels: [1, 1], stateEvery: 5, play: frameClock },
  { name: 'garbage-attack', seed: 12345, levels: [1, 1, 1, 1], stateEvery: 30, play: garbageAttack },
  { name: 'garbage-defence', seed: 42, levels: [1, 1, 1], stateEvery: 30, play: garbageDefence },
  { name: 'garbage-rise', seed: 0xC0FFEE, levels: [1, 1, 1], stateEvery: 20, play: garbageRise },
  { name: 'fuzz', seed: 2026, levels: [1, 1], stateEvery: 200, sparse: true, play: fuzz },
  ...[
    { name: 'ai-1p-level1', seed: 101, levels: [1], delta: 'sixty',
      styles: [style({ ...HUMAN, think: 2, step: 1, drops: ['hard', 'hard', 'soft'], giveUpAt: 3600 })] },
    { name: 'ai-1p-level6', seed: 106, levels: [6], delta: 'fifty', styles: [style({ ...HUMAN, giveUpAt: 3000 })] },
    { name: 'ai-1p-level11', seed: 111, levels: [11], delta: 'jitter',
      styles: [style({ ...HUMAN, think: 3, step: 2, drops: ['wait', 'wait', 'soft', 'hard'], giveUpAt: 3000 })] },
    { name: 'ai-1p-level15', seed: 115, levels: [15], delta: 'hitches',
      styles: [style({ think: 1, step: 1, drops: ['wait', 'hard'], hold: 0.05, giveUpAt: 2400 })] },
    { name: 'ai-2p', seed: 202, levels: [1, 1], delta: 'sixty', at: { 700: rekeyAt(1, 9), 1500: rekeyAt(0, 2) },
      styles: [style({ weights: STACKER, think: 2, step: 1, giveUpAt: 2600 }), style({ ...HUMAN, giveUpAt: 2300 })] },
    { name: 'ai-3p', seed: 303, levels: [1, 6, 11], delta: 'sixty', clock: 'frame',
      styles: [
        style({ weights: STACKER, think: 3, step: 2, giveUpAt: 2400 }),
        style({ ...HUMAN, giveUpAt: 1900 }),
        style({ think: 2, step: 1, drops: ['wait', 'hard'], giveUpAt: 1500 })
      ] },
    { name: 'ai-4p', seed: 404, levels: [1, 6, 11, 15], delta: 'jitter', at: { 900: pauseFor(40) },
      styles: [
        style({ weights: STACKER, think: 1, step: 1, giveUpAt: 2500 }),
        style({ ...HUMAN, giveUpAt: 2100 }),
        style({ weights: STACKER, think: 4, step: 2, drops: ['hard', 'soft'], speeds: ALL_SPEEDS, giveUpAt: 1700 }),
        style({ think: 1, step: 1, noise: 0.3, giveUpAt: 1200 })
      ] },
    // From five seats on: every other one a stacker, every few a human, the last
    // one careless, each giving up a little earlier than the one before.
    { name: 'ai-5p', seed: 505, levels: [2, 4, 8, 12, 14], delta: 'fifty',
      styles: [1900, 1600, 1300, 1000, 700].map((giveUpAt, i) => style({
        ...(i % 2 ? HUMAN : {}), weights: i < 3 ? STACKER : STEADY, think: 2 + i, step: 1 + i % 3, noise: i === 4 ? 0.5 : 0, giveUpAt
      })) },
    { name: 'ai-6p', seed: 606, levels: [3, 3, 5, 9, 10, 13], delta: 'hitches', at: { 500: rekeyAt(3, 40) },
      styles: [2000, 1750, 1500, 1250, 1000, 750].map((giveUpAt, i) => style({
        ...(i % 3 === 1 ? HUMAN : {}), weights: i % 2 ? STEADY : STACKER, think: 1 + i, step: 1 + i % 2, noise: i === 5 ? 0.6 : 0, giveUpAt
      })) },
    { name: 'ai-7p', seed: 707, levels: [1, 2, 3, 5, 7, 9, 12], delta: 'fast',
      styles: [3600, 3200, 2800, 2400, 2000, 1600, 1200].map((giveUpAt, i) => style({
        ...(i % 3 === 2 ? HUMAN : {}), weights: i % 2 ? STEADY : STACKER, think: 4 + 2 * i, step: 2 + i % 3, noise: i === 6 ? 0.4 : 0, giveUpAt
      })) },
    { name: 'ai-8p', seed: 808, levels: [1, 1, 2, 4, 6, 8, 11, 15], delta: 'sixty', at: { 600: rekeyAt(7, 21), 1100: pauseFor(20) },
      styles: [2200, 2000, 1800, 1600, 1400, 1200, 1000, 800].map((giveUpAt, i) => style({
        ...(i % 4 === 1 ? HUMAN : {}), weights: i % 2 ? STEADY : STACKER, think: 1 + i, step: 1 + i % 3, noise: i === 7 ? 0.5 : 0, giveUpAt
      })) }
  ].map(({ name, seed, levels, ...played }) => ({ name, seed, levels, stateEvery: 200, sparse: true, play: match(played) }))
];

// ---------------------------------------------------------------------------
// Vectors
// ---------------------------------------------------------------------------

const SEEDS = [0, 1, 7, 42, 534, 12345, 0xC0FFEE, 0xFFFFFFFF, 0x80000000];

function vectors(engine) {
  const C = engine.constants;
  const { Piece, PIECE_ROTATIONS, KICKS, dropToFloor } = engine.Piece;
  const { mulberry32, Randomizer } = engine.Randomizer;
  const { PlayerBoard } = engine.PlayerBoard;
  const lines = [];
  const add = (kind, fields) => lines.push(canonicalStringify({ kind, ...fields }));
  const take = (n, next) => Array.from({ length: n }, next);
  const pairs = (cells) => cells.map((c) => [c.q, c.r]);
  const toRows = (grid) => Array.from({ length: ROWS }, (_, r) => Array.from(grid.slice(r * COLS, (r + 1) * COLS), Number));
  const toGrid = (rows) => rows.map((row) => row.join('')).join('');

  // Every plain value constants.js exports.
  add('constants', { values: Object.fromEntries(Object.entries(C).filter(([, v]) => typeof v !== 'function')) });

  for (const seed of SEEDS) {
    const raw = mulberry32(seed);
    add('rng', { seed, u32: take(32, () => raw() * 4294967296) });
    const bag = new Randomizer(seed);
    add('bag', { seed, pieces: take(36, () => bag.next()) });
    // The garbage stream of a game with this seed, as gap columns.
    const gaps = mulberry32(seed ^ 0x47617262);
    add('gaps', { seed, gaps: take(32, () => Math.floor(gaps() * C.COLS)) });
  }

  for (const type of C.PIECE_TYPES) add('rotations', { type, typeId: C.PIECE_TYPE_TO_ID[type], cells: PIECE_ROTATIONS[type].map(pairs) });
  add('kicks', { kicks: KICKS });

  // Where a piece is constructed, and where it stands after the spawn pre-drop
  // on an empty board.
  for (const type of C.PIECE_TYPES) {
    const made = new Piece(type);
    const board = new PlayerBoard(1, 0, 1);
    board.nextPieces[0] = type;
    board.spawnPiece();
    const at = (p) => ({ anchorCol: p.anchorCol, anchorRow: p.anchorRow, anchorY: p._anchorY, blocks: p.getAbsoluteBlocks() });
    add('spawn', { type, constructed: at(made), spawned: at(board.currentPiece) });
  }
  // Absolute blocks, including anchors left of and above the board, where the
  // row arithmetic runs on negative numbers.
  for (const type of C.PIECE_TYPES) {
    for (let rot = 0; rot < PIECE_ROTATIONS[type].length; rot++) {
      for (const anchorCol of [-2, -1, 0, 1, 8]) {
        for (const anchorRow of [-1, 6]) add('blocks', { type, rot, anchorCol, anchorRow, blocks: pieceBlocks(engine, { type, rot, anchorCol, anchorRow }) });
      }
    }
  }

  // Updates of exactly one logic frame until the piece moves down a row: the
  // gravity table as the engine plays it, plain and under every soft drop speed.
  const framesPerRow = (level, speed) => {
    const board = new PlayerBoard(1, 0, level);
    board.spawnPiece();
    const row = board.currentPiece.anchorRow;
    let frames = 0;
    while (board.currentPiece.anchorRow === row && frames < 100) {
      if (speed !== null) board.softDropStart(speed);
      board.tick(F);
      frames++;
    }
    return frames;
  };
  const levels = take(20, (_, i) => i + 1);
  for (const speed of [null, ...levels]) add('gravity', { speed, frames: levels.map((level) => framesPerRow(level, speed)) });

  const rng = makeRng(0xC0FFEE);
  const int = (n) => Math.floor(rng() * n);
  const filled = (rows) => (col, row) => rows[row][col] !== 0;

  // Line detection on stacks of full rows with odd columns pushed up half a
  // step here and there (so both zigzag directions and their overlaps occur),
  // then a few holes.
  for (let i = 0; i < 240; i++) {
    const rows = toRows(EMPTY);
    const top = 3 + int(15);
    for (let col = 0; col < COLS; col++) {
      const shift = (col & 1) && rng() < 0.6 ? 1 : 0;
      for (let row = top - shift; row < ROWS - shift; row++) rows[row][col] = 1 + int(6);
    }
    for (let holes = int(7); holes > 0; holes--) rows[top + int(ROWS - top)][int(COLS)] = 0;
    const clear = C.findClearableZigzags(C.COLS, C.TOTAL_ROWS, filled(rows), null, C.BUFFER_ROWS);
    add('zigzag', {
      grid: toGrid(rows), lines: clear.linesCleared, cells: clear.clearCells,
      near: C.findNearClearZigzags(C.COLS, C.TOTAL_ROWS, filled(rows), C.BUFFER_ROWS)
    });
  }

  const randomStack = () => {
    const rows = toRows(EMPTY);
    for (let col = 0; col < COLS; col++) {
      for (let row = ROWS - int(14); row < ROWS; row++) if (rng() > 0.2) rows[row][col] = 1 + int(6);
    }
    return rows;
  };

  // The ghost projection of a piece anywhere it fits.
  for (let i = 0; i < 240; i++) {
    const rows = randomStack();
    let piece, p;
    do {
      const type = C.PIECE_TYPES[int(6)];
      piece = { type, rot: int(PIECE_ROTATIONS[type].length), anchorCol: int(COLS), anchorRow: int(ROWS) };
      p = new Piece(type);
      for (let r = 0; r < piece.rot; r++) p.rotateCW();
      p.anchorCol = piece.anchorCol;
      p.anchorRow = piece.anchorRow;
    } while (!p.getAbsoluteBlocks().every(([col, row]) => col >= 0 && col < COLS && row >= 0 && row < ROWS && rows[row][col] === 0));
    add('dropToFloor', { grid: toGrid(rows), piece, anchorRow: dropToFloor(p, rows, C.TOTAL_ROWS, C.COLS).anchorRow });
  }

  // Garbage rising under a stack, with the gap moved where it would clear a line.
  for (let i = 0; i < 240; i++) {
    const board = new PlayerBoard(1, 0, 1);
    board.grid = randomStack();
    if (i % 3 === 0) for (let col = 1; col < COLS; col += 2) board.grid[FLOOR][col] = 9;
    const grid = toGrid(board.grid);
    const n = i % 40 === 39 ? 25 : 1 + int(4), gap = int(COLS);
    board.applyGarbage(n, gap);
    add('garbageGap', { grid, lines: n, gap, after: toGrid(board.grid) });
  }

  // The clear preview: the lines a ghost would complete, and not the ones that
  // are full without it.
  for (let i = 0; i < 120; i++) {
    const type = C.PIECE_TYPES[int(6)];
    const ghost = pieceOn(engine, type, int(PIECE_ROTATIONS[type].length), 1 + int(7), FLOOR - int(3));
    const blocks = pieceBlocks(engine, ghost);
    let grid = fillRows(EMPTY, [15, 16, 17, 18], 1 + int(6));
    if (rng() < 0.5) grid = setCells(grid, [1, 3, 5, 7].map((col) => [col, 14]), 9);
    for (let holes = int(4); holes > 0; holes--) grid = setCells(grid, [[int(COLS), 15 + int(4)]], 0);
    grid = setCells(grid, blocks, 0);
    const rows = toRows(grid);
    const ghosted = (col, row) => blocks.some((b) => b[0] === col && b[1] === row);
    const clear = C.findClearableZigzags(C.COLS, C.TOTAL_ROWS, (col, row) => filled(rows)(col, row) || ghosted(col, row), ghosted, C.BUFFER_ROWS);
    add('preview', { grid, piece: ghost, lines: clear.linesCleared, cells: clear.clearCells });
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Record, check, coverage
// ---------------------------------------------------------------------------

// Every file of the corpus, name -> text, and what the ops made the engine do.
export function recordAll(engine) {
  counts = {};
  watch(engine);
  const files = new Map([['vectors.jsonl', uncounted(() => vectors(engine))]]);
  for (const scenario of SCENARIOS) files.set(scenario.name + '.jsonl', record(engine, scenario));
  const reached = counts;
  counts = null;
  // The ops alone must reproduce every line: nothing the recorder or the AI did
  // on the side may have moved the game.
  const bad = replayAll(engine, files);
  if (bad) throw new Error('the recording does not replay\n' + bad);
  reached.garbageDropped = reached.garbageReady - reached.garbageLanded;
  return { files, counts: reached };
}

export function committedFiles() {
  return new Map(fs.readdirSync(CORPUS_DIR).sort().map((name) => [name, fs.readFileSync(path.join(CORPUS_DIR, name), 'utf8')]));
}

// Replay the committed corpus against `engine`. Returns the first difference as
// text, or null. An engine that throws has diverged too.
export function replayAll(engine, files = committedFiles()) {
  for (const [name, text] of files) {
    try {
      if (name === 'vectors.jsonl') {
        const recorded = vectors(engine);
        if (recorded !== text) return 'MISMATCH vectors.jsonl ' + firstDifference(text, recorded);
      } else {
        const bad = replay(engine, text);
        if (bad) return `MISMATCH ${name}:${bad.line} op ${clip(JSON.stringify(bad.op))}\n  committed ${clip(bad.want)}\n  replayed  ${clip(bad.got)}`;
      }
    } catch (err) {
      return `MISMATCH ${name}: the engine threw ${err.message}`;
    }
  }
  return null;
}

function clip(line) {
  return line.length > 400 ? line.slice(0, 400) + '...' : line;
}

function firstDifference(want, got) {
  const a = want.split('\n'), b = got.split('\n');
  let i = 0;
  while (a[i] === b[i]) i++;
  return `line ${i + 1}\n  committed ${clip(a[i] || '')}\n  recorded  ${clip(b[i] || '')}`;
}

// Blocks of the engine the corpus cannot execute, as "file function: the source
// line the block starts on". Every other block must run.
const UNREACHED = [
  // Not on the wire: only rotate_cw reaches the engine, nothing removes a player
  // mid-match, and no caller asks for the ghost row.
  'Piece.js rotateCCW: rotateCCW() {',
  'PlayerBoard.js rotateCCW: rotateCCW() {',
  "PlayerBoard.js _tryRotate: if (dir === 'cw') test.rotateCW(); else test.rotateCCW();",
  'PlayerBoard.js getGhostY: getGhostY() {',
  'GarbageManager.js removePlayer: removePlayer(playerId) {',
  // Renderer-side: the board geometry.
  'constants.js computeHexGeometry: function computeHexGeometry(boardCols, visRows, cellSize) {',
  'constants.js computeHexOutlineVerts: function computeHexOutlineVerts(bx, by, hs, hexH, colW, cols, visRows, outset) {',
  // Defaults Game never leaves open: it always passes a seed, a start level (the
  // room keeps those in 1..15), the scan's first row, the stack heights and the
  // defence budget, and never an override.
  'Randomizer.js Randomizer: this.rng = seed != null ? mulberry32(seed) : Math.random;',
  'GarbageManager.js GarbageManager: this.rng = rng || Math.random;',
  'Game.js Game: if (seed == null) seed = (Math.random() * 0xFFFFFFFF) >>> 0;',
  'Game.js Game: const board = new PlayerBoard(id, seed, (opts && opts.startLevel) || 1);',
  'PlayerBoard.js PlayerBoard: this.startLevel = startLevel || 1;',
  'constants.js findClearableZigzags: var startRow = minRow != null ? minRow : 0;',
  'constants.js findNearClearZigzags: var startRow = minRow != null ? minRow : 0;',
  'GarbageManager.js _pickTarget: const height = getStackHeight ? getStackHeight(playerId) : 0;',
  'GarbageManager.js processLineClear: let defenseRemaining = defenseLines != null ? defenseLines : linesCleared;',
  'GarbageManager.js processLineClear: const garbageLines = garbageOverride != null ? garbageOverride : (GARBAGE_TABLE[linesCleared] != null ? GARBAGE_TABLE[linesCleared] : linesCleared);',
  // ...nor a clear of no lines.
  'GarbageManager.js processLineClear: if (linesCleared === 0) return { sent: 0, cancelled: 0, deliveries: [] };',
  // Guards against states the callers rule out first: a scan from the buffer
  // row never leaves the board, a zigzag has a cell in every column, a board
  // without a piece is clearing or dead, a dead board is not ticked, an ended
  // game is not updated, a rekey is checked by Game, and a queue is never
  // longer than its total says.
  'constants.js checkZigzag: if (row < 0 || row >= totalRows) return null;',
  'constants.js scan: if (row < 0 || row >= totalRows) return;',
  'PlayerBoard.js lockPiece: if (!this.currentPiece) return;',
  'PlayerBoard.js _isOnSurface: if (!this.currentPiece) return false;',
  'PlayerBoard.js _preDropToVisible: if (!this.currentPiece) return;',
  'PlayerBoard.js _resetLockTimerIfOnSurface: if (!this.currentPiece) return;',
  'PlayerBoard.js tick: if (!this.alive) return null;',
  'PlayerBoard.js tick: if (!this.currentPiece) return null;',
  'PlayerBoard.js _finishClearLines: if (!this.clearingCells) return;',
  'PlayerBoard.js _finishClearLines: if (!cleared) continue;',
  'GarbageManager.js rekeyMapPreservingOrder: if (!map.has(oldId)) return;',
  'GarbageManager.js rekeyPlayer: if (oldId === newId) return;',
  'GarbageManager.js tick: this._pendingTotals.set(playerId, (this._pendingTotals.get(playerId) || 0) - queue[i].lines);',
  'GarbageManager.js processLineClear: const senderQueue = this.queues.get(senderId) || [];',
  'GarbageManager.js processLineClear: this._pendingTotals.set(senderId, Math.max(0, (this._pendingTotals.get(senderId) || 0) - cancelled));',
  'Game.js getPlayerState: if (!board) return null;',
  'Game.js handleLineClear: clearCells: clearResult.clearCells || null',
  'Game.js checkWinCondition: if (this.ended) return;',
  // A board tick does not throw.
  'Game.js update: } catch (err) {'
];

function unexecuted(coverage, engine) {
  const found = [];
  for (const name of SIM_FILES) {
    const file = path.join(engine.dir, name + '.js');
    const source = fs.readFileSync(file, 'utf8');
    const sourceLines = source.split('\n');
    const script = coverage.find((s) => s.url === pathToFileURL(file).href);
    const dead = script.functions.flatMap((f) => f.ranges.filter((r) => r.count === 0).map((r) => ({ ...r, fn: f.functionName })))
      .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
    let end = 0;
    for (const range of dead) {
      if (range.endOffset <= end) continue;
      end = range.endOffset;
      const line = source.slice(0, range.startOffset).split('\n').length;
      found.push({
        key: `${name}.js ${range.fn}: ${sourceLines[line - 1].trim()}`,
        // The browser arm of a UMD wrapper: `: window.X` or `: (window.X = {})`.
        browser: /^:\s*\(?window\./.test(source.slice(range.startOffset, range.endOffset)),
        at: `${name}.js:${line}`
      });
    }
  }
  return found;
}

function coverageFailures(coverage, engine) {
  const blocks = unexecuted(coverage, engine).filter((b) => !b.browser);
  const keys = new Set(blocks.map((b) => b.key));
  return [
    ...blocks.filter((b) => !UNREACHED.includes(b.key)).map((b) => `never executed (${b.at}): ${b.key}`),
    ...UNREACHED.filter((key) => !keys.has(key)).map((key) => `UNREACHED names a block that runs or is gone: ${key}`)
  ];
}

function countFailures(reached) {
  return Object.entries(MINIMUMS).filter(([key, min]) => (reached[key] || 0) < min)
    .map(([key, min]) => `count ${key}: ${reached[key] || 0}, need ${min}`);
}

function main(args) {
  const flag = (name) => args.includes(name);
  const value = (name) => (flag(name) ? args[args.indexOf(name) + 1] : undefined);

  if (flag('--replay')) {
    const bad = replayAll(loadEngine(value('--engine')));
    if (bad) console.error(bad);
    else console.log('engine corpus: replay matches');
    process.exit(bad ? 1 : 0);
  }
  if (flag('--state')) {
    const [name, index] = args.slice(args.indexOf('--state') + 1);
    replay(loadEngine(), fs.readFileSync(path.join(CORPUS_DIR, name + '.jsonl'), 'utf8'), (i, trace) => {
      if (i === Number(index)) console.log(JSON.stringify(dumpState(trace.game)));
    });
    return;
  }

  // Block coverage has to be on before the engine is first loaded.
  const session = new inspector.Session();
  session.connect();
  const post = (method, params) => {
    let out;
    session.post(method, params, (err, result) => { if (err) throw err; out = result; });
    return out;
  };
  post('Profiler.enable');
  post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  const engine = loadEngine();
  const { files, counts: reached } = recordAll(engine);
  const coverage = post('Profiler.takePreciseCoverage').result;
  session.disconnect();

  const failures = [...countFailures(reached), ...coverageFailures(coverage, engine)];
  const bytes = [...files.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0);
  if (flag('--check')) {
    const committed = fs.existsSync(CORPUS_DIR) ? committedFiles() : new Map();
    for (const [name, text] of files) {
      if (!committed.has(name)) failures.push(`${name} is not committed`);
      else if (committed.get(name) !== text) failures.push(`${name} differs: ${firstDifference(committed.get(name), text)}`);
    }
    for (const name of committed.keys()) if (!files.has(name)) failures.push(`${name} is committed but no longer recorded`);
  }
  if (failures.length) {
    console.error(failures.join('\n'));
    console.error(`engine corpus: ${failures.length} failure(s)` + (flag('--check') ? '' : ', nothing written'));
    process.exit(1);
  }
  if (!flag('--check')) {
    fs.rmSync(CORPUS_DIR, { recursive: true, force: true });
    fs.mkdirSync(CORPUS_DIR, { recursive: true });
    for (const [name, text] of files) fs.writeFileSync(path.join(CORPUS_DIR, name), text);
  }
  console.log(`engine corpus: ${files.size} files, ${(bytes / 1e6).toFixed(1)} MB, ${flag('--check') ? 'identical to the committed files' : 'written'}`);
}

if (import.meta.main) main(process.argv.slice(2));
