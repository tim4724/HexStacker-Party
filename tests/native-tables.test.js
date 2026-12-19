'use strict';

// What the web pages and the atlas bake read of the game's tables (server/) against the
// corpora the C++ is held to.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const GameConstants = require('../server/constants.js');
const { PIECES, PIECE_ROTATIONS } = require('../server/Piece.js');

const read = (file) => fs.readFileSync(path.join(__dirname, 'fixtures', file), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const vectors = read('engine/vectors.jsonl');

test('the numbers are the simulation\'s', () => {
  const { values } = vectors.find((v) => v.kind === 'constants');
  const { computeHexGeometry, ...numbers } = GameConstants;
  for (const [name, value] of Object.entries(numbers)) assert.deepEqual(value, values[name], name);
});

test('the pieces are the simulation\'s, in every orientation', () => {
  const rotations = vectors.filter((v) => v.kind === 'rotations');
  const byType = (cells) => Object.fromEntries(rotations.map((v) => [v.type, cells(v.cells)]));
  assert.deepEqual(PIECE_ROTATIONS, byType((turns) => turns.map((cells) => cells.map(([q, r]) => ({ q, r })))));
  assert.deepEqual(PIECES, byType((turns) => turns[0]));
  assert.deepEqual(GameConstants.PIECE_TYPE_TO_ID, Object.fromEntries(rotations.map((v) => [v.type, v.typeId])));
});

test('the lattice is the scene\'s', () => {
  for (const { geo } of read('layout-corpus.jsonl')) {
    const { hexSize, hexH, colW } = GameConstants.computeHexGeometry(GameConstants.COLS, GameConstants.VISIBLE_ROWS, geo.cellSize);
    assert.deepEqual({ hexSize, hexH, colW }, { hexSize: geo.hexSize, hexH: geo.hexH, colW: geo.colW });
  }
});
