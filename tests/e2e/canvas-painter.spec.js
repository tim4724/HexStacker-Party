// @ts-check
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

// native/render/canvas.js against the rules of a GPU, which are Filament's on the TVs: a
// pixel belongs to a quad that covers its centre, its texel is mixed from four, times the
// colour, laid over what is there. Every kind of quad that hex::Quads makes.
test('the canvas paints the quads as a GPU does', async ({ page }) => {
  const library = fs.readFileSync(path.join(__dirname, '../../native/render/canvas.js'), 'utf8');
  await page.setContent('<canvas id="board" width="200" height="120"></canvas>');
  await page.addScriptTag({ content: `
    var HEAPU8 = new Uint8Array(1 << 18), lib, HexCanvas, UTF8ToString = () => '#board';
    function addToLibrary(library) { lib = library; HexCanvas = library.$HexCanvas; }
    ${library}` });
  const off = await page.evaluate(() => {
    const { lib, HEAPU8 } = /** @type {any} */ (window);
    const W = 200, H = 120, SHEET = 64;

    // A coloured tile, a white disc and a white patch, each in a margin, like a page of the atlas.
    const sheet = new Uint8ClampedArray(SHEET * SHEET * 4);
    const put = (x, y, rgba) => sheet.set(rgba, (y * SHEET + x) * 4);
    const round = (x, y, r) => Math.max(0, Math.min(1, r + .5 - Math.hypot(x - 15.5, y - 15.5)));
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        put(x, y, [x * 8, y * 8, 160, 255 * round(x, y, 12)]);
        put(x + 32, y, [255, 255, 255, 255 * round(x, y, 14)]);
      }
    }
    for (let y = 40; y < 48; y++) for (let x = 4; x < 12; x++) put(x, y, [255, 255, 255, 255]);
    const TILE = [0, 0, 32, 32], DISC = [32, 0, 32, 32], WHITE = [8, 44, 0, 0];

    const quads = [];
    const opacity = (a) => Array(4).fill(Math.round(a * 255));
    const tint = (r, g, b, a) => [r * a, g * a, b * a, 255 * a].map(Math.round);
    const rect = (x0, y0, x1, y1, [u, v, w, h], color) => quads.push({
      xy: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], uv: [[u, v], [u + w, v], [u + w, v + h], [u, v + h]], color
    });
    const turned = (cx, cy, scale, angle, [u, v, w, h], color) => quads.push({
      xy: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [
        cx + scale * (x * w / 2 * Math.cos(angle) - y * h / 2 * Math.sin(angle)),
        cy + scale * (x * w / 2 * Math.sin(angle) + y * h / 2 * Math.cos(angle))]),
      uv: [[u, v], [u + w, v], [u + w, v + h], [u, v + h]], color
    });
    const hexagon = (x, y, color) => {
      const uv = Array(4).fill(WHITE.slice(0, 2));
      quads.push({ xy: [[x + 5.2, y], [x + 15.2, y], [x + 20.4, y + 9.3], [x, y + 9.3]], uv, color },
        { xy: [[x, y + 9.3], [x + 20.4, y + 9.3], [x + 15.2, y + 18.6], [x + 5.2, y + 18.6]], uv, color });
    };

    rect(1.3, 1.6, 60.4, 70.3, WHITE, tint(35, 48, 80, 1));            // a plate between pixels
    rect(4, 4, 36, 36, TILE, opacity(1));                              // whole, pixel by pixel
    rect(40, 4, 65.6, 29.6, TILE, opacity(.76));                       // smaller and faded
    rect(70, 4, 102, 17, [0, 0, 32, 13], opacity(1));                  // cut
    rect(70, 17, 102, 36, [0, 13, 32, 19], opacity(.5));               // and the rest of it
    rect(106, 4, 138, 36, DISC, tint(255, 118, 102, 1));               // tinted
    rect(142, 4, 167, 29, DISC, tint(255, 245, 223, .6));              // tinted, faded and smaller
    rect(170, 4, 195, 29, DISC, tint(255, 245, 223, .61));             // the next step of a pulse
    const xs = [4.3, 14.3, 60.7, 70.7], ys = [40.4, 50.4, 70.2, 80.2], us = [32, 48, 48, 64], vs = [0, 16, 16, 32];
    for (let j = 0; j < 3; j++) {                                      // a rounded rectangle
      for (let i = 0; i < 3; i++) rect(xs[i], ys[j], xs[i + 1], ys[j + 1], [us[i], vs[j], us[i + 1] - us[i], vs[j + 1] - vs[j]], tint(90, 127, 255, 1));
    }
    rect(160, 60, 192, 92, DISC, tint(255, 145, 102, 1));              // nearly the first tint
    turned(95, 60, .9, .7, TILE, opacity(.8));
    turned(130, 60, .8, 2.5, DISC, tint(64, 223, 199, .9));
    for (let i = 0; i < 6; i++) hexagon(20.3 + i * 15.2, 86.4 + (i % 2) * 9.3, tint(255, 255, 255, .5));   // side by side

    // ---- by the rules
    const expected = new Float64Array(W * H * 3).map((_, i) => [0x14, 0x1C, 0x33][i % 3]);
    const texel = (u, v, c) => {
      const at = (Math.min(SHEET - 1, Math.max(0, v)) * SHEET + Math.min(SHEET - 1, Math.max(0, u))) * 4;
      return c < 3 ? sheet[at + c] * sheet[at + 3] / 255 : sheet[at + 3];
    };
    const inHexagon = new Uint8Array(W * H);
    for (const { xy, uv, color } of quads) {
      const [[x0, y0], [x1, y1], , [x3, y3]] = xy, ax = x1 - x0, ay = y1 - y0, bx = x3 - x0, by = y3 - y0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const px = x + .5, py = y + .5;
          const sides = xy.map(([fx, fy], i) => {
            const [tx, ty] = xy[(i + 1) % 4];
            return ((tx - fx) * (py - fy) - (ty - fy) * (px - fx)) / Math.hypot(tx - fx, ty - fy);
          });
          const plain = uv[0][0] === uv[2][0] && uv[0][1] === uv[2][1];
          if (Math.min(...sides) < 0) continue;
          if (plain && x0 !== x3) inHexagon[y * W + x] = 1;
          const s = ((px - x0) * by - (py - y0) * bx) / (ax * by - ay * bx), t = ((py - y0) * ax - (px - x0) * ay) / (ax * by - ay * bx);
          const u = plain ? 8 : uv[0][0] + s * (uv[1][0] - uv[0][0]) - .5, v = plain ? 44 : uv[0][1] + t * (uv[3][1] - uv[0][1]) - .5;
          const fu = Math.floor(u), fv = Math.floor(v), du = u - fu, dv = v - fv;
          const mixed = (c) => (texel(fu, fv, c) * (1 - du) + texel(fu + 1, fv, c) * du) * (1 - dv)
            + (texel(fu, fv + 1, c) * (1 - du) + texel(fu + 1, fv + 1, c) * du) * dv;
          const alpha = mixed(3) * color[3] / 255 / 255;
          for (let c = 0; c < 3; c++) {
            const at = (y * W + x) * 3 + c;
            expected[at] = mixed(c) * color[c] / 255 + expected[at] * (1 - alpha);
          }
        }
      }
    }

    // ---- by the painter, from the bytes of hex::Vertex
    const view = new DataView(HEAPU8.buffer);
    quads.forEach(({ xy, uv, color }, q) => xy.forEach(([x, y], i) => {
      const at = 1024 + q * 64 + i * 16;
      view.setFloat32(at, x / W * 2 - 1, true);
      view.setFloat32(at + 4, 1 - y / H * 2, true);
      view.setUint16(at + 8, uv[i][0] / SHEET * 65535 + .5, true);
      view.setUint16(at + 10, uv[i][1] / SHEET * 65535 + .5, true);
      HEAPU8.set(color, at + 12);
    }));
    HEAPU8.set(sheet, 1 << 17);
    lib.hexCanvasAttach(0);
    lib.hexCanvasSheet(0, SHEET, SHEET);
    lib.hexCanvasPixels(0, 0, 0, SHEET, SHEET, 1 << 17);
    const context = /** @type {HTMLCanvasElement} */ (document.getElementById('board')).getContext('2d');
    const around = [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1];
    const worst = () => {
      const { data } = context.getImageData(0, 0, W, H);
      let most = 0, where = [], seam = 0;
      for (let i = 0; i < W * H; i++) {
        // A canvas smooths the rim of the hexagons. Where two of them meet is none.
        if (around.some((by) => inHexagon[i + by] !== inHexagon[i])) continue;
        for (let c = 0; c < 3; c++) {
          const by = Math.abs(data[i * 4 + c] - expected[i * 3 + c]);
          if (by > most) [most, where] = [by, [i % W, Math.floor(i / W)]];
          if (inHexagon[i]) seam = Math.max(seam, by);
        }
      }
      return { most, where, seam };
    };
    lib.hexCanvasClear(0x141C33);
    lib.hexCanvasDraw(0, 1024, quads.length);
    const direct = worst();
    // A board at rest takes the way over a canvas of its own.
    // Other quads lay after the first seven, which it keeps.
    lib.hexCanvasClear(0x141C33);
    lib.hexCanvasLayer(3, 1024, 9, 7, 1, 1, 198, 118);
    lib.hexCanvasLayer(3, 1024, quads.length, 7, 1, 1, 198, 118);
    lib.hexCanvasStamp(3);
    return { direct, layer: worst() };
  });
  for (const { most, where, seam } of [off.direct, off.layer]) {
    expect(most, `at ${where}`).toBeLessThan(20);   // a steep edge, scaled: a browser mixes texels in coarser steps
    expect(seam).toBeLessThan(4);
  }
});
