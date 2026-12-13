'use strict';

// Reference decoder for the packed native wire format, the contract the Kotlin
// (PackedFrame.kt) and Swift (PackedFrame.swift) readers reproduce. The layout
// notes live with the packer in server/PartyCore.js. Only tests decode in JS, so
// this stays out of the bundle the natives load.

const { PIECE_TYPES } = require('../../server/constants');

const PACK_VERSION = 2;
const COORD_BIAS = 256;
const SPLIT_SHIFT = 15;

function unpackFrame(packed) {
  let at = 0;
  function next() { return packed.charCodeAt(at++) - 1; }
  const version = next();
  if (version !== PACK_VERSION) throw new Error('unpackFrame: version ' + version);
  let snapshot = null;
  if (next() === 1) {
    const count = readSplit(next);
    const bodyStart = at;
    snapshot = unpackSnapshot(next);
    // The reader must land exactly on the tail; anything else is a layout bug,
    // and silently trusting `count` would hide it behind a JSON parse error.
    if (at !== bodyStart + count) {
      throw new Error('unpackFrame: read ' + (at - bodyStart) + ' of ' + count);
    }
  }
  const tail = JSON.parse(packed.slice(at));
  return { events: tail.events, snapshot: snapshot, commands: tail.commands };
}

/** Reassemble a value the packer split into two 15-bit halves, high first. */
function readSplit(next) {
  const hi = next();
  return (hi << SPLIT_SHIFT) | next();
}

function unpackCells(next) {
  const out = [];
  for (let i = next(); i > 0; i--) out.push([next() - COORD_BIAS, next() - COORD_BIAS]);
  return out;
}

function unpackSnapshot(next) {
  const elapsed = readSplit(next);
  const players = [];
  for (let i = next(); i > 0; i--) players.push(unpackPlayer(next));
  return { players: players, elapsed: elapsed };
}

function unpackPlayer(next) {
  const p = {
    id: next(),
    level: next(),
    lines: readSplit(next),
    alive: next() === 1,
    pendingGarbage: next(),
    gridVersion: readSplit(next)
  };
  if (next() === 1) {
    const rows = next(), cols = next(), grid = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) row.push(next());
      grid.push(row);
    }
    p.grid = grid;
  }
  if (next() === 1) {
    const typeId = next();
    const cp = {
      type: PIECE_TYPES[typeId - 1],
      typeId: typeId,
      anchorCol: next() - COORD_BIAS,
      anchorRow: next() - COORD_BIAS,
      cells: []
    };
    for (let ci = next(); ci > 0; ci--) cp.cells.push({ q: next() - COORD_BIAS, r: next() - COORD_BIAS });
    cp.blocks = unpackCells(next);
    p.currentPiece = cp;
  } else {
    p.currentPiece = null;
  }
  if (next() === 1) {
    const gt = next();
    p.ghost = {
      typeId: gt === 0 ? null : gt,
      anchorCol: next() - COORD_BIAS,
      anchorRow: next() - COORD_BIAS,
      blocks: unpackCells(next)
    };
  } else {
    p.ghost = null;
  }
  const hold = next();
  p.holdPiece = hold === 0 ? null : PIECE_TYPES[hold - 1];
  p.nextPieces = [];
  for (let ni = next(); ni > 0; ni--) p.nextPieces.push(PIECE_TYPES[next() - 1]);
  p.clearingCells = next() === 1 ? unpackCells(next) : null;
  return p;
}

module.exports = { unpackFrame };
