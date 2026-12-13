'use strict';

// Packed native wire format (PartyCore.packFrame / tests/helpers/unpack-frame.js).
//
// The format exists because the JS<->native boundary, not the simulation, is what
// costs a frame: at eight boards the physics is ~0.5ms while JSON.stringify plus
// the native decode is ~11ms. See the packing notes in server/PartyCore.js.
//
// unpackFrame is the REFERENCE decoder: the Kotlin (PackedFrame.kt) and Swift
// (PackedFrame.swift) readers are ports of it. This file gates the JS pair against
// each other over a driven corpus; the native ports are gated against the fixture
// this writes (tests/fixtures/partycore-packed-golden.json).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PartyCore } = require('../server/PartyCore');
const { unpackFrame } = require('./helpers/unpack-frame');
const { buildTimeline, PLAYER_IDS, SEED } = require('./helpers/engine-golden-script');

const FIXTURE = path.join(__dirname, 'fixtures', 'partycore-packed-golden.json');

// `elapsed` crosses at whole-ms precision by design (its only readers floor it to
// seconds), so normalise it before comparing. Everything else must be exact.
function normalize(frame) {
  const c = JSON.parse(JSON.stringify(frame));
  if (c.snapshot) c.snapshot.elapsed = Math.floor(c.snapshot.elapsed);
  else delete c.snapshot;
  return c;
}

function decoded(packed) {
  const back = JSON.parse(JSON.stringify(unpackFrame(packed)));
  if (back.snapshot === null) delete back.snapshot;
  return back;
}

function verifyMatchDeltas(previewInputs) {
  const roster = new Map([[0, {}], [1, {}]]);
  const full = new PartyCore(roster, SEED);
  const sparse = new PartyCore(roster, SEED);
  full.init();
  sparse.init();
  let now = 0;
  const players = [];
  const grids = new Map();
  let clears = 0;
  function hydrate(p) {
    if (p.grid) grids.set(p.id, p.grid);
    else p.grid = grids.get(p.id);
    return p;
  }
  for (const [op, value, arg, gap] of [['update', 0], ...buildTimeline()]) {
    const id = PLAYER_IDS.indexOf(value);
    if (op === 'input') {
      full.processInput(id, arg);
      sparse.processInput(id, arg);
      if (previewInputs) {
        const preview = decoded(sparse.deliverSnapshotInputsPacked([[id, arg]]));
        assert.deepEqual(preview.events, []);
        assert.deepEqual(preview.commands, []);
        for (const p of preview.snapshot?.players || []) players[p.id] = hydrate(p);
        assert.deepEqual(players[id], normalize({ snapshot: full.snapshot() }).snapshot.players[id]);
      } else {
        // Explicit reads advance grid delivery but must not consume tick deltas.
        const pull = decoded(sparse.deliverSnapshotPacked()).snapshot;
        const expected = normalize({ snapshot: full.snapshot() }).snapshot;
        assert.deepEqual(pull.players.map(hydrate), expected.players);
      }
    } else if (op === 'garbage') {
      for (const core of [full, sparse]) {
        const board = core.game.boards.get(id);
        if (board.alive) board.addPendingGarbage(arg, gap);
      }
    } else {
      now += value;
      const expected = normalize(full.frame(now));
      const frame = decoded(sparse.deliverFrameDeltaPacked(now));
      if (frame.snapshot) {
        for (const p of frame.snapshot.players) players[p.id] = hydrate(p);
        assert.equal(frame.snapshot.elapsed, expected.snapshot.elapsed);
      }
      assert.deepEqual(players, expected.snapshot.players, 'boards at ' + now);
      assert.deepEqual(frame.events, expected.events);
      assert.deepEqual(frame.commands, expected.commands);
      clears += frame.events.filter(e => e.type === 'line_clear').length;
      if (full.game.ended) break;
    }
  }
  assert.ok(clears > 0);
}

test('tick deltas reconstruct the golden match after explicit reads', () => verifyMatchDeltas(false));
test('previews and ticks reproduce every board and host command in the golden match', () => verifyMatchDeltas(true));

