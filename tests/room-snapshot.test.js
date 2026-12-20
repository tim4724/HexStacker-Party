'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { liveRoom } = require('./helpers/live-room.js');

// =====================================================================
// The retained room snapshot is the controller's single source of truth.
// The display publishes ONE object via party.setState(); the relay pushes it
// live and replays it to any (re)joining peer. Everything a controller shows
// is derived from it: identity, roster, host, pause, liveness, results, and
// which screen is up. No per-recipient message survives alongside it.
//
// The snapshot is the one the shipped core publishes (tests/helpers/live-room.js),
// the same on all three displays. Only the CONTROLLER side is mirrored
// here (it is still per-shell JavaScript), and the lockstep guard at the
// bottom keeps those two mirrors honest:
//   applyRoster         -> public/controller/ControllerGame.js#applyRoster
//   routeToRoomState    -> public/controller/ControllerGame.js#routeToRoomState
//   legacyWelcomeTo     -> the DELETED per-recipient WELCOME, frozen here as
//                          the historical payload the snapshot must reproduce
//
// The core property under test: for any room, the snapshot round-trips to
// exactly what the old WELCOME told each recipient, screen routing included.
// =====================================================================

// The OLD per-recipient payload (WELCOME), for parity assertions.
function legacyWelcomeTo(room, id) {
  const player = room.players.get(id);
  const hostPlayer = room.hostPeerIndex != null ? room.players.get(room.hostPeerIndex) : null;
  const taken = [];
  for (const entry of room.players) taken.push(entry[1].playerIndex);
  taken.sort((a, b) => a - b);
  const isLateJoiner = (room.roomState === 'playing' || room.roomState === 'countdown')
    && room.playerOrder.indexOf(id) < 0;
  const msg = {
    playerName: player.playerName,
    colorIndex: player.playerIndex,
    playerCount: room.players.size,
    roomState: room.roomState,
    startLevel: player.startLevel || 1,
    isHost: id === room.hostPeerIndex,
    hostName: hostPlayer ? hostPlayer.playerName : null,
    hostColorIndex: hostPlayer ? hostPlayer.playerIndex : null,
    takenColorIndices: taken,
    displayMuted: !!room.muted,
  };
  if (!isLateJoiner) {
    msg.alive = room.lastAliveState[id] != null ? room.lastAliveState[id] : true;
    msg.paused = room.manuallyPaused;
  }
  if (room.roomState === 'results' && room.lastResults) msg.results = room.lastResults.results;
  return msg;
}

// --- Production mirror: controller side ------------------------------------

// Body verbatim from production (which takes the roster as an argument
// because onState already looked our own row up out of it).
function applyRoster(snap, roster, peerIndex) {
  var ids = Object.keys(roster);
  var colors = [];
  for (var i = 0; i < ids.length; i++) {
    var c = roster[ids[i]].color;
    if (typeof c === 'number') colors.push(c);
  }
  colors.sort(function (a, b) { return a - b; });
  var hostIdx = snap.hostPeerIndex;
  var hostEntry = (hostIdx != null) ? roster[hostIdx] : null;
  return {
    playerCount: ids.length,
    takenColorIndices: colors,
    isHost: hostIdx != null && peerIndex === hostIdx,
    hostName: hostEntry ? hostEntry.name : null,
    hostColorIndex: hostEntry ? hostEntry.color : null,
  };
}

// Which screen the snapshot puts this controller on. Mirrors the branch
// structure of routeToRoomState (the screen names are this test's own labels).
function routeToRoomState(snap, peerIndex) {
  var inGame = snap.roomState === 'playing' || snap.roomState === 'countdown';
  var participant = inGame && Array.isArray(snap.participants)
    && snap.participants.indexOf(peerIndex) >= 0;
  const waitingForNextGame = inGame && !participant;
  if (participant) return { screen: 'game', waitingForNextGame };
  if (snap.roomState === 'results' && snap.results) return { screen: 'gameover', waitingForNextGame };
  return { screen: 'lobby', waitingForNextGame };
}

