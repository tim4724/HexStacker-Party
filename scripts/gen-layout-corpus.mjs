// Records tests/fixtures/layout-corpus.jsonl: the game-screen layout of the
// real web display for 1 to 8 players on each surface below, one JSON line
// per (surface, player count), keys sorted. The native layout replays it.
//
// Usage:
//   node scripts/gen-layout-corpus.mjs            rewrite the fixture
//   node scripts/gen-layout-corpus.mjs --check    re-record, require the same bytes
//   --root <dir>                                  record the page of another checkout
//
// Nothing here restates a layout formula. The page lays itself out at the
// surface's logical size, and its own renderers then draw into a recording
// context: each rect and anchor is a field of a real renderer or the argument
// of one of its canvas calls. Text positions are those of fillText, under the
// recorded textBaseline. Text widths depend on the font rasteriser, so the
// header fit is recorded for stated widths: `fit` maps a measured name and
// stats width to the fitted sizes.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(repo, 'tests', 'fixtures', 'layout-corpus.jsonl');
const args = process.argv.slice(2);
const check = args.includes('--check');
const root = args.includes('--root') ? resolve(args[args.indexOf('--root') + 1]) : repo;

// w, h and the safe insets are device pixels, scale is device pixels per
// layout unit: the arguments of the native surface call.
function surface(w, h, scale = 1, [l, t, r, b] = [0, 0, 0, 0]) {
  return { w, h, scale, safe: { l, t, r, b } };
}

const SURFACES = [
  surface(1920, 1080),
  surface(1280, 720),
  surface(3840, 2160),
  surface(2560, 1080),
  surface(1600, 1200),
  surface(1024, 768),
  surface(1600, 900),
  surface(1440, 900),
  surface(1366, 768),
  surface(667, 375),
  surface(768, 1024),
  surface(390, 844),
  surface(300, 1200),                            // one player bound by width, eight in four rows
  surface(3840, 2160, 2),
  surface(1920, 1080, 1, [96, 54, 96, 54]),      // Android TV, 5 % overscan
  surface(1920, 1080, 1, [80, 60, 80, 60]),      // tvOS safe area at 1080p
  surface(3840, 2160, 2, [160, 120, 160, 120]),  // tvOS safe area at 4K
  surface(1920, 1080, 1, [100, 20, 60, 40]),     // uneven, so swapped edges show
];

// Runs in the page, after the display has laid out its boards.
function recordLayout() {
  const layout = boardLayout(innerWidth, innerHeight, uiRenderers.length);
  if (layout.mode !== uiRenderers[0].mode) throw new Error('the page was laid out for another size');

  // A 2D context that draws nothing and remembers every call with the text
  // state it was made under.
  const state = {};
  const draws = [];
  let measure;
  const rec = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return (text) => ({ width: measure(text) });
      return (...args) => {
        draws.push({ op: key, args, font: target.font, align: target.textAlign, baseline: target.textBaseline });
      };
    },
  });
  const run = (draw) => { draws.length = 0; draw(); return draws.slice(); };
  const ops = (calls, op, count) => {
    const hits = calls.filter((c) => c.op === op);
    if (hits.length !== count) throw new Error('expected ' + count + ' ' + op + ' calls, saw ' + hits.length);
    return hits;
  };
  const one = (calls, op) => ops(calls, op, 1)[0];
  const px = (font) => parseFloat(font.slice(font.indexOf(' ') + 1));
  const text = (c) => ({ x: c.args[1], y: c.args[2], maxWidth: c.args[3], px: px(c.font), align: c.align, baseline: c.baseline });
  const rounded = (c) => ({ x: c.args[0], y: c.args[1], w: c.args[2], h: c.args[3], r: c.args[4] });
  const piece = (c) => ({ x: c.args[0], y: c.args[1], size: c.args[2] });

  const boards = uiRenderers.map((ui, i) => {
    const br = boardRenderers[i];
    const uiCtx = ui.ctx, brCtx = br.ctx;
    ui.ctx = br.ctx = rec;
    // A mini piece is anchored by its centre and tile size; its cells belong to the scene.
    ui.drawMiniPiece = (x, y, type, size) => draws.push({ op: 'piece', args: [x, y, size] });

    const fit = [[1, 1], [100000, 100000], [100000, 1]].map(([nameW, statsW], k) => {
      const playerName = 'fit' + k; // the header caches its metrics per name
      measure = (value) => (value === playerName ? nameW : statsW);
      // A knocked-out board draws its header and no trays.
      const [name, stats] = ops(run(() => ui.renderBase({ playerName, alive: false })), 'fillText', 2).map(text);
      return { nameW, statsW, name, stats };
    });

    const plate = one(run(() => br.renderBase({})), 'drawImage').args;
    const hold = run(() => ui.drawTray({ holdPiece: 'I3' }, true));
    const empty = run(() => ui.drawTray({}, true));
    const next = run(() => ui.drawTray({ nextPieces: ['I3', 'I3', 'I3'] }, false));
    const ko = run(() => ui.drawKOOverlay());
    const disconnected = run(() => ui.drawDisconnectedOverlay(null));
    const qr = run(() => ui.drawDisconnectedOverlay({}));
    const code = one(qr, 'drawImage').args;

    const stack = ui.garbageStack;
    const stackCases = [[2, [3], 0], [0, [1, 2], 0.5], [5, [5, 5, 5], 0], [0, [5, 5, 5, 5], 0]].map(([ready, batches, rise]) => {
      // No sender, already counting down: the rows sit in their slots.
      stack.draw(rec, ready, batches.map((lines) => ({ lines, senderId: null, msLeft: 1500 })), rise);
      return { ready, batches, rise, pitch: stack.drawnPitch, ys: stack.centers.slice() };
    });

    const centre = (col, row) => { const p = br._hexCenter(col, row); return { x: p.x, y: p.y }; };
    const lastRow = GameConstants.VISIBLE_ROWS - 1;
    const popups = [0, lastRow].map((row) => {
      const before = animations.active.length;
      animations.addHexCellClear(br, [[0, row]], 2);
      const popup = animations.active.slice(before).find((a) => a.type === 'textPopup');
      animations.active.length = before;
      return { row, x: popup.x, y: popup.y, px: px(popup.fontStr) };
    });

    delete ui.drawMiniPiece;
    ui.ctx = uiCtx;
    br.ctx = brCtx;

    return {
      well: { x: br.x, y: br.y, w: br.boardWidth, h: br.boardHeight },
      plate: { x: plate[5], y: plate[6], w: plate[7], h: plate[8] },
      cells: { first: centre(0, 0), odd: centre(1, 0), last: centre(GameConstants.COLS - 1, lastRow) },
      header: {
        w: ui.headerWidth,
        name: fit[0].name,
        stats: fit[0].stats,
        fit: fit.map((f) => ({ nameW: f.nameW, statsW: f.statsW, namePx: f.name.px, statsPx: f.stats.px })),
      },
      hold: {
        tray: rounded(one(hold, 'roundRect')),
        label: text(one(hold, 'fillText')),
        piece: piece(one(hold, 'piece')),
        empty: text(ops(empty, 'fillText', 2)[1]),
      },
      next: {
        tray: rounded(one(next, 'roundRect')),
        label: text(one(next, 'fillText')),
        pieces: ops(next, 'piece', 3).map(piece),
      },
      stack: { x: stack.x, bottom: stack.bottom, height: stack.height, pitch: stack.pitch, cases: stackCases },
      ko: text(one(ko, 'fillText')),
      disconnected: text(one(disconnected, 'fillText')),
      qr: {
        card: rounded(ops(qr, 'roundRect', 2)[0]),
        code: { x: code[1], y: code[2], w: code[3], h: code[4] },
        label: text(one(qr, 'fillText')),
      },
      popups,
    };
  });

  const canvasCtx = ctx;
  ctx = rec;
  const timer = text(one(run(() => drawTimer(0)), 'fillText'));
  ctx = canvasCtx;

  const br = boardRenderers[0];
  return {
    mode: layout.mode, cols: layout.cols, rows: layout.rows, d: layout.diameter,
    band: layout.band, usable: layout.usable, above: layout.above, below: layout.below,
    boardOffset: layout.boardOffset,
    geo: {
      cellSize: br.cellSize, hexSize: br.hexSize, hexH: br.hexH, colW: br.colW,
      pad: br.pad, tileR: br._sCell, tileH: br._stampHeight,
    },
    boards,
    timer,
  };
}