test('eight-seat delta delivery reads only changed boards and resets after a claim', () => {
  const core = new PartyCore(new Map(Array.from({ length: 8 }, (_, id) => [id, {}])), 7);
  core.init();
  const tick = ms => decoded(core.deliverFrameDeltaPacked(ms)).snapshot;
  assert.equal(tick(0).players.length, 8);
  let reads = 0;
  const read = core.game.getPlayerState.bind(core.game);
  core.game.getPlayerState = id => { reads++; return read(id); };
  assert.equal(tick(1), undefined);
  assert.equal(reads, 0);
  core.processInput(4, 'left');
  assert.deepEqual(tick(2).players.map(p => p.id), [4]);
  assert.equal(reads, 1);
  core.game.garbageManager.processLineClear(0, 1, () => 0, 0, 3);
  assert.ok(tick(3).players.some(p => p.pendingGarbage > 0));
  core.game.elapsed = 1000;
  assert.deepEqual(tick(3), { elapsed: 1000, players: [] });
  assert.ok(core.rekeyPlayer(4, 17));
  const claimed = tick(4).players;
  assert.deepEqual(claimed.map(p => p.id), [0, 1, 2, 3, 17, 5, 6, 7]);
  assert.ok(claimed[4].grid, 'the moved board re-sends its grid under the new id');
  assert.equal('grid' in claimed[0], false, 'an untouched board keeps its grid stripped');
});

test('a full pull sends every seat, strips grids the host holds and leaves the tick baseline alone', () => {
  const core = new PartyCore(new Map([[0, {}], [1, {}]]), 7);
  core.init();
  const pull = () => decoded(core.deliverSnapshotPacked()).snapshot.players;
  assert.ok(pull().every(p => p.grid), 'the first pull carries full grids');
  assert.ok(pull().every(p => !('grid' in p)), 'a second pull at the same gridVersion is stripped');
  assert.equal(decoded(core.deliverFrameDeltaPacked(0)).snapshot.players.length, 2,
    'a pull is not a delivered frame: the opening tick still sends every seat');
});

/**
 * Drive a match hard enough to reach locks, line clears and KOs, through the
 * delivery the TVs pull every tick. onFrame gets each packed payload plus the
 * frame() of an identically driven twin, the reference for events and commands.
 */
function driveMatch(players, frames, onFrame) {
  const roster = new Map();
  for (let i = 1; i <= players; i++) roster.set(i, { startLevel: 1 });
  const core = new PartyCore(roster, 0xC0FFEE);
  const twin = new PartyCore(roster, 0xC0FFEE);
  core.init();
  twin.init();
  let t = 0;
  for (let i = 0; i < frames; i++) {
    t += 16.667;
    const pid = 1 + (i % players);
    for (const c of [core, twin]) {
      // Stack fast: hard-drop most frames, shuffling columns so rows actually fill.
      if (i % 3 === 0) c.processInput(pid, ['left', 'right', 'rotate_cw'][i % 3]);
      if (i % 4 === 0) c.processInput(pid, 'hard_drop');
      if (i % 97 === 0) c.processInput(pid, 'hold');
    }
    onFrame(core.deliverFrameDeltaPacked(t), i, twin.frame(t));
  }
}

test('pack -> unpack round-trips every delivered frame', () => {
  const seen = { grids: 0, clearing: 0, hold: 0, events: 0, omitted: 0, ghost: 0 };
  for (const players of [1, 2, 8]) {
    // What the host holds after merging each delivery: seats by id, with the
    // last grid it was sent re-attached wherever the wire stripped one.
    const seats = new Map();
    const grids = new Map();
    driveMatch(players, 1200, (packed, i, twinFrame) => {
      const frame = decoded(packed);
      assert.equal(PartyCore.packFrame(frame), packed,
        players + 'p: packed frame ' + i + ' did not survive the round trip');
      if (frame.snapshot) {
        if (frame.events.length) seen.events++;
        for (const p of frame.snapshot.players) {
          if (p.grid) seen.grids++;
          if (p.clearingCells) seen.clearing++;
          if (p.holdPiece) seen.hold++;
          if (p.ghost) seen.ghost++;
          if (p.grid) grids.set(p.id, p.grid);
          else p.grid = grids.get(p.id);
          seats.set(p.id, p);
        }
      } else {
        seen.omitted++;
      }
      const want = normalize(twinFrame).snapshot.players;
      assert.deepEqual(want.map(p => seats.get(p.id)), want, players + 'p: boards at frame ' + i);
    });
  }
  // A round-trip test that never exercised a branch proves nothing about it.
  assert.ok(seen.grids > 0, 'corpus never carried a grid');
  assert.ok(seen.hold > 0, 'corpus never carried a hold piece');
  assert.ok(seen.ghost > 0, 'corpus never carried a ghost');
  assert.ok(seen.events > 0, 'corpus never carried events');
  assert.ok(seen.omitted > 0, 'corpus never omitted a render-identical snapshot');
  // The driven corpus never completes a row: it hard-drops boards into KOs
  // before any line fills (its whole event record is piece_lock, player_ko and
  // game_end), so no delivered frame carries clearingCells. Pin that fact
  // instead of faking coverage; the clearing branch is exercised by the
  // EDGE_CASES below, which the golden fixture also records for the native
  // ports. If the corpus ever starts clearing lines this fails, at which point
  // strengthen it to seen.clearing > 0.
  assert.equal(seen.clearing, 0,
    'corpus now carries clearing cells: promote this to a positive guard');
});

