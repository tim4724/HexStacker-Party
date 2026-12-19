'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { liveRoom } = require('./helpers/live-room.js');
const LegacyDisplayRoom = require('../public/controller/ControllerLegacyDisplay.js');

// =====================================================================
// LEGACY DISPLAY COMPAT — delete with public/controller/ControllerLegacyDisplay.js
// =====================================================================
//
// Apple TV 4.6.0 publishes no room snapshot; it speaks the per-message fanout
// the snapshot replaced. The shim rebuilds a snapshot from that fanout, and the
// property under test is the one that makes it safe: for the same room, the
// controller must READ THE SAME THINGS out of the shim's snapshot as it would
// out of the real one.
//
// So the left side here is what the shipped core publishes and the right side is
// the shim fed messages built exactly the way 4.6.0's DisplayCoordinator built
// them. Both are projected through
// `derive`, which mirrors what the controller actually consumes: applyRoster,
// applyOwnIdentity and routeToRoomState. Anything outside that projection
// (other players' rows) is unknowable over the legacy wire, and unread.

// =====================================================================
// The legacy wire, mirroring 4.6.0's DisplayCoordinator outbound builders
// =====================================================================

// `room` is the room as it stands: the published snapshot.
function takenColorSlots(room) {
  return Object.values(room.players).map((player) => player.color).sort((a, b) => a - b);
}

// 4.6.0 omitted the host fields entirely when the room had no host, rather than
// sending nulls (Optional.none as Any is a JSONSerialization footgun there).
function hostFields(room) {
  const host = room.players[room.hostPeerIndex];
  return host ? { hostName: host.name, hostColorIndex: host.color } : {};
}

function welcome(room, id) {
  const player = room.players[id];
  const inGame = room.roomState === 'playing' || room.roomState === 'countdown';
  const lateJoiner = inGame && !room.participants.includes(id);
  const msg = Object.assign({
    type: 'welcome',
    playerName: player.name,
    colorIndex: player.color,
    playerCount: Object.keys(room.players).length,
    roomState: room.roomState,
    startLevel: player.startLevel || 1,
    isHost: id === room.hostPeerIndex,
    takenColorIndices: takenColorSlots(room),
    displayMuted: room.displayMuted,
  }, hostFields(room));
  // The late-joiner signal: alive and paused go only to a participant.
  if (!lateJoiner) {
    msg.alive = player.alive !== false;
    msg.paused = room.paused;
  }
  if (room.results) msg.results = room.results;
  return msg;
}

function lobbyUpdate(room, id) {
  const player = room.players[id];
  return Object.assign({
    type: 'lobby_update',
    playerCount: Object.keys(room.players).length,
    startLevel: player.startLevel || 1,
    isHost: id === room.hostPeerIndex,
    colorIndex: player.color,
    takenColorIndices: takenColorSlots(room),
  }, hostFields(room));
}

// =====================================================================
// What the controller reads out of a snapshot, whichever kind it is
// =====================================================================

function derive(snap, peerIndex) {
  const roster = snap.players;
  const ids = Object.keys(roster);
  const colors = ids
    .map((k) => roster[k].color)
    .filter((c) => typeof c === 'number')
    .sort((a, b) => a - b);
  const hostIdx = snap.hostPeerIndex;
  const hostEntry = hostIdx != null ? roster[hostIdx] : null;
  const mine = roster[peerIndex];

  // routeToRoomState, verbatim.
  const inGame = snap.roomState === 'playing' || snap.roomState === 'countdown';
  const participant = inGame && Array.isArray(snap.participants)
    && snap.participants.indexOf(peerIndex) >= 0;
  let screen = 'lobby';
  if (participant) screen = 'game';
  else if (snap.roomState === 'results' && snap.results) screen = 'gameover';

  return {
    screen: screen,
    waitingForNextGame: inGame && !participant,
    paused: !!snap.paused,
    displayMuted: snap.displayMuted,
    results: snap.results || null,
    // applyRoster
    playerCount: ids.length,
    takenColorIndices: colors,
    isHost: hostIdx != null && peerIndex === hostIdx,
    hostName: hostEntry ? hostEntry.name : null,
    hostColorIndex: hostEntry && hostEntry.color != null ? hostEntry.color : null,
    // applyOwnIdentity
    ownName: mine ? mine.name : null,
    ownColor: mine ? mine.color : null,
    ownStartLevel: mine && mine.startLevel != null ? mine.startLevel : 1,
    ownAlive: mine ? mine.alive !== false : null,
  };
}

