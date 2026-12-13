'use strict';

// Regression: PlayerBoard._ghostOf must key on piece TYPE, not just
// col/row/rot/gridVersion. hold() swaps the current piece's type WITHOUT bumping
// gridVersion, so a same-anchor/rotation cache hit used to hand back the previous
// type's ghost — wrong visually and, because hardDrop() routes through _ghostOf,
// a wrong-typed lock.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PlayerBoard } = require('../server/PlayerBoard');
const { Piece, dropToFloor } = require('../server/Piece');
const { COLS, TOTAL_ROWS, PIECE_TYPES } = require('../server/constants');

test('a single ghost projection matches stepwise descent for walls, gaps and overhangs', () => {
  const grid = Array.from({ length: TOTAL_ROWS }, (_, r) =>
    Array.from({ length: COLS }, (_, c) => r >= 6 && (r + 3 * c) % 7 === 0 ? 1 : 0));
  for (const type of PIECE_TYPES) {
    const piece = new Piece(type);
    for (let rotation = 0; rotation < piece.cycleLength; rotation++) {
      for (let col = 0; col < COLS; col++) {
        for (let row = 0; row < TOTAL_ROWS; row++) {
          piece.anchorCol = col;
          piece.anchorRow = row;
          const expected = piece.clone();
          while (expected.anchorRow + 1 < TOTAL_ROWS) {
            expected.anchorRow++;
            if (expected.getAbsoluteBlocks().some(([x, y]) => grid[y]?.[x] !== 0)) {
              expected.anchorRow--;
              break;
            }
          }
          const anchor = piece._anchorY;
          dropToFloor(piece, grid, TOTAL_ROWS, COLS);
          assert.equal(piece.anchorRow, expected.anchorRow, [type, rotation, col, row].join('/'));
          assert.equal(piece.anchorCol, col);
          assert.equal(piece._anchorY, anchor);
        }
      }
      piece.rotateCW();
    }
  }
});

test('_ghostOf keys on piece type: a same-position type swap cannot return a stale ghost', () => {
  const b = new PlayerBoard('p', 42, 1);
  b.spawnPiece();
  const a = b.currentPiece;

  // Populate the ghost cache for the current (type A) piece at its spawn key.
  const ghostA = b._ghostOf(a);
  assert.equal(ghostA.typeId, a.typeId);

  // Build a differently-typed piece at the SAME anchor/rotation while gridVersion
  // is unchanged — exactly the shape hold() produces. The old key (col/row/rot/GV)
  // would stale-hit and return ghost A.
  const otherType = b.nextPieces.find((t) => new Piece(t).typeId !== a.typeId);
  assert.ok(otherType != null, 'queue should contain a differently-typed piece');
  const other = new Piece(otherType);
  other.anchorCol = b._ghostKeyCol;
  other.anchorRow = b._ghostKeyRow;
  other._rotId = b._ghostKeyRot;

  const ghost = b._ghostOf(other);
  assert.equal(ghost.typeId, other.typeId,
    'ghost must reflect the current piece type, not a stale cached ghost');
});

test('hold() then hardDrop locks the held piece type, not the pre-hold type', () => {
  const b = new PlayerBoard('p', 42, 1);
  b.spawnPiece();
  const preHoldType = b.currentPiece.typeId;

  b.hold();
  const heldType = b.currentPiece.typeId;

  b.hardDrop(); // routes through _ghostOf; must drop the held piece

  // The locked cells in the grid must carry the held piece's typeId, never the
  // pre-hold type. (When hold swaps to the same type the assertion is trivially
  // satisfied; the bug only ever mislabeled a *different* type.)
  const locked = new Set();
  for (const row of b.grid) for (const cell of row) if (cell !== 0) locked.add(cell);
  assert.ok(locked.size > 0, 'hardDrop should have locked cells');
  assert.ok(locked.has(heldType), 'locked cells carry the held piece type');
  if (heldType !== preHoldType) {
    assert.ok(!locked.has(preHoldType), 'no cell carries the stale pre-hold type');
  }
});
