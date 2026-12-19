'use strict';

// Rules the C++ port took over from the JS room core, pinned on that.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { RoomCore } = require('../server/RoomCore.js');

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

test('the JSON escape corpus is what JSON.stringify writes today', () => {
  execFileSync(process.execPath, [path.join(__dirname, '../scripts/gen-json-escape-corpus.mjs'), '--check'], { stdio: 'pipe' });
});
