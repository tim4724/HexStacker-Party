// Proves the engine corpus can fail. Each mutation below is one small edit to a
// temp copy of the JS engine; replaying the committed corpus against that copy
// (gen-engine-corpus.mjs --replay, what the C++ check will do) must go red for
// every one. A mutation the corpus misses is a hole in the corpus.
//
// Not listed, because no input can tell them apart from the original: the early
// `step === 1` return of dropToFloor, the floor shortcut of _isOnSurface, the
// ended guard of Game.resume, `>> 1` against a truncating division in
// _absoluteBlocksFast and _move (the dividend is even or the column is off the
// board), playerState.alive in toCommands (a board is never dead on the frame of
// its own line clear), the number of gaps applyGarbage may try past two (only an
// odd gap can complete a zigzag, and the one after it is even), and
// board.playerId, which nothing reads.
//
// Usage: node scripts/mutate-engine.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ENGINE_FILES } from './gen-engine-corpus.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.join(HERE, '../server');
const GENERATOR = path.join(HERE, 'gen-engine-corpus.mjs');

// [file, text that occurs exactly once, replacement]
const MUTATIONS = [
  // ---- constants.js: tunables and line detection
  ['constants.js', 'const LOCK_DELAY_MS = 500;', 'const LOCK_DELAY_MS = 499;'],
  ['constants.js', 'const MAX_LOCK_RESETS = 10;', 'const MAX_LOCK_RESETS = 11;'],
  ['constants.js', 'const LINE_CLEAR_DELAY_MS = 400;', 'const LINE_CLEAR_DELAY_MS = 401;'],
  ['constants.js', 'const MAX_DROPS_PER_TICK = 5;', 'const MAX_DROPS_PER_TICK = 6;'],
  ['constants.js', 'const MAX_SPEED_LEVEL = 15;', 'const MAX_SPEED_LEVEL = 16;'],
  ['constants.js', '  3: 3,', '  3: 2,'],
  ['constants.js', '  2: 1,', '  2: 2,'],
  ['constants.js', 'const GARBAGE_FLIGHT_MS = 580;', 'const GARBAGE_FLIGHT_MS = 581;'],
  ['constants.js', 'const SOFT_DROP_TIMEOUT_MS = 300;', 'const SOFT_DROP_TIMEOUT_MS = 301;'],
  ['constants.js', 'const HARD_DROP_MIN_INTERVAL_MS = 150;', 'const HARD_DROP_MIN_INTERVAL_MS = 151;'],
  ['constants.js', 'const MAX_FRAME_DELTA_MS = 50;', 'const MAX_FRAME_DELTA_MS = 51;'],
  ['constants.js', 'return (bMax - aMax) || (bMin - aMin);', 'return (bMax - aMax) || (aMin - bMin);'],
  ['constants.js', "var rr = (type === 'up' && (c & 1)) ? r - 1 : r;", "var rr = (type === 'up' && (c & 1)) ? r + 1 : r;"],
  ['constants.js', 'if (!overlaps) {', 'if (true) {'],
  ['constants.js', 'down.some(', 'down.every('],
  ['constants.js', 'up.some(', 'up.every('],

  // ---- Piece.js: shapes, rotation table, kicks, coordinates, ghost
  ['Piece.js', '[-1,0], [1,0], [0,-1], [0,1],', '[1,0], [-1,0], [0,-1], [0,1],'],
  ['Piece.js', '[-1,0], [1,0], [0,-1], [0,1],', '[-1,0], [1,0], [0,1], [0,-1],'],
  ['Piece.js', '[-1,-1], [1,-1], [-1,1], [1,1]', '[1,-1], [-1,-1], [-1,1], [1,1]'],
  ['Piece.js', '[-1,-1], [1,-1], [-1,1], [1,1]', '[-1,-1], [1,-1], [1,1], [-1,1]'],
  ['Piece.js', 'out[i] = { q: -cells[i].r, r: cells[i].q + cells[i].r };', 'out[i] = { q: cells[i].q + cells[i].r, r: -cells[i].q };'],
  ['Piece.js', 'T3: [[1,0],[0,0],[0,1]],', 'T3: [[0,1],[0,0],[1,0]],'],
  ['Piece.js', 'this.anchorCol = COLS >> 1;', 'this.anchorCol = (COLS >> 1) - 1;'],
  ['Piece.js', 'if (dist < bestDist) {', 'if (dist <= bestDist) {'],
  ['Piece.js', 'result.push([cq, cr + ((cq - (cq & 1)) >> 1)]);', 'result.push([cq, cr + Math.trunc(cq / 2)]);'],
  ['Piece.js', 'distance = step - 1;', 'distance = step;'],
  ['Piece.js', 'if (minOffRow < 0) this.anchorRow -= minOffRow;', 'if (minOffRow < 0) this.anchorRow += minOffRow;'],
  ['Piece.js', '_resetAnchorY() {\n    this._anchorY = 2 * this.anchorRow + (this.anchorCol & 1);', '_resetAnchorY() {\n    this._anchorY = 2 * this.anchorRow - (this.anchorCol & 1);'],

  // ---- Randomizer.js: the stream and the bag
  ['Randomizer.js', 's = (s + 0x6D2B79F5) | 0;', 's = (s + 0x6D2B79F4) | 0;'],
  ['Randomizer.js', 'let t = Math.imul(s ^ (s >>> 15), 1 | s);', 'let t = Math.imul(s ^ (s >>> 16), 1 | s);'],
  ['Randomizer.js', 'return ((t ^ (t >>> 14)) >>> 0) / 4294967296;', 'return ((t ^ (t >>> 13)) >>> 0) / 4294967296;'],
  ['Randomizer.js', 'for (let i = this.bag.length - 1; i > 0; i--) {', 'for (let i = this.bag.length - 1; i >= 0; i--) {'],
  ['Randomizer.js', 'return this.bag.pop();', 'return this.bag.shift();'],

  // ---- PlayerBoard.js: gravity, lock, soft drop
  ['PlayerBoard.js', 'const NEXT_QUEUE_SIZE = 4;', 'const NEXT_QUEUE_SIZE = 5;'],
  ['PlayerBoard.js', '* 0.45)', '* 0.46)'],
  ['PlayerBoard.js', 'Math.max(2, Math.round(50 /', 'Math.max(2, Math.floor(50 /'],
  ['PlayerBoard.js', 'gravityFrames = Math.max(1, Math.floor(gravityFrames / this.softDropSpeed));', 'gravityFrames = Math.max(1, Math.round(gravityFrames / this.softDropSpeed));'],
  ['PlayerBoard.js', 'const frames = deltaMs / (1000 / 60);', 'const frames = deltaMs * 0.06;'],
  ['PlayerBoard.js', 'this.rotatedSinceLastDrop ? gravityFrames * 2 : gravityFrames;', 'this.rotatedSinceLastDrop ? gravityFrames * 3 : gravityFrames;'],
  ['PlayerBoard.js', 'while (this.gravityCounter >= effectiveFrames && dropsThisTick', 'while (this.gravityCounter > effectiveFrames && dropsThisTick'],
  ['PlayerBoard.js', '      effectiveFrames = gravityFrames;\n', ''],
  ['PlayerBoard.js', '        this.gravityCounter = 0;\n        break;', '        break;'],
  ['PlayerBoard.js', 'if (dropsThisTick >= MAX_DROPS_PER_TICK) {\n      this.gravityCounter = 0;', 'if (dropsThisTick >= MAX_DROPS_PER_TICK) {'],
  ['PlayerBoard.js', '        } else {\n          this.lockTimer = null;\n        }', '        }'],
  ['PlayerBoard.js', 'if (this.lockTimer <= 0) {', 'if (this.lockTimer < 0) {'],
  ['PlayerBoard.js', 'if (this.softDropDeadlineMs <= 0) this.softDropEnd();', 'if (this.softDropDeadlineMs < 0) this.softDropEnd();'],
  ['PlayerBoard.js', 'if (this.clearingTimer <= 0) {', 'if (this.clearingTimer < 0) {'],
  ['PlayerBoard.js', 'if (this.lockResets < MAX_LOCK_RESETS) {', 'if (this.lockResets <= MAX_LOCK_RESETS) {'],
  ['PlayerBoard.js', '    } else {\n      this.lockTimer = null;\n    }\n  }\n\n  addPendingGarbage', '    }\n  }\n\n  addPendingGarbage'],
  ['PlayerBoard.js', 'if (!this.softDropping) {\n      this.gravityCounter = 0;', 'if (true) {\n      this.gravityCounter = 0;'],
  ['PlayerBoard.js', 'if (speed != null) {', 'if (true) {'],
  ['PlayerBoard.js', '    this.softDropSpeed = SOFT_DROP_MULTIPLIER;\n    this.softDropDeadlineMs = 0;   // clear', '    this.softDropDeadlineMs = 0;   // clear'],
  ['PlayerBoard.js', '    this.softDropEnd();\n    if (!this.currentPiece || !this.alive) return null;', '    if (!this.currentPiece || !this.alive) return null;'],
  ['PlayerBoard.js', '    this.softDropEnd();\n    if (!this.currentPiece || !this.alive) return null;', '    if (!this.currentPiece || !this.alive) return null;\n    this.softDropEnd();'],
  // ---- PlayerBoard.js: moves, rotation, hold, spawn
  ['PlayerBoard.js', 'piece._anchorY += 2;', 'piece._anchorY += 1;'],
  ['PlayerBoard.js', 'const aboveAnchor = currentY < anchorY;', 'const aboveAnchor = currentY <= anchorY;'],
  ['PlayerBoard.js', 'const primaryY = aboveAnchor ? currentY + 1 : currentY - 1;', 'const primaryY = aboveAnchor ? currentY - 1 : currentY + 1;'],
  ['PlayerBoard.js', 'const fallbackY = aboveAnchor ? currentY - 1 : currentY + 1;', 'const fallbackY = aboveAnchor ? currentY + 1 : currentY - 1;'],
  ['PlayerBoard.js', '    test._adjustAnchorRow();\n', ''],
  ['PlayerBoard.js', '      test._resetAnchorY();\n', ''],
  ['PlayerBoard.js', 'this.rotatedSinceLastDrop = true;', 'this.rotatedSinceLastDrop = false;'],
  ['PlayerBoard.js', 'this.holdUsed = true;', 'this.holdUsed = false;'],
  ['PlayerBoard.js', '      this.holdPiece = currentType;\n    } else {', '    } else {'],
  ['PlayerBoard.js', 'while (this.currentPiece.anchorRow < BUFFER_ROWS - 1) {', 'while (this.currentPiece.anchorRow < BUFFER_ROWS) {'],
  // ---- PlayerBoard.js: lock, clear, garbage rise
  ['PlayerBoard.js', 'if (visibleRow >= 0) lockedBlocks.push', 'if (visibleRow > 0) lockedBlocks.push'],
  ['PlayerBoard.js', '      this.lines += linesCleared;', '      this.lines += 1;'],
  ['PlayerBoard.js', 'cleared.sort((a, b) => b - a);', 'cleared.sort((a, b) => a - b);'],
  ['PlayerBoard.js', '          cleared[cj]++;\n', ''],
  ['PlayerBoard.js', '        this.grid[0][c] = 0;\n', ''],
  ['PlayerBoard.js', '      this._applyPendingGarbage();\n      this.spawnPiece();\n    }\n\n    return {', '      this.spawnPiece();\n      this._applyPendingGarbage();\n    }\n\n    return {'],
  ['PlayerBoard.js', 'lines = Math.min(lines, TOTAL_ROWS);', 'lines = Math.min(lines, TOTAL_ROWS - 1);'],
  ['PlayerBoard.js', 'gap = (gapColumn + attempt) % COLS;', 'gap = (gapColumn + COLS - attempt) % COLS;'],
  ['PlayerBoard.js', 'const baseline = findClearableZigzags(COLS, TOTAL_ROWS, isFilled, null, BUFFER_ROWS);', 'const baseline = findClearableZigzags(COLS, TOTAL_ROWS, isFilled, null, 0);'],
  ['PlayerBoard.js', 'const result = findClearableZigzags(COLS, TOTAL_ROWS, isFilled, null, BUFFER_ROWS);', 'const result = findClearableZigzags(COLS, TOTAL_ROWS, isFilled, null, 0);'],
  ['PlayerBoard.js', 'this.clearingTimer = null;\n    this._applyPendingGarbage();\n    this.spawnPiece();', 'this.clearingTimer = null;\n    this.spawnPiece();\n    this._applyPendingGarbage();'],
  ['PlayerBoard.js', 'if (result.linesCleared <= baseline.linesCleared) break;', 'if (result.linesCleared < baseline.linesCleared) break;'],
  ['PlayerBoard.js', 'if (this.grid[row][col] !== 0) return TOTAL_ROWS - row;', 'if (this.grid[row][col] !== 0) return TOTAL_ROWS - row - 1;'],
  ['PlayerBoard.js', 'return Math.floor(this.lines / 10) + this.startLevel;', 'return Math.floor(this.lines / 10) + this.startLevel - 1;'],

  // ---- GarbageManager.js: queue, defence, target, gap
  ['GarbageManager.js', 'const front = senderQueue[0];', 'const front = senderQueue[senderQueue.length - 1];'],
  ['GarbageManager.js', 'if (front.lines <= defenseRemaining) {', 'if (front.lines < defenseRemaining) {'],
  ['GarbageManager.js', 'const netAttack = Math.max(0, garbageLines - cancelled);', 'const netAttack = garbageLines;'],
  ['GarbageManager.js', 'GARBAGE_TABLE[linesCleared] : linesCleared);', 'GARBAGE_TABLE[linesCleared] : 3);'],
  ['GarbageManager.js', 'if (height < bestHeight) {', 'if (height <= bestHeight) {'],
  ['GarbageManager.js', 'if (height < 0) continue; // dead player', ''],
  ['GarbageManager.js', 'if (playerId === senderId) continue;', ''],
  ['GarbageManager.js', 'if (queue[i].msLeft <= 0) {', 'if (queue[i].msLeft < 0) {'],
  ['GarbageManager.js', 'return Math.floor(this.rng() * BOARD_WIDTH);', 'return Math.floor(this.rng() * (BOARD_WIDTH - 1));'],
  ['GarbageManager.js', '      if (targetId) {\n        const gapColumn = this.generateGapColumn();', '      const gapColumn = this.generateGapColumn();\n      if (targetId) {'],
  ['GarbageManager.js', 'if (queue[i].senderId === oldId) queue[i].senderId = newId;', ''],

  // ---- Game.js: input gates, update order, KO, win, results, rekey
  ['Game.js', 'mulberry32(seed ^ 0x47617262)', 'mulberry32(seed ^ 0x47617263)'],
  ['Game.js', 'this._hardDropCooldownMs.set(id, Math.max(0, ms - deltaMs));', 'this._hardDropCooldownMs.set(id, ms - deltaMs);'],
  ['Game.js', '        this._hardDropCooldownMs.set(playerId, HARD_DROP_MIN_INTERVAL_MS);\n        const result = board.hardDrop();', '        const result = board.hardDrop();\n        if (result) this._hardDropCooldownMs.set(playerId, HARD_DROP_MIN_INTERVAL_MS);'],
  ['Game.js', 'if (front.lines <= defenseRemaining) {', 'if (front.lines < defenseRemaining) {'],
  ['Game.js', 'processLineClear(playerId, lines, getStackHeight, defenseRemaining);', 'processLineClear(playerId, lines, getStackHeight, lines);'],
  ['Game.js', 'return b && b.alive ? b.getStackHeight() : -1;', 'return b && b.alive ? b.getStackHeight() : 0;'],
  ['Game.js', 'if (totalCancelled > 0) {', 'if (totalCancelled >= 0) {'],
  ['Game.js', 'if (board && board.alive) {\n        board.addPendingGarbage', 'if (board) {\n        board.addPendingGarbage'],
  ['Game.js', 'for (const g of readyGarbage) {', 'for (const g of readyGarbage.slice().reverse()) {'],
  ['Game.js', 'if (!board || !board.alive || this.ended) return;\n    board.softDropEnd();', 'if (!board || this.ended) return;\n    board.softDropEnd();'],
  ['Game.js', 'if (this.ended || this.paused) return;', 'if (this.ended) return;'],
  ['Game.js', '  pause() {\n    if (this.ended) return;', '  pause() {'],
  ['Game.js', '        if (!board._koEmitted) {', '        if (true) {'],
  ['Game.js', 'if (this.playerIds.length >= 2 && this._aliveCount <= 1) {', 'if (this.playerIds.length >= 2 && this._aliveCount < 1) {'],
  ['Game.js', 'if (this.playerIds.length === 1 && this._aliveCount === 0) {', 'if (this.playerIds.length === 1 && this._aliveCount === 1) {'],
  ['Game.js', 'return b.lines - a.lines;', 'return a.lines - b.lines;'],
  ['Game.js', 'if (a.alive !== b.alive) return b.alive ? 1 : -1;', 'if (a.alive !== b.alive) return b.alive ? -1 : 1;'],
  ['Game.js', 'results.forEach((r, i) => { r.rank = i + 1; });', 'results.forEach((r, i) => { r.rank = i; });'],
  ['Game.js', '      this._hardDropCooldownMs.set(newId, this._hardDropCooldownMs.get(oldId));\n', ''],
  ['Game.js', '      this._hardDropCooldownMs.delete(oldId);\n', ''],
  ['Game.js', '    this.garbageManager.rekeyPlayer(oldId, newId);\n', ''],
  ['Game.js', '    if (this.boards.has(newId)) return false;\n', ''],

  // ---- PartyCore.js: frame clock and command mapping
  ['PartyCore.js', 'if (deltaMs > 0) this.game.update(deltaMs);', 'if (deltaMs >= 0) this.game.update(deltaMs);'],
  ['PartyCore.js', '    : Math.min(Math.max(0, nowMs - this._prevNowMs), MAX_FRAME_DELTA_MS);', '    : Math.max(0, nowMs - this._prevNowMs);'],
  ['PartyCore.js', '  var deltaMs = this._prevNowMs == null\n    ? 0', '  var deltaMs = this._prevNowMs == null\n    ? 16'],
  ['PartyCore.js', "commands.push({ type: 'playerEliminated', playerId: e.playerId });", '']
];

