// A small deterministic player for the engine corpus. A random driver never
// clears a line and tops out in seconds, so the long traces are played by this:
// a one-piece placement search (the technique of artwork/ad-clip/composite/
// ai-player.js) plus a few human habits (think time, soft drops, holds, giving
// up). The search tries its moves on the live board and puts the piece back, so
// nothing it does stays in the game: every choice leaves it as an op the
// recorder applies and writes down, which is all a replay needs.

export function makeRng(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Score the grid as it would be after `blocks` lock and any clear collapses.
function scorePlacement(board, blocks, engine, weights) {
  if (board.getStackHeight() >= weights.panicHeight) weights = STEADY;
  const { COLS, TOTAL_ROWS, BUFFER_ROWS, findClearableZigzags } = engine.constants;
  const grid = board.grid.map((row) => row.slice());
  let wellCells = 0;
  for (const [col, row] of blocks) {
    grid[row][col] = 1;
    if (col === weights.wellCol) wellCells++;
  }
  const clear = findClearableZigzags(COLS, TOTAL_ROWS, (col, row) => grid[row][col] !== 0, null, BUFFER_ROWS);
  const cleared = clear.clearCells.slice().sort((a, b) => a[1] - b[1]);
  for (const [col, row] of cleared) {
    for (let r = row; r > 0; r--) grid[r][col] = grid[r - 1][col];
    grid[0][col] = 0;
  }

  let holes = 0, maxHeight = 0, bumpiness = 0, prevHeight = 0;
  for (let col = 0; col < COLS; col++) {
    let top = TOTAL_ROWS;
    for (let row = 0; row < TOTAL_ROWS; row++) {
      if (grid[row][col] !== 0) { top = row; break; }
    }
    for (let row = top + 1; row < TOTAL_ROWS; row++) if (grid[row][col] === 0) holes++;
    const height = TOTAL_ROWS - top;
    if (height > maxHeight) maxHeight = height;
    if (col > 0 && col !== weights.wellCol && col - 1 !== weights.wellCol) bumpiness += Math.abs(height - prevHeight);
    prevHeight = height;
  }
  return weights.lines[clear.linesCleared]
    - holes * weights.holes - maxHeight * weights.height - bumpiness * weights.bump
    - (clear.linesCleared < 2 ? wellCells * weights.well : 0);
}

// Try every rotation and every column the piece can reach from where it is, with
// the board's own move and rotate rules, and return the best as the presses that
// get there: `rotations` rotate_cw, then `lateral` columns (negative = left).
export function bestPlacement(board, engine, weights) {
  const { TOTAL_ROWS, COLS } = engine.constants;
  const saved = {
    piece: board.currentPiece,
    lockTimer: board.lockTimer,
    lockResets: board.lockResets,
    rotated: board.rotatedSinceLastDrop
  };
  let best = { score: -Infinity, rotations: 0, lateral: 0 };
  let base = saved.piece.clone();
  for (let rotations = 0; rotations < base.cycleLength; rotations++) {
    if (rotations > 0) {
      board.currentPiece = base.clone();
      if (!board.rotateCW()) break;
      base = board.currentPiece.clone();
    }
    for (const dir of [-1, 1]) {
      board.currentPiece = base.clone();
      for (let steps = dir < 0 ? 0 : 1; steps < COLS; steps++) {
        if (steps > 0 && !(dir < 0 ? board.moveLeft() : board.moveRight())) break;
        const ghost = engine.Piece.dropToFloor(board.currentPiece.clone(), board.grid, TOTAL_ROWS, COLS);
        const score = scorePlacement(board, ghost.getAbsoluteBlocks(), engine, weights);
        if (score > best.score) best = { score, rotations, lateral: dir * steps };
      }
    }
  }
  board.currentPiece = saved.piece;
  board.lockTimer = saved.lockTimer;
  board.lockResets = saved.lockResets;
  board.rotatedSinceLastDrop = saved.rotated;
  return best;
}

export const STEADY = { lines: [0, 100, 250, 500], holes: 30, height: 5, bump: 3, well: 0, wellCol: -1, panicHeight: 99 };
// Keeps the right edge column open while the stack is low and gets nothing for a
// single, so it stacks up doubles and triples: the garbage sender.
export const STACKER = { lines: [0, 0, 300, 900], holes: 30, height: 2, bump: 3, well: 40, wellCol: 8, panicHeight: 12 };

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

// style: {
//   weights            STEADY or STACKER
//   think, step        frames before the first press of a piece, and between presses
//   drops              how a placed piece goes down, one drawn per piece:
//                      'hard' | 'soft' (re-sent every 6 frames, as a held finger does) |
//                      'softOnce' (sent once, left to expire) | 'softHard' (soft, then a
//                      hard drop on top) | 'wait' (gravity and the lock delay)
//   speeds             soft drop speeds to draw from; null = "keep the current speed"
//   hold, noise        chance per piece of a hold, and of a random placement
//   giveUpAt           frame after which every piece is dropped where it spawns
// }
export function createPlayer(id, style, seed) {
  const rng = makeRng(seed);
  let plan = null;
  let wait = 0;
  let frame = 0;
  return {
    id,
    pieceLocked() { plan = null; },
    // The ops this player presses before the next update.
    act(game, engine) {
      frame++;
      const id = this.id;
      const board = game.boards.get(id);
      if (game.ended || !board.alive || !board.currentPiece) return [];
      if (!plan) {
        const gaveUp = frame > style.giveUpAt;
        if (!gaveUp && !board.holdUsed && rng() < style.hold) return [['input', id, 'hold']];
        if (gaveUp) plan = { rotations: 0, lateral: 0 };
        else if (rng() < style.noise) plan = { rotations: Math.floor(rng() * 6), lateral: Math.floor(rng() * 9) - 4 };
        else plan = bestPlacement(board, engine, style.weights);
        plan.drop = gaveUp ? 'hard' : pick(rng, style.drops);
        plan.speed = pick(rng, style.speeds);
        plan.dropFrames = 0;
        wait = style.think;
      }
      const ops = [];
      for (;;) {
        if (wait > 0) { wait--; break; }
        if (plan.rotations > 0) {
          plan.rotations--;
          ops.push(['input', id, 'rotate_cw']);
        } else if (plan.lateral !== 0) {
          ops.push(['input', id, plan.lateral < 0 ? 'left' : 'right']);
          plan.lateral -= Math.sign(plan.lateral);
        } else {
          const n = plan.dropFrames++;
          if (plan.drop === 'softHard' && n === 12) plan.drop = 'hard';
          if (plan.drop === 'hard') {
            if (!(game._hardDropCooldownMs.get(id) > 0)) ops.push(['input', id, 'hard_drop']);
          } else if (plan.drop === 'soft' ? n % 6 === 0 : plan.drop !== 'wait' && n === 0) {
            ops.push(['soft', id, plan.speed]);
          }
          break;
        }
        wait = style.step;
      }
      return ops;
    }
  };
}