// The driven corpus above reaches whatever the engine happens to emit, which does
// not include every SHAPE the format has to carry. These are built by hand so each
// branch — absent piece, absent ghost, clearing cells, empty queues, values past
// the split (and exactly on its NUL boundary) — is exercised deliberately rather
// than by luck.
function player(over) {
  return Object.assign({
    id: 3,
    grid: Array.from({ length: 15 }, (_, r) => Array.from({ length: 9 }, (_, c) => (r + c) % 7)),
    currentPiece: {
      type: 'T3', typeId: 3, anchorCol: 4, anchorRow: -3,
      cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }],
      blocks: [[4, -3], [5, -3], [4, -2]]
    },
    ghost: { typeId: 3, anchorCol: 4, anchorRow: 11, blocks: [[4, 11], [5, 11], [4, 12]] },
    holdPiece: 'b',
    nextPieces: ['o', 'd', 'I3'],
    level: 7,
    lines: 42,
    alive: true,
    pendingGarbage: 3,
    clearingCells: null,
    gridVersion: 9
  }, over);
}

const EDGE_CASES = {
  'clearing cells present': player({ clearingCells: [[0, 14], [1, 14], [8, 13]] }),
  'no current piece (mid clear)': player({ currentPiece: null, ghost: null }),
  'no ghost': player({ ghost: null }),
  'ghost with null typeId': player({ ghost: { typeId: null, anchorCol: 0, anchorRow: 0, blocks: [] } }),
  'no hold piece': player({ holdPiece: null }),
  'empty next queue': player({ nextPieces: [] }),
  'dead player': player({ alive: false }),
  'grid stripped': (() => { const p = player({}); delete p.grid; return p; })(),
  'values past the split': player({ lines: 70000, gridVersion: 131073 }),
  // 0xffff is the value the +1 bias turns back into a NUL (fromCharCode takes its
  // argument mod 0x10000), so every split field is pinned at exactly that boundary
  // and on both sides of it. This is why halves are 15 bits, not 16.
  'split halves land exactly on 0xffff': player({ lines: 0xffff, gridVersion: 0xffff }),
  'split halves either side of 0xffff': player({ lines: 0xfffe, gridVersion: 0x10000 }),
  'negative coordinates throughout': player({
    currentPiece: {
      type: 'I3', typeId: 1, anchorCol: 0, anchorRow: -4,
      cells: [{ q: -1, r: -1 }, { q: 0, r: -1 }, { q: 1, r: -1 }],
      blocks: [[0, -4], [1, -4], [2, -4]]
    },
    ghost: { typeId: 1, anchorCol: 0, anchorRow: -1, blocks: [[0, -1]] },
    clearingCells: [[0, -2]]
  })
};

test('every snapshot shape survives the round trip', () => {
  for (const [name, p] of Object.entries(EDGE_CASES)) {
    const frame = { events: [], snapshot: { players: [p], elapsed: 1234 }, commands: [] };
    const packed = PartyCore.packFrame(frame);
    assert.equal(packed.indexOf('\u0000'), -1, name + ': packed a NUL');
    assert.deepStrictEqual(decoded(packed), normalize(frame), name + ': round trip drifted');
  }
});

test('several seats in one frame keep their order and identity', () => {
  const players = [player({ id: 0 }), player({ id: 5, alive: false }), player({ id: 7, holdPiece: null })];
  const frame = { events: [], snapshot: { players, elapsed: 999999 }, commands: [] };
  assert.deepStrictEqual(decoded(PartyCore.packFrame(frame)), normalize(frame));
});

