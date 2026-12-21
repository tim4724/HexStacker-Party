'use strict';

// The web display paints one sheet when the core asks for it. The TV
// build runs these same painters ahead of time for both resolutions.
const DisplayAtlas = (function () {
  // Tile heights in px. Minification blurs the one-pixel outline of the ghost even
  // on a much denser ladder. Keep a rung within .75 px of every board tile at
  // 1080p (web, Android TV, Apple TV) and on a 4K Apple TV. See scene_check.cc.
  // The larger page needs the smaller sizes only for previews and effects.
  const LADDER_1X = [16, 19, 22.4, 25, 26.9, 29.4, 32.2, 35.4, 40, 44, 45.7, 48.5, 51.4, 53.1, 55.7];
  const LADDER_FULL = [16, 19, 22.4, 26.4, 31.1, 37.1, 43, 49.8, 54.3, 64.9, 80.7, 90.6, 103.8, 128];
  // Confetti is a few pixels tall, far below the ladder.
  const SPARKS = [2, 2.8, 4, 5.7, 8, 11.3];
  const PAGES = [
    { name: 'atlas-1x', width: 1536, ladder: LADDER_1X },
    { name: 'atlas-full', width: 2048, ladder: LADDER_FULL },
  ];

  // All dimensions are in sheet pixels. The C++ scene chooses the page and
  // samples the rectangles emitted from this same layout by scripts/bake-atlas.mjs.
  function layout(name) {
    const { width, ladder } = PAGES.find(page => page.name === name);
    // Cell values: 1 to 6 the pieces, 9 garbage.
    const cells = [1, 2, 3, 4, 5, 6, 9];
    const senders = [...PLAYER_COLORS, THEME.color.text.primary];
    // The lattice hexagon against the tile that leaves the gap between blocks.
    const hexSize = GameConstants.computeHexSize(1);
    const lattice = hexSize / (hexSize - THEME.size.blockGap * 2 / _SQRT3);

    const sprites = [];
    const add = (w, h, draw) => {
      const rect = [0, 0, w, h];
      sprites.push({ rect, draw, order: sprites.length });
      return rect;
    };
    const stamp = (tier, color, tile) => {
      const [w, h] = hexStampSize(tier, tile);
      return add(w, h, c => paintHexStamp(c, tier, color, tile, w, h));
    };
    // A white sprite, tinted by the renderer. Its size differs from the tile's by
    // whole pixels on every side: both snap to the same pixel around one centre.
    const white = (tile, reach, draw) => {
      const cr = tile / _SQRT3;
      const pad = Math.ceil(reach * cr) + 2;
      const w = Math.ceil(2 * cr) + pad * 2, h = Math.ceil(tile) + pad * 2;
      return add(w, h, c => {
        c.fillStyle = c.strokeStyle = '#fff';
        draw(c, w / 2, h / 2, cr);
      });
    };
    const flatHex = (tile) => white(tile, 0, (c, x, y, cr) => { hexPath(c, x, y, cr); c.fill(); });

    const rungs = ladder.map((tile) => ({
      tile,
      tiles: Object.values(STYLE_TIERS).map((tier) =>
        Array.from({ length: 10 }, (_, cell) => cells.includes(cell) ? stamp(tier, TILE_COLORS[cell], tile) : null)),
      senders: Object.values(STYLE_TIERS).map((tier) => senders.map((color) => stamp(tier, color, tile))),
      ghost: stamp('ghost', '#ffffff', tile),
      hex: flatHex(tile),
      socket: white(tile, 0, (c, x, y, cr) => { hexPathRounded(c, x, y, cr, cr * .31); c.fill(); }),
      neonSocket: white(tile, .15, (c, x, y, cr) => {
        hexPathRounded(c, x, y, cr * lattice, cr * .13);
        c.lineWidth = Math.max(1, tile * THEME.stroke.neonGrid);
        c.stroke();
      }),
      preview: white(tile, .1, (c, x, y, cr) => {
        hexPath(c, x, y, cr * lattice);
        c.globalAlpha = .2;
        c.fill();
        c.globalAlpha = .4;
        c.lineWidth = tile * THEME.stroke.grid;
        c.stroke();
      }),
      nearClear: white(tile, .05, (c, x, y, cr) => {
        hexPath(c, x, y, cr);
        c.lineWidth = tile * THEME.stroke.grid * 1.5;
        c.stroke();
      }),
      ring: white(tile, .1, (c, x, y, cr) => {
        hexPathRounded(c, x, y, cr, cr * .2);
        c.lineWidth = cr * .14;
        c.stroke();
      }),
      chevrons: white(tile, 0, (c, x, y) => {
        c.lineJoin = c.lineCap = 'round';
        c.beginPath();
        for (const dy of [-.17, .11]) {
          c.moveTo(x - tile * .27, y + tile * (dy + .11));
          c.lineTo(x, y + tile * (dy - .11));
          c.lineTo(x + tile * .27, y + tile * (dy + .11));
        }
        for (const [color, w] of [['#10182c', .21], ['#ff4248', .12]]) {
          c.strokeStyle = color;
          c.lineWidth = tile * w;
          c.stroke();
        }
      }),
      discRadius: tile * .75,
      disc: (() => {
        const side = 2 * Math.ceil(tile * .75) + 4;
        return add(side, side, c => {
          c.fillStyle = '#fff';
          c.beginPath();
          c.arc(side / 2, side / 2, tile * .75, 0, 2 * Math.PI);
          c.fill();
        });
      })(),
    }));
    const sparks = SPARKS.map((tile) => ({ tile, hex: flatHex(tile) }));
    const whiteTexel = add(4, 4, c => {
      c.fillStyle = '#fff';
      c.fillRect(0, 0, 4, 4);
    });

    // Shelves, tallest sprites first, one transparent pixel around each.
    let x = 1, y = 1, shelf = 0;
    // Older TV browsers may reorder equal heights in Array.sort. Their
    // rectangles must still match the C++ table baked in Chromium.
    sprites.sort((a, b) => b.rect[3] - a.rect[3] || a.order - b.order);
    for (const { rect } of sprites) {
      const [, , w, h] = rect;
      if (x + w + 1 > width) { x = 1; y += shelf + 1; shelf = 0; }
      rect[0] = x;
      rect[1] = y;
      x += w + 1;
      shelf = Math.max(shelf, h);
    }
    return { name, width, height: y + shelf + 1, rungs, sparks, white: whiteTexel, sprites };
  }

  // Allocate one canvas for the requested page. Each painter gets its own
  // coordinates, clip and drawing state. Only the finished canvas survives.
  function paint(name) {
    const { width, height, sprites } = layout(name);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    if (!c) return null;
    for (const { rect: [x, y, w, h], draw } of sprites) {
      c.save();
      c.translate(x, y);
      c.beginPath();
      c.rect(0, 0, w, h);
      c.clip();
      draw(c);
      c.restore();
    }
    return c.isContextLost?.() ? null : canvas;
  }

  return { names: PAGES.map(page => page.name), layout, paint };
})();