// Replay the corpus against the engine in `dir`: whether it matched, and the
// line that says where it did not.
function replay(dir) {
  return new Promise((resolve) => {
    execFile(process.execPath, [GENERATOR, '--replay', '--engine', dir], { timeout: 120000 }, (err, stdout, stderr) => {
      const lines = (stderr + stdout).split('\n');
      resolve({ ok: !err, said: err && err.killed ? 'timed out' : lines.find((line) => line.startsWith('MISMATCH')) || lines[0] });
    });
  });
}

function copyEngine(dir) {
  fs.mkdirSync(dir);
  for (const file of ENGINE_FILES) fs.copyFileSync(path.join(ENGINE, file), path.join(dir, file));
  return dir;
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hex-mutate-'));
let failed = 0;
try {
  const pristine = await replay(copyEngine(path.join(root, 'pristine')));
  if (!pristine.ok) throw new Error('the unmodified engine does not replay: ' + pristine.said);

  let next = 0;
  const verdicts = [];
  const worker = async () => {
    while (next < MUTATIONS.length) {
      const i = next++;
      const [file, find, replace] = MUTATIONS[i];
      const dir = copyEngine(path.join(root, String(i)));
      const source = fs.readFileSync(path.join(dir, file), 'utf8');
      if (source.split(find).length !== 2) {
        verdicts[i] = { caught: false, said: 'the text to mutate does not occur exactly once' };
        continue;
      }
      fs.writeFileSync(path.join(dir, file), source.replace(find, () => replace));
      const { ok, said } = await replay(dir);
      verdicts[i] = { caught: !ok && said.startsWith('MISMATCH'), said: ok ? 'the corpus still replays' : said };
    }
  };
  await Promise.all(Array.from({ length: os.availableParallelism() }, worker));

  const show = (text) => JSON.stringify(text.length > 60 ? text.slice(0, 57) + '...' : text);
  MUTATIONS.forEach(([file, find, replace], i) => {
    const { caught, said } = verdicts[i];
    if (!caught) failed++;
    console.log(`${caught ? 'caught' : 'MISSED'}  ${file}: ${show(find)} -> ${show(replace)}\n        ${said}`);
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`mutate-engine: ${MUTATIONS.length - failed} of ${MUTATIONS.length} mutations caught`);
process.exit(failed ? 1 : 0);
