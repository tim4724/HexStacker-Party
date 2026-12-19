'use strict';

// BoardRenderer: renders a flat-top hex grid board on canvas.
// Columns are vertically aligned (no zigzag on horizontal movement).

var HEX_VIS_ROWS = GameConstants.VISIBLE_ROWS;
var HEX_COLS_N = GameConstants.COLS;
var _hexScratch = { x: 0, y: 0 };
var _hexLocalScratch = { x: 0, y: 0 };
// key = col * stride + row. Block rows come from getState() shifted by
// -BUFFER_ROWS, so they range over [-BUFFER_ROWS, VISIBLE_ROWS-1] — i.e. a
// span of TOTAL_ROWS values. Stride must exceed that span to keep keys
// collision-free; VISIBLE_ROWS alone is too small (a buffer-zone block at
// (c+1, -1) collides with a visible cell at (c, VISIBLE_ROWS-1)).
var _GHOST_KEY_STRIDE = GameConstants.TOTAL_ROWS;


class BoardRenderer {
  constructor(ctx, x, y, cellSize, playerIndex) {
    this.ctx = ctx;
    this.x = x;
    this.y = y;
    this.cellSize = cellSize;
    this.playerIndex = playerIndex;
    this.accentColor = PLAYER_COLORS[playerIndex] || PLAYER_COLORS[0];
    this.pad = cellSize * 0.385; // 0.30 tile diameters on all four sides
    this._styleTier = STYLE_TIERS.NORMAL;
    this._readyLines = 0;
    this._rising = null;

    var geo = GameConstants.computeHexGeometry(HEX_COLS_N, HEX_VIS_ROWS, cellSize);
    this.hexSize = geo.hexSize;
    this.hexH = geo.hexH;
    this.colW = geo.colW;
    this.boardWidth = geo.boardWidth;
    this.boardHeight = geo.boardHeight;
    // Pre-compute cell size with apothem-based gap (stable post-construction)
    this._sCell = this.hexSize - cellSize * THEME.size.blockGap * 2 / _SQRT3;
    this._stampHeight = _SQRT3 * this._sCell;
    this._gridLineWidth = this._stampHeight * THEME.stroke.grid;
    this._prevGhostCol = -1;
    this._prevGhostRow = -1;
    this._prevGhostType = -1;
    this._prevGhostGV = -1;
    this._prevGhostRotQ = 0;
    this._prevGhostRotR = 0;
    this._cachedPreviewCells = [];
    // Near-clear pulse cache. The pulse depends only on the locked stack,
    // so it's safe to keep the result until gridVersion changes (i.e. a
    // piece locks). Avoids recomputing + allocating per frame.
    this._cachedNcCells = [];
    this._cachedNcGV = -1;

    // Grid cache: offscreen canvas for locked blocks (redrawn only when gridVersion changes)
    this._gridCache = null;
    this._gridCacheCtx = null;
    this._cachedGridVersion = -1;
    this._cachedGridTier = null;

    this._previewFill = rgbaFromHex(THEME.color.text.primary, 0.2);
    this._previewStroke = rgbaFromHex(THEME.color.text.primary, 0.4);

    this._boardBgCache = null;
  }

  // Use the full cell radius so adjacent edges meet in a single line.
  strokeNeonCell(ctx, x, y) {
    hexPathRounded(ctx, x, y, this.hexSize, this._sCell * 0.13);
    ctx.strokeStyle = THEME.color.bg.neonGrid;
    ctx.lineWidth = Math.max(1, this._stampHeight * THEME.stroke.neonGrid);
    ctx.stroke();
  }