// The page lays out the inset-reduced logical size. Its positions then move
// by the inset, in layout units; sizes stay.
function offset(value, dx, dy) {
  if (Array.isArray(value)) return value.map((v) => offset(v, dx, dy));
  if (value === null || typeof value !== 'object') return value;
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    if (key === 'x') out[key] = v + dx;
    else if (key === 'y' || key === 'bottom') out[key] = v + dy;
    else if (key === 'ys') out[key] = v.map((y) => y + dy);
    else out[key] = offset(v, dx, dy);
  }
  return out;
}

function sortedKeys(key, value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]));
}

async function record() {
  const { server } = createRequire(import.meta.url)(join(root, 'server', 'index.js'));
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  const lines = [];
  try {
    for (const s of SURFACES) {
      const viewport = {
        width: (s.w - s.safe.l - s.safe.r) / s.scale,
        height: (s.h - s.safe.t - s.safe.b) / s.scale,
      };
      const context = await browser.newContext({ viewport, deviceScaleFactor: s.scale, reducedMotion: 'no-preference' });
      const page = await context.newPage();
      // Printed as they happen: a page that never lays out ends in a bare timeout.
      let pageErrors = 0;
      page.on('pageerror', (e) => { pageErrors++; console.error('page error: ' + e.message); });
      for (let n = 1; n <= 8; n++) {
        await page.goto(base + '/?test=1&lang=en&scenario=playing&players=' + n);
        await page.waitForFunction((count) => uiRenderers.length === count, n);
        const layout = await page.evaluate(recordLayout);
        if (pageErrors) throw new Error('the page raised errors, nothing recorded');
        lines.push(JSON.stringify({ ...s, n, ...offset(layout, s.safe.l / s.scale, s.safe.t / s.scale) }, sortedKeys));
      }
      await context.close();
    }
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
  return lines.join('\n') + '\n';
}

const recorded = await record();
if (!check) {
  writeFileSync(fixture, recorded);
  console.log('wrote ' + fixture);
} else {
  const committed = existsSync(fixture) ? readFileSync(fixture, 'utf8') : '';
  if (committed !== recorded) {
    const was = committed.split('\n');
    const line = recorded.split('\n').findIndex((l, i) => l !== was[i]) + 1;
    console.error(fixture + ' differs from a fresh recording, first at line ' + line);
    process.exit(1);
  }
  console.log('layout corpus matches (' + SURFACES.length * 8 + ' lines)');
}
