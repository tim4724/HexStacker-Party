// The painting half of host_canvas.cc: the quads of hex::Quads on a 2D canvas. The
// picture has to be the one Filament draws on the TVs, so an upright edge falls on
// whole pixels by the rule of a GPU (a pixel belongs to the quad that covers its
// centre) instead of being smoothed. tests/e2e/canvas-painter.spec.js holds it to that.
addToLibrary({
  $HexCanvas: {
    ctx: null,
    sheets: [],   // 0: the atlas page, 1: the strings
    layers: [],   // the boards at rest, each on a canvas of its own

    blank(width, height) {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.canvas.width = width;
      ctx.canvas.height = height;
      return ctx;
    },

    // `at`: hex::Vertex, 16 bytes, four to a quad, clockwise from the top left. (left,
    // top) of the surface lies on the origin of `ctx`.
    draw(ctx, sheet, at, count, left, top) {
      const { width, height } = HexCanvas.ctx.canvas, source = sheet.ctx.canvas;
      const xy = new Float32Array(HEAPU8.buffer, at, count * 16);
      const uv = new Uint16Array(HEAPU8.buffer, at, count * 32);
      const bytes = new Uint8Array(HEAPU8.buffer, at, count * 64);
      // What was whole before it went through the vertex is whole again.
      const x = (q, i) => Math.round((xy[q * 16 + i * 4] + 1) / 2 * width * 64) / 64 - left;
      const y = (q, i) => Math.round((1 - xy[q * 16 + i * 4 + 1]) / 2 * height * 64) / 64 - top;
      const u = (q, i) => Math.round(uv[q * 32 + i * 8 + 4] / 65535 * source.width * 8) / 8;
      const v = (q, i) => Math.round(uv[q * 32 + i * 8 + 5] / 65535 * source.height * 8) / 8;
      const pixel = (edge) => Math.ceil(edge - .5);
      const color = (q) => bytes[q * 64 + 12] << 24 | bytes[q * 64 + 13] << 16 | bytes[q * 64 + 14] << 8 | bytes[q * 64 + 15];
      const plain = (q) => u(q, 0) === u(q, 2) && v(q, 0) === v(q, 2);

      for (let q = 0; q < count; q++) {
        const c = q * 64 + 12, r = bytes[c], g = bytes[c + 1], b = bytes[c + 2], a = bytes[c + 3];
        if (!a) continue;
        ctx.globalAlpha = a / 255;
        const x0 = x(q, 0), y0 = y(q, 0), x1 = x(q, 1), y1 = y(q, 1), x2 = x(q, 2), y2 = y(q, 2), x3 = x(q, 3), y3 = y(q, 3);
        const upright = x0 === x3 && x1 === x2 && y0 === y1 && y2 === y3;
        let u0 = u(q, 0), v0 = v(q, 0), w = u(q, 2) - u0, h = v(q, 2) - v0;

        if (!w && !h) {   // one white texel: a plain area
          ctx.fillStyle = `rgb(${HexCanvas.straight(r, g, b, a)})`;
          if (upright) {
            ctx.fillRect(pixel(x0), pixel(y0), pixel(x1) - pixel(x0), pixel(y2) - pixel(y0));
            continue;
          }
          // Neighbours of one colour in one path, or their common edges would show.
          ctx.beginPath();
          for (;; q++) {
            ctx.moveTo(x(q, 0), y(q, 0));
            for (let i = 1; i < 4; i++) ctx.lineTo(x(q, i), y(q, i));
            const next = q + 1;
            if (next === count || !plain(next) || color(next) !== color(q) || x(next, 0) === x(next, 3)) break;
          }
          ctx.fill();
          continue;
        }

        // The side of a rounded rectangle: one row or column of texels, stretched.
        if (!w) { u0 -= .5; w = 1; }
        if (!h) { v0 -= .5; h = 1; }
        let image = source;
        if (r !== a || g !== a || b !== a) {
          const tint = HexCanvas.tint(sheet, u0, v0, w, h, r, g, b, a);
          image = tint.canvas;
          u0 -= tint.left;
          v0 -= tint.top;
        }
        if (upright) {
          const px = pixel(x0), py = pixel(y0), pw = pixel(x1) - px, ph = pixel(y2) - py;
          const sx = w / (x1 - x0), sy = h / (y2 - y0);
          if (pw > 0 && ph > 0) ctx.drawImage(image, u0 + (px - x0) * sx, v0 + (py - y0) * sy, pw * sx, ph * sy, px, py, pw, ph);
        } else {
          ctx.setTransform((x1 - x0) / w, (y1 - y0) / w, (x3 - x0) / h, (y3 - y0) / h, x0, y0);
          ctx.drawImage(image, u0, v0, w, h, 0, 0, w, h);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
      }
      ctx.globalAlpha = 1;
    },

    // Without the opacity that a colour was multiplied with.
    straight: (r, g, b, a) => [r, g, b].map((c) => Math.round(c * 255 / a)),

    // A canvas has no tint of its own: the white part of the sheet, painted once in the
    // colour and kept. A faded colour has lost bits, so one that gives the same bytes
    // at this opacity will do.
    tint(sheet, u, v, w, h, r, g, b, a) {
      const key = ((u * 8 * 32768 + v * 8) * 1024 + w * 2) * 1024 + h * 2;
      let tints = sheet.tints.get(key);
      if (!tints) sheet.tints.set(key, tints = []);
      const same = (kept, c) => Math.abs(kept * a / 255 - c) < 1;
      let tint = tints.find((t) => same(t.rgb[0], r) && same(t.rgb[1], g) && same(t.rgb[2], b));
      if (tint) return tint;
      // With the texels around it, which its edges are mixed with.
      const left = Math.floor(u) - 1, top = Math.floor(v) - 1;
      const ctx = HexCanvas.blank(Math.ceil(u + w) + 1 - left, Math.ceil(v + h) + 1 - top);
      ctx.drawImage(sheet.ctx.canvas, -left, -top);
      ctx.globalCompositeOperation = 'source-in';
      const rgb = HexCanvas.straight(r, g, b, a);
      ctx.fillStyle = `rgb(${rgb})`;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      tint = { canvas: ctx.canvas, left, top, rgb };
      tints.push(tint);
      return tint;
    }
  },

  hexCanvasAttach__deps: ['$HexCanvas', '$UTF8ToString'],
  hexCanvasAttach: (selector) => {
    HexCanvas.ctx = document.querySelector(UTF8ToString(selector))?.getContext('2d', { alpha: false });
    return HexCanvas.ctx ? 1 : 0;
  },

  hexCanvasDetach__deps: ['$HexCanvas'],
  hexCanvasDetach: () => {
    HexCanvas.ctx = null;
    HexCanvas.sheets = [];
    HexCanvas.layers = [];
  },

  hexCanvasSheet__deps: ['$HexCanvas'],
  hexCanvasSheet: (index, width, height) => {
    HexCanvas.sheets[index] = { ctx: HexCanvas.blank(width, height), tints: new Map() };
  },

  // Straight RGBA, as a canvas takes it.
  hexCanvasPixels__deps: ['$HexCanvas'],
  hexCanvasPixels: (index, x, y, width, height, rgba) => {
    const pixels = new ImageData(width, height);
    pixels.data.set(HEAPU8.subarray(rgba, rgba + width * height * 4));
    HexCanvas.sheets[index].ctx.putImageData(pixels, x, y);
  },

  hexCanvasClear__deps: ['$HexCanvas'],
  hexCanvasClear: (rgb) => {
    const { ctx } = HexCanvas;
    ctx.fillStyle = '#' + rgb.toString(16).padStart(6, '0');
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  },

  hexCanvasDraw__deps: ['$HexCanvas'],
  hexCanvasDraw: (index, quads, count) => HexCanvas.draw(HexCanvas.ctx, HexCanvas.sheets[index], quads, count, 0, 0),

  // Paints a layer of `width` by `height` pixels at (left, top) anew.
  hexCanvasLayer__deps: ['$HexCanvas'],
  hexCanvasLayer: (layer, quads, count, left, top, width, height) => {
    const kept = HexCanvas.layers[layer] ||= { ctx: HexCanvas.blank(0, 0) };
    Object.assign(kept, { left, top });
    kept.ctx.canvas.width = width;   // clears it, too
    kept.ctx.canvas.height = height;
    HexCanvas.draw(kept.ctx, HexCanvas.sheets[0], quads, count, left, top);
  },

  hexCanvasStamp__deps: ['$HexCanvas'],
  hexCanvasStamp: (layer) => {
    const { ctx, left, top } = HexCanvas.layers[layer];
    HexCanvas.ctx.drawImage(ctx.canvas, left, top);
  }
});
