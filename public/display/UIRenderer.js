'use strict';

// UIRenderer: rendering for hold/next panels, level/lines, player name,
// panel backgrounds, garbage meter, KO overlay, disconnected overlay, and
// mini hex pieces.

var HEX_MINI_PIECES = PieceModule.PIECES;
var HEX_TYPE_TO_ID = GameConstants.PIECE_TYPE_TO_ID;

// Disconnected-overlay fallback tints (used when a player color is not
// provided). Derived once from the theme secondary-accent token so the
// canvas renderer stays in sync with CSS.
var _DISCONNECT_TEXT_FALLBACK = rgbaFromHex(THEME.color.accent.secondary, 0.7);
var _DISCONNECT_QR_BORDER = rgbaFromHex(THEME.color.accent.secondary, 0.15);

// Board-area dim for KO/disconnected states — brand plum at overlay alpha,
// the canvas twin of --overlay-bg in theme.css (never a black wash).
var _BOARD_OVERLAY_FILL = rgbaFromHex(THEME.color.bg.primary, THEME.opacity.overlay);

// Compute bounding boxes for flat-top hex mini pieces using odd-q offset conversion.
var HEX_MINI_BOUNDS = {};
(function() {
  for (var type in HEX_MINI_PIECES) {
    var cells = HEX_MINI_PIECES[type];
    var offsets = cells.map(function(c) {
      return PieceModule.axialToOffset(c[0], c[1]);
    });
    var minC = Infinity, maxC = -Infinity, minR = Infinity, maxR = -Infinity;
    for (var i = 0; i < offsets.length; i++) {
      minC = Math.min(minC, offsets[i].col);
      maxC = Math.max(maxC, offsets[i].col);
      minR = Math.min(minR, offsets[i].row);
      maxR = Math.max(maxR, offsets[i].row);
    }
    // Normalize: shift so minC starts at 0 (preserve column parity)
    var shiftC = minC - (minC & 1);  // round down to even
    var shiftR = minR;
    var shifted = offsets.map(function(o) { return { col: o.col - shiftC, row: o.row - shiftR }; });
    // Recompute bounds after shift
    var sMinC = Infinity, sMaxC = -Infinity, sMinR = Infinity, sMaxR = -Infinity;
    for (var j = 0; j < shifted.length; j++) {
      sMinC = Math.min(sMinC, shifted[j].col);
      sMaxC = Math.max(sMaxC, shifted[j].col);
      sMinR = Math.min(sMinR, shifted[j].row);
      sMaxR = Math.max(sMaxR, shifted[j].row);
    }
    // True vertical midpoint (hexH units, relative to oy) — accounts for the
    // half-hex stagger on a per-cell basis so q/p/L/J (odd-column cells on
    // the max-row side) don't sit ¼ hex below the slot center.
    var vMin = Infinity, vMax = -Infinity;
    for (var k = 0; k < shifted.length; k++) {
      var yu = shifted[k].row + 0.5 * (shifted[k].col & 1);
      if (yu < vMin) vMin = yu;
      if (yu > vMax) vMax = yu;
    }
    HEX_MINI_BOUNDS[type] = {
      minC: sMinC, maxC: sMaxC, minR: sMinR, maxR: sMaxR,
      offsets: shifted,
      visMidUnits: (vMin + vMax + 1) / 2,
    };
  }
})();

// Trays and text are part of the retained tile. Only the warning at
// the bottom of the well changes while the garbage clock is running.
class UIRenderer {
  constructor(ctx, board, mode) {
    this.ctx = ctx;
    this.mode = mode;
    this.holdEnd = this.queueEnd = 0;
    this.boardX = board.x;
    this.boardY = board.y;
    this.boardWidth = board.boardWidth;
    this.boardHeight = board.boardHeight;
    this.cellSize = board.cellSize;
    this._hexSize = board.hexSize;
    this._hexH = board.hexH;
    this._colW = board.colW;
    this.playerIndex = board.playerIndex;
    this.accentColor = board.accentColor;
    this.d = board.hexW;
    this.width = board.boardWidth + 2 * board.pad;
    this.left = board.x - board.pad;
    this.top = board.y - board.pad;
    this.bottom = board.y + board.boardHeight + board.pad;
    this.compact = mode === 'compact';
    this.split = mode === 'split';
    this.side = mode === 'side' || this.split;
    this.headerWidth = this.width + (this.split ? this.d * 6.08 : 0);
  }

