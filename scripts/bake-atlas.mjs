// Bakes the sprites of the native renderer with the web's own tile painters
// (public/shared/CanvasUtils.js): every sprite once per rung of a ladder of
// tile sizes, so the renderer only ever minifies a true vector render a little.
// The PNGs hold straight alpha: premultiply after decoding.
//
// Usage:
//   node scripts/bake-atlas.mjs            write native/art/** and atlas_table.h
//   node scripts/bake-atlas.mjs --check    stale inputs, edited outputs, then a repaint
//
// Anti-aliasing differs between Chromium builds and compressed bytes between zlib
// versions, so a repaint is only comparable on the toolchain named in the stamp.
// Elsewhere --check stops after the hashes, which need no browser (staleAtlas(),
// for npm test).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants as zlib, crc32, deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAINTERS = ['server/constants.js', 'public/shared/theme.js', 'public/shared/CanvasUtils.js'];
const INPUTS = [...PAINTERS, 'scripts/bake-atlas.mjs'];
const STAMP = 'native/art/ATLAS_STAMP.json';
const TABLE = 'native/scene/hex/atlas_table.h';

// Tile heights in px. Minification blurs the one-pixel outline of the ghost even
// on a much denser ladder, so a rung sits at, or under .75 px above, every board
// tile of 1 to 8 players at 1080p: web, Android TV (5 % overscan) and tvOS (safe
// area). The renderer draws those at scale 1.
const LADDER_1X = [16, 19, 22.4, 24.9, 27.1, 29.5, 32.5, 35.4, 40.4, 44.9, 46.4, 51.5];
// Above 1080p the same holds for a 4K Apple TV. Other sizes (1440p, HiDPI and 4K
// browser windows) are minified by up to 1.23, which softens only the ghost's outline.
const LADDER_FULL = [...LADDER_1X, 54.1, 65, 80, 91.7, 108, 128];
// Confetti is a few pixels tall, far below the ladder.
const SPARKS = [2, 2.8, 4, 5.7, 8, 11.3];
const PAGES = [
  { name: 'atlas-1x', width: 1024, ladder: LADDER_1X },
  { name: 'atlas-full', width: 2048, ladder: LADDER_FULL },
];

const read = (rel) => readFileSync(join(root, rel));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function inputHash() {
  const h = createHash('sha256');
  for (const rel of INPUTS) h.update(rel + '\n').update(read(rel));
  return h.digest('hex');
}

// Why the committed atlas does not belong to this tree, or null.
export function staleAtlas() {
  const stamp = JSON.parse(read(STAMP));
  if (stamp.inputs !== inputHash()) return `${INPUTS.join(', ')} changed since the bake: npm run build:atlas`;
  for (const [rel, hash] of Object.entries(stamp.outputs)) {
    if (sha256(read(rel)) !== hash) return `${rel} is not the file the bake wrote: npm run build:atlas`;
  }
  return null;
}