// Everything one controller derives, in the shape the old WELCOME carried, so
// the two can be compared field for field.
function deriveWelcomeEquivalent(snap, peerIndex) {
  const mine = snap.players[peerIndex];
  const roster = applyRoster(snap, snap.players, peerIndex);
  const { waitingForNextGame } = routeToRoomState(snap, peerIndex);
  const out = {
    playerName: mine.name,
    colorIndex: mine.color,
    playerCount: roster.playerCount,
    roomState: snap.roomState,
    // Absent means default, exactly as ControllerGame.js reads it: the snapshot
    // omits startLevel/alive/helloSeen at their defaults (see RoomCore::snapshot),
    // so a mirror that read them raw would diverge from the real controller here.
    startLevel: mine.startLevel != null ? mine.startLevel : 1,
    isHost: roster.isHost,
    hostName: roster.hostName,
    hostColorIndex: roster.hostColorIndex,
    takenColorIndices: roster.takenColorIndices,
    displayMuted: snap.displayMuted,
  };
  // WELCOME signalled "late joiner" by OMITTING alive/paused. The snapshot
  // says it positively, via absence from `participants`.
  if (!waitingForNextGame) {
    out.alive = mine.alive !== false;
    out.paused = snap.paused;
  }
  if (snap.roomState === 'results' && snap.results) out.results = snap.results;
  return out;
}

// A live room in the described state, behind the field names legacyWelcomeTo reads.
// Those come from the description and the chrome document, never from the snapshot.
//   players   [peer, { name, color, level }] in join order; the first is the host.
//             hello: false is one the relay has announced who has not spoken yet
//   late      the same, for who joins during the round
//   out       peers that are knocked out, in that order
//   state     where the room stands; 'results' knocks out all but the first player
async function makeRoom({ players = [], late = [], out = [], state = 'lobby', paused = false, muted = false } = {}) {
  const room = await liveRoom();
  const seat = ([peer, { name, color, level = 1, hello = true }]) => {
    room.join(peer, hello ? { name, colorIndex: color } : null);
    if (level > 1) room.say(peer, { type: 'set_level', level });
  };
  players.forEach(seat);
  if (state !== 'lobby') room.start();
  if (state === 'playing' || state === 'results') room.play();
  late.forEach(seat);
  if (state === 'results') out = players.slice(1).map(([peer]) => peer);
  out.forEach(room.knockOut);
  const [host] = players.map(([peer]) => peer);
  if (paused) room.say(host, { type: 'pause_game' });
  if (muted) room.say(host, { type: 'set_display_mute', muted: true });
  room.wait();

  return {
    room,
    snapshot: room.snapshot,
    players: new Map([...players, ...late].map(([peer, { name, color, level = 1 }]) =>
      [peer, { playerName: name, playerIndex: color, startLevel: level }])),
    hostPeerIndex: host ?? null,
    roomState: state,
    playerOrder: players.map(([peer]) => peer),
    muted,
    manuallyPaused: paused,
    lastAliveState: Object.fromEntries(out.map((peer) => [peer, false])),
    lastResults: room.chrome().results && {
      results: room.chrome().results.rows.map(({ id, name, color, rank, lines, level }) => (
        { playerId: id, playerName: name, colorIndex: color, rank, lines, level, alive: rank === 1 }))
    }
  };
}

// Shorthand for the many places that only care about the published object.
const snapshotOf = async (spec) => (await makeRoom(spec)).snapshot();

const ANN = [1, { name: 'Ann', color: 2, level: 5 }];
const BO = [3, { name: 'Bo', color: 0 }];

