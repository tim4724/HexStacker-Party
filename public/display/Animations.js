'use strict';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Piece IDs 1..6 — palette hexes used for the rainbow confetti burst on a
// triple clear (the new top-tier reward; quads are unreachable with the
// casual bag's max 3-row piece extent).
var CELEBRATION_PIECE_IDS = Object.freeze([1, 2, 3, 4, 5, 6]);

class Animations {
  constructor(ctx) {
    this.ctx = ctx;
    this.active = [];
  }

  _addSparkle(x, y, color, duration, cellSize, sizeBase, sizeRange) {
    const vx = (Math.random() - 0.5) * 120;
    const vy = -Math.random() * 80 - 20;
    const cs = cellSize ?? 30;
    const base = sizeBase ?? 0.05;
    const range = sizeRange ?? 0.07;
    const rotStart = Math.random() * Math.PI * 2;
    const rotSpeed = (Math.random() - 0.5) * 6;  // radians/sec
    const size = cs * (base + Math.random() * range);
    // Hex-shaped confetti particle (fits the game's visual language). The
    // stamp is resolved once at spawn (flat-fill cache, CanvasUtils);
    // shrink/rotation ride canvas transforms at draw.
    const stamp = getFlatHexStamp(color, size);

    this.active.push({
      type: 'sparkle',
      startTime: performance.now(),
      duration,
      x, y, vx, vy, rotStart, rotSpeed, stamp,
      baseScale: size / stamp.radius,
      render(ctx, progress) {
        var t = progress * this.duration / 1000;
        var px = this.x + this.vx * t;
        var py = this.y + this.vy * t + 80 * t * t; // gravity
        var scale = this.baseScale * (1 - progress * 0.5);
        var rot = this.rotStart + this.rotSpeed * t;
        ctx.save();
        ctx.globalAlpha = 1 - progress;
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.scale(scale, scale);
        ctx.drawImage(this.stamp, -this.stamp.cssW / 2, -this.stamp.cssH / 2,
          this.stamp.cssW, this.stamp.cssH);
        ctx.restore();
      }
    });
  }

  addHexCellClear(br, cells, linesCleared) {
    if (!Array.isArray(cells) || cells.length === 0) return;
    if (reducedMotion.matches) return;
    var isTriple = linesCleared === 3;
    // Keep the wave inside the engine's lock-to-collapse interval.
    var duration = GameConstants.LINE_CLEAR_DELAY_MS;
    function hexCenter(col, row) {
      return {
        x: br.x + br.colW * col + br.hexSize,
        y: br.y + br.hexH * (row + 0.5 * (col & 1)) + br.hexH / 2
      };
    }
    var points = cells.filter(cell => cell[1] >= 0).map(([col,row]) => ({
      ...hexCenter(col,row), delay: col * 0.45 / (GameConstants.COLS - 1)
    }));
    var flash = getFlatHexStamp(THEME.color.text.primary, br.hexSize);
    this.active.push({
      type: 'hexCellClear', startTime: performance.now(), duration,
      render(ctx, progress) {
        if (progress >= 1) return;
        const neon = br._styleTier === STYLE_TIERS.NEON_FLAT;
        for (const pt of points) {
          const phase = (progress - pt.delay) / 0.5;
          if (phase < 0) continue;
          hexPath(ctx, pt.x, pt.y, br.hexSize);
          ctx.fillStyle = neon ? THEME.color.bg.neonBoard : THEME.color.bg.card;
          ctx.fill();
          if (neon) br.strokeNeonCell(ctx, pt.x, pt.y);
          const scale = Math.max(0, 1 - phase * phase) * br.hexSize / flash.radius;
          const w = flash.cssW * scale, h = flash.cssH * scale;
          if (scale > 0) ctx.drawImage(flash, pt.x-w/2, pt.y-h/2, w, h);
        }
      }
    });

    // Text popup for multi-line clears
    var firstCell = cells.find(function(c) { return c[1] >= 0; });
    if (firstCell) {
      var pos = hexCenter(Math.floor(GameConstants.COLS / 2), firstCell[1]);
      if (isTriple) {
        this.addTextPopup(pos.x, pos.y, t('triple'), THEME.color.triple, true, br.cellSize);
      } else if (linesCleared === 2) {
        this.addTextPopup(pos.x, pos.y, t('double'), THEME.color.text.primary, false, br.cellSize);
      }
    }

    // Confetti particles — palette-colored rainbow burst on triple (the new
    // top-tier reward), warm cream on doubles/singles.
    for (var si = 0; si < cells.length; si++) {
      var sc = cells[si][0], sr = cells[si][1];
      if (sr < 0) continue;
      var sparkPos = hexCenter(sc, sr);
      var particleCount = isTriple ? 2 : 1;
      for (var j = 0; j < particleCount; j++) {
        var pColor = isTriple
          ? PIECE_COLORS[CELEBRATION_PIECE_IDS[(Math.random() * CELEBRATION_PIECE_IDS.length) | 0]]
          : THEME.color.text.primary;
        this._addSparkle(
          sparkPos.x + (Math.random() - 0.5) * br.hexSize * 2,
          sparkPos.y,
          pColor,
          200 + Math.random() * 400,
          br.hexSize
        );
      }
    }
  }

