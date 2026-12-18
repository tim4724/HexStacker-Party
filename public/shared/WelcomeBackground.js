'use strict';

// CanvasUtils supplies _SQRT3 and createHexStamp for both apps.

// Falling ghost-piece background animation for the welcome screen.
// Renders translucent hex piece silhouettes on a canvas behind the DOM overlay.
//
// Piece data is derived from PieceModule at runtime so it stays in sync
// automatically when pieces change.

class WelcomeBackground {
  // Populated once from PieceModule via _syncFromEngine()
  static SHAPES = null;
  static PIECE_KEYS = null;
  static SHAPE_COLOR_INDEX = null;
  static _synced = false;

  // Pointer toy (display welcome/lobby, wired in display.js): pieces within
  // NUDGE_REACH × canvas width of the pointer get pushed sideways, up to
  // NUDGE_PUSH px/s² at the pointer, and the push decays at NUDGE_DECAY /s.
  // Clicks add up to MAX_EXTRAS one-shot pieces on top of the pool; a new
  // one ignores the pointer for SPAWN_CALM_MS, or the click that dropped it
  // would shove it straight away.
  static NUDGE_REACH = 0.05;
  static NUDGE_PUSH = 800;
  static NUDGE_DECAY = 2.5;
  static MAX_EXTRAS = 12;
  static SPAWN_CALM_MS = 2000;

  // 8×8 Bayer matrix (values 0–63). Finer than 4×4, less visible structure.
  // Used to dither the baked gradient at the 8-bit quantization step.
  static BAYER8 = [
    [ 0, 32,  8, 40,  2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44,  4, 36, 14, 46,  6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [ 3, 35, 11, 43,  1, 33,  9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47,  7, 39, 13, 45,  5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
  ];

  // Generate all unique rotations of a hex piece via repeated 60° CW rotation.
  static _generateHexRotations(baseCells) {
    var rotations = [baseCells];
    var current = baseCells;
    for (var i = 0; i < 5; i++) {
      var next = [];
      for (var j = 0; j < current.length; j++) {
        // rotateCW in axial: (q, r) → (-r, q + r)
        next.push([-current[j][1], current[j][0] + current[j][1]]);
      }
      current = next;
      var sig = JSON.stringify(current);
      var isDupe = false;
      for (var k = 0; k < rotations.length; k++) {
        if (JSON.stringify(rotations[k]) === sig) { isDupe = true; break; }
      }
      if (!isDupe) rotations.push(current);
    }
    return rotations;
  }

  // Opacity boost derived from perceived luminance of the piece color.
  // Low-luminance colors get a boost so background pieces stay visible on
  // the dark canvas. ITU-R BT.601 luma: 0.299R + 0.587G + 0.114B.
  static _opacityBoost(hex) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
    if (!m) return 0;
    const r = parseInt(m[1], 16);
    const g = parseInt(m[2], 16);
    const b = parseInt(m[3], 16);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < 115) return 0.12;
    if (lum < 135) return 0.06;
    return 0;
  }

  // One-time initialization: read piece data from PieceModule.
  static _syncFromEngine() {
    var src = PieceModule.PIECES;
    var shapes = {};
    for (var key in src) {
      shapes[key] = WelcomeBackground._generateHexRotations(src[key]);
    }
    WelcomeBackground.SHAPES = shapes;
    WelcomeBackground.PIECE_KEYS = Object.keys(shapes);
    WelcomeBackground.SHAPE_COLOR_INDEX = GameConstants.PIECE_TYPE_TO_ID;
  }

  // `gradient` (optional): { cx, cy, tint: [r,g,b], alpha, stopEnd, bg: [r,g,b] }
  //   cx, cy in [0, 1] — ellipse center as fraction of canvas size
  //   stopEnd in (0, 1] — gradient fades to bg at this fraction of the
  //   farthest-corner distance (matches CSS `radial-gradient` defaults)
  //   alpha — peak tint weight at center (0–1)
  // When set, the render loop draws a pre-baked dithered gradient each frame
  // instead of clearing to transparent. Baked once per resize.
  constructor(canvas, poolSize = 15, gradient = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', gradient ? { alpha: false } : undefined);
    this.poolSize = poolSize;
    this.gradient = gradient;
    this.gradientBitmap = null;
    this.pool = [];
    this.w = 0;
    this.h = 0;
    this.rafId = null;
    this._fullRedraw = true;
    this.running = false;
    this.ambient = true;
    this.occluded = false;
    this.lastTime = null;
    this.pointer = null;
    this.extras = 0;

    if (!WelcomeBackground._synced) {
      WelcomeBackground._syncFromEngine();
      WelcomeBackground._synced = true;
    }

    this._initPool();
  }

