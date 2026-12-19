// The canonical engine state: the one format every engine corpus line, scene
// corpus line and gallery fixture line carries, and the one the C++ state_json
// dump and loader reproduce byte for byte.
//
// Canonical JSON = keys sorted at every level, no whitespace, numbers as
// JSON.stringify prints them. The state hash is FNV-1a 32 over that text.
//
// What is in it: everything that decides what the engine does next. What is not:
// the two mulberry32 state words (closure-private in the JS engine; the vectors
// file pins the raw streams, and a diverged stream shows at the next bag refill
// or gap draw) and the JS render caches (ghost, visible grid, version counters).

export function canonicalStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalStringify(v[k])).join(',') + '}';
}

// FNV-1a 32 over the UTF-8 bytes, as 8 hex digits.
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    const unit = str.charCodeAt(i);
    if (unit > 0x7f) return fnv1aBytes(new TextEncoder().encode(str));
    h = Math.imul(h ^ unit, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function fnv1aBytes(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Self-contained on purpose (no module-scope references): a recorder can run it
// inside a page against the live displayGame. Keys are written in sorted order,
// so JSON.stringify of the result already is the canonical text.
//
// Per board, in roster order:
//   grid          171 digits, row-major, all 19 rows (4 buffer rows first)
//   piece         rot = index into the type's rotation cycle; rows are absolute
//   next          the whole queue (4 after a spawn, 3 after a first hold)
//   bag           what the randomizer still holds; the next draw pops the END
//   clearingCells absolute rows, in selection order
//   pending       garbage that rises at the next lock or clear finish
//   queue         garbage still in flight or counting down towards this board
//   cooldown      ms until the next hard drop is accepted
//   koEmitted     false while a board that died from an input still owes its KO
export function dumpState(game) {
  const manager = game.garbageManager;
  const ids = Array.from(game.boards.keys());
  const queueIds = Array.from(manager.queues.keys());
  if (ids.join() !== queueIds.join() || ids.join() !== game.playerIds.join()) {
    throw new Error('dumpState: boards, garbage queues and playerIds disagree on the roster order');
  }
  const boards = ids.map(function (id) {
    const b = game.boards.get(id);
    const p = b.currentPiece;
    const queue = manager.queues.get(id);
    let queued = 0;
    for (let i = 0; i < queue.length; i++) queued += queue[i].lines;
    if (queued !== manager.getPendingLines(id)) {
      throw new Error('dumpState: garbage total for ' + id + ' is not the sum of its queue');
    }
    const digits = [];
    for (let r = 0; r < b.grid.length; r++) {
      for (let c = 0; c < b.grid[r].length; c++) digits.push(48 + b.grid[r][c]);
    }
    return {
      alive: b.alive,
      bag: b.randomizer.bag.slice(),
      clearingCells: b.clearingCells ? b.clearingCells.map(function (c) { return [c[0], c[1]]; }) : null,
      clearingTimer: b.clearingTimer,
      cooldown: game._hardDropCooldownMs.get(id) || 0,
      gravityCounter: b.gravityCounter,
      grid: String.fromCharCode.apply(null, digits),
      hold: b.holdPiece,
      holdUsed: b.holdUsed,
      id: id,
      koEmitted: !!b._koEmitted,
      level: b.getLevel(),
      lines: b.lines,
      lockResets: b.lockResets,
      lockTimer: b.lockTimer,
      next: b.nextPieces.slice(),
      pending: b.pendingGarbage.map(function (g) { return { gap: g.gapColumn, lines: g.lines }; }),
      piece: p ? { anchorCol: p.anchorCol, anchorRow: p.anchorRow, anchorY: p._anchorY, rot: p._rotIndex, type: p.type } : null,
      queue: queue.map(function (g) { return { gap: g.gapColumn, lines: g.lines, msLeft: g.msLeft, senderId: g.senderId }; }),
      rotatedSinceLastDrop: b.rotatedSinceLastDrop,
      softDropDeadlineMs: b.softDropDeadlineMs,
      softDropSpeed: b.softDropSpeed,
      softDropping: b.softDropping,
      startLevel: b.startLevel
    };
  });
  return { aliveCount: game._aliveCount, boards: boards, elapsed: game.elapsed, ended: game.ended, paused: game.paused };
}

// The inverse: write a dumped state into a live game with the same roster. The
// RNG streams are left where they are. `level` is derived and ignored.
export function loadState(game, state, Piece) {
  const ids = Array.from(game.boards.keys());
  if (ids.join() !== state.boards.map((s) => s.id).join()) {
    throw new Error('loadState: the state has a different roster');
  }
  game._aliveCount = state.aliveCount;
  game.elapsed = state.elapsed;
  game.ended = state.ended;
  game.paused = state.paused;
  for (const s of state.boards) {
    const b = game.boards.get(s.id);
    const cols = b.grid[0].length;
    b.grid = b.grid.map((_, r) => Array.from(s.grid.slice(r * cols, (r + 1) * cols), Number));
    b.currentPiece = null;
    if (s.piece) {
      const p = new Piece(s.piece.type);
      for (let i = 0; i < s.piece.rot; i++) p.rotateCW();
      p.anchorCol = s.piece.anchorCol;
      p.anchorRow = s.piece.anchorRow;
      p._anchorY = s.piece.anchorY;
      b.currentPiece = p;
    }
    b.alive = s.alive;
    b.randomizer.bag = s.bag.slice();
    b.clearingCells = s.clearingCells ? s.clearingCells.map((c) => [c[0], c[1]]) : null;
    b.clearingTimer = s.clearingTimer;
    b.gravityCounter = s.gravityCounter;
    b.holdPiece = s.hold;
    b.holdUsed = s.holdUsed;
    b._koEmitted = s.koEmitted;
    b.lines = s.lines;
    b.lockResets = s.lockResets;
    b.lockTimer = s.lockTimer;
    b.nextPieces = s.next.slice();
    b.pendingGarbage = s.pending.map((g) => ({ lines: g.lines, gapColumn: g.gap }));
    b.rotatedSinceLastDrop = s.rotatedSinceLastDrop;
    b.softDropDeadlineMs = s.softDropDeadlineMs;
    b.softDropSpeed = s.softDropSpeed;
    b.softDropping = s.softDropping;
    b.startLevel = s.startLevel;
    // The JS render caches key on these two counters.
    b.gridVersion++;
    b._nextVersion++;
    b._visibleClearingCellsCache = b.clearingCells ? b._computeVisibleClearingCells() : null;

    game._hardDropCooldownMs.set(s.id, s.cooldown);
    const queue = game.garbageManager.queues.get(s.id);
    queue.length = 0;
    let queued = 0;
    for (const g of s.queue) {
      queue.push({ lines: g.lines, gapColumn: g.gap, senderId: g.senderId, msLeft: g.msLeft });
      queued += g.lines;
    }
    game.garbageManager._pendingTotals.set(s.id, queued);
  }
}