  addHexLockFlash(br, blocks, pieceColor) {
    if (reducedMotion.matches || !blocks?.length) return;
    const points = blocks.filter(([,row]) => row >= 0 && row < GameConstants.VISIBLE_ROWS)
      .map(([col,row]) => ({...br._hexCenter(col,row)}));
    this.active.push({
      type:'landing', startTime:performance.now(), duration:155,
      render(ctx, progress) {
        if (progress >= 1 || br._clearing || br._rising) return;
        // A fast second lock must not paint over a newer stack.
        if (this.version == null) this.version = br._cachedGridVersion;
        if (this.version !== br._cachedGridVersion) return;
        const stamp = getHexStamp(br._styleTier, pieceColor, br._stampHeight);
        if (br._styleTier === STYLE_TIERS.NEON_FLAT) {
          // A single expanding echo on contact. The steady stack is static.
          ctx.save();
          ctx.globalAlpha = (1-progress) ** 2;
          ctx.strokeStyle = neonColor(pieceColor);
          ctx.lineWidth = Math.max(1, br.hexSize * .12);
          for (const pt of points) {
            hexPathRounded(ctx, pt.x, pt.y, br.hexSize*(.86+progress*.65), br.hexSize*.13);
            ctx.stroke();
          }
          ctx.restore();
          return;
        }
        const amount = br._styleTier === STYLE_TIERS.PILLOW ? .41 : .23;
        const compression = Math.sin(progress * Math.PI * 1.65) * (1-progress) * amount;
        const h = stamp.cssH * (1-compression);
        const w = stamp.cssW * (1+compression*0.26);
        for (const pt of points) {
          hexPath(ctx, pt.x, pt.y, br.hexSize);
          ctx.fillStyle = THEME.color.bg.card;
          ctx.fill();
          ctx.drawImage(stamp, pt.x-w/2, pt.y+stamp.cssH/2-h, w, h);
        }
      }
    });
  }

  addAttack(from, to, lines, color) {
    if (reducedMotion.matches || !from || !to) return;
    const stamp = getHexStamp(STYLE_TIERS.NORMAL, color, Math.min(from.hexH,to.hexH)*0.65);
    const x0 = from.x+from.boardWidth/2, x1 = to.x+to.boardWidth/2;
    const y0 = from.y+from.boardHeight, y1 = to.y+to.boardHeight;
    const arc = Math.min(110, to.boardHeight*0.18);
    this.active.push({
      type:'attack', startTime:performance.now(), duration:580,
      render(ctx, progress) {
        for (let i=0; i<Math.min(lines,3); i++) {
          const t = (progress-i*0.1)/0.8;
          if (t <= 0 || t >= 1) continue;
          ctx.save();
          ctx.translate(x0+(x1-x0)*t, y0+(y1-y0)*t-4*arc*t*(1-t));
          ctx.globalAlpha = Math.min(1,t*8,(1-t)*8);
          ctx.rotate(Math.PI*t);
          ctx.drawImage(stamp,-stamp.cssW/2,-stamp.cssH/2,stamp.cssW,stamp.cssH);
          ctx.restore();
        }
      }
    });
  }

