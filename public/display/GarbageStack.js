'use strict';

// One marker per row, oldest at the bottom. Read the engine queue directly:
// a paused match, a partial defence and a rekey all change the same batches
// that determine where the flying pieces land and how far each face has filled.
class GarbageStack {
  constructor(ui) {
    this.x = ui.left - ui.d * (ui.side ? .9 : .57);
    this.bottom = ui.bottom - ui._hexH * .25;
    // In side layouts the Hold tray shares this column. Fit even a large
    // backlog in the available height without moving the board.
    this.height = this.bottom - ui.top - (ui.side ? 3.25 * ui.d : 0);
    this.pitch = ui._hexH * (ui.side ? 1 : .86);
    // Defence events arrive after the queue shrinks. Keep the last
    // painted positions, including compression and gaps between attacks.
    this.centers = [];
    this.drawnPitch = this.pitch;
  }

  draw(ctx, ready, queue, rise) {
    let count = ready;
    for (const batch of queue) count += batch.lines;
    if (!count) return false;

    const gaps = Math.max(0, queue.length + (ready ? 1 : 0) - 1);
    const pitch = Math.min(this.pitch, this.height / (count + .17 * gaps + rise));
    this.drawnPitch = pitch;
    this.centers.length = 0;
    const size = pitch * .86;
    const gray = getHexStamp(STYLE_TIERS.NORMAL, TILE_COLORS[GameConstants.GARBAGE_CELL], size);
    let y = this.bottom - pitch * (.5 + rise);
    for (let i = 0; i < ready; i++, y -= pitch) {
      this.centers.push(y);
      this.drawReady(ctx, y, gray, size);
    }

    let flying = false;
    for (const batch of queue) {
      if (ready || batch !== queue[0]) y -= .17 * pitch;
      const from = boardRenderers[playerOrder.indexOf(batch.senderId)];
      const color = from?.accentColor || THEME.color.text.primary;
      const stamp = getHexStamp(STYLE_TIERS.NORMAL, color, size);
      const left = batch.msLeft;
      const flight = from && !reducedMotion.matches && left > GameConstants.GARBAGE_COUNTDOWN_MS;
      const fill = Math.max(0, 1 - left / GameConstants.GARBAGE_COUNTDOWN_MS);
      for (let i = 0; i < batch.lines; i++, y -= pitch) {
        this.centers.push(y);
        if (flight) {
          flying = true;
          const progress = (GameConstants.GARBAGE_DELAY_MS - left) / GameConstants.GARBAGE_FLIGHT_MS;
          this.drawFlight(ctx, y, stamp, from, progress, i, batch.lines);
        } else {
          this.drawCountdown(ctx, y, stamp, gray, size, fill);
        }
      }
    }
    return flying;
  }

  drawFlight(ctx, y, stamp, from, progress, index, count) {
    // Stagger the launches but land the last hex exactly at countdown start.
    const stagger = .1 * (count - 1);
    const t = Math.min(1, (progress - index * .1) / (1 - stagger));
    if (t <= 0) return;
    const x0 = from.x + from.boardWidth / 2;
    const y0 = from.y + from.boardHeight;
    const arc = Math.min(100, from.boardHeight * .18);
    const scale = .76 + .24 * t;
    ctx.save();
    ctx.translate(x0 + (this.x - x0) * t, y0 + (y - y0) * t - 4 * arc * t * (1 - t));
    ctx.rotate(Math.PI * (t - 1));
    ctx.scale(scale, scale);
    ctx.drawImage(stamp, -stamp.cssW/2, -stamp.cssH/2, stamp.cssW, stamp.cssH);
    ctx.restore();
  }

  drawCountdown(ctx, y, stamp, gray, size, fill) {
    const x = this.x - stamp.cssW/2, top = y - stamp.cssH/2;
    ctx.drawImage(stamp, x, top, stamp.cssW, stamp.cssH);
    if (!fill) return;
    const edge = y + size * (.5 - fill);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, edge, stamp.cssW, size * fill);
    ctx.clip();
    ctx.drawImage(gray, x, top, gray.cssW, gray.cssH);
    // Keep the boundary legible for player colors close to garbage gray.
    hexPathRounded(ctx, this.x, y - size*.04, size*.51, size*.13);
    ctx.clip();
    ctx.fillStyle = 'rgba(16,24,44,.68)';
    ctx.fillRect(x, edge, stamp.cssW, size*.05);
    ctx.restore();
  }

  drawReady(ctx, y, stamp, size) {
    const x = this.x;
    ctx.drawImage(stamp, x - stamp.cssW/2, y - stamp.cssH/2, stamp.cssW, stamp.cssH);
    ctx.save();
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 2; i++) {
      const cy = y + (i * .28 - .17) * size;
      ctx.moveTo(x - size*.27, cy + size*.11);
      ctx.lineTo(x, cy - size*.11);
      ctx.lineTo(x + size*.27, cy + size*.11);
    }
    ctx.lineWidth = size*.21;
    ctx.strokeStyle = '#10182c';
    ctx.stroke();
    ctx.lineWidth = size*.12;
    ctx.strokeStyle = '#ff4248';
    ctx.stroke();
    ctx.restore();
  }
}