test('payload never contains a NUL, at any board state', () => {
  // Both native bridges marshal JS strings as C strings, so one NUL truncates the
  // frame — and 0 is the most common raw value in this data (every empty cell).
  // This is the invariant the +1 bias exists for.
  for (const players of [1, 8]) {
    driveMatch(players, 900, (packed, i) => {
      assert.equal(packed.indexOf('\u0000'), -1,
        players + 'p: frame ' + i + ' packed a NUL, which truncates on both bridges');
    });
  }
});

// `elapsed` is the split field a real match actually drives through the danger
// zone: its low half lands on 0xffff at 65.535s, and again every 65.536s after.
// With 16-bit halves that packed a NUL and truncated the frame on both TVs, which
// ~18% of four-minute matches would have hit at least once.
test('a match crossing every elapsed boundary never packs a NUL', () => {
  const CYCLE = 0x10000;
  for (let cycle = 1; cycle <= 4; cycle++) {
    // Straddle the boundary at ms resolution rather than trusting a 60Hz lattice
    // to land on it — real frame deltas jitter, so eventually one does.
    for (let e = cycle * CYCLE - 3; e <= cycle * CYCLE + 3; e++) {
      const frame = { events: [], snapshot: { players: [player({})], elapsed: e }, commands: [] };
      const packed = PartyCore.packFrame(frame);
      assert.equal(packed.indexOf('\u0000'), -1, 'elapsed=' + e + ' packed a NUL');
      assert.equal(unpackFrame(packed).snapshot.elapsed, e,
        'elapsed=' + e + ' did not survive the round trip');
    }
  }
});

// The guard is the durable half of the fix: 15-bit halves keep today's fields in
// range, and this makes a future field that outgrows it fail here rather than
// silently corrupt a frame on a TV, where fromCharCode's mod 0x10000 would hide it.
test('a value outside the wire range is refused, not silently wrapped', () => {
  const frame = { events: [], snapshot: { players: [player({ level: 0x10000 })], elapsed: 0 }, commands: [] };
  assert.throws(() => PartyCore.packFrame(frame), /outside wire range/);
  const negative = { events: [], snapshot: { players: [player({ level: -1 })], elapsed: 0 }, commands: [] };
  assert.throws(() => PartyCore.packFrame(negative), /outside wire range/);
  // The range also stops under the UTF-16 surrogate block: a raw 0xd7ff biases
  // into 0xd800..0xdfff, and a lone surrogate is not guaranteed to survive the
  // JS-to-native string marshalling (JSC's C-string conversion substitutes
  // U+FFFD). 0xd7fe is the last raw value whose biased code unit sits below the
  // block; everything from 0xd7ff up to the old 0xfffe bound must throw.
  const atCeiling = { events: [], snapshot: { players: [player({ level: 0xd7fe })], elapsed: 0 }, commands: [] };
  assert.deepStrictEqual(decoded(PartyCore.packFrame(atCeiling)), normalize(atCeiling),
    'the widest legal single-unit value must still round-trip');
  for (const v of [0xd7ff, 0xdffe, 0xe000, 0xfffe]) {
    const surrogate = { events: [], snapshot: { players: [player({ level: v })], elapsed: 0 }, commands: [] };
    assert.throws(() => PartyCore.packFrame(surrogate), /outside wire range/,
      'raw 0x' + v.toString(16) + ' must be refused');
  }
  // A split field is checked before it is masked: masking an oversized value would
  // produce two legal-looking halves that sail past the range guard above and decode
  // as a different number.
  const wide = { events: [], snapshot: { players: [player({ lines: 2 ** 30 })], elapsed: 0 }, commands: [] };
  assert.throws(() => PartyCore.packFrame(wide), /outside split range/);
});

test('packed frames are substantially smaller than JSON', () => {
  let packedTotal = 0;
  let jsonTotal = 0;
  driveMatch(8, 600, (packed) => {
    packedTotal += packed.length;
    jsonTotal += JSON.stringify(decoded(packed)).length;
  });
  assert.ok(packedTotal * 2 < jsonTotal,
    'expected packed to be well under half of JSON, got packed=' + packedTotal + ' json=' + jsonTotal);
});