  addTextPopup(x, y, text, color, hasGlow, cellSize) {
    var duration = THEME.timing.textPopup;
    var cs = cellSize ?? 30;
    var fontStr = '900 ' + (cs * 0.73) + 'px ' + getBrandFont();
    var highlightY = -cs * 0.03;

    this.active.push({
      type: 'textPopup',
      startTime: performance.now(),
      duration,
      x,
      y,
      text,
      color,
      hasGlow: hasGlow || false,
      fontStr,
      cs,
      highlightY,
      render(ctx, progress) {
        // Ease out for smooth motion
        var ease = 1 - Math.pow(1 - progress, 3);
        var alpha = progress < 0.8 ? 1 : 1 - (progress - 0.8) / 0.2;

        ctx.save();
        ctx.translate(this.x, this.y - ease * this.cs * 1.7);
        ctx.scale(progress < 0.15 ? 0.5 + (progress / 0.15) * 0.7 : 1.2 - ease * 0.2, progress < 0.15 ? 0.5 + (progress / 0.15) * 0.7 : 1.2 - ease * 0.2);
        ctx.globalAlpha = alpha;

        ctx.fillStyle = this.color;
        ctx.font = this.fontStr;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.text, 0, 0);

        // Cream inner highlight on the bigger-achievement popups.
        if (this.hasGlow) {
          ctx.fillStyle = 'rgba(247, 241, 232, 0.3)';
          ctx.fillText(this.text, 0, this.highlightY);
        }

        ctx.restore();
      }
    });
  }

  /**
   * Update animation state. Pass the RAF timestamp for consistent timing.
   * @param {number} timestamp - DOMHighResTimeStamp from requestAnimationFrame
   */
  update(timestamp) {
    var arr = this.active;
    var write = 0;
    for (var i = 0; i < arr.length; i++) {
      var anim = arr[i];
      // Prune animations that completed on the previous frame (already rendered at progress=1)
      if (anim._progress >= 1) continue;
      var elapsed = timestamp - anim.startTime;
      var progress = Math.max(0, Math.min(elapsed / anim.duration, 1));
      anim._progress = progress;
      if (anim.update) anim.update(progress);
      arr[write++] = anim; // keep even if progress===1 so render() draws the final frame
    }
    arr.length = write;
  }

  /**
   * Render all active animations. Pass the RAF timestamp for consistent timing.
   * @param {number} timestamp - DOMHighResTimeStamp from requestAnimationFrame
   */
  render(timestamp) {
    var ctx = this.ctx;
    var arr = this.active;
    for (var i = 0; i < arr.length; i++) {
      var anim = arr[i];
      if (anim.render) {
        anim.render(ctx, anim._progress ?? 0);
      }
    }
  }


}

// Capture just the winning stack before showScreen replaces its layout.
// The short-lived overlay never participates in input or the render cache.
function celebrateWinner(br, grid) {
  if (reducedMotion.matches || !br || !grid) return;
  const cells = [];
  grid.forEach((row,r) => row.forEach((id,c) => {
    if (!id) return;
    const pos = br._hexCenter(c,r);
    cells.push({
      x:pos.x, y:pos.y, vx:(c-4)*55 + 110*Math.sin(r*9+c),
      vy:240 + (r*61+c*43)%250,
      stamp:getHexStamp(br._styleTier,PIECE_COLORS[id],br._stampHeight)
    });
  }));
  if (!cells.length) return;
  const layer = document.createElement('canvas');
  layer.className = 'winner-burst';
  layer.width = window.innerWidth;
  layer.height = window.innerHeight;
  const brush = layer.getContext('2d');
  resultsScreen.prepend(layer);
  const start = performance.now();
  function paint(now) {
    const t = Math.max(0,(now-start)/820);
    if (t >= 1 || currentScreen !== SCREEN.RESULTS) { layer.remove(); return; }
    brush.clearRect(0,0,layer.width,layer.height);
    for (const p of cells) {
      brush.save();
      brush.globalAlpha = (1-t)*(1-t);
      brush.translate(p.x+t*p.vx,p.y-t*p.vy+420*t*t);
      brush.rotate(t*p.vx/50);
      const stamp=p.stamp;
      brush.drawImage(stamp,-stamp.cssW/2,-stamp.cssH/2,stamp.cssW,stamp.cssH);
      brush.restore();
    }
    requestAnimationFrame(paint);
  }
  requestAnimationFrame(paint);
}

window.Animations = Animations;
