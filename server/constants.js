'use strict';

// The few of the game's numbers that the web pages and the atlas bake read themselves.
// The rules live in native/sim/hex/; tests/native-tables.test.js holds these to them.
// UMD: works in Node.js (require) and browser (window.GameConstants)
(function(exports) {

const MAX_PLAYERS = 8;

const COLS = 9;

// Upper bound on the `n` an INPUT message may carry: more moves than this only push
// into the wall.
const INPUT_MAX_REPEAT = COLS - 1;

const PIECE_TYPE_TO_ID = { I3: 1, V3: 2, T3: 3, o: 4, d: 5, b: 6 };

// The circumradius of the cells of a board that is COLS * cellSize wide.
function computeHexSize(cellSize) {
  return COLS * cellSize / (1.5 * COLS + 0.5);
}

exports.MAX_PLAYERS = MAX_PLAYERS;
exports.COLS = COLS;
exports.INPUT_MAX_REPEAT = INPUT_MAX_REPEAT;
exports.PIECE_TYPE_TO_ID = PIECE_TYPE_TO_ID;
exports.computeHexSize = computeHexSize;

})(typeof module !== 'undefined' ? module.exports : (window.GameConstants = {}));