  render(p, timestamp) {
    this.renderBase(p);
    this.renderEffects(p, timestamp);
    if (p.alive === false) this.drawKOOverlay();
  }

  text(value, x, y, size, width, color, weight, align = 'center') {
    var ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = weight + ' ' + size + 'px ' + getBrandFont();
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    if (width == null) ctx.fillText(value, x, y + size * 0.335);
    else ctx.fillText(value, x, y + size * 0.335, width);
  }

  // Canvas fillText(maxWidth) compresses wide glyphs horizontally. Fit the
  // header at its natural aspect ratio and give the name any unused space.
  headerMetrics(name, stats) {
    const font = getBrandFont();
    const cached = this._header;
    if (cached && cached.name === name && cached.stats === stats && cached.font === font) return cached;
    const statsSize = this.d * (this.compact ? .84 : this.split ? .76 : .52);
    const nameSize = this.d * (this.compact ? 1.46 : this.split ? 1.24 : 1.02);
    this.ctx.font = '550 ' + statsSize + 'px ' + font;
    const measuredStats = this.ctx.measureText(stats).width;
    const statsWidth = Math.min(measuredStats, this.headerWidth * (this.compact ? 1 : .47));
    const available = this.compact ? this.width : this.headerWidth - statsWidth - this.d * .25;
    this.ctx.font = '820 ' + nameSize + 'px ' + font;
    this._header = {
      name, stats, font,
      nameSize: nameSize * Math.min(1, available / Math.max(1, this.ctx.measureText(name).width)),
      statsSize: statsSize * Math.min(1, statsWidth / Math.max(1, measuredStats))
    };
    return this._header;
  }

  renderBase(p) {
    this._styleTier = getStyleTier(p.level || 1);
    this._fontKO = '800 ' + this.d * 1.65 + 'px ' + getBrandFont();
    this._fontDisconnect = '650 ' + this.d * 0.85 + 'px ' + getBrandFont();
    var d = this.d;
    var name = p.playerName || PLAYER_NAMES[this.playerIndex] || t('player');
    var color = p.playerColor || this.accentColor;
    var stats = t('hud_level', {level:p.level || 1}) + '  ·  ' + t('n_lines', {count:p.lines || 0});
    var nameY = this.top - d * (this.split ? .98 : this.side ? 0.78 : this.compact ? 5.8 : 3.03);
    var mid = this.left + this.width / 2;
    var header = this.headerMetrics(name, stats);
    this.text(name, this.compact ? mid : mid - this.headerWidth/2, nameY, header.nameSize, null,
      color, 820, this.compact ? 'center' : 'left');
    this.text(stats, this.compact ? mid : mid + this.headerWidth/2,
      nameY + d * (this.compact ? 1.73 : 0.08), header.statsSize, null,
      THEME.color.text.secondary, 550, this.compact ? 'center' : 'right');
    if (p.alive === false) return;
    this.drawTray(p, true);
    this.drawTray(p, false);
  }

  // PlayerBoard reuses nextPieces until the queue advances. Keep the
  // settled previews on the tile, moving only the tray that changed.
  trackPreviews(p, now) {
    if (this.lastQueue && p.alive && !reducedMotion.matches) {
      if (this.lastHold !== p.holdPiece) this.holdEnd = now + 180;
      if (this.lastQueue !== p.nextPieces) this.queueEnd = now + 180;
    }
    this.lastHold = p.holdPiece;
    this.lastQueue = p.nextPieces;
    this.moving = p.alive && (this.holdEnd > now || this.queueEnd > now);
  }