describe('room snapshot: display builder', () => {
  test('encodes the roster keyed by peerIndex plus the room-wide state', async () => {
    assert.deepEqual(await snapshotOf({ players: [ANN, BO] }), {
      roomState: 'lobby',
      hostPeerIndex: 1,
      paused: false,
      displayMuted: false,
      participants: [1, 3],
      players: {
        // Peer 3 sits at every default, so its row is name + colour and nothing
        // else. That is the whole point of the omission rule: an 8-player lobby
        // is 456 bytes instead of 816.
        1: { name: 'Ann', color: 2, startLevel: 5 },
        3: { name: 'Bo', color: 0 },
      },
    });
  });

  // ABSENT MEANS DEFAULT for the three per-player flags. This is the contract the
  // web controller depends on, so pin both halves: present when it differs, gone
  // when it does not.
  test('startLevel rides the snapshot only when it is not the default 1', async () => {
    const snap = await snapshotOf({ players: [[1, { name: 'Ann', color: 2, level: 9 }], BO] });
    assert.equal(snap.players[1].startLevel, 9);
    assert.ok(!('startLevel' in snap.players[3]), 'a level-1 player carries no startLevel');
  });

  test('a KO flips only that player alive:false; the living carry nothing', async () => {
    const snap = await snapshotOf({ state: 'playing', players: [ANN, BO, [4, { name: 'Cy', color: 5 }]], out: [3] });
    assert.equal(snap.roomState, 'playing');
    assert.ok(!('alive' in snap.players[1]), 'a living player carries no alive flag');
    assert.ok(!('alive' in snap.players[4]));
    assert.equal(snap.players[3].alive, false);
  });

  test('results ride the snapshot, and only in the results state', async () => {
    const { room, snapshot, lastResults } = await makeRoom({ state: 'results', players: [ANN, BO] });
    assert.deepEqual(snapshot().results, lastResults.results);
    assert.equal(snapshot().results[0].playerId, 1);
    // The next round must not carry the ranking of the last one.
    room.start();
    assert.equal(snapshot().roomState, 'countdown');
    assert.equal(snapshot().results, undefined);
    room.play();
    assert.equal(snapshot().results, undefined);
  });

  // peer_joined reaches the display before the joiner's HELLO, so their row
  // starts as a guess (auto name, next free colour slot). It has to be in the
  // snapshot — it claims a palette slot the other pickers must grey out — but
  // it is flagged so the joiner's own controller waits rather than rendering a
  // name it is about to replace.
  test('a peer registered before its HELLO is flagged helloSeen:false', async () => {
    const snap = await snapshotOf({ players: [ANN, [3, { hello: false }]] });
    assert.ok(!('helloSeen' in snap.players[1]), 'a settled player carries no helloSeen');
    assert.equal(snap.players[3].helloSeen, false);
    // The placeholder still claims its colour for everyone else's picker.
    const { color } = snap.players[3];
    assert.notEqual(color, 2);
    assert.deepEqual(applyRoster(snap, snap.players, 1).takenColorIndices, [color, 2].sort());
    assert.equal(applyRoster(snap, snap.players, 1).playerCount, 2);
  });

  test('an emptied lobby publishes an honest empty roster (no departed ghost / stale host)', async () => {
    // When the last lobby player leaves, the display republishes so the relay
    // never replays a snapshot naming a player who is gone.
    const { room, snapshot } = await makeRoom({ players: [ANN] });
    room.leave(1);
    const snap = snapshot();
    assert.deepEqual(snap.players, {});
    assert.equal(snap.hostPeerIndex, null);
    // A peer that isn't in the roster has no identity to render: the controller
    // early-returns on that, so an empty snapshot can never route a screen or
    // cancel a display-gone bail.
    assert.equal(snap.players[1], undefined);
  });

  test('stays tiny — a full room on results is far under the 16 KiB relay cap', async () => {
    const players = Array.from({ length: 8 }, (_, i) => [i + 1, { name: '\u6F22'.repeat(15) + i, color: i, level: 15 }]);
    const snap = await snapshotOf({ state: 'results', players });
    assert.equal(snap.results.length, 8);
    assert.equal(snap.players[8].name.length, 16);
    assert.ok(Buffer.byteLength(JSON.stringify(snap)) < 16 * 1024);
  });
});

describe('room snapshot: controller derivation parity with the deleted WELCOME', () => {
  const cases = {
    'lobby': { players: [ANN, [3, { name: 'Bo', color: 0, level: 7 }], [4, { name: 'Cy', color: 5 }]] },
    'mid-game with a KO, a manual pause and a late joiner': {
      state: 'playing', paused: true, muted: true, out: [3],
      players: [ANN, [3, { name: 'Bo', color: 0, level: 7 }], [4, { name: 'Cy', color: 5 }]],
      late: [[8, { name: 'Zed', color: 6 }]],
    },
    'results': { state: 'results', players: [ANN, [3, { name: 'Bo', color: 0, level: 7 }]] },
  };

  for (const [label, spec] of Object.entries(cases)) {
    test(`every recipient derives what WELCOME told them — ${label}`, async () => {
      const room = await makeRoom(spec);
      const snap = room.snapshot();
      for (const id of room.players.keys()) {
        assert.deepEqual(deriveWelcomeEquivalent(snap, id), legacyWelcomeTo(room, id), 'parity for peer ' + id);
      }
    });
  }

  test('non-host derives isHost=false; host derives isHost=true', async () => {
    const snap = await snapshotOf({ players: [ANN, BO] });
    assert.equal(applyRoster(snap, snap.players, 1).isHost, true);
    assert.equal(applyRoster(snap, snap.players, 3).isHost, false);
    assert.equal(applyRoster(snap, snap.players, 3).hostName, 'Ann');
    assert.equal(applyRoster(snap, snap.players, 3).hostColorIndex, 2);
  });

  test('a color pick is reflected back to the picker via the roster', async () => {
    // Ann picks color 4; the display updates the roster and republishes.
    const { room, snapshot } = await makeRoom({ players: [ANN] });
    room.say(1, { type: 'set_color', colorIndex: 4 });
    room.wait();
    const snap = snapshot();
    assert.equal(snap.players[1].color, 4);
    assert.deepEqual(applyRoster(snap, snap.players, 1).takenColorIndices, [4]);
  });
});