  // --- Public API ---

  resize(w, h) {
    const dpr = window.devicePixelRatio || 1;
    // Assigning canvas.width/height clears the canvas even when the value
    // is unchanged. Mobile keyboards fire a burst of visualViewport resize
    // events during dismiss, so without this guard the falling pieces
    // flicker as JOIN transitions name → lobby. Also skips the gradient
    // re-bake, which is the same image when dims and dpr are unchanged.
    const dprChanged = this._prevDpr !== dpr;
    if (this._prevW === w && this._prevH === h && !dprChanged) return;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Scale pool positions proportionally to new dimensions
    const oldW = this._prevW || w;
    const oldH = this._prevH || h;
    for (const p of this.pool) {
      p.x = (p.x / oldW) * w;
      p.y = (p.y / oldH) * h;
      if (dprChanged) p.stamp = null;
    }
    this._prevW = w;
    this._prevH = h;
    this._prevDpr = dpr;
    this._fullRedraw = true;
    if (this.gradient) {
      this._gradientStale = true;
      // Covered, the bake (a per-pixel pass over the whole backing store,
      // the bulk of the phone landing page's startup script) waits until
      // the canvas can be seen; setOccluded(false) runs it.
      if (!this.occluded) this._ensureGradient();
    }
  }

  // The display welcome screen has fixed artwork. Keep click-spawned
  // pieces interactive there, with no animation loop while idle.
  start(ambient = this.ambient) {
    this.running = true;
    if (this.ambient !== ambient) {
      this.ambient = ambient;
      this._fullRedraw = true;
      if (!ambient) {
        for (const p of this.pool) if (!p.extra) p.box = null;
        if (!this.occluded) this._paint(null);
      }
    }
    if (!ambient && !this.extras) { this._halt(); return; }
    if (this.rafId || this.occluded) return;
    this.lastTime = null;
    this._fullRedraw = true;
    this.rafId = requestAnimationFrame(this._loop);
  }

  stop() {
    this.running = false;
    this._halt();
  }

  // Something opaque covers the whole canvas (the display's device-choice
  // overlay on phones): skip the per-frame full-viewport redraw nobody can
  // see. start()/stop() calls made while occluded are remembered, so
  // uncovering resumes only if the loop is still wanted.
  setOccluded(occluded) {
    this.occluded = !!occluded;
    if (this.occluded) { this._halt(); return; }
    this._ensureGradient();
    if (this.running) this.start();
  }

  // Canvas coordinates of the pointer, or null to stop nudging.
  setPointer(x, y) {
    this.pointer = x == null ? null : { x, y };
  }

  // Drop an extra piece at (x, y). Extras fall once and leave the pool at
  // the bottom instead of recycling.
  spawnAt(x, y) {
    if (this.extras >= WelcomeBackground.MAX_EXTRAS) return;
    const shape = this._makeShape();
    shape.x = x;
    shape.y = y;
    shape.extra = true;
    // rAF timestamps share performance.now()'s timebase.
    shape.calmUntil = performance.now() + WelcomeBackground.SPAWN_CALM_MS;
    this.pool.push(shape);
    this.extras++;
    if (this.running && !this.rafId) this.start();
  }

