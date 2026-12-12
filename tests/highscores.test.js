'use strict';

// Local highscores (RoomCore.addHighscores). The cross-platform golden covers
// the merge itself; these pin the decisions it encodes.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RoomCore } = require('../server/RoomCore.js');

const room = new RoomCore({});

test('a round that beats the #1 is the new best, and only that row', () => {
  const out = room.addHighscores(
    [{ name: 'Ann', lines: 30 }, { name: 'Bo', lines: 12 }],
    [{ playerId: 1, playerName: 'Cy', rank: 1, lines: 31 }, { playerId: 2, playerName: 'Di', rank: 2, lines: 20 }]
  );
  assert.deepEqual(out.entries.map((e) => [e.name, e.playerId, e.best]),
    [['Cy', 1, true], ['Ann', null, false], ['Di', 2, false], ['Bo', null, false]]);
});

test('matching the #1 is not a new best: the older entry stays ahead', () => {
  const out = room.addHighscores([{ name: 'Ann', lines: 30 }],
    [{ playerId: 1, playerName: 'Bo', rank: 1, lines: 30 }]);
  assert.deepEqual(out.entries.map((e) => [e.playerId, e.best]), [[null, false], [1, false]]);
});

test('each name holds one row: its best round, under the name as now spelled', () => {
  const out = room.addHighscores(
    [{ name: 'Ann', lines: 30 }, { name: 'Bo', lines: 12 }],
    [{ playerId: 1, playerName: 'ann', rank: 1, lines: 20 }, { playerId: 2, playerName: 'BO', rank: 2, lines: 15 }]
  );
  assert.deepEqual(out.entries.map((e) => [e.name, e.lines, e.playerId]), [['Ann', 30, null], ['BO', 15, 2]]);
});

test('a renamed player starts a new row and the old one stays', () => {
  const out = room.addHighscores([{ name: 'Ann', lines: 30 }],
    [{ playerId: 1, playerName: 'Annie', rank: 1, lines: 10 }]);
  assert.deepEqual(out.board, [{ name: 'Ann', lines: 30 }, { name: 'Annie', lines: 10 }]);
});

test('the stored board carries no round data, only names and lines', () => {
  const out = room.addHighscores([], [{ playerId: 1, playerName: 'Ann', rank: 1, lines: 5, level: 3 }]);
  assert.deepEqual(out.board, [{ name: 'Ann', lines: 5 }]);
});
