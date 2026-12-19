// Records tests/fixtures/scene-corpus.jsonl: what the real web display draws on
// its game screen, as the oracle of the native scene. scripts/gen-effects-corpus.mjs
// records tests/fixtures/effects-corpus.jsonl with the same page code.
//
// Usage:
//   node scripts/gen-scene-corpus.mjs            rewrite the fixture
//   node scripts/gen-scene-corpus.mjs --check    re-record, require the same bytes
//   --root <dir>                                 record the page of another checkout
//
// One line per scenario: {name, surface, reducedMotion, seed, frames}, keys
// sorted. `seed` starts Math.random, which places the confetti. A frame is one
// complete input of the scene and what the web drew for it. Frames build on each
// other (a rise starts where the ready rows of two frames differ), so a line is
// replayed from its first frame:
//   fxMs        the one clock of every effect
//   state       the engine (scripts/lib/engine-state.mjs), null before the match
//   versions    gridVersion per seat, which the state leaves out
//   events      since the previous frame
//   seats       in board order: id, name, color (slot), level, alive, disconnected, claimUrl
//   screen, winnerId. `lobby`: no match, and what falls behind it ran every 50 ms between
//               two frames
//   boards      per seat the settled draws of its board, null when they are the last frame's
//   draws       what is painted over the boards, every frame in full
// A list of draws is in paint order, in layout units (CSS px), with positions of centres:
//     {sprite, color, size, at: [[x, y], ...]}   size: the tile height its painter was asked for
//        normal | pillow | neon    a tile of that tier (neon: named by its tile colour)
//        ghost, socket, neonSocket, preview, nearClear, chevrons, hex (sharp), ring (with lw)
//        optional: alpha, sx, sy, rot, clip: [top, bottom]
//     {rect: [x, y, w, h, radius], color}        optional: alpha, stroke (its width)
//     {outline: [[x, y], ...], color, alpha}     the dim over a board
//     {line: [x0, x1, y, h], color, alpha}       the level of a counting garbage tile
//     {text, x, y, px, width, weight, align, color}   y: the alphabetic baseline
//        optional: maxWidth, spacing (em), outline (px), alpha, scale
//     {qr: [x, y, w, h]}
//
// Nothing here restates the picture: the page's own renderFrame() paints into
// canvases that remember instead of rasterise. What the recorder does to them:
//   - the cached bitmaps (well, grid, board tile) are unfolded where they are
//     blitted, at their nominal size and before any rounding to device pixels;
//   - what a later opaque paint of the same box covers is left out (a moving
//     tray and a rising stack are painted over their settled selves), as is the
//     part of a garbage tile under its gray fill;
//   - a translucent fill on an opaque one of the same box becomes one colour;
//   - the second highlight fill of TRIPLE! is dropped (the port does not have it);
//   - glyph widths come from stubWidth(), not from the font rasteriser, so the
//     file does not depend on the machine.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { canonicalStringify, dumpState } from './lib/engine-state.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');

// Device pixels, and device pixels per layout unit: the arguments of the native
// surface call.
const surface = (w, h, scale = 1, [l, t, r, b] = [0, 0, 0, 0]) => ({ w, h, scale, safe: { l, t, r, b } });
const HD = surface(1920, 1080);

// ---------------------------------------------------------------------------
// In the page: canvases that remember
// ---------------------------------------------------------------------------