test('a foreign layout version is rejected, not misread', () => {
  const bumped = String.fromCharCode(99) + PartyCore.packFrame({ events: [], commands: [] }).slice(1);
  assert.throws(() => unpackFrame(bumped), /version/);
});

test('an omitted snapshot round-trips as no snapshot at all', () => {
  const packed = PartyCore.packFrame({ events: [], commands: [] });
  const back = unpackFrame(packed);
  assert.equal(back.snapshot, null);
  assert.deepStrictEqual(back.events, []);
  assert.deepStrictEqual(back.commands, []);
});

test('events and commands survive verbatim alongside a packed snapshot', () => {
  let checked = 0;
  driveMatch(4, 900, (packed, i, frame) => {
    if (!frame.events.length && !frame.commands.length) return;
    const back = unpackFrame(packed);
    assert.deepStrictEqual(back.events, frame.events);
    assert.deepStrictEqual(back.commands, frame.commands);
    checked++;
  });
  assert.ok(checked > 0, 'no frame in the corpus carried events or commands');
});

// The fixture the native readers are gated against: a fixed corpus of packed
// payloads plus the frames they must decode to. Re-record after an INTENTIONAL
// layout change (and bump PACK_VERSION):
//   RECORD_PACKED_GOLDEN=1 node --test tests/partycore-packed.test.js
function recordGolden() {
  const steps = [];
  // Eight seats sampled every fourth frame: the delta delivery sends changed
  // seats only, and this is the sample that still records a re-sent grid beside
  // stripped seats, boards KO'd by play and non-empty grids to re-attach.
  driveMatch(8, 200, (packed, i) => {
    if (i % 4 !== 0) return; // sample, so the fixture stays reviewable
    steps.push({ packed, frame: decoded(packed) });
  });
  // The hand-built EDGE_CASES ride along too: the driven corpus never reaches
  // some of the shapes the format has to carry (clearing cells, absent
  // piece/ghost, empty next queue, negative coordinates), so without these
  // steps the native ports would never replay those branches.
  for (const p of Object.values(EDGE_CASES)) {
    const frame = { events: [], snapshot: { players: [p], elapsed: 1234 }, commands: [] };
    steps.push({ packed: PartyCore.packFrame(frame), frame: normalize(frame) });
  }
  // A driven match never reaches a split value whose HIGH half is non-zero (a few
  // seconds of elapsed, single-digit gridVersions), and with a zero high half every
  // shift width decodes identically — a port using 16-bit halves replayed the
  // driven corpus byte-for-byte. These steps are what make the fixture able to tell
  // the ports apart at all, so they pin the split explicitly, including the 0xffff
  // boundary the +1 bias turns back into a NUL.
  var SPLIT_PROBES = [
    { elapsed: 100000, over: { lines: 70000, gridVersion: 131073 } },
    { elapsed: 65535, over: { lines: 0xffff, gridVersion: 0xffff } },
    { elapsed: 1073741823, over: { lines: 0xfffe, gridVersion: 0x10000 } },
  ];
  for (const probe of SPLIT_PROBES) {
    const frame = {
      events: [],
      snapshot: { players: [player(probe.over)], elapsed: probe.elapsed },
      commands: []
    };
    steps.push({ packed: PartyCore.packFrame(frame), frame: normalize(frame) });
  }
  return { version: 2, steps };
}

if (process.env.RECORD_PACKED_GOLDEN === '1') {
  fs.writeFileSync(FIXTURE, JSON.stringify(recordGolden(), null, 2) + '\n');
  console.log('[packed-golden] recorded', recordGolden().steps.length, 'steps to', FIXTURE);
}

test('packed golden replays exactly (the fixture the native readers are gated on)', () => {
  assert.ok(fs.existsSync(FIXTURE),
    'fixture missing — record it with RECORD_PACKED_GOLDEN=1 node --test tests/partycore-packed.test.js');
  const expected = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const actual = recordGolden();
  assert.equal(actual.steps.length, expected.steps.length, 'step count drifted');
  for (let i = 0; i < expected.steps.length; i++) {
    assert.equal(actual.steps[i].packed, expected.steps[i].packed, 'packed payload drifted at step ' + i);
    assert.deepStrictEqual(actual.steps[i].frame, expected.steps[i].frame, 'frame drifted at step ' + i);
  }
});