// Runs in the page: paints and packs one atlas page.
function paintPage({ width, ladder, sparks }) {
  // Cell values: 1 to 6 the pieces, 9 garbage.
  const cells = [1, 2, 3, 4, 5, 6, 9];
  const senders = [...PLAYER_COLORS, THEME.color.text.primary];
  // The lattice hexagon against the tile that leaves the gap between blocks.
  const { hexSize } = GameConstants.computeHexGeometry(GameConstants.COLS, GameConstants.VISIBLE_ROWS, 1);
  const lattice = hexSize / (hexSize - THEME.size.blockGap * 2 / _SQRT3);

  const sprites = [];
  const add = (canvas) => {
    const sprite = { canvas, rect: null };
    sprites.push(sprite);
    return sprite;
  };
  // A white sprite, tinted by the renderer. Its size differs from the tile's by
  // whole pixels on every side: both snap to the same pixel around one centre.
  const white = (tile, reach, draw) => {
    const cr = tile / _SQRT3;
    const pad = Math.ceil(reach * cr) + 2;
    const canvas = new OffscreenCanvas(Math.ceil(2 * cr) + pad * 2, Math.ceil(tile) + pad * 2);
    const c = canvas.getContext('2d');
    c.fillStyle = c.strokeStyle = '#fff';
    draw(c, canvas.width / 2, canvas.height / 2, cr);
    return add(canvas);
  };
  const flatHex = (tile) => white(tile, 0, (c, x, y, cr) => { hexPath(c, x, y, cr); c.fill(); });

  const rungs = ladder.map((tile) => ({
    tile,
    tiles: Object.values(STYLE_TIERS).map((tier) =>
      Array.from({ length: 10 }, (_, cell) => cells.includes(cell) ? add(getHexStamp(tier, TILE_COLORS[cell], tile)) : null)),
    senders: senders.map((color) => add(getHexStamp(STYLE_TIERS.NORMAL, color, tile))),
    ghost: add(getHexStamp('ghost', '#ffffff', tile)),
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
      const canvas = new OffscreenCanvas(side, side);
      const c = canvas.getContext('2d');
      c.fillStyle = '#fff';
      c.arc(side / 2, side / 2, tile * .75, 0, 2 * Math.PI);
      c.fill();
      return add(canvas);
    })(),
  }));
  const sparkHexes = sparks.map((tile) => ({ tile, hex: flatHex(tile) }));
  const texel = new OffscreenCanvas(4, 4);
  const tc = texel.getContext('2d');
  tc.fillStyle = '#fff';
  tc.fillRect(0, 0, 4, 4);
  const whiteTexel = add(texel);

  // Shelves, tallest sprites first, one transparent pixel around each.
  let x = 1, y = 1, shelf = 0;
  for (const sprite of sprites.slice().sort((a, b) => b.canvas.height - a.canvas.height)) {
    const { width: w, height: h } = sprite.canvas;
    if (x + w + 1 > width) { x = 1; y += shelf + 1; shelf = 0; }
    sprite.rect = [x, y, w, h];
    x += w + 1;
    shelf = Math.max(shelf, h);
  }
  const height = y + shelf + 1;
  const page = new OffscreenCanvas(width, height);
  const pc = page.getContext('2d');
  for (const { canvas, rect } of sprites) pc.drawImage(canvas, rect[0], rect[1]);

  const pixels = pc.getImageData(0, 0, width, height).data;
  let bin = '';
  for (let i = 0; i < pixels.length; i += 32768) bin += String.fromCharCode(...pixels.subarray(i, i + 32768));
  const rects = (value) => JSON.parse(JSON.stringify(value, (key, v) => v && v.rect ? v.rect : v));
  return { height, pixels: btoa(bin), rungs: rects(rungs), sparks: rects(sparkHexes), white: whiteTexel.rect };
}

// Chromium's own encoder is tuned for speed: its files are about a fifth larger.
function encodePng(pixels, width, height) {
  const stride = width * 4;
  const rows = [];
  let up = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    let best, least = Infinity;
    for (let filter = 1; filter <= 4; filter++) {
      const line = Buffer.alloc(stride + 1);
      line[0] = filter;
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const a = i < 4 ? 0 : row[i - 4], b = up[i], c = i < 4 ? 0 : up[i - 4];
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        const guess = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1
          : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        const d = line[i + 1] = row[i] - guess;
        sum += Math.abs(d << 24 >> 24);
      }
      if (sum < least) { least = sum; best = line; }
    }
    rows.push(best);
    up = row;
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);   // 8 bit RGBA
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const data = deflateSync(Buffer.concat(rows), { level: 9, memLevel: 9, strategy: zlib.Z_FILTERED });
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
}

function fnv1a(bytes) {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return '0x' + h.toString(16).padStart(8, '0') + 'u';
}