function installRecorder() {
  const SQRT3 = Math.sqrt(3);
  const near = (a, b) => Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));
  const demand = (ok, what) => { if (!ok) throw new Error('recorder: ' + what); };
  const unit = GameConstants.computeHexGeometry(GameConstants.COLS, GameConstants.VISIBLE_ROWS, 1);
  // The lattice hexagon against the drawn tile, which leaves the gap between blocks.
  const LATTICE = unit.hexSize / (unit.hexSize - THEME.size.blockGap * 2 / SQRT3);

  // Where the alphabetic baseline lies under the canvas's other two, in em.
  const metrics = document.createElement('canvas').getContext('2d');
  const BASELINE = { alphabetic: 0 };
  for (const name of ['middle', 'top']) {
    metrics.font = '800 1000px Outfit';
    metrics.textBaseline = name;
    BASELINE[name] = -metrics.measureText('A').alphabeticBaseline / 1000;
  }

  // Natural width in px. native/test/scene_check.cc answers text requests with the same.
  function stubWidth(text, px, spacing) {
    let em = 0;
    for (const ch of text) em += (ch >= 'A' && ch <= 'Z' ? .7 : .4) + spacing;
    return em * px;
  }

  function paint(style) {
    let m = /^#([0-9a-f]{6})$/i.exec(style);
    if (m) return { color: '#' + m[1].toUpperCase(), alpha: 1 };
    m = /^rgba\((\d+), ?(\d+), ?(\d+), ?([\d.]+)\)$/.exec(style);
    demand(m, 'unknown paint ' + style);
    return { color: '#' + m.slice(1, 4).map((v) => (+v).toString(16).padStart(2, '0')).join('').toUpperCase(), alpha: +m[4] };
  }
  const hexOf = (style) => paint(style).color;

  class Context {
    constructor(canvas) {
      this.canvas = canvas;
      this.m = [1, 0, 0, 1, 0, 0];
      this.clips = [];
      this.stack = [];
      this.path = [];
      Object.assign(this, { globalAlpha: 1, fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1,
        font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', letterSpacing: '0px' });
    }
    save() {
      const { canvas, stack, path, ...state } = this;
      stack.push({ ...state, m: this.m.slice(), clips: this.clips.slice() });
    }
    restore() { Object.assign(this, this.stack.pop()); }
    setTransform(...m) { this.m = m; }
    transform(a, b, c, d, e, f) {
      const [A, B, C, D, E, F] = this.m;
      this.m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
    }
    translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
    scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
    rotate(r) { this.transform(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0); }
    point(x, y) { const [a, b, c, d, e, f] = this.m; return { x: a * x + c * y + e, y: b * x + d * y + f }; }
    get k() { return Math.hypot(this.m[0], this.m[1]); }
    // The part of k that is the pixel ratio: cached bitmaps have it, the display is recorded without.
    get pixels() { return this.canvas === main || this.canvas === layer ? 1 : devicePixelRatio; }
    get rot() { return Math.atan2(this.m[1], this.m[0]); }

    // ---- paths: the page's own helpers announce their shape, the rest is points
    beginPath() { this.path = []; this.filled = false; }
    shape(shape) { this.path.push(shape); }
    moveTo(x, y) { this.path.push({ points: [[x, y]] }); }
    lineTo(x, y) { this.path[this.path.length - 1].points.push([x, y]); }
    closePath() { this.path[this.path.length - 1].closed = true; }
    roundRect(x, y, w, h, r) { this.path.push({ rect: [x, y, w, h, r] }); }
    rect(x, y, w, h) { this.path.push({ rect: [x, y, w, h, 0] }); }

    clip() {
      const [shape] = this.path;
      if (shape.hex) this.clips.push({ hex: shape.hex });
      if (shape.rect) {
        const [x, y, w, h] = shape.rect, p = this.point(x, y);
        this.clips.push({ top: p.y, bottom: p.y + h * this.k, right: p.x + w * this.k, left: p.x });
      }
    }

    emit(item) {
      if (this.globalAlpha !== 1) item.alpha = (item.alpha ?? 1) * this.globalAlpha;
      if (item.sprite) {
        for (const c of this.clips) {
          if (c.hex) continue;
          const half = item.size * (item.sy ?? 1) / 2;
          if (item.y + half <= c.top || item.y - half >= c.bottom) return;
          if (item.y - half < c.top || item.y + half > c.bottom) item.clip = [Math.max(c.top, item.y - half), Math.min(c.bottom, item.y + half)];
        }
      }
      this.canvas.items.push(item);
    }
    hex(sprite, x, y, size, style, more) {
      this.emit({ sprite, ...paint(style), size: size * this.k, ...this.point(x, y), ...more });
    }

    fill() {
      for (const s of this.path) {
        if (s.hex) {
          const [x, y, r, corner] = s.hex;
          demand(!corner || near(corner, r * .31), 'a rounded fill that is no socket');
          this.hex(corner ? 'socket' : 'hex', x, y, SQRT3 * r, this.fillStyle);
        } else if (s.rect) {
          const [x, y, w, h, r] = s.rect, p = this.point(x, y), k = this.k;
          this.emit({ rect: [p.x, p.y, w * k, h * k, r * k], ...paint(this.fillStyle) });
        } else if (s.outline) {
          this.emit({ outline: s.outline.map(([x, y]) => { const p = this.point(x, y); return [p.x, p.y]; }), ...paint(this.fillStyle) });
        } else {
          demand(s.closed && s.points.length === 6 && near(paint(this.fillStyle).alpha, .2), 'an unknown fill');
          const { x, y, r } = centre(s.points);
          this.hex('preview', x, y, SQRT3 * r / LATTICE, hexOf(this.fillStyle));
          this.filled = true;
        }
      }
    }
    stroke() {
      const lw = this.lineWidth;
      for (const s of this.path) {
        if (s.hex) {
          const [x, y, r, corner] = s.hex;
          if (this.strokeStyle === THEME.color.bg.neonGrid) {
            const size = SQRT3 * r / LATTICE;
            demand(near(lw, Math.max(1, size * .08)) && near(corner, r / LATTICE * .13), 'another neon socket');
            this.hex('neonSocket', x, y, size, this.strokeStyle);
          } else {
            demand(corner, 'a sharp ring');
            this.hex('ring', x, y, SQRT3 * r, this.strokeStyle, { lw: lw * this.k });
          }
        } else if (s.rect) {
          const [x, y, w, h, r] = s.rect, p = this.point(x, y), k = this.k;
          this.emit({ rect: [p.x, p.y, w * k, h * k, r * k], ...paint(this.strokeStyle), stroke: lw * k });
        } else if (s.closed) {
          const { x, y, r } = centre(s.points), size = SQRT3 * r;
          if (this.filled) {
            demand(near(paint(this.strokeStyle).alpha, .4) && near(lw, size / LATTICE * .03), 'another clear preview');
          } else {
            demand(near(lw, size * .045), 'another near-clear outline');
            this.hex('nearClear', x, y, size, this.strokeStyle);
          }
        }
      }
      if (this.path.length && this.path.every((s) => s.points && !s.closed)) this.strokeChevrons();
    }
    strokeChevrons() {
      const [first, second] = this.path.map((s) => s.points);
      const size = (first[2][0] - first[0][0]) / .54, x = first[1][0], y = (first[0][1] + first[1][1]) / 2 + .17 * size;
      demand(near(second[0][1] - first[0][1], .28 * size), 'another pair of chevrons');
      if (this.strokeStyle === '#ff4248') { demand(near(this.lineWidth, size * .12), 'another chevron'); return; }
      demand(this.strokeStyle === '#10182c' && near(this.lineWidth, size * .21), 'another chevron outline');
      this.hex('chevrons', x, y, size, '#FFFFFF');
    }

    fillRect(x, y, w, h) {
      const p = this.point(x, y), k = this.k, { color, alpha } = paint(this.fillStyle);
      if (p.x <= 0 && p.y <= 0 && p.x + w * k >= this.canvas.width - 1e-6 && p.y + h * k >= this.canvas.height - 1e-6) this.canvas.items.length = 0;
      if (color === THEME.color.bg.primary.toUpperCase()) return;   // the clear colour of the page
      const round = this.clips.find((c) => c.hex), strip = this.clips.find((c) => !c.hex);
      demand(round && strip, 'a bare rect');
      const [cx, cy, r, corner] = round.hex, c = this.point(cx, cy);
      const top = Math.max(p.y, strip.top, c.y - r * k * SQRT3 / 2), bottom = Math.min(p.y + h * k, strip.bottom, c.y + r * k * SQRT3 / 2);
      if (bottom <= top) return;
      const half = halfWidth((top + bottom) / 2 - c.y, r * k, corner * k);
      this.emit({ line: [c.x - half, c.x + half, top, bottom - top], color, alpha });
    }
    clearRect() { this.canvas.items.length = 0; }

    drawImage(img, ...a) {
      let [sx, sy, sw, sh, dx, dy, dw, dh] = a.length === 8 ? a : [0, 0, img.width, img.height, ...a];
      if (img.tag) {
        const { pixels, k } = this;
        this.emit({ ...img.tag, size: img.tag.size * pixels, ...this.point(dx + dw / 2, dy + dh / 2), rot: this.rot,
          sx: k / pixels * dw / img.cssW, sy: k / pixels * dh / img.cssH });
        return;
      }
      const p = this.point(dx, dy);
      if (img.qr) { this.emit({ qr: [p.x, p.y, dw * this.k, dh * this.k] }); return; }
      // The well's bitmap is a fraction of a pixel larger than the box it is blitted to.
      const scale = this.k * (img.cssW ? 1 / devicePixelRatio : dw / sw);
      demand(img.cssW || near(dw / sw, dh / sh), 'a stretched cache');
      const board = boardRenderers.findIndex((br) => br._tile?.canvas === img);
      for (const item of img.items) {
        const copy = { ...item };
        const X = (x) => p.x + (x - sx) * scale, Y = (y) => p.y + (y - sy) * scale;
        if ('x' in copy) { copy.x = X(copy.x); copy.y = Y(copy.y); }
        for (const key of ['size', 'px', 'width', 'maxWidth', 'stroke', 'lw', 'outlinePx']) if (key in copy) copy[key] *= scale;
        if (copy.rect) copy.rect = [X(copy.rect[0]), Y(copy.rect[1]), ...copy.rect.slice(2).map((v) => v * scale)];
        if (copy.qr) copy.qr = [X(copy.qr[0]), Y(copy.qr[1]), copy.qr[2] * scale, copy.qr[3] * scale];
        if (copy.clip) copy.clip = copy.clip.map(Y);
        if (copy.outline) copy.outline = copy.outline.map(([x, y]) => [X(x), Y(y)]);
        if (board >= 0) copy.board = board;
        this.emit(copy);
      }
    }

    measureText(text) { return { width: stubWidth(text, parseFloat(/ ([\d.]+)px/.exec(this.font)[1]), 0) }; }
    strokeText() { this.outlined = this.lineWidth; }
    fillText(text, x, y, maxWidth) {
      if (this.fillStyle === 'rgba(247, 241, 232, 0.3)') return;   // TRIPLE!'s highlight
      const [, weight, size] = /^(\d+) ([\d.]+)px/.exec(this.font), px = +size, spacing = parseFloat(this.letterSpacing);
      const item = { text, ...this.point(x, y + px * BASELINE[this.textBaseline]), px, weight: +weight, align: this.textAlign,
        width: stubWidth(text, px, spacing), ...paint(this.fillStyle) };
      if (maxWidth) item.maxWidth = maxWidth;
      if (spacing) item.spacing = spacing;
      if (this.outlined) item.outlinePx = this.outlined / 2;
      this.outlined = 0;
      for (const key of ['px', 'width', 'maxWidth']) if (item[key]) item[key] *= this.pixels;
      if (!near(this.k, this.pixels)) item.scale = this.k / this.pixels;
      this.emit(item);
    }
  }

  class Canvas {
    constructor(width, height) { Object.assign(this, { width, height, items: [] }); this.ctx = new Context(this); }
    getContext() { return this.ctx; }
  }

  function centre(points) {
    const x = points.reduce((s, p) => s + p[0], 0) / 6, y = points.reduce((s, p) => s + p[1], 0) / 6;
    return { x, y, r: Math.hypot(points[0][0] - x, points[0][1] - y) };
  }
  // Half the width of a rounded flat-top hexagon, dy from its middle.
  function halfWidth(dy, r, corner) {
    return Math.abs(dy) <= corner / 2 ? r - corner * 2 / SQRT3 + Math.sqrt(corner * corner - dy * dy) : r - Math.abs(dy) / SQRT3;
  }

  // ---- what stays visible
  function visible(items) {
    const opaque = (i) => i.rect && !i.stroke && (i.alpha ?? 1) === 1;
    const same = (a, b) => a.every((v, k) => near(v, b[k]));
    const out = [];
    for (const item of items) {
      if (item.alpha < 5e-5) continue;   // the last frame of a fade
      const box = item.rect;
      const under = box && !item.stroke ? out.findIndex((o) => opaque(o) && same(o.rect, box)) : -1;
      if (under >= 0 && opaque(item)) {
        for (let i = out.length - 1; i >= under; i--) {
          const { x, y } = out[i].rect ? { x: out[i].rect[0], y: out[i].rect[1] } : out[i];
          const inside = (v, from, size) => v >= from - 1e-3 && v <= from + size + 1e-3;
          if (inside(x, box[0], box[2]) && inside(y, box[1], box[3])) out.splice(i, 1);
        }
      } else if (under >= 0) {
        const mix = [1, 3, 5].map((at) => {
          const [a, b] = [out[under], item].map((i) => parseInt(i.color.slice(at, at + 2), 16));
          return Math.round(a + (b - a) * item.alpha).toString(16).padStart(2, '0');
        });
        out[under].color = '#' + mix.join('').toUpperCase();
        continue;
      }
      // The gray of a counting garbage tile rises over the sender's colour.
      const last = out[out.length - 1];
      if (item.sprite && item.clip && last?.sprite && !last.clip && near(last.x, item.x) && near(last.y, item.y)) {
        last.clip = [last.y - last.size / 2, item.clip[0]];
      }
      out.push(item);
    }
    return out;
  }

  // ---- canonical form: rounded, defaults left out, equal neighbours grouped
  const DIGITS = { alpha: 1e4, rot: 1e5, sx: 1e5, sy: 1e5, scale: 1e5 };
  function rounded(value, key) {
    if (Array.isArray(value)) return value.map((v) => rounded(v, key));
    const unit = DIGITS[key] ?? 1e3;
    return typeof value === 'number' ? Math.round(value * unit) / unit + 0 : value;
  }
  function canonical(items, dx, dy) {
    const out = [];
    let group = '';
    for (const { board, ...raw } of items) {
      const item = {};
      for (const [key, value] of Object.entries(raw)) item[key === 'outlinePx' ? 'outline' : key] = rounded(value, key);
      for (const [key, value] of [['alpha', 1], ['sx', 1], ['sy', 1], ['rot', 0]]) if (item[key] === value) delete item[key];
      const move = ([x, y, ...rest]) => [rounded(x + dx), rounded(y + dy), ...rest];
      if ('x' in raw) { item.x = rounded(raw.x + dx); item.y = rounded(raw.y + dy); }
      if (raw.clip) item.clip = raw.clip.map((y) => rounded(y + dy));
      if (raw.line) item.line = [raw.line[0] + dx, raw.line[1] + dx, raw.line[2] + dy, raw.line[3]].map((v) => rounded(v));
      if (raw.rect) item.rect = move(raw.rect.map((v) => v)).map((v) => rounded(v));
      if (raw.qr) item.qr = move(raw.qr).map((v) => rounded(v));
      if (raw.outline && Array.isArray(raw.outline)) item.outline = raw.outline.map(move);
      if (item.sprite) {
        const { x, y, ...look } = item, key = JSON.stringify(look);
        if (key === group) { out[out.length - 1].at.push([x, y]); continue; }
        group = key;
        out.push({ ...look, at: [[x, y]] });
      } else { group = ''; out.push(item); }
    }
    return out;
  }

  // ---- in place of the page's own
  // A tile bitmap is named, not unfolded, so its painters draw nowhere.
  const nowhere = new Proxy({}, { get: (target, key) => target[key] ?? (() => nowhere), set: () => true });
  class Stamp {
    constructor(width, height) { Object.assign(this, { width, height }); }
    getContext() { return nowhere; }
  }
  const asStamp = (painter) => (...args) => {
    window.OffscreenCanvas = Stamp;
    try { return painter(...args); } finally { window.OffscreenCanvas = Canvas; }
  };
  const named = (painter) => (tier, color, size, dpr) => {
    const { width, height, cssW, cssH } = asStamp(painter)(tier, color, size, dpr);
    return { width, height, cssW, cssH, tag: { sprite: tier === STYLE_TIERS.NEON_FLAT ? 'neon' : tier, color: hexOf(color), size } };
  };
  window.getHexStamp = named(getHexStamp);
  window.createHexStamp = named(createHexStamp);   // the lobby's pieces have their own
  const flatOf = asStamp(getFlatHexStamp);
  window.getFlatHexStamp = (color, r) => {
    const { width, height, cssW, cssH, radius } = flatOf(color, r);
    return { width, height, cssW, cssH, radius, tag: { sprite: 'hex', color: hexOf(color), size: SQRT3 * radius } };
  };
  window.hexPath = (c, x, y, r) => { c.beginPath(); c.shape({ hex: [x, y, r, 0] }); };
  window.hexPathRounded = (c, x, y, r, corner) => { c.beginPath(); c.shape({ hex: [x, y, r, corner] }); };
  window._addRoundRectSubPath = (c, x, y, w, h, r) => c.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  window.traceHexOutline = (c, ...board) => { c.beginPath(); c.shape({ outline: GameConstants.computeHexOutlineVerts(...board) }); };
  // Without its rounding to device pixels.
  BoardRenderer.prototype._blitPiece = function (stamp, x, y) {
    this.ctx.drawImage(stamp, x - stamp.cssW / 2, y - stamp.cssH / 2, stamp.cssW, stamp.cssH);
  };

  let now = 0, frames = [];
  stopRenderLoop();
  window.requestAnimationFrame = (f) => { frames.push(f); return 1; };
  performance.now = () => now;
  window.OffscreenCanvas = Canvas;
  const main = new Canvas(innerWidth, innerHeight);
  const layer = new Canvas(innerWidth, innerHeight);
  const createElement = document.createElement.bind(document);
  document.createElement = (tag) => {
    const el = createElement(tag);
    if (tag === 'canvas') el.getContext = () => layer.ctx;
    return el;
  };

  // The galleries build their boards with the real engine. Take the game, not the snapshot.
  const { PartyCore, GalleryFixtures } = GameEngine;
  const snapshot = PartyCore.prototype.snapshot;
  let built;
  PartyCore.prototype.snapshot = function () { built = this.game; return snapshot.call(this); };

  const harness = window.__TEST__;
  window.__TEST__ = undefined;   // it turns the retained board tiles off

  // ---------------------------------------------------------------------------
  // A scenario at work
  // ---------------------------------------------------------------------------

  class Run {
    constructor({ seed = 7, players, levels, variant, garbage, ko, longNames }) {
      this.out = [];
      this.settled = [];
      this.events = [];
      this.screen = 'game';
      this.winner = -1;
      const spec = variant ? GalleryFixtures.gameVariant(variant) : { players, levels, garbage, ko };
      const { elapsed } = GalleryFixtures.gameSnapshot(spec);
      const game = this.game = built;
      game.elapsed = elapsed;
      // The fixtures count from 0. On the relay that is the display, and the engine
      // sends no garbage to it.
      for (let id = game.playerIds.length; id > 0; id--) game.rekeyPlayer(id - 1, id);
      game.callbacks = { onEvent: (e) => this.events.push(e), onGameEnd() {} };
      this.boards = Array.from(game.boards.values());
      const names = longNames ? GalleryFixtures.LONG_NAMES : GalleryFixtures.NAMES;
      currentScreen = SCREEN.GAME;   // before the roster: a page still on results would fade them out
      roomCore.reset();
      playerOrder = [];
      // Colour slots in another order than the boards.
      window.__TEST__ = harness;
      harness.addPlayers(this.boards.map((b, i) => ({ id: i + 1, name: names[i], slot: (i * 3 + 1) % 8, level: b.getLevel() })));
      window.__TEST__ = undefined;
      disconnectedQRs.clear();
      resultsScreen.classList.add('hidden');
      resultsScreen.offsetWidth;   // ends the fade of the scenario before
      displayGame = game;
      gameState = game.getSnapshot();
      ctx = main.ctx;
      animations = null;
      calculateLayout();
      now = 1000;
      frames = [];
      layer.items.length = 0;
      Math.random = GameRandomizer.mulberry32(seed);
    }

    // Draws and records one frame, `ms` after the last one.
    frame(ms = 16) {
      now += ms;
      for (const e of this.events) renderEngineEvent(e);   // as stepEngine(): in the frame that has them
      if (this.screen === 'game') gameState = this.before ? null : this.game.getSnapshot();
      main.items.length = 0;
      invalidateRenderSig();
      renderFrame(now);
      if (this.screen === 'results') {
        this.fade.currentTime = now - this.endedAt;
        const { opacity, backgroundColor } = getComputedStyle(resultsScreen);
        demand(backgroundColor === 'rgb(20, 28, 51)', 'results on another background');
        if (+opacity === 1) main.items.length = 0;
        else if (+opacity > 0) main.items.push({ rect: [0, 0, innerWidth, innerHeight, 0], color: '#141C33', alpha: +opacity });
        const due = frames;
        frames = [];
        for (const f of due) f(now);
        if (!document.querySelector('.winner-burst')) layer.items.length = 0;
        main.items.push(...layer.items);
      }
      const items = visible(main.items);
      const { l, t } = window.recordedSurface.safe, { scale } = window.recordedSurface;
      this.out.push({
        fxMs: now, screen: this.screen, winnerId: this.winner,
        state: this.before ? null : dumpState(this.game),
        versions: this.boards.map((b) => b.gridVersion),
        events: JSON.parse(JSON.stringify(this.events)),
        seats: playerOrder.map((id) => {
          const p = players.get(id), b = this.game.boards.get(id);
          return { id, name: p.playerName, color: p.playerIndex, level: b.getLevel(), alive: b.alive,
            disconnected: disconnectedQRs.has(id), claimUrl: disconnectedQRs.get(id) ? 'https://hexstacker.com/ABCD?claim=' + id : '' };
        }),
        boards: this.boards.map((_, i) => {
          const board = canonical(items.filter((item) => item.board === i), l / scale, t / scale), text = JSON.stringify(board);
          if (text === this.settled[i]) return null;
          this.settled[i] = text;
          return board;
        }),
        draws: canonical(items.filter((item) => item.board === undefined), l / scale, t / scale),
      });
      this.events = [];
      return this;
    }
    // Lets the match run for `ms`, then a frame.
    step(ms) { this.game.update(ms); return this.frame(ms); }
    steps(...list) { for (const ms of list) this.step(ms); return this; }
    still(...list) { for (const ms of list) this.frame(ms); return this; }
    input(i, action) { this.game.processInput(i + 1, action); return this; }

    // ---- staging
    grid(i, paintCell) {
      const b = this.boards[i];
      b.grid = b.grid.map((row, r) => row.map((_, c) => paintCell(c, r - GameConstants.BUFFER_ROWS) || 0));
      b.gridVersion++;
      return this;
    }
    piece(i, type, rot, col, row = 6) {
      const p = new PieceModule.Piece(type);
      for (let k = 0; k < rot; k++) p.rotateCW();
      p.anchorCol = col;
      p.anchorRow = row;
      p._resetAnchorY();
      Object.assign(this.boards[i], { currentPiece: p, lockTimer: null, gravityCounter: 0 });
      return this;
    }
    // Full rows at the floor but for the slot a piece is falling towards, with
    // loose tiles on top beside it. A hard drop clears 1, 2 or 3 lines. The piece
    // of a double sits in its slot, there is no way down to it.
    nearClear(i, lines, loose = 4) {
      const [type, rot, col] = [['V3', 0, 3], ['I3', 0, 4], ['I3', 1, 4]][lines - 1];
      this.grid(i, () => 0).piece(i, type, rot, col);
      const { blocks } = this.game.getSnapshot().players[i].ghost;
      const rows = new Set(blocks.map(([, r]) => r)), slot = new Set(blocks.map(String));
      const top = Math.min(...rows), piece = this.boards[i].currentPiece;
      while (lines === 2 && this.boards[i]._hexDrop(piece));
      return this.grid(i, (c, r) => rows.has(r) ? !slot.has(c + ',' + r) && 1 + (c * 2 + r) % 6
        : r < top && r >= top - loose && (c < 2 || c > 6) && 1 + (c + r) % 6);
    }
    queue(i, ready, ...batches) {
      const b = this.boards[i], manager = this.game.garbageManager, queue = manager.queues.get(i + 1);
      b.pendingGarbage = ready.map((lines, k) => ({ lines, gapColumn: (k * 4 + 2) % 9 }));
      queue.length = 0;
      for (const [sender, lines, msLeft] of batches) queue.push({ senderId: sender + 1, lines, msLeft, gapColumn: 5 });
      manager._pendingTotals.set(i + 1, batches.reduce((sum, [, lines]) => sum + lines, 0));
      return this;
    }
    msLeft(i, ...left) {
      this.game.garbageManager.queues.get(i + 1).forEach((batch, k) => { batch.msLeft = left[k]; });
      return this;
    }
    // The falling pieces, each frame so many 50 ms after the last one. Of a piece only
    // the tile it turns about, since the port has the engine's rotations and the page
    // its own. Pieces outside the screen count too, where the page saves itself the drawing.
    lobby(...steps) {
      const canvas = Object.assign(new Canvas(innerWidth, innerHeight), { style: {}, isConnected: true });
      const opacity = +getComputedStyle(document.getElementById('bg-canvas')).opacity;
      const background = new WelcomeBackground(canvas, 15, null, true);
      background.resize(innerWidth, innerHeight);
      background._loop(now);
      for (const n of steps) {
        for (let i = 0; i < n; i++) background._loop(now += 50);
        main.items.length = 0;
        for (const piece of background.pool) {
          main.ctx.globalAlpha = piece.opacity * opacity;
          background._drawPiece(main.ctx, { ...piece, cells: [[0, 0]] });
        }
        main.ctx.globalAlpha = 1;
        this.out.push({ fxMs: now, screen: 'lobby', winnerId: -1, state: null, versions: [], events: [], seats: [], boards: [],
          draws: canonical(main.items, 0, 0) });
      }
    }
    // Null: the QR code is still on its way.
    disconnect(i, ready) { disconnectedQRs.set(i + 1, ready ? { qr: true } : null); return this; }
    end(winner) {
      if (winner >= 0) celebrateWinner(boardRenderers[winner], gameState.players[winner].grid);
      this.winner = winner;
      this.screen = 'results';
      this.endedAt = now;
      currentScreen = SCREEN.RESULTS;
      resultsScreen.classList.remove('hidden');
      this.fade = resultsScreen.getAnimations().find((a) => a.animationName === 'fadeIn');
      this.fade.pause();
      return this;
    }
  }
  window.SceneRun = Run;
}

// ---------------------------------------------------------------------------
// The scenarios: [name, surface, what to build, what to play, reduced motion]
// Each `play` runs in the page.
// ---------------------------------------------------------------------------

const TIERS = [5, 6, 10, 11, 1, 15, 7, 12];
const some = (players, more) => ({ players, levels: TIERS.slice(0, players), ...more });
const one = (t) => t.frame();

const SCENARIOS = [
  ...['solo', 'lv1', 'lv8', 'lv12', 'tiers', '2p', 'garbage', '3p', '4p', '8p'].map((variant) =>
    ['gallery-' + variant, HD, { variant }, one]),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ['boards-' + n, HD, some(n), one]),
  ['boards-8-720p', surface(1280, 720), some(8), one],
  ['boards-7-wide', surface(2560, 1080), some(7), one],
  ['boards-6-4x3', surface(1600, 1200), some(6), one],
  ['boards-1-4k', surface(3840, 2160), some(1), one],
  ['boards-3-scale-2', surface(3840, 2160, 2), some(3, { garbage: { 1: 3 } }), one],
  ['boards-4-insets', surface(1920, 1080, 1, [96, 54, 96, 54]), some(4, { garbage: { 2: 2 } }), one],
  ['long-names-2', HD, some(2, { longNames: true }), (t) => {
    t.boards[0].lines = 104;
    t.game.elapsed = 6005000;   // 100:05
    t.frame();
  }],
  ['long-names-8', HD, some(8, { longNames: true }), one],
  ['long-names-5', HD, some(5, { longNames: true }), one],

  // Before the match: no game, start levels decide the wells. Then its first frame.
  ...[2, 4, 8].map((n) => ['countdown-' + n, HD, some(n), (t) => {
    t.before = true;
    t.still(16, 16);
    t.before = false;
    t.frame();
  }]),

  // A piece on its way: hold, swap, rotate, three ticks of gravity, a lock.
  ...[['side', 2], ['top', 4], ['compact', 6], ['split', 8]].map(([mode, n]) => ['trays-' + mode, HD, some(n), (t) => {
    for (const b of t.boards) Object.assign(b, { holdPiece: null, holdUsed: false });
    t.frame();
    t.input(0, 'hold').input(1, 'hard_drop').still(0, 60, 119, 1);
    t.input(0, 'hard_drop').still(0, 90);
    t.input(0, 'hold').still(50, 130).step(16);
  }]),

  // Nothing but the turn: the anchor and the grid stay.
  ['rotate', HD, some(2), (t) => t.nearClear(0, 1).frame().input(0, 'rotate_cw').still(0, 16)],

  // What a drop would clear, and the single gaps of a line.
  ['near-clear', HD, some(2), (t) => t.nearClear(0, 2).nearClear(1, 1).still(200, 150, 150, 150, 75)],
  ['near-clear-tall', HD, some(4), (t) => t.nearClear(0, 3).nearClear(3, 3).frame()],
  // The top visible row's odd cells sit a row higher, in the hidden part: the engine
  // clears such a line, the web's preview does not look there.
  ['near-clear-top-row', HD, some(1), (t) => {
    t.grid(0, (c, r) => c !== 4 && r === (c & 1 ? -1 : 0) && 2).frame();
    t.grid(0, (c, r) => c !== 4 && r === (c & 1 ? -1 : 0) && 2 || r === 1 && c === 4 && 3);
    t.piece(0, 'T3', 0, 4, 3).frame();
  }],

  // Line clears, the first one across a tier (49 lines at level 5).
  ...[['normal', 2, 1, 5], ['pillow', 4, 2, 9], ['neon', 1, 3, 12]].map(([tier, n, lines, level]) =>
    ['clear-' + tier, HD, { players: n, levels: [level, 1, 1, 1].slice(0, n) }, (t, lines) => {
      t.boards[0].lines = t.boards[0].getLevel() * 10 - 1;
      t.nearClear(0, lines).frame();
      t.input(0, 'hard_drop').frame(0);
      t.steps(8, 50, 60, 110, 50, 100, 22, 16, 60, 180);
    }, lines]),
  // Near-clear gaps stay lit under a clear, and go out above it.
  ['clear-over-gap', HD, some(1), (t) => {
    t.nearClear(0, 1);
    const b = t.boards[0];
    for (let c = 0; c < 9; c++) { b.grid[17][c] = b.grid[18][c]; b.grid[18][c] = c === 6 ? 0 : 4; b.grid[16][c] = c === 0 ? 0 : 5; }
    for (const c of [2, 3, 4]) b.grid[16][c] = 0;
    b.gridVersion++;
    t.frame().input(0, 'hard_drop').steps(16, 100, 100, 100, 100);
  }],

  // The lock leaves the line below it one gap short. That gap lights up after the clear.
  ['clear-opens-gap', HD, some(1), (t) => {
    t.nearClear(0, 1);
    const b = t.boards[0];
    for (let c = 0; c < 9; c++) { b.grid[17][c] = b.grid[18][c]; b.grid[18][c] = c === 6 || c === 3 ? 0 : 4; b.grid[16][c] = 0; }
    b.gridVersion++;
    t.frame().input(0, 'hard_drop').steps(16, 200, 200);
  }],

  // Garbage: flight, countdown, delivery, rise.
  ...[['side', HD, 2], ['top', HD, 4], ['split', HD, 8], ['top-scale-2', surface(3840, 2160, 2), 3]].map(([mode, s, n]) =>
    ['attack-' + mode, s, { players: n, levels: [1, 8, 11, 5, 1, 1, 1, 1].slice(0, n) }, (t) => {
      const from = t.boards.length - 1;
      t.nearClear(from, 3).frame().input(from, 'hard_drop').still(0, 660);
      for (const i of t.boards.keys()) t.queue(i, []);
      t.queue(0, [], [from, 3, 3580]).queue(1, [1], [from, 1, 2900], [0, 2, 3580]);
      for (const left of [3579, 3500, 3370, 3200, 3050, 3000, 2990, 2200, 900, 60]) t.msLeft(0, left).msLeft(1, Math.max(5, left - 680), left).frame();
      t.queue(0, [3]).queue(1, [1, 1], [0, 2, 20]).frame();
      t.grid(0, (c, r) => r > 11 && c !== 4 && 3).grid(1, (c, r) => r > 11 && c && c !== 4 && 3).frame();
      t.input(0, 'hard_drop').input(1, 'hard_drop').still(0, 50, 60, 60, 35, 10, 16);
    }]),
  ['backlog', HD, some(4), (t) => {
    t.queue(0, [5, 4], [1, 5, 2000], [2, 6, 2500], [3, 4, 3300]).queue(1, [], [0, 8, 3100]).queue(2, [1], [0, 1, 3000]);
    t.still(16, 16);
    t.queue(0, [], [1, 1, 1500]).frame();
  }],
  // Dead boards show no stack, dead senders still throw.
  ['attack-ko', HD, { players: 4, levels: [1, 1, 1, 1], ko: [2] }, (t) =>
    t.queue(2, [2], [0, 2, 3300]).queue(0, [], [2, 2, 3300]).frame()],
  // A defence: the rows it takes away ring out, the rest moves down at once.
  ['defence', HD, some(4), (t) => {
    t.nearClear(0, 2).queue(0, [1], [1, 1, 1200], [2, 3, 2000]).frame();
    t.input(0, 'hard_drop').still(0, 100, 150, 49, 1, 16);
  }],
  // Delivered rows that a defence removes must not look like a rise.
  ['defence-ready', HD, some(2), (t) => t.nearClear(0, 3).queue(0, [3]).frame().input(0, 'hard_drop').steps(16, 100, 300, 16)],

  // The same over older garbage at the floor, which looks like new.
  ['defence-over-garbage', HD, some(2), (t) => {
    t.nearClear(0, 3).queue(0, [3]);
    const floor = t.boards[0].grid.at(-1);
    for (const c of floor.keys()) floor[c] = floor[c] && 9;
    t.frame().input(0, 'hard_drop').steps(16, 100, 300, 16);
  }],
  // Ends in the middle of the rise, with rows still waiting above it.
  ['rise-backlog', HD, some(2), (t) => {
    t.grid(0, (c, r) => r > 12 && c && 3).queue(0, [3], [1, 2, 2000]).frame();
    t.input(0, 'hard_drop').still(0, 50);
  }],

  // A second lock ends the first one's effect.
  ['locks', HD, { players: 3, levels: [1, 8, 12] }, (t) => {
    t.frame();
    for (const i of [0, 1, 2]) t.input(i, 'hard_drop');
    t.still(0, 30, 40);
    t.game._hardDropCooldownMs.clear();
    t.input(0, 'hard_drop').still(10, 60, 14, 1, 100);
  }],

  ['ko', HD, { players: 4, levels: [1, 8, 12, 5], ko: [1, 2] }, one],
  ...[['top', 4], ['split', 8]].map(([mode, n]) => ['disconnected-' + mode, HD, { players: n, levels: TIERS.slice(0, n), ko: [3] }, (t) => {
    t.disconnect(0, false).disconnect(1, true).disconnect(3, true).frame();
    t.disconnect(0, true).frame();
  }]),

  ['results-burst', HD, { players: 4, levels: [1, 8, 1, 12], ko: [0] }, (t) => t.frame().end(1).still(0, 20, 130, 200, 149, 1, 200, 119, 1, 16)],
  ['results-burst-neon', HD, { players: 2, levels: [12, 1] }, (t) => t.frame().end(0).still(0, 300, 300)],
  ['results-solo', HD, some(1, { ko: [0] }), (t) => t.frame().end(-1).still(0, 200, 300, 16)],

  // The match ends while DOUBLE and TRIPLE! still stand.
  ['results-popups', HD, some(2), (t) => {
    t.nearClear(0, 2).nearClear(1, 3).frame().input(0, 'hard_drop').input(1, 'hard_drop').frame(0);
    t.still(150).end(0).still(0, 100, 150, 150, 60, 60);
  }],
  // A board whose player is gone rises too.
  ['rise-disconnected', HD, some(4), (t) => {
    t.grid(1, (c, r) => r > 12 && c && 3).queue(1, [3]).disconnect(1, false).frame();
    t.input(1, 'hard_drop').still(0, 50, 100, 59, 1, 16);
  }],

  // Pieces falling behind the TV lobby, long enough for all of them to start over.
  ['ambient', HD, { players: 1, seed: 3 }, (t) => t.lobby(0, 1, 499, 3500)],
  ['ambient-scale-2', surface(3840, 2160, 2), { players: 1, seed: 3 }, (t) => t.lobby(0, 500)],

  ['reduced-motion', HD, { players: 2, levels: [5, 11] }, (t) => {
    t.nearClear(0, 3).queue(1, [2], [0, 2, 3400]).frame();
    t.grid(1, (c, r) => r > 11 && c !== 4 && 3).frame();
    t.input(0, 'hard_drop').input(1, 'hard_drop').still(0, 40).steps(200, 200, 16);
    t.end(0).still(0, 16);
  }, undefined, true],
];

