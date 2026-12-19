'use strict';

// The six pieces as the web pages draw them: every orientation in clockwise order, as
// axial [q, r] cells around the anchor, the spawn orientation first. The game's own
// table is native/sim/hex/piece.cc; tests/native-tables.test.js holds this to it.
// UMD: works in Node.js (require) and browser (window.PieceModule)
(function(exports) {

var ROTATIONS = {
  I3: [[[-1,0],[0,0],[1,0]],
       [[0,-1],[0,0],[0,1]],
       [[1,-1],[0,0],[-1,1]]],
  V3: [[[1,-1],[0,0],[-1,0]],
       [[1,0],[0,0],[0,-1]],
       [[0,1],[0,0],[1,-1]],
       [[-1,1],[0,0],[1,0]],
       [[-1,0],[0,0],[0,1]],
       [[0,-1],[0,0],[-1,1]]],
  T3: [[[1,0],[0,0],[0,1]],
       [[0,1],[0,0],[-1,1]]],
  o:  [[[-1,0],[0,0],[0,-1],[1,-1]],
       [[0,-1],[0,0],[1,-1],[1,0]],
       [[-1,1],[0,0],[-1,0],[0,-1]]],
  d:  [[[1,0],[0,0],[-1,0],[-1,1]],
       [[0,1],[0,0],[0,-1],[-1,0]],
       [[-1,1],[0,0],[1,-1],[0,-1]],
       [[-1,0],[0,0],[1,0],[1,-1]],
       [[0,-1],[0,0],[0,1],[1,0]],
       [[1,-1],[0,0],[-1,1],[0,1]]],
  b:  [[[-1,1],[0,0],[1,-1],[1,0]],
       [[-1,0],[0,0],[1,0],[0,1]],
       [[0,-1],[0,0],[0,1],[-1,1]],
       [[1,-1],[0,0],[-1,1],[-1,0]],
       [[1,0],[0,0],[-1,0],[0,-1]],
       [[0,1],[0,0],[0,-1],[1,-1]]]
};

var PIECES = {};
var PIECE_ROTATIONS = {};
for (var type in ROTATIONS) {
  PIECES[type] = ROTATIONS[type][0];
  PIECE_ROTATIONS[type] = ROTATIONS[type].map(function(cells) {
    return cells.map(function(c) { return { q: c[0], r: c[1] }; });
  });
}

exports.PIECES = PIECES;
exports.PIECE_ROTATIONS = PIECE_ROTATIONS;

})(typeof module !== 'undefined' ? module.exports : (window.PieceModule = {}));