  // Freeze the animation and render one deterministic frame from GalleryFixtures
  // ambient placements (scripts/gallery: the same frozen pieces the tvOS and
  // Android TV gallery shots draw). Placements live in a 1920x1080 y-down
  // reference space; scale to this canvas. Gallery-shot only — production
  // keeps the live loop.
  renderStatic(placements) {
    this.stop();
    this._ensureGradient();
    const ctx = this.ctx;
    if (this.gradientBitmap) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.gradientBitmap, 0, 0, this.w, this.h);
      ctx.imageSmoothingEnabled = true;
    } else {
      ctx.clearRect(0, 0, this.w, this.h);
    }
    const sx = this.w / 1920;
    const sy = this.h / 1080;
    for (const pl of placements) {
      const color = typeof PIECE_COLORS !== 'undefined' ? PIECE_COLORS[pl.typeId] : '#4444ff';
      ctx.globalAlpha = pl.opacity;
      this._drawPiece(ctx, {
        cells: pl.cells,
        blockSize: pl.size * sy,
        color: color,
        x: pl.x * sx,
        y: pl.y * sy,
      });
      ctx.globalAlpha = 1;
    }
  }

  // --- Internals ---

  // Bake the gradient if a resize left it stale, and blit it synchronously so
  // the main canvas is valid before the first RAF — otherwise the alpha:false
  // opaque-black default paints over the body's bg for ~16ms (visible flash in
  // the gallery where iframes load the page fresh). Guard for the zero-size
  // case where _bakeGradient bails out without setting gradientBitmap.
  _ensureGradient() {
    if (!this._gradientStale) return;
    this._gradientStale = false;
    this._bakeGradient();
    if (this.gradientBitmap) {
      this.ctx.imageSmoothingEnabled = false;
      this.ctx.drawImage(this.gradientBitmap, 0, 0, this.w, this.h);
      this.ctx.imageSmoothingEnabled = true;
    }
  }

  _halt() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTime = null;
  }

  _initPool() {
    // Distribute pieces across a grid with jitter for blue-noise-like spacing.
    // Grid: columns across width, rows across 1.5x height (pieces start above screen).
    const cols = Math.ceil(Math.sqrt(this.poolSize * 1.5));
    const rows = Math.ceil(this.poolSize / cols);
    const w = this.w || window.innerWidth;
    const h = this.h || window.innerHeight;
    const cellW = w / cols;
    const cellH = (h * 1.5) / rows;
    let idx = 0;
    for (let r = 0; r < rows && idx < this.poolSize; r++) {
      for (let c = 0; c < cols && idx < this.poolSize; c++) {
        const shape = this._makeShape();
        // Place within grid cell with jitter (±40% of cell size)
        shape.x = cellW * (c + 0.1 + Math.random() * 0.8);
        shape.y = -(cellH * (r + 0.1 + Math.random() * 0.8));
        this.pool.push(shape);
        idx++;
      }
    }
    // Track column index for recycling
    this._nextCol = 0;
    this._cols = cols;
  }

  _makeShape() {
    const keys = WelcomeBackground.PIECE_KEYS;
    const key = keys[Math.floor(Math.random() * keys.length)];
    const rotations = WelcomeBackground.SHAPES[key];
    const cells = rotations[Math.floor(Math.random() * rotations.length)];
    const blockSize = 12 + Math.random() * 20; // 12-32px (hex radius)
    const speed = 15 + (32 - blockSize) / 20 * 25;

    const colorIdx = WelcomeBackground.SHAPE_COLOR_INDEX[key];
    const color = typeof PIECE_COLORS !== 'undefined' ? PIECE_COLORS[colorIdx] : '#4444ff';

    const boost = WelcomeBackground._opacityBoost(color);
    const opacity = 0.14 + Math.random() * 0.08 + boost;

    return {
      cells: cells,
      blockSize,
      speed,
      drift: 0,
      opacity,
      color,
      x: 0,
      y: 0,
    };
  }

  _recycleShape() {
    // Assign to next column slot with jitter for even horizontal distribution
    const w = this.w || window.innerWidth;
    const cellW = w / this._cols;
    const col = this._nextCol;
    this._nextCol = (this._nextCol + 1) % this._cols;

    const shape = this._makeShape();
    shape.x = cellW * (col + 0.1 + Math.random() * 0.8);
    shape.y = -shape.blockSize * 4 - Math.random() * 100;
    return shape;
  }

  // Render the configured radial gradient into an offscreen bitmap.
  //
  // Anti-banding stack:
  //   1. Smoothstep falloff — zero derivative at both ends suppresses
  //      Mach-band perception at the inner/outer edges of the gradient.
  //   2. 8×8 Bayer ordered dither at ±1 LSB — finer pattern than 4×4 (64
  //      unique thresholds), enough amplitude to cross integer boundaries
  //      even in channels whose total delta is only 3–5 steps.
  //   3. sRGB-space interpolation to match the original design intent (a
  //      linear-light blend looks much brighter because the accent color
  //      dominates in linear terms).
  _bakeGradient() {
    const g = this.gradient;
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(this.w * dpr);
    const ph = Math.round(this.h * dpr);
    if (pw <= 0 || ph <= 0) return;
    if (!this.gradientBitmap) this.gradientBitmap = document.createElement('canvas');
    const bmp = this.gradientBitmap;
    bmp.width = pw;
    bmp.height = ph;
    const bmpCtx = bmp.getContext('2d');
    const img = bmpCtx.createImageData(pw, ph);
    const data = img.data;

    const cxPx = g.cx * pw;
    const cyPx = g.cy * ph;
    const corner = Math.max(
      Math.hypot(cxPx, cyPx),
      Math.hypot(pw - cxPx, cyPx),
      Math.hypot(cxPx, ph - cyPx),
      Math.hypot(pw - cxPx, ph - cyPx),
    );
    const stopEndPx = g.alpha ? g.stopEnd * corner : 0;
    const invStopEnd = stopEndPx > 0 ? 1 / stopEndPx : 0;
    const bayer = WelcomeBackground.BAYER8;
    const peak = g.alpha;
    const tR = g.tint[0], tG = g.tint[1], tB = g.tint[2];
    const bR = g.bg[0],   bG = g.bg[1],   bB = g.bg[2];
    const dR = tR - bR, dG = tG - bG, dB = tB - bB;

    // Offset the Bayer pattern for each channel on both axes to prevent
    // hue banding. Truncation with `| 0` can yield -1 or 256 at the edges.
    // ImageData.data and the flat rows both use Uint8ClampedArray to clamp them.
    function paintSpan(dest, offset, py, left, right, dy2, flat) {
      let idx = offset + left * 4;
      const rrow = bayer[py & 7];
      const grow = bayer[(py + 3) & 7];
      const brrow = bayer[(py + 5) & 7];
      for (let px = left; px < right; px++) {
        const dx = px - cxPx;
        const u = flat ? 0 : 1 - Math.sqrt(dx * dx + dy2) * invStopEnd;
        const t = u * u * (3 - 2 * u);
        const a = peak * t;
        const dR8 = (rrow[px & 7] - 31.5) / 32;
        const dG8 = (grow[(px + 3) & 7] - 31.5) / 32;
        const dB8 = (brrow[(px + 5) & 7] - 31.5) / 32;
        dest[idx]     = (bR + dR * a + dR8 + 0.5) | 0;
        dest[idx + 1] = (bG + dG * a + dG8 + 0.5) | 0;
        dest[idx + 2] = (bB + dB * a + dB8 + 0.5) | 0;
        dest[idx + 3] = 255;
        idx += 4;
      }
    }

    // Outside the glow only the 8x8 dither varies. Copy a repeating row
    // there and limit the per-pixel smoothstep to the circle's interior.
    const flatRows = [];
    for (let py = 0; py < 8; py++) {
      const row = new Uint8ClampedArray(pw * 4);
      paintSpan(row, 0, py, 0, pw, 0, true);
      flatRows.push(row);
    }
    for (let py = 0; py < ph; py++) {
      const offset = py * pw * 4;
      data.set(flatRows[py & 7], offset);
      const dy = py - cyPx;
      if (Math.abs(dy) >= stopEndPx) continue;
      const dy2 = dy * dy;
      const halfWidth = Math.sqrt(stopEndPx * stopEndPx - dy2);
      const left = Math.max(0, Math.ceil(cxPx - halfWidth));
      const right = Math.min(pw, Math.ceil(cxPx + halfWidth));
      paintSpan(data, offset, py, left, right, dy2, false);
    }
    bmpCtx.putImageData(img, 0, 0);
  }

  _loop = (timestamp) => {
    if (!this.canvas.isConnected) { this.stop(); return; }
    this.rafId = requestAnimationFrame(this._loop);

    if (this.lastTime === null) { this.lastTime = timestamp; return; }
    // Clamp dt so pieces don't teleport off-screen after tab unfreeze or a
    // long frame stall. 50ms matches the game loop's MAX_FRAME_DELTA_MS.
    const dt = Math.min((timestamp - this.lastTime) / 1000, 0.05);
    this.lastTime = timestamp;

    const maxY = this.h + 200;
    const ptr = this.pointer;
    const reach = this.w * WelcomeBackground.NUDGE_REACH;
    // Device-pixel rects to repaint: each live piece's last drawn box unioned
    // with its new one, plus the last box of any piece leaving the pool.
    const dirty = [];

    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!this.ambient && !p.extra) continue;
      if (ptr && !(p.calmUntil > timestamp)) {
        const dx = p.x - ptr.x;
        const d = Math.hypot(dx, p.y - ptr.y);
        if (d < reach) p.drift += (dx >= 0 ? 1 : -1) * WelcomeBackground.NUDGE_PUSH * (1 - d / reach) * dt;
      }
      p.y += p.speed * dt;
      p.x += p.drift * dt;
      p.drift *= Math.exp(-WelcomeBackground.NUDGE_DECAY * dt);

      // Recycle off-screen shapes
      if (p.y > maxY) {
        if (p.box) dirty.push(p.box);
        if (p.extra) {
          this.pool.splice(i--, 1);
          this.extras--;
        } else {
          this.pool[i] = this._recycleShape();
        }
        continue;
      }

      const box = this._pieceBox(p);
      // Keep simulating offscreen pieces, but erase their last visible
      // pixels just once and skip drawing until they enter the canvas.
      if (!box) {
        if (p.box) dirty.push(p.box);
        p.box = null;
        continue;
      }
      dirty.push(p.box ? [Math.min(box[0], p.box[0]), Math.min(box[1], p.box[1]),
        Math.max(box[2], p.box[2]), Math.max(box[3], p.box[3])] : box);
      p.box = box;
    }

    if (this._fullRedraw || dirty.length) this._paint(this._fullRedraw ? null : dirty);
    this._fullRedraw = false;
    if (!this.ambient && !this.extras) this._halt();
  };

  // Repaint the backdrop and every piece, limited to `rects` (device-pixel
  // [x0, y0, x1, y1]) or the whole canvas when null. Pieces drift well under
  // a pixel per frame and cover a few percent of the viewport, so repainting
  // only their boxes skips almost all of the full-canvas clear/blit that
  // dominated each frame's cost. The clip makes a partial repaint
  // pixel-identical to a full one: inside it the backdrop and every
  // overlapping piece are redrawn in order, outside it nothing changed.
  _paint(rects) {
    const ctx = this.ctx;
    const cw = this.canvas.width, ch = this.canvas.height;
    const bmp = this.gradientBitmap;
    ctx.save();
    // Backdrop and clip in device pixels: the clip keeps its device-space
    // shape when the CSS-pixel transform is restored for the pieces.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Nearest-neighbor blit — any bilinear filtering smears the 1px Bayer
    // pattern back into visible bands.
    ctx.imageSmoothingEnabled = false;
    if (rects) {
      ctx.beginPath();
      for (let i = 0; i < rects.length; i++) {
        const x0 = Math.max(0, rects[i][0]), y0 = Math.max(0, rects[i][1]);
        const x1 = Math.min(cw, rects[i][2]), y1 = Math.min(ch, rects[i][3]);
        if (x1 <= x0 || y1 <= y0) continue;
        ctx.rect(x0, y0, x1 - x0, y1 - y0);
        if (bmp) ctx.drawImage(bmp, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
        else ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
      }
      ctx.clip();
    } else if (bmp) {
      ctx.drawImage(bmp, 0, 0, cw, ch);
    } else {
      ctx.clearRect(0, 0, cw, ch);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.setTransform(this._prevDpr, 0, 0, this._prevDpr, 0, 0);
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.box) continue; // offscreen or just recycled
      ctx.globalAlpha = p.opacity;
      this._drawPiece(ctx, p);
    }
    ctx.restore();
  }

  // Random sizes rarely repeat. Keep the stamp with its piece so recycling
  // drops it instead of filling the board cache with old background sizes.
  _pieceStamp(p) {
    if (!p.stamp) {
      p.stamp = createHexStamp(STYLE_TIERS.NORMAL, p.color, _SQRT3 * (p.blockSize * 0.94), this._prevDpr);
    }
    return p.stamp;
  }

  // Return device-pixel bounds or null for a fully offscreen piece. Pad by
  // one CSS pixel for antialiasing and snap outward to whole device pixels.
  // Cell offsets and half-extents are fixed for the lifetime of the piece.
  _pieceBox(p) {
    if (!p.ext) {
      const size = p.blockSize;
      const stamp = this._pieceStamp(p);
      const hw = stamp.cssW / 2, hh = stamp.cssH / 2;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < p.cells.length; i++) {
        const q = p.cells[i][0], r = p.cells[i][1];
        const cx = size * 1.5 * q;
        const cy = size * _SQRT3 * (r + q / 2);
        x0 = Math.min(x0, cx - hw); x1 = Math.max(x1, cx + hw);
        y0 = Math.min(y0, cy - hh); y1 = Math.max(y1, cy + hh);
      }
      p.ext = [x0 - 1, y0 - 1, x1 + 1, y1 + 1];
    }
    const dpr = this._prevDpr;
    const left = (p.x + p.ext[0]) * dpr, top = (p.y + p.ext[1]) * dpr;
    const right = (p.x + p.ext[2]) * dpr, bottom = (p.y + p.ext[3]) * dpr;
    if (right <= 0 || bottom <= 0 || left >= this.canvas.width || top >= this.canvas.height) return null;
    return [Math.floor(left), Math.floor(top), Math.ceil(right), Math.ceil(bottom)];
  }

  _drawPiece(ctx, p) {
    const size = p.blockSize;
    const cells = p.cells;
    const stamp = this._pieceStamp(p);
    for (let i = 0; i < cells.length; i++) {
      const q = cells[i][0], r = cells[i][1];
      const cx = p.x + size * 1.5 * q;
      const cy = p.y + size * _SQRT3 * (r + q / 2);
      ctx.drawImage(stamp, cx - stamp.cssW / 2, cy - stamp.cssH / 2, stamp.cssW, stamp.cssH);
    }
  }
}