  _buildBoardBgCache() {
    var dpr = window.devicePixelRatio || 1;
    var w = this.boardWidth;
    var h = this.boardHeight;
    var pad = this.pad;
    var cssW = w + pad * 2;
    var cssH = h + pad * 2;
    var pw = Math.ceil(cssW * dpr);
    var ph = Math.ceil(cssH * dpr);
    var oc;
    if (typeof OffscreenCanvas !== 'undefined') oc = new OffscreenCanvas(pw, ph);
    else { oc = document.createElement('canvas'); oc.width = pw; oc.height = ph; }
    oc.cssW = cssW;
    oc.cssH = cssH;
    oc.pad = pad;
    // Cover the final fractional pixel too, or it blends a dark seam.
    var gc = oc.getContext('2d', { alpha: false });
    gc.setTransform(dpr, 0, 0, dpr, 0, 0);
    gc.fillStyle = THEME.color.bg.primary;
    gc.fillRect(0, 0, pw/dpr, ph/dpr);
    gc.translate(pad, pad);
    var neon = this._styleTier === STYLE_TIERS.NEON_FLAT;
    gc.fillStyle = neon ? THEME.color.bg.neonBoard : THEME.color.bg.board;
    gc.beginPath();
    _addRoundRectSubPath(gc, -pad, -pad, cssW, cssH, this.hexW * 0.58);
    gc.fill();
    gc.fillStyle = THEME.color.bg.card;
    for (var row = 0; row < HEX_VIS_ROWS; row++) {
      for (var col = 0; col < HEX_COLS_N; col++) {
        var pos = this._hexCenterLocal(col, row);
        if (neon) {
          this.strokeNeonCell(gc, pos.x, pos.y);
        } else {
          hexPathRounded(gc, pos.x, pos.y, this._sCell, this._sCell * 0.31);
          gc.fill();
        }
      }
    }
    return oc;
  }

  get hexW() { return 2 * this.hexSize; }

  // Pixel center of hex at (col, row) in visible coordinates.
  // Returns a shared scratch object — callers must consume x/y before the next call.
  _hexCenter(col, row) {
    _hexScratch.x = this.x + this.colW * col + this.hexSize;
    _hexScratch.y = this.y + this.hexH * (row + 0.5 * (col & 1)) + this.hexH / 2;
    return _hexScratch;
  }

  // Pixel center relative to (0,0) for offscreen cache rendering.
  // Uses a separate scratch object from _hexCenter to avoid aliasing.
  _hexCenterLocal(col, row) {
    _hexLocalScratch.x = this.colW * col + this.hexSize;
    _hexLocalScratch.y = this.hexH * (row + 0.5 * (col & 1)) + this.hexH / 2;
    return _hexLocalScratch;
  }

  _drawHex(cx, cy, size, fill, stroke, alpha) {
    var ctx = this.ctx;
    hexPath(ctx, cx, cy, size);
    if (fill) {
      if (alpha != null) ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      ctx.fill();
      if (alpha != null) ctx.globalAlpha = 1;
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = this._gridLineWidth;
      ctx.stroke();
    }
  }

  // Draw a ghost block at grid (col, row) — used by test harness for extra ghosts
  drawGhostBlock(col, row, gc) {
    if (row < 0 || row >= HEX_VIS_ROWS || col < 0 || col >= HEX_COLS_N) return;
    var pos = this._hexCenter(col, row);
    this._drawHex(pos.x, pos.y, this._sCell, gc.fill, gc.outline);
  }

  // Snap the origin and use the stamp's physical dimensions. A fractional
  // resample on the main canvas can otherwise round differently from the
  // same stamp on a translated board tile.
  _blitPiece(stamp, cx, cy) {
    var dpr = this._bgDpr;
    var x = Math.round(cx * dpr - stamp.width / 2);
    var y = Math.round(cy * dpr - stamp.height / 2);
    this.ctx.drawImage(stamp, x / dpr, y / dpr, stamp.width / dpr, stamp.height / dpr);
  }

  render(playerState, timestamp) {
    this.renderBase(playerState);
    this.renderPieces(playerState, timestamp);
  }

