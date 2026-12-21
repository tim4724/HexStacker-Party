'use strict';

// =====================================================================
// Display Text: draws the strings and QR codes the core asks for. Which, where
// and how big is decided there; what the bitmap has to look like is written in
// native/scene/hex/text_slots.h.
// =====================================================================

const DisplayText = (function () {
  let pen;
  function init() {
    if (pen) return;
    pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!pen) throw new Error('No 2D context for board text');
    pen.canvas.addEventListener('contextrestored', () => DisplayCore.event(HEX_EV.RETEXT));
  }

  function partText(part) {
    switch (part.key) {
      case undefined: return part.lit;
      case 'hud_level': return t('hud_level', { level: part.n });
      case 'n_lines': return t('n_lines', { count: part.n });
      case 'hud_hold':
      case 'hud_next':
      case 'hud_empty':
      case 'ko':
      case 'double':
      case 'triple':
      case 'disconnected':
      case 'scan_to_rejoin': return t(part.key);
    }
  }

  // Returns the y of the baseline.
  function drawText(request) {
    const text = request.parts.map(partText).join('');
    const style = () => {
      pen.font = request.weight + ' ' + request.px + 'px ' + getBrandFont();
      pen.letterSpacing = request.spacing * request.px + 'px';
    };
    style();
    const size = pen.measureText(text);
    const margin = 2 + Math.ceil(request.outline);
    // Older canvases report only the width. Fall back to Outfit's metrics
    // (also used in text_slots.cc) so the bitmap still has a height.
    const ascent = Math.ceil(Math.max(size.fontBoundingBoxAscent ?? request.px, size.actualBoundingBoxAscent ?? 0));
    const descent = Math.ceil(Math.max(size.fontBoundingBoxDescent ?? request.px * .26, size.actualBoundingBoxDescent ?? 0));
    pen.canvas.width = Math.ceil(size.width) + 2 * margin;
    pen.canvas.height = ascent + descent + 2 * margin;
    style();   // the new size has reset it
    if (request.outline) {
      pen.strokeStyle = THEME.color.bg.board;
      pen.lineWidth = 2 * request.outline;
      pen.lineJoin = 'round';
      pen.strokeText(text, margin, margin + ascent);
    }
    pen.fillStyle = request.color;
    pen.fillText(text, margin, margin + ascent);
    return margin + ascent;
  }

  function drawQR(request) {
    const px = request.px;
    const { size, modules } = buildQRMatrix(request.qr);
    // Every cell on whole pixels, some a pixel wider: the code fills its square and stays sharp.
    const edge = (i) => Math.round(i * px / size);
    pen.canvas.width = pen.canvas.height = px;
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, px, px);
    pen.fillStyle = '#000';
    for (let i = 0; i < modules.length; i++) {
      const col = i % size, row = (i - col) / size;
      if (modules[i]) pen.fillRect(edge(col), edge(row), edge(col + 1) - edge(col), edge(row + 1) - edge(row));
    }
    return 0;
  }

  // { width, height, baseline, pixels }, the pixels premultiplied RGBA.
  function rasterise(request) {
    const baseline = request.qr ? drawQR(request) : drawText(request);
    const { width, height } = pen.canvas;
    const pixels = pen.getImageData(0, 0, width, height).data;
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = i; c < i + 3; c++) pixels[c] = pixels[c] * pixels[i + 3] / 255;   // clamped arrays round
    }
    return { width, height, baseline, pixels };
  }

  return { init, rasterise };
})();
