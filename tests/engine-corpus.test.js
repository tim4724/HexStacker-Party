'use strict';

// What the engine corpus has to contain. A re-record keeps whatever lines it is given,
// so nothing else notices when a scenario stops reaching what it is there for.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'fixtures/engine');

const SCENARIOS = [
  'ai-1p-level1', 'ai-1p-level11', 'ai-1p-level15', 'ai-1p-level6', 'ai-2p', 'ai-3p', 'ai-4p', 'ai-5p',
  'ai-6p', 'ai-7p', 'ai-8p', 'clears', 'frame-clock', 'fuzz', 'garbage-attack', 'garbage-defence',
  'garbage-rise', 'golden-frames', 'golden-updates', 'gravity-levels', 'gravity-lock', 'hard-drop',
  'hold', 'ko', 'ko-draw', 'ko-simultaneous', 'ko-solo', 'late-join', 'moves', 'pause', 'rekey',
  'rotations', 'soft-drop', 'vectors'
];

const MINIMUMS = {
  piece_lock: 400, clear1: 30, clear2: 30, clear3: 10, clear4: 1, garbage_sent: 30, garbage_cancelled: 30,
  player_ko: 10, simultaneousKO: 1, game_end: 10, tenLockResets: 1, rises: 20,
  rekey: 3, pause: 1, garbage: 1, hold: 20, hard_drop: 200, rotate_cw: 200, softKeepSpeed: 1, softEnd: 1,
  frameZero: 10, frameBackward: 1, frameLong: 1, updateZero: 1,
  ...Object.fromEntries([3, 4, 5, 6, 7, 8, 9, 10, 20].map((speed) => ['softSpeed' + speed, 1])),
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => ['level' + (i + 1), 1])),
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['players' + (i + 1), 1])),
};

// Kicks, refused holds, cancels and the like show in no count below, only in their scenario.
test('the engine corpus has every scenario', () => {
  assert.deepEqual(fs.readdirSync(DIR).map((file) => path.basename(file, '.jsonl')).sort(), SCENARIOS);
});

test('the engine corpus reaches every rule', () => {
  const reached = Object.fromEntries(Object.keys(MINIMUMS).map((key) => [key, 0]));
  const count = (key) => { if (key in reached) reached[key]++; };

  for (const file of fs.readdirSync(DIR).filter((name) => name !== 'vectors.jsonl')) {
    const [header, ...lines] = fs.readFileSync(path.join(DIR, file), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    count('players' + header.players.length);
    let clock = null;
    let pending = {};
    for (const { op: [name, ...args], events, state } of lines) {
      count(name);
      if (name === 'input') count(args[1]);
      if (name === 'soft') count(args[1] === null ? 'softKeepSpeed' : 'softSpeed' + args[1]);
      if (name === 'update' && args[0] === 0) count('updateZero');
      if (name === 'resetClock') clock = null;
      if (name === 'frame') {
        if (clock !== null) count(args[0] === clock ? 'frameZero' : args[0] < clock ? 'frameBackward' : args[0] > clock + 50 ? 'frameLong' : '');
        clock = args[0];
      }
      for (const e of events) count(e.type === 'line_clear' ? 'clear' + e.lines : e.type);
      if (events.filter((e) => e.type === 'player_ko').length > 1) count('simultaneousKO');
      for (const b of state ? state.boards : []) {
        count('level' + b.level);
        if (b.lockResets === 10) count('tenLockResets');
        if (pending[b.id] > 0 && b.pending.length === 0) count('rises');
        pending[b.id] = b.pending.length;
      }
    }
  }
  const short = Object.entries(MINIMUMS).filter(([key, least]) => reached[key] < least);
  assert.deepEqual(short.map(([key, least]) => `${key}: ${reached[key]} of ${least}`), []);
});
