'use strict';

// chromeModel() (public/display/ChromeModel.js) is the schema of the display's
// chrome document: the web renders it, both TV apps decode it, and the native
// core's output is checked against it. These pin the shape and each rule.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromeModel } = require('../public/display/ChromeModel.js');

function inputs(over) {
  return Object.assign({
    epoch: 0,
    screen: 'lobby',
    roomCode: null,
    joinUrl: null,
    relayRegion: null,
    relayRtt: -1,
    link: { state: 'connecting', attempt: 0, max: 0 },
    players: [],
    host: null,
    highscores: null,
    countdown: null,
    pauseReason: null,
    pauseOverlay: false,
    muted: false,
    results: null,
  }, over);
}

const ANN = { id: 3, name: 'Ann', color: 5, level: 9, joinedAt: 2 };
const BOB = { id: 1, name: 'Bob', color: 0, level: undefined, joinedAt: 1 };

test('an empty room is the whole document, every field present', () => {
  assert.deepEqual(chromeModel(inputs()), {
    epoch: 0,
    screen: 'lobby',
    room: null,
    relay: { region: null, rtt: null },
    link: { state: 'connecting', attempt: 0, max: 0 },
    players: [],
    host: null,
    canStart: false,
    record: null,
    countdown: null,
    pause: null,
    muted: false,
    results: null,
  });
});

test('the document is plain JSON', () => {
  const doc = chromeModel(inputs({
    roomCode: 'ABCD', joinUrl: 'https://hexstacker.com/ABCD#eu1', players: [ANN, BOB], host: 3,
    results: [{ playerId: 3, playerName: 'Ann', colorIndex: 5, rank: 1, lines: 30, level: 4 }],
    highscores: [{ rank: 1, name: 'Ann', lines: 30, playerId: 3, best: true }],
  }));
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), doc);
});

test('players are listed in join order, whatever their id or colour', () => {
  const doc = chromeModel(inputs({ players: [ANN, BOB], host: 3 }));
  assert.deepEqual(doc.players, [
    { id: 1, name: 'Bob', color: 0, level: 1 },
    { id: 3, name: 'Ann', color: 5, level: 9 },
  ]);
  assert.equal(doc.host, 3);
  assert.equal(doc.canStart, true);
});

test('the room appears once the join URL is known, with the host as phones type it', () => {
  assert.equal(chromeModel(inputs({ roomCode: 'ABCD' })).room, null);
  assert.deepEqual(chromeModel(inputs({ roomCode: 'ABCD', joinUrl: 'https://hexstacker.com/ABCD#eu1' })).room,
    { code: 'ABCD', joinHost: 'hexstacker.com', joinUrl: 'https://hexstacker.com/ABCD#eu1' });
  assert.equal(chromeModel(inputs({ roomCode: 'WXYZ', joinUrl: 'http://192.168.1.20:4000/WXYZ' })).room.joinHost,
    '192.168.1.20:4000');
  // The gallery's join target: a bare site, no room code.
  assert.deepEqual(chromeModel(inputs({ roomCode: '', joinUrl: 'https://hexstacker.com' })).room,
    { code: '', joinHost: 'hexstacker.com', joinUrl: 'https://hexstacker.com' });
});

test('an unmeasured round trip is null', () => {
  assert.deepEqual(chromeModel(inputs({ relayRegion: 'fra', relayRtt: -1 })).relay, { region: 'fra', rtt: null });
  assert.deepEqual(chromeModel(inputs({ relayRegion: 'fra', relayRtt: 0 })).relay, { region: 'fra', rtt: 0 });
});

test('the record is the top of this display\'s board', () => {
  const board = [{ rank: 1, name: 'Zoe', lines: 30, playerId: null, best: false },
                 { rank: 2, name: 'Ann', lines: 12, playerId: null, best: false }];
  assert.deepEqual(chromeModel(inputs({ highscores: board })).record, { name: 'Zoe', lines: 30 });
  assert.equal(chromeModel(inputs({ highscores: [] })).record, null);
});

test('a pause carries its reason and whether the overlay is up', () => {
  assert.deepEqual(chromeModel(inputs({ pauseReason: 'manual', pauseOverlay: true })).pause,
    { reason: 'manual', overlay: true });
  assert.deepEqual(chromeModel(inputs({ pauseReason: 'auto' })).pause, { reason: 'auto', overlay: false });
  // No overlay without a pause.
  assert.equal(chromeModel(inputs({ pauseOverlay: true })).pause, null);
});