// =====================================================================
// Harness: one shim per phone, fed the way the display would feed it
// =====================================================================

function makePhones() {
  const shims = new Map();
  return {
    of(id) {
      if (!shims.has(id)) shims.set(id, new LegacyDisplayRoom());
      return shims.get(id);
    },
    ids() { return Array.from(shims.keys()); },
    broadcast(msg) {
      for (const id of shims.keys()) shims.get(id).apply(msg);
    },
  };
}

// The display's own join handling: welcome to the joiner, then a lobby fanout
// while the room is idle (4.6.0 gated broadcastLobby on lobby/results).
function join(room, phones, id, hello) {
  room.join(id, hello);
  phones.of(id).apply(welcome(room.snapshot(), id));
  const { roomState } = room.snapshot();
  if (roomState === 'lobby' || roomState === 'results') fanoutLobby(room, phones);
}

function fanoutLobby(room, phones) {
  const snap = room.snapshot();
  for (const id of Object.keys(snap.players).map(Number)) {
    if (phones.ids().indexOf(id) >= 0) phones.of(id).apply(lobbyUpdate(snap, id));
  }
}

// `skip` drops projection keys from the comparison. Its only use is the roster
// size mid-round: 4.6.0 fanned the lobby out in lobby/results only, so a phone
// that joins during a match is invisible to the others until it ends. That
// staleness shipped with 4.6.0 and is pinned on its own below rather than
// papered over here.
function assertAgrees(room, phones, ids, label, skip) {
  const real = room.snapshot();
  for (const id of ids) {
    const mine = derive(phones.of(id).snapshot(id), id);
    const theirs = derive(real, id);
    for (const key of skip || []) { delete mine[key]; delete theirs[key]; }
    assert.deepEqual(mine, theirs, `${label}: peer ${id} would render a different room`);
  }
}

// The projection keys the mid-round roster staleness above can move.
const ROSTER_KEYS = ['playerCount', 'takenColorIndices'];

// =====================================================================