  drawTray(p, hold, shift = 0) {
    var ctx = this.ctx, d = this.d;
    var side = this.side, small = this.compact;
    var gap = d * (side ? 0.21 : 0.24);
    var holdWidth = d * (side ? 2.83 : 2.15);
    var width = hold || side ? holdWidth : this.width - holdWidth - gap;
    var height = d * (side ? (hold ? 3.04 : 6.75) : small ? 2.83 : 2.02);
    var x = this.left + (side ? (hold ? -gap-width : this.width+gap) : hold ? 0 : holdWidth+gap);
    var y = side ? this.top : this.top - gap - height;
    var radius = d * (small ? 0.5 : 0.4);
    ctx.beginPath();
    _addRoundRectSubPath(ctx, x, y, width, height, radius);
    ctx.fillStyle = THEME.color.bg.card;
    ctx.fill();
    ctx.fillStyle = rgbaFromHex(p.playerColor || this.accentColor, 0.043);
    ctx.fill();
    var cx = x + width / 2;
    this.text(t(hold ? 'hud_hold' : 'hud_next'), cx, y + d * (side ? 0.625 : small ? 0.71 : 0.47),
      d * (this.split ? .68 : side ? .55 : small ? .72 : .49), width * .88, THEME.color.text.primary, 660);
    var cy = y + d * (side || small ? 1.92 : 1.30);
    var size = d * (side ? 0.81 : small ? 0.65 : 0.60);
    if (hold) {
      if (p.holdPiece) this.drawMiniPiece(cx, cy - shift, p.holdPiece, size);
      else this.text(t('hud_empty'), cx, cy, d * (small || this.split ? .53 : .42), width * .86, THEME.color.text.secondary, 540);
      return;
    }
    for (var j = 0; j < Math.min(3, p.nextPieces?.length || 0); j++) {
      // The trailing piece has the least room to move at the tray edge.
      var offset = shift * (1 - 0.42 * j);
      var dx = side ? 0 : (j-1) * width/3 + (2-j) * size * 0.15 + offset;
      var dy = side ? j*d*1.85 + offset : 0;
      ctx.globalAlpha = j === 0 ? 1 : j === 1 ? 0.76 : 0.55;
      this.drawMiniPiece(cx+dx, cy+dy, p.nextPieces[j],
        size * (j === 0 ? 1.05 : j === 1 ? 0.86 : 0.78));
    }
    ctx.globalAlpha = 1;
  }

  renderEffects(p, timestamp) {
    if (p.alive === false) return;
    var d = this.d;
    if (this.holdEnd > timestamp) this.drawTray(p, true, d * 0.13 * ((this.holdEnd-timestamp)/180)**2);
    if (this.queueEnd > timestamp) this.drawTray(p, false, d * 0.24 * ((this.queueEnd-timestamp)/180)**2);
    var cx = this.left + this.width/2;
    var half = this.width/2 - d * 0.45;
    var y = this.bottom;
    var ctx = this.ctx;
    var delay = p.garbageDelay || 0;
    var color = delay ? THEME.color.triple : '#ff826c';
    var thickness = d * (this.compact ? 0.22 : 0.14);
    function bar(scale, paint) {
      ctx.fillStyle = paint;
      ctx.beginPath();
      _addRoundRectSubPath(ctx, cx-half*scale, y-thickness/2, half*scale*2, thickness, thickness/2);
      ctx.fill();
    }
    if (p.pendingGarbage) {
      if (delay) bar(1, '#45404b');
      bar(delay ? delay / GameConstants.GARBAGE_DELAY_MS : 1, color);
      var textY = y + d * (this.compact || this.split ? .91 : .47);
      var size = d * (this.compact || this.split ? .76 : .52);
      var detail = delay ? (Math.ceil(delay/100)/10).toFixed(1)+'s' : t('hud_lock');
      var rows = t('hud_rows', {count:p.garbageBatch});
      if (p.garbageBatch < p.pendingGarbage) rows += ' (+' + (p.pendingGarbage-p.garbageBatch) + ')';
      this.text(rows, cx-half, textY, size, half*0.98, color, 760, 'left');
      this.text(detail, cx+half, textY, size, half*0.98, color, 680, 'right');
    }
    // A defence or a new attack briefly flashes the same baseline.
    var effects = p.garbageDefenceEffects?.length ? p.garbageDefenceEffects : p.garbageIndicatorEffects;
    if (effects?.length) {
      var last = effects[effects.length-1];
      ctx.globalAlpha = Math.min(1, Math.max(0, 1-(timestamp-last.startTime)/last.duration));
      bar(1, last.color || THEME.color.text.primary);
      ctx.globalAlpha = 1;
    }
  }