test('GO is countdown 0, distinct from no countdown', () => {
  assert.equal(chromeModel(inputs({ countdown: 0 })).countdown, 0);
  assert.equal(chromeModel(inputs({ countdown: 3 })).countdown, 3);
  assert.equal(chromeModel(inputs()).countdown, null);
});

test('results rank the round, late joiners last, and name the winner', () => {
  const doc = chromeModel(inputs({
    screen: 'results',
    results: [
      { playerId: 7, playerName: 'Cy', colorIndex: 2, newPlayer: true },
      { playerId: 1, playerName: 'Bob', colorIndex: 0, rank: 2, lines: 0, level: 1 },
      { playerId: 3, playerName: 'Ann', colorIndex: 5, rank: 1, lines: 30, level: 4 },
    ],
  }));
  assert.deepEqual(doc.results, {
    solo: false,
    winner: { name: 'Ann', color: 5 },
    rows: [
      { rank: 1, id: 3, name: 'Ann', color: 5, lines: 30, level: 4, joining: false },
      { rank: 2, id: 1, name: 'Bob', color: 0, lines: 0, level: 1, joining: false },
      { rank: null, id: 7, name: 'Cy', color: 2, lines: null, level: null, joining: true },
    ],
    highscores: [],
  });
});

test('one row is a solo round; a waiting joiner makes it two', () => {
  const ann = { playerId: 3, playerName: 'Ann', colorIndex: 5, rank: 1, lines: 30, level: 4 };
  assert.equal(chromeModel(inputs({ results: [ann] })).results.solo, true);
  assert.equal(chromeModel(inputs({ results: [ann, { playerId: 7, playerName: 'Cy', colorIndex: 2, newPlayer: true }] }))
    .results.solo, false);
});

test('an empty ranking still is a results document', () => {
  assert.deepEqual(chromeModel(inputs({ results: [] })).results,
    { solo: false, winner: null, rows: [], highscores: [] });
});

test('highscore rows set this round take the colour of that player\'s result row', () => {
  const doc = chromeModel(inputs({
    results: [{ playerId: 3, playerName: 'Ann', colorIndex: 5, rank: 1, lines: 30, level: 4 }],
    highscores: [
      { rank: 1, name: 'Ann', lines: 30, playerId: 3, best: true },
      { rank: 2, name: 'Zoe', lines: 12, playerId: null, best: false },
    ],
  }));
  assert.deepEqual(doc.results.highscores, [
    { rank: 1, name: 'Ann', lines: 30, best: true, color: 5 },
    { rank: 2, name: 'Zoe', lines: 12, best: false, color: null },
  ]);
  assert.deepEqual(doc.record, { name: 'Ann', lines: 30 });
});

test('the inputs are left untouched', () => {
  const s = inputs({
    players: [ANN, BOB],
    results: [{ playerId: 1, rank: 2 }, { playerId: 3, rank: 1 }],
    highscores: [{ rank: 1, name: 'Ann', lines: 30, playerId: 3, best: true }],
  });
  const before = JSON.stringify(s);
  chromeModel(s);
  assert.equal(JSON.stringify(s), before);
});

test('it runs with nothing but the language: no DOM, no clock, no globals', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'display', 'ChromeModel.js'), 'utf8');
  const frozen = (name) => new Proxy({}, { get() { throw new Error('chromeModel read ' + name); } });
  const sandbox = { document: frozen('document'), window: frozen('window'), Date: frozen('Date'),
                    performance: frozen('performance'), Math: Object.freeze({}) };
  vm.createContext(sandbox);
  vm.runInContext(src + '\nthis.out = JSON.stringify(chromeModel(' + JSON.stringify(inputs({
    roomCode: 'ABCD', joinUrl: 'https://hexstacker.com/ABCD#eu1', players: [ANN, BOB], host: 3,
    countdown: 2, pauseReason: 'manual', pauseOverlay: true,
    results: [{ playerId: 3, playerName: 'Ann', colorIndex: 5, rank: 1, lines: 30, level: 4 }],
    highscores: [{ rank: 1, name: 'Ann', lines: 30, playerId: 3, best: true }],
  })) + '));', sandbox);
  assert.equal(JSON.parse(sandbox.out).room.joinHost, 'hexstacker.com');
});

test('the display loads it before the code that calls it', () => {
  const { DISPLAY_SCRIPTS, AC_DISPLAY_SCRIPTS } = require('../scripts/asset-manifest');
  for (const list of [DISPLAY_SCRIPTS, AC_DISPLAY_SCRIPTS]) {
    const at = list.indexOf('/display/ChromeModel.js');
    assert.ok(at >= 0, 'ChromeModel.js is missing from a display load order');
    assert.ok(at < list.indexOf('/display/DisplayState.js'));
  }
});