  renderBase(playerState) {
    var ctx = this.ctx;
    this._clearing = !!playerState.clearingCells?.length;
    var newTier = getStyleTier(playerState.level || 1);
    var wasNeon = this._styleTier === STYLE_TIERS.NEON_FLAT;
    this._styleTier = newTier;

    // Normal and Pillow share a background. Only Neon changes the grid.
    var dpr = window.devicePixelRatio || 1;
    if (!this._boardBgCache || this._bgDpr !== dpr || wasNeon !== (newTier === STYLE_TIERS.NEON_FLAT)) {
      this._boardBgCache = this._buildBoardBgCache();
      this._bgDpr = dpr;
    }
    var bgc = this._boardBgCache;
    ctx.drawImage(bgc, 0, 0, bgc.width, bgc.height,
      this.x - bgc.pad, this.y - bgc.pad, bgc.cssW, bgc.cssH);

    // 2. Filled blocks — cached to offscreen canvas, redrawn only when gridVersion changes
    if (playerState.grid) {
      var gv = playerState.gridVersion ?? -1;
      if (gv !== this._cachedGridVersion || newTier !== this._cachedGridTier || this._gridDpr !== dpr) {
        this._renderGridToCache(playerState.grid, playerState.clearingCells);
        this._cachedGridVersion = gv;
        this._cachedGridTier = newTier;
      }
      if (this._gridCache) {
        this._blitGrid(ctx, 0);
      }
    }
  }

  // Delivered garbage can also disappear through defence. Only animate
  // a changed grid with new garbage at the floor, never a cancelled batch.
  trackGarbage(p, now) {
    const ready = p.garbageReady || 0;
    const removed = this._readyLines - ready;
    this._readyLines = ready;
    if (this._rising && (p.gridVersion !== this._rising.version || now >= this._rising.end)) {
      this._rising = null;
    }
    if (removed > 0 && p.alive && !p.clearingCells && !reducedMotion.matches &&
        p.gridVersion !== this._cachedGridVersion && p.grid?.[HEX_VIS_ROWS-1]?.includes(GameConstants.GARBAGE_CELL)) {
      this._rising = { rows:removed, version:p.gridVersion, end:now+210 };
    }
  }

  riseRows(timestamp) {
    return this._rising ? this._rising.rows * ((this._rising.end - timestamp) / 210) ** 2 : 0;
  }