  drawKOOverlay() {
    var ctx = this.ctx;
    ctx.save();
    this._clipBoardArea();
    this._fillBoardArea(_BOARD_OVERLAY_FILL);
    ctx.fillStyle = THEME.color.ko.text;
    ctx.font = this._fontKO;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('ko'), this.boardX + this.boardWidth / 2, this.boardY + this.boardHeight / 2);
    ctx.restore();
  }

  drawDisconnectedOverlay(qrImg, playerColor) {
    var ctx = this.ctx;
    var bx = this.boardX, by = this.boardY, bw = this.boardWidth, bh = this.boardHeight;

    this._fillBoardArea(_BOARD_OVERLAY_FILL);

    ctx.fillStyle = playerColor || _DISCONNECT_TEXT_FALLBACK;
    ctx.font = this._fontDisconnect;
    ctx.textAlign = 'center';
    ctx.letterSpacing = '0.1em';

    if (!qrImg) {
      ctx.textBaseline = 'middle';
      ctx.fillText(t('disconnected'), bx + bw / 2, by + bh / 2, bw * 0.9);
      ctx.letterSpacing = '0px';
      return;
    }

    var labelSize = Math.max(10, this.cellSize * THEME.font.cellScale.name);
    var labelGap = labelSize * 1.2;
    var qrSize = Math.min(bw, bh) * 0.5;
    var qrRadius = qrSize * 0.08;
    var pad = qrSize * 0.06;
    var outerSize = qrSize + pad * 2;
    var totalH = outerSize + labelGap + labelSize;
    var groupY = by + (bh - totalH) / 2;
    var outerX = bx + (bw - outerSize) / 2;

    ctx.fillStyle = THEME.color.text.white;
    ctx.beginPath();
    _addRoundRectSubPath(ctx, outerX, groupY, outerSize, outerSize, qrRadius);
    ctx.fill();

    ctx.strokeStyle = _DISCONNECT_QR_BORDER;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    _addRoundRectSubPath(ctx, outerX + pad, groupY + pad, qrSize, qrSize, Math.max(1, qrRadius - pad));
    ctx.clip();
    ctx.drawImage(qrImg, outerX + pad, groupY + pad, qrSize, qrSize);
    ctx.restore();

    ctx.fillStyle = playerColor || _DISCONNECT_TEXT_FALLBACK;
    ctx.font = this._fontDisconnect;
    ctx.textBaseline = 'top';
    ctx.fillText(t('scan_to_rejoin'), bx + bw / 2, groupY + outerSize + labelGap, bw * 0.9);
    ctx.letterSpacing = '0px';
  }

  // Trace the hex board outline as a closed path (matching the zigzag walls)
  _boardOutlinePath() {
    traceHexOutline(
      this.ctx, this.boardX, this.boardY,
      this._hexSize, this._hexH, this._colW,
      GameConstants.COLS, GameConstants.VISIBLE_ROWS
    );
  }

  _fillBoardArea(color) {
    this.ctx.fillStyle = color;
    this._boardOutlinePath();
    this.ctx.fill();
  }

  _clipBoardArea() {
    this._boardOutlinePath();
    this.ctx.clip();
  }

  // Draw a flat-top hex mini piece in hold/next panels
  drawMiniPiece(centerX, centerY, pieceType, size) {
    var bounds = HEX_MINI_BOUNDS[pieceType];
    if (!bounds) return;
    var typeId = HEX_TYPE_TO_ID[pieceType];
    var color = PIECE_COLORS[typeId] || '#ffffff';

    var hexS = size / 2;
    var drawS = hexS * (1 - THEME.size.blockGap * 2);
    var hexH = _SQRT3 * hexS;   // height of flat-top hex (layout spacing)
    var colW = 1.5 * hexS;            // column spacing
    var cols = bounds.maxC - bounds.minC + 1;
    var totalW = colW * (cols - 1) + 2 * hexS;
    var ox = centerX - totalW / 2;
    // Center on the piece's true visual midpoint (cell center-of-bounds in
    // hexH units), not a bounding-box approximation — the stagger shifts
    // some pieces' visual mass off-center otherwise.
    var oy = centerY - hexH * bounds.visMidUnits;

    var stamp = getHexStamp(this._styleTier, color, _SQRT3 * drawS);
    var ctx = this.ctx;
    for (var i = 0; i < bounds.offsets.length; i++) {
      var o = bounds.offsets[i];
      var px = ox + colW * (o.col - bounds.minC) + hexS;
      var py = oy + hexH * (o.row - bounds.minR + 0.5 * (o.col & 1)) + hexH / 2;
      ctx.drawImage(stamp, px - stamp.cssW / 2, py - stamp.cssH / 2, stamp.cssW, stamp.cssH);
    }
  }
}

window.UIRenderer = UIRenderer;