// ---------------------------------------------------------------------------

async function serve(root) {
  const { server } = createRequire(import.meta.url)(join(root, 'server', 'index.js'));
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  return server;
}

// The corpus as text. Scenarios on one surface share a page.
async function record(root, scenarios) {
  const server = await serve(root);
  const browser = await chromium.launch();
  const lines = new Map();
  try {
    const groups = new Map();
    for (const scenario of scenarios) {
      const [, s, , , , reduced = false] = scenario, key = JSON.stringify([s, reduced]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(scenario);
    }
    await Promise.all(Array.from(groups, async ([key, group]) => {
      const [s, reduced] = JSON.parse(key);
      const context = await browser.newContext({
        viewport: { width: (s.w - s.safe.l - s.safe.r) / s.scale, height: (s.h - s.safe.t - s.safe.b) / s.scale },
        deviceScaleFactor: s.scale, reducedMotion: reduced ? 'reduce' : 'no-preference',
      });
      const page = await context.newPage();
      let pageErrors = 0;
      page.on('pageerror', (e) => { pageErrors++; console.error('page error: ' + e.message); });
      await page.goto('http://127.0.0.1:' + server.address().port + '/?test=1&lang=en&scenario=playing&players=1');
      await page.waitForFunction(() => uiRenderers.length === 1);
      await page.evaluate(() => document.fonts.load('800 20px Outfit'));
      await page.evaluate(`window.dumpState = ${dumpState}; window.recordedSurface = ${JSON.stringify(s)}; (${installRecorder})()`);
      for (const [name, , build, play, argument] of group) {
        const frames = await page.evaluate(`(() => {
          const t = new SceneRun(${JSON.stringify(build)});
          (${play})(t, ${JSON.stringify(argument)});
          return t.out;
        })()`).catch((e) => { throw new Error(name + ': ' + e.message); });
        if (pageErrors) throw new Error('the page raised errors, nothing recorded');
        lines.set(name, canonicalStringify({ name, surface: s, reducedMotion: reduced, seed: build.seed ?? 7, frames }));
      }
      await context.close();
    }));
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
  return scenarios.map(([name]) => lines.get(name)).join('\n') + '\n';
}

// The command line of both recorders.
export async function main(file, scenarios) {
  const args = process.argv.slice(2);
  const fixture = join(repo, 'tests', 'fixtures', file);
  const recorded = await record(args.includes('--root') ? resolve(args[args.indexOf('--root') + 1]) : repo, scenarios);
  if (!args.includes('--check')) {
    writeFileSync(fixture, recorded);
    console.log(`wrote ${fixture} (${scenarios.length} scenarios, ${(recorded.length / 1e6).toFixed(1)} MB)`);
    return;
  }
  const committed = existsSync(fixture) ? readFileSync(fixture, 'utf8') : '';
  if (committed !== recorded) {
    const was = committed.split('\n');
    const line = recorded.split('\n').findIndex((l, i) => l !== was[i]);
    console.error(`${fixture} differs from a fresh recording, first at line ${line + 1} (${scenarios[line]?.[0]})`);
    process.exit(1);
  }
  console.log(`${file} matches (${scenarios.length} scenarios)`);
}
export { HD, surface };

if (process.argv[1] === fileURLToPath(import.meta.url)) await main('scene-corpus.jsonl', SCENARIOS);