function tableSource(pages) {
  const float = (v) => Number.isInteger(v) ? v + '.f' : +v.toFixed(3) + 'f';
  const sprite = (r) => r ? `{${r.join(',')}}` : '{}';
  const list = (items) => `{${items.join(', ')}}`;
  const single = ['ghost', 'hex', 'socket', 'neonSocket', 'preview', 'nearClear', 'ring', 'chevrons'];
  const rung = (r) => `    {${float(r.tile)},\n     {${r.tiles.map((tier) => list(tier.map(sprite))).join(',\n      ')}},\n`
    + `     ${list(r.senders.map(sprite))},\n     ${single.map((key) => sprite(r[key])).join(', ')},\n`
    + `     ${float(r.discRadius)}, ${sprite(r.disc)}}`;
  const page = (p) => `  {"${p.name}", ${p.fnv}, ${p.width}, ${p.height}, ${sprite(p.white)},\n`
    + `   {${p.sparks.map((s) => `{${float(s.tile)}, ${sprite(s.hex)}}`).join(', ')}},\n`
    + `   ${p.rungs.length}, {\n${p.rungs.map(rung).join(',\n')}}}`;
  return `// Generated by scripts/bake-atlas.mjs (npm run build:atlas). Do not edit.
#pragma once

#include <cstdint>

#include "hex/quads.h"

namespace hex {

// The sprites of one tile size. \`tile\` is the painted height in texels: draw a
// tile of height h with the first rung that has tile >= h, at scale h / tile, or
// at scale 1 when tile - h < .75: one-pixel outlines only stay sharp unscaled.
// Every sprite of a rung is centred on the tile's centre, the white ones take a tint.
struct AtlasRung {
  float tile;
  Sprite tiles[3][10];   // [normal, pillow, neon][cell value]; 0, 7 and 8 are empty
  Sprite senders[9];     // normal tiles in PLAYER_COLORS order, then cream
  Sprite ghost;          // white
  Sprite hex;            // white, sharp corners: the clear flash
  Sprite socket;         // white
  Sprite neonSocket;     // white outline on the lattice hexagon
  Sprite preview;        // white, its opacities included
  Sprite nearClear;      // white outline
  Sprite ring;           // white outline, its centre line at the tile's circumradius (tile / sqrt 3)
  Sprite chevrons;       // in colour, over a garbage tile
  float discRadius;      // of \`disc\`, for Quads::rounded
  Sprite disc;           // white
};
struct AtlasSpark { float tile; Sprite hex; };   // AtlasRung::hex at confetti sizes

struct AtlasPage {
  const char* name;
  uint32_t fnv1a;        // of the PNG file
  uint16_t w, h;
  Sprite white;
  AtlasSpark sparks[${SPARKS.length}];
  int rungCount;
  AtlasRung rungs[${LADDER_FULL.length}];
};

inline constexpr AtlasPage ATLAS_PAGES[${pages.length}] = {
${pages.map(page).join(',\n')}
};

}  // namespace hex
`;
}

// [path, bytes] of every generated file, the stamp last.
async function bake(browser) {
  const tab = await browser.newPage({ deviceScaleFactor: 1 });
  tab.on('pageerror', (e) => { throw e; });
  for (const rel of PAINTERS) await tab.addScriptTag({ path: join(root, rel) });
  const outputs = [], pages = [];
  for (const page of PAGES) {
    const painted = await tab.evaluate(paintPage, { ...page, sparks: SPARKS });
    const png = encodePng(Buffer.from(painted.pixels, 'base64'), page.width, painted.height);
    outputs.push([`native/art/${page.name}.png`, png]);
    pages.push({ ...painted, name: page.name, width: page.width, fnv: fnv1a(png) });
  }
  outputs.push([TABLE, Buffer.from(tableSource(pages))]);
  const stamp = {
    inputs: inputHash(),
    toolchain: toolchain(browser),
    outputs: Object.fromEntries(outputs.map(([rel, bytes]) => [rel, sha256(bytes)])),
  };
  return [...outputs, [STAMP, Buffer.from(JSON.stringify(stamp, null, 2) + '\n')]];
}

const toolchain = (browser) =>
  `chromium ${browser.version()}, zlib ${process.versions.zlib}, ${process.platform}-${process.arch}`;

async function main() {
  const check = process.argv.includes('--check');
  const stale = check && staleAtlas();
  if (stale) throw new Error(stale);
  const { chromium } = await import('playwright');
  // The software rasteriser: no GPU decides a pixel.
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  try {
    if (check) {
      const { toolchain: baked } = JSON.parse(read(STAMP));
      if (baked !== toolchain(browser)) {
        console.log(`atlas: the hashes match; not repainted, baked on ${baked}, this is ${toolchain(browser)}`);
        return;
      }
    }
    for (const [rel, bytes] of await bake(browser)) {
      if (!check) {
        mkdirSync(dirname(join(root, rel)), { recursive: true });
        writeFileSync(join(root, rel), bytes);
      } else if (!bytes.equals(read(rel))) throw new Error(`${rel} differs from a repaint: npm run build:atlas`);
      console.log(`${rel}: ${bytes.length} bytes${check ? ', identical' : ''}`);
    }
  } finally { await browser.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