describe('legacy display shim', () => {
  test('a full match agrees with the real snapshot at every step', async () => {
    const room = await liveRoom();
    const phones = makePhones();

    // --- lobby: three phones join --------------------------------------
    join(room, phones, 1, { name: 'Ann' });
    join(room, phones, 2, { name: 'Bo' });
    join(room, phones, 3, { name: 'Cy' });
    assertAgrees(room, phones, [1, 2, 3], 'lobby');

    // --- a level pick, echoed only to the sender (sendLobbyUpdateTo) ----
    room.say(2, { type: 'set_level', level: 7 });
    room.wait();
    phones.of(2).apply(lobbyUpdate(room.snapshot(), 2));
    assertAgrees(room, phones, [1, 2, 3], 'after set_level');

    // --- a colour pick, echoed to the whole room ------------------------
    room.say(3, { type: 'set_color', colorIndex: 4 });
    room.wait();
    fanoutLobby(room, phones);
    assertAgrees(room, phones, [1, 2, 3], 'after set_color');

    // --- countdown ------------------------------------------------------
    room.start();
    for (const value of [3, 2, 1]) {
      phones.broadcast({ type: 'countdown', value: value });
      assertAgrees(room, phones, [1, 2, 3], `countdown ${value}`);
    }

    // GO is where the pre-snapshot controller armed its input, half a beat
    // before the display's game_start. The shim goes live there too, so this
    // one instant is deliberately AHEAD of the room, not in step with it.
    phones.broadcast({ type: 'countdown', value: 'GO' });
    assert.equal(phones.of(1).snapshot(1).roomState, 'playing');
    assert.equal(room.snapshot().roomState, 'countdown');

    // --- playing --------------------------------------------------------
    room.play();
    phones.broadcast({ type: 'game_start' });
    assertAgrees(room, phones, [1, 2, 3], 'playing');

    // --- a phone arrives mid-round and sits it out -----------------------
    // No lobby fanout here: 4.6.0 skipped it outside lobby/results, which is
    // why only the joiner is compared. The other three keep a stale
    // playerCount until the round ends, exactly as they did when 4.6.0
    // shipped, and nothing renders it mid-game.
    room.join(4, { name: 'Dee' });
    phones.of(4).apply(welcome(room.snapshot(), 4));
    assertAgrees(room, phones, [4], 'late joiner');
    assert.equal(derive(phones.of(4).snapshot(4), 4).screen, 'lobby');
    assert.equal(derive(phones.of(4).snapshot(4), 4).waitingForNextGame, true);

    // game_start from the round they are sitting out must not pull them in.
    phones.of(4).apply({ type: 'game_start' });
    assert.equal(derive(phones.of(4).snapshot(4), 4).screen, 'lobby');

    // The staleness that costs, stated outright: the three phones already in
    // the match still count three players until the round ends. Nothing on
    // their screens shows a count while playing, and the return-to-lobby
    // fanout below settles it.
    assert.equal(derive(phones.of(1).snapshot(1), 1).playerCount, 3);
    assert.equal(derive(room.snapshot(), 1).playerCount, 4);

    // --- a KO -----------------------------------------------------------
    room.knockOut(2);
    phones.of(2).apply({ type: 'player_state', alive: false });
    assertAgrees(room, phones, [1, 2, 3], 'after KO', ROSTER_KEYS);
    assert.equal(derive(phones.of(2).snapshot(2), 2).ownAlive, false);
    assert.equal(derive(phones.of(2).snapshot(2), 2).screen, 'game');

    // --- host pauses ----------------------------------------------------
    room.say(1, { type: 'pause_game' });
    phones.broadcast({ type: 'game_paused' });
    assertAgrees(room, phones, [1, 2, 3], 'paused', ROSTER_KEYS);

    room.say(1, { type: 'resume_game' });
    phones.broadcast({ type: 'game_resumed' });
    assertAgrees(room, phones, [1, 2, 3], 'resumed', ROSTER_KEYS);

    // --- results --------------------------------------------------------
    room.knockOut(3);
    phones.of(3).apply({ type: 'player_state', alive: false });
    const ranking = room.snapshot().results;
    assert.equal(ranking.find((row) => row.rank === 1).playerId, 1);
    phones.broadcast({ type: 'game_end', elapsed: 91234, results: ranking });
    assertAgrees(room, phones, [1, 2, 3, 4], 'results', ROSTER_KEYS);
    assert.equal(derive(phones.of(4).snapshot(4), 4).screen, 'gameover');

    // --- back to the lobby ----------------------------------------------
    room.lobby();
    phones.broadcast({ type: 'return_to_lobby', playerCount: Object.keys(room.snapshot().players).length });
    fanoutLobby(room, phones);
    assertAgrees(room, phones, [1, 2, 3, 4], 'return to lobby');

    // --- the display's mute toggle --------------------------------------
    room.say(1, { type: 'set_display_mute', muted: true });
    phones.broadcast({ type: 'display_muted', muted: true });
    assertAgrees(room, phones, [1, 2, 3, 4], 'muted');

    // --- the host leaves, host moves on ---------------------------------
    room.leave(1);
    fanoutLobby(room, phones);
    assertAgrees(room, phones, [2, 3, 4], 'after host left');
    assert.equal(derive(phones.of(2).snapshot(2), 2).isHost, true);
    assert.equal(derive(phones.of(3).snapshot(3), 3).hostName, 'Bo');
  });

  test('a rejoin mid-game resyncs off the welcome alone', async () => {
    const room = await liveRoom();
    const phones = makePhones();
    join(room, phones, 1, { name: 'Ann' });
    join(room, phones, 2, { name: 'Bo' });
    join(room, phones, 3, { name: 'Cy' });
    room.say(2, { type: 'set_level', level: 5 });
    room.play();
    room.knockOut(2);
    room.say(1, { type: 'pause_game' });

    // A phone that was never in this session at all (page reload mid-match)
    // gets one welcome and must land on the right screen, KO and pause
    // included.
    const fresh = new LegacyDisplayRoom();
    fresh.apply(welcome(room.snapshot(), 2));
    const got = derive(fresh.snapshot(2), 2);
    assert.deepEqual(got, derive(room.snapshot(), 2));
    assert.equal(got.screen, 'game');
    assert.equal(got.ownAlive, false);
    assert.equal(got.paused, true);
    assert.equal(got.ownStartLevel, 5);
  });

  test('the synthetic roster carries the count and the taken colours', async () => {
    const room = await liveRoom();
    const phones = makePhones();
    join(room, phones, 1, { name: 'Ann', colorIndex: 6 });
    join(room, phones, 2, { name: 'Bo', colorIndex: 2 });
    join(room, phones, 3, { name: 'Cy', colorIndex: 5 });

    const snap = phones.of(3).snapshot(3);
    assert.equal(Object.keys(snap.players).length, 3);
    assert.deepEqual(derive(snap, 3).takenColorIndices, takenColorSlots(room.snapshot()));
    // Rows for the seats we can't see carry a colour and nothing else: no
    // invented names can reach the UI through them.
    for (const key of Object.keys(snap.players)) {
      if (key === '3' || key === 'host') continue;
      assert.deepEqual(Object.keys(snap.players[key]), ['color']);
    }
    // The host is somebody else, so their row hangs off a key that cannot
    // collide with a peer index.
    assert.equal(snap.hostPeerIndex, 'host');
    assert.equal(snap.players.host.name, 'Ann');
  });

  test('results ride the snapshot only while the room is showing them', () => {
    const shim = new LegacyDisplayRoom();
    shim.apply({ type: 'welcome', playerName: 'Ann', colorIndex: 0, roomState: 'lobby', playerCount: 1, isHost: true, takenColorIndices: [0], displayMuted: false, alive: true, paused: false });
    shim.apply({ type: 'game_end', results: [{ playerId: 1, rank: 1 }] });
    assert.equal(shim.snapshot(1).results.length, 1);
    shim.apply({ type: 'return_to_lobby', playerCount: 1 });
    assert.equal(shim.snapshot(1).results, undefined);
  });

  describe('what it declines to act on', () => {
    test('legacy traffic before the first welcome is ignored', () => {
      const shim = new LegacyDisplayRoom();
      for (const type of ['lobby_update', 'countdown', 'game_start', 'game_end',
        'game_paused', 'game_resumed', 'display_muted', 'return_to_lobby',
        'game_over', 'player_state']) {
        assert.equal(shim.apply({ type: type, alive: false }), null, type);
      }
      assert.equal(shim.active, false);
    });

    test('snapshot-era traffic is left to the normal dispatcher', () => {
      const shim = new LegacyDisplayRoom();
      assert.equal(
        shim.apply({ type: 'welcome', playerName: 'Ann', colorIndex: 0, roomState: 'lobby', playerCount: 1, isHost: true, takenColorIndices: [0], displayMuted: false, alive: true, paused: false }),
        LegacyDisplayRoom.OWNED
      );
      assert.equal(shim.apply({ type: 'pong', t: 1 }), null);
      assert.equal(shim.apply({ type: 'error', message: 'Room is full' }), null);
      assert.equal(shim.apply(null), null);
    });

    test('a player_state republishes only on the KO, and never exclusively', () => {
      const shim = new LegacyDisplayRoom();
      shim.apply({ type: 'welcome', playerName: 'Ann', colorIndex: 0, roomState: 'playing', playerCount: 1, isHost: true, takenColorIndices: [0], displayMuted: false, alive: true, paused: false });
      // Line-clear telemetry changes nothing about the room.
      assert.equal(shim.apply({ type: 'player_state', level: 2, lines: 4, alive: true }), null);
      // The KO does, and onPlayerState still has to see it for the audio.
      assert.equal(shim.apply({ type: 'player_state', alive: false }), LegacyDisplayRoom.SHARED);
      assert.equal(shim.apply({ type: 'player_state', alive: false }), null);
    });
  });
});