  renderPieces(playerState, timestamp) {
    var ctx = this.ctx;
    var hs = this.hexSize;
    var sCell = this._sCell;
    if (this._clearTiles) this._drawClear(playerState.clearMsLeft, timestamp);

    if (this._rising && this._gridCache) {
      // Composite the existing bitmaps without invalidating either cache.
      var dy = this.hexH * this.riseRows(timestamp);
      var bg = this._boardBgCache;
      ctx.drawImage(bg, this.x-bg.pad, this.y-bg.pad, bg.cssW, bg.cssH);
      ctx.save();
      ctx.beginPath();
      _addRoundRectSubPath(ctx, this.x-bg.pad, this.y-bg.pad, bg.cssW, bg.cssH, this.hexW * .58);
      ctx.clip();
      this._blitGrid(ctx, dy);
      ctx.restore();
    }

    // Pre-render the same rounded outline as the grid. A single bitmap
    // also keeps the guide identical on direct and offscreen paint paths.
    if (playerState.ghost && playerState.currentPiece && playerState.alive !== false) {
      var ghost = playerState.ghost;
      var stamp = getHexStamp('ghost', TILE_COLORS[playerState.currentPiece.typeId], this._stampHeight);
      for (var gi = 0; gi < ghost.blocks.length; gi++) {
        var gb = ghost.blocks[gi];
        if (gb[1] < 0 || gb[1] >= HEX_VIS_ROWS) continue;
        var gp = this._hexCenter(gb[0], gb[1]);
        this._blitPiece(stamp, gp.x, gp.y);
      }
    }

    // Zigzag clear preview: cached — only recompute when ghost position changes
    if (playerState.ghost && playerState.currentPiece && playerState.grid && playerState.alive !== false) {
      var ghostBlocks = playerState.ghost.blocks;
      if (ghostBlocks) {
        // Cache key from ghost anchor + piece type + rotation (avoids per-frame string building).
        // Rotation must be in the key: anchor and type can stay identical while rotation
        // changes the ghost block layout — a stale cache would show the previous rotation's
        // preview cells. cells[0] uniquely identifies rotation for every hex piece type.
        var gkCol = playerState.ghost.anchorCol;
        var gkRow = playerState.ghost.anchorRow;
        var gkType = playerState.currentPiece.typeId;
        var gkVersion = playerState.gridVersion;
        var gkCells0 = playerState.currentPiece.cells[0];
        var gkRotQ = gkCells0.q;
        var gkRotR = gkCells0.r;

        if (gkCol !== this._prevGhostCol || gkRow !== this._prevGhostRow ||
            gkType !== this._prevGhostType || gkVersion !== this._prevGhostGV ||
            gkRotQ !== this._prevGhostRotQ || gkRotR !== this._prevGhostRotR) {
          this._prevGhostCol = gkCol;
          this._prevGhostRow = gkRow;
          this._prevGhostType = gkType;
          this._prevGhostGV = gkVersion;
          this._prevGhostRotQ = gkRotQ;
          this._prevGhostRotR = gkRotR;
          var ghostSet = {};
          for (var gi2 = 0; gi2 < ghostBlocks.length; gi2++) {
            ghostSet[ghostBlocks[gi2][0] * _GHOST_KEY_STRIDE + ghostBlocks[gi2][1]] = true;
          }
          var gridRows = playerState.grid.length;
          var grid = playerState.grid;
          var result = GameConstants.findClearableZigzags(
            HEX_COLS_N, gridRows,
            function(col, row) { return grid[row][col] > 0 || ghostSet[col * _GHOST_KEY_STRIDE + row]; },
            function(col, row) { return grid[row][col] === 0 && ghostSet[col * _GHOST_KEY_STRIDE + row]; }
          );
          // findClearableZigzags returns clearCells as [[col, row], ...]
          this._cachedPreviewCells = result.clearCells;
        }

        // Draw cached preview highlights — batched compound path so all
        // preview cells share one fill + one stroke call.
        if (this._cachedPreviewCells.length > 0) {
          ctx.beginPath();
          var previewDrawn = false;
          for (var pi = 0; pi < this._cachedPreviewCells.length; pi++) {
            var pc = this._cachedPreviewCells[pi];
            if (pc[1] >= 0 && pc[1] < HEX_VIS_ROWS) {
              var hp = this._hexCenter(pc[0], pc[1]);
              ctx.moveTo(hp.x + hs * HEX_UNIT_VERTICES[0], hp.y + hs * HEX_UNIT_VERTICES[1]);
              for (var pvi = 2; pvi < 12; pvi += 2) {
                ctx.lineTo(hp.x + hs * HEX_UNIT_VERTICES[pvi], hp.y + hs * HEX_UNIT_VERTICES[pvi + 1]);
              }
              ctx.closePath();
              previewDrawn = true;
            }
          }
          if (previewDrawn) {
            ctx.fillStyle = this._previewFill;
            ctx.fill();
            ctx.strokeStyle = this._previewStroke;
            ctx.lineWidth = this._gridLineWidth;
            ctx.stroke();
          }
        }
      }
    } else {
      this._prevGhostCol = -1; this._prevGhostRow = -1;
      this._prevGhostType = -1; this._prevGhostGV = -1;
      this._prevGhostRotQ = 0; this._prevGhostRotR = 0;
      this._cachedPreviewCells.length = 0;
    }

    // Near-clear pulse: outline the empty cell of any zigzag that is exactly
    // 1 cell away from clearing — i.e. dropping a single cell into that slot
    // triggers a clear. Higher tiers (2-3 away) are intentionally not drawn:
    // they'd mislead the player into thinking one drop completes the row.
    // Reads the locked stack only (ghost ignored). Draws beneath the active
    // piece (rendered after this pass); cells the piece transits are NOT
    // filtered out, matching the TV renderers' cached pulse layer.
    //
    // During a line-clear animation, only pulse cells whose row is below the
    // lowest clearing row stay visible. Those positions are gravity-stable
    // (post-clear gravity only shifts rows above the clear), so they won't
    // jump mid-animation. Pulses on or above the clear are hidden because
    // their position would shift when gravity settles.
    if (playerState.grid && playerState.alive !== false) {
      var ncClearing = playerState.clearingCells && playerState.clearingCells.length > 0
        ? playerState.clearingCells
        : null;
      // Refresh cache against the current grid unless we're mid-clear (the
      // cached cells are still correct for the rows we'll render, and
      // recomputing against the with-clearing-row-filled grid is wasted work).
      if (!ncClearing) {
        var ncGV = playerState.gridVersion ?? -1;
        if (ncGV !== this._cachedNcGV) {
          var ncGrid = playerState.grid;
          var ncIsFilled = function(col, row) { return ncGrid[row][col] > 0; };
          this._cachedNcCells = GameConstants.findNearClearZigzags(HEX_COLS_N, ncGrid.length, ncIsFilled);
          this._cachedNcGV = ncGV;
        }
      }
      var ncCells = this._cachedNcCells;
      if (ncCells.length > 0) {
        // rowFloor: only render cells with row > rowFloor. -1 = no filter.
        // Mid-clear: floor is the lowest clearing row index.
        var rowFloor = -1;
        if (ncClearing) {
          for (var cci = 0; cci < ncClearing.length; cci++) {
            if (ncClearing[cci][1] > rowFloor) rowFloor = ncClearing[cci][1];
          }
        }

        var ncTime = timestamp || performance.now();
        var ncAlpha = 0.60 + 0.20 * Math.sin(Math.PI * 2 * ncTime / 600);

        ctx.beginPath();
        var ncDrawn = false;
        // playerState.grid is the visible-rows slice (length === HEX_VIS_ROWS),
        // so findNearClearZigzags never returns out-of-range rows — no bounds
        // guard needed here.
        for (var nci = 0; nci < ncCells.length; nci++) {
          var ncCol = ncCells[nci][0], ncRow = ncCells[nci][1];
          if (ncRow <= rowFloor) continue;
          var ncp = this._hexCenter(ncCol, ncRow);
          ctx.moveTo(ncp.x + sCell * HEX_UNIT_VERTICES[0], ncp.y + sCell * HEX_UNIT_VERTICES[1]);
          for (var ncvi = 2; ncvi < 12; ncvi += 2) {
            ctx.lineTo(ncp.x + sCell * HEX_UNIT_VERTICES[ncvi], ncp.y + sCell * HEX_UNIT_VERTICES[ncvi + 1]);
          }
          ctx.closePath();
          ncDrawn = true;
        }
        if (ncDrawn) {
          ctx.lineWidth = this._gridLineWidth * 1.5;
          ctx.strokeStyle = THEME.color.nearClear;
          ctx.globalAlpha = ncAlpha;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    } else {
      // Mirror the clear-preview cache reset: when the board disappears (game
      // transitions, KO), drop the cached near-clear cells so a stale entry
      // can't surface if the same player re-spawns at gridVersion 0.
      this._cachedNcCells.length = 0;
      this._cachedNcGV = -1;
    }

    // Current piece
    if (playerState.currentPiece && playerState.alive !== false) {
      var piece = playerState.currentPiece;
      var pieceColor = TILE_COLORS[piece.typeId] || '#ffffff';
      if (piece.blocks) {
        var activeStamp = getHexStamp(this._styleTier, pieceColor, this._stampHeight);
        for (var pbi = 0; pbi < piece.blocks.length; pbi++) {
          var pb = piece.blocks[pbi];
          if (pb[1] >= 0 && pb[1] < HEX_VIS_ROWS) {
            var pp = this._hexCenter(pb[0], pb[1]);
            this._blitPiece(activeStamp, pp.x, pp.y);
          }
        }
      }
    }

  }

  _blitGrid(ctx, offsetY) {
    var pad = this._gridPad;
    ctx.drawImage(this._gridCache, this.x - pad, this.y - pad + offsetY,
      this._gridCache.width / this._gridDpr, this._gridCache.height / this._gridDpr);
  }

  // The flash sweeps across the row in the first half of the clear. Use
  // the remaining time to settle the stack before the next piece spawns.
  _drawClear(msLeft, timestamp) {
    const duration = GameConstants.LINE_CLEAR_DELAY_MS;
    // Gallery fixtures have no live board timer.
    if (this._clearStart == null) this._clearStart = timestamp;
    const elapsed = msLeft == null ? timestamp - this._clearStart : duration - msLeft;
    const progress = elapsed / duration;
    const fall = Math.max(0, Math.min(1, (progress - .5) / .4));
    const travel = fall * fall * (3 - 2 * fall);
    const flash = this._clearFlash;
    for (const tile of this._clearTiles) {
      if (!tile.removed || progress < tile.delay) {
        const stamp = tile.stamp;
        this.ctx.drawImage(stamp, tile.x - stamp.cssW/2,
          tile.y + travel*tile.drop - stamp.cssH/2, stamp.cssW, stamp.cssH);
      } else {
        const phase = (progress - tile.delay) / .3;
        if (phase >= 1) continue;
        const scale = (1 - phase*phase) * this._sCell / flash.radius;
        const w = flash.cssW*scale, h = flash.cssH*scale;
        this.ctx.drawImage(flash, tile.x-w/2, tile.y-h/2, w, h);
      }
    }
  }

  _renderGridToCache(grid, clearingCells) {
    // Let edge tiles illuminate the margin without resizing the board.
    var pad = this._styleTier === STYLE_TIERS.NEON_FLAT ? this.pad : 0;
    var dpr = window.devicePixelRatio || 1;
    this._gridPad = pad;
    this._gridDpr = dpr;
    var pw = Math.ceil((this.boardWidth + 2 * pad) * dpr);
    var ph = Math.ceil((this.boardHeight + 2 * pad) * dpr);
    if (!this._gridCache || this._gridCache.width !== pw || this._gridCache.height !== ph) {
      if (typeof OffscreenCanvas !== 'undefined') {
        this._gridCache = new OffscreenCanvas(pw, ph);
      } else {
        this._gridCache = document.createElement('canvas');
        this._gridCache.width = pw;
        this._gridCache.height = ph;
      }
      this._gridCacheCtx = this._gridCache.getContext('2d');
    }
    var gc = this._gridCacheCtx;
    gc.setTransform(dpr, 0, 0, dpr, 0, 0);
    gc.clearRect(0, 0, pw/dpr, ph/dpr);
    gc.translate(pad, pad);

    // Zigzags can remove different rows in adjacent columns. Cache stationary
    // tiles as usual and record only the tiles that flash or move.
    this._clearTiles = null;
    let cleared;
    if (clearingCells?.length && !reducedMotion.matches) {
      cleared = Array.from({length:HEX_COLS_N}, () => []);
      for (const [col,row] of clearingCells) cleared[col].push(row);
      this._clearTiles = [];
      this._clearStart = null;
      this._clearFlash = getFlatHexStamp(THEME.color.text.primary, this._sCell);
    }
    var gridRows = grid.length;
    for (var r = 0; r < gridRows; r++) {
      var row = grid[r];
      for (var c = 0; c < row.length; c++) {
        if (row[c] > 0) {
          var pos = this._hexCenterLocal(c, r);
          var stamp = getHexStamp(this._styleTier, TILE_COLORS[row[c]], this._stampHeight);
          if (cleared) {
            let removed = false, below = 0;
            for (const y of cleared[c]) {
              if (y === r) removed = true;
              if (y > r) below++;
            }
            if (removed || below) {
              this._clearTiles.push({
                x: this.x + pos.x, y: this.y + pos.y, stamp, removed,
                drop: below * this.hexH, delay: c * .2 / (HEX_COLS_N - 1)
              });
              continue;
            }
          }
          gc.drawImage(stamp, pos.x - stamp.cssW / 2, pos.y - stamp.cssH / 2, stamp.cssW, stamp.cssH);
        }
      }
    }
  }

}