describe('room snapshot: screen routing', () => {
  const ZED = [8, { name: 'Zed', color: 6 }];
  const snapshotIn = (state) => snapshotOf({ state, players: [ANN, BO], late: [ZED] });

  test('lobby routes everyone to the lobby', async () => {
    const snap = await snapshotIn('lobby');
    assert.deepEqual(routeToRoomState(snap, 1), { screen: 'lobby', waitingForNextGame: false });
    assert.deepEqual(routeToRoomState(snap, 8), { screen: 'lobby', waitingForNextGame: false });
  });

  for (const state of ['countdown', 'playing']) {
    test(`${state} routes participants to the game and late joiners to the lobby`, async () => {
      const snap = await snapshotIn(state);
      assert.equal(snap.roomState, state);
      assert.deepEqual(routeToRoomState(snap, 1), { screen: 'game', waitingForNextGame: false });
      // Peer 8 is in the roster but absent from participants — the positive
      // signal that replaced WELCOME's "alive field omitted" convention.
      assert.ok(snap.players[8]);
      assert.deepEqual(routeToRoomState(snap, 8), { screen: 'lobby', waitingForNextGame: true });
    });
  }

  test('results routes everyone (late joiners included) to the gameover screen', async () => {
    const snap = await snapshotIn('results');
    assert.deepEqual(routeToRoomState(snap, 1), { screen: 'gameover', waitingForNextGame: false });
    assert.deepEqual(routeToRoomState(snap, 8), { screen: 'gameover', waitingForNextGame: false });
  });

  test('results with no ranking to show falls back to the lobby', async () => {
    const snap = await snapshotIn('results');
    assert.equal(routeToRoomState({ ...snap, results: undefined }, 1).screen, 'lobby');
  });
});

// =====================================================================
// Production lockstep drift guard
// =====================================================================
// The two controller-side functions above are hand-copied MIRRORS of
// production logic (the display side now calls the real module). Nothing structural forces them to track the source, so this guard
// reads the REAL production files and asserts that each mirror's load-bearing
// lines still appear in BOTH the production source AND the mirror's own body.
// If production changes a mirrored line without this test being updated (or
// vice versa), the fragment stops matching one side and the guard fails,
// catching silent drift while the value-parity tests above stay green.
//
// Robustness: fragments are matched after stripping line comments and ALL
// whitespace, so cosmetic reformatting (indentation, `function (a,b)` vs
// `function(a,b)`) never trips the guard, but any token/logic change does.
// Fragments are chosen from lines that are token-identical on both sides;
// lines that differ only in wiring (the mirror reads `room.hostPeerIndex`
// where production calls `getHostPeerIndex()`) are left out and covered
// indirectly by an adjacent identical line, so the guard stays strict without
// pinning cosmetics.

function stripToTokens(src) {
  return src.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
}

const CONTROLLER_SRC = stripToTokens(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'controller', 'ControllerGame.js'), 'utf8')
);

// Each entry pins a mirror to the production function it claims to copy. Every
// fragment must appear (token-normalized) in BOTH the mirror's own source and
// the production file.
const LOCKSTEP = [
  {
    what: 'applyRoster mirrors ControllerGame.js#applyRoster',
    mirror: applyRoster,
    prod: CONTROLLER_SRC,
    fragments: [
      'var ids = Object.keys(roster);',
      'var c = roster[ids[i]].color;',
      "if (typeof c === 'number') colors.push(c);",
      'colors.sort(function(a, b) { return a - b; });',
      'var hostIdx = snap.hostPeerIndex;',
      'var hostEntry = (hostIdx != null) ? roster[hostIdx] : null;',
    ],
  },
  {
    what: 'routeToRoomState mirrors ControllerGame.js#routeToRoomState',
    mirror: routeToRoomState,
    prod: CONTROLLER_SRC,
    fragments: [
      "var inGame = snap.roomState === 'playing' || snap.roomState === 'countdown';",
      'var participant = inGame && Array.isArray(snap.participants)',
      '&& snap.participants.indexOf(peerIndex) >= 0;',
    ],
  },
];

describe('room snapshot: production lockstep guard', () => {
  for (const { what, mirror, prod, fragments } of LOCKSTEP) {
    const mirrorSrc = stripToTokens(mirror.toString());
    for (const fragment of fragments) {
      test(`${what}: "${fragment}"`, () => {
        const needle = stripToTokens(fragment);
        assert.ok(
          mirrorSrc.includes(needle),
          'the test mirror no longer contains this asserted line; update the fragment list'
        );
        assert.ok(
          prod.includes(needle),
          'production source no longer contains this mirrored line; the test mirror is stale'
        );
      });
    }
  }
});
