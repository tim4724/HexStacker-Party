'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { PARTY_PALETTE, PLAYER_COLORS, THEME, STYLE_TIERS, getStyleTier } = require('../public/shared/theme.js');

const ROOT = path.resolve(__dirname, '..');
const THEME_CSS = fs.readFileSync(path.join(ROOT, 'public/shared/theme.css'), 'utf8');
const BUILDER_HTML = fs.readFileSync(path.join(ROOT, 'artwork/builder.html'), 'utf8');

function hexToRgbTuple(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`bad hex: ${hex}`);
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)].join(', ');
}

function readVar(css, name) {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(css);
  return m ? m[1].trim() : null;
}

// Every constant of the native theme by name, arrays as lists.
function readNativeTheme() {
  const header = fs.readFileSync(path.join(ROOT, 'native/scene/hex/theme.h'), 'utf8').replace(/\/\/.*/g, '');
  const constants = {};
  for (const [, declared] of header.matchAll(/constexpr (?:uint32_t|double|int) ([^;]+);/g)) {
    for (const [, name, list, value] of declared.matchAll(/(\w+)(?:\[\d+\])? = (?:\{([^}]*)\}|([^,\s]+))/g)) {
      constants[name] = list ? list.split(',').map(Number) : Number(value);
    }
  }
  return constants;
}

describe('palette consistency — JS, CSS, and canvas agree', function () {
  it('theme.css --accent-primary-rgb matches PARTY_PALETTE[0] (Red)', function () {
    assert.equal(readVar(THEME_CSS, '--accent-primary-rgb'), hexToRgbTuple(PARTY_PALETTE[0]));
  });

  it('theme.css --accent-secondary-rgb matches PARTY_PALETTE[7] (Tangerine)', function () {
    assert.equal(readVar(THEME_CSS, '--accent-secondary-rgb'), hexToRgbTuple(PARTY_PALETTE[7]));
  });

  it('brand-mark.svg triad cells are drawn from PARTY_PALETTE (teal, red, honey)', function () {
    const svg = fs.readFileSync(path.join(ROOT, 'public/shared/brand-mark.svg'), 'utf8');
    const fills = [...svg.matchAll(/fill="(#[0-9a-fA-F]{6})"/g)].map(m => m[1].toUpperCase());
    assert.deepEqual(
      fills,
      [PARTY_PALETTE[1], PARTY_PALETTE[0], PARTY_PALETTE[2]].map(c => c.toUpperCase()),
      'brand-mark cells must be palette teal, red, honey in draw order'
    );
  });

  it('artwork/builder.html TRIAD_CELLS colors match the brand triad (teal, red, honey)', function () {
    const m = /const TRIAD_CELLS = \[[\s\S]*?\];/.exec(BUILDER_HTML);
    assert.ok(m, 'TRIAD_CELLS not found in builder.html');
    const colors = m[0].match(/#[0-9a-fA-F]{6}/g) || [];
    assert.deepEqual(
      colors.map(s => s.toUpperCase()),
      [PARTY_PALETTE[1], PARTY_PALETTE[0], PARTY_PALETTE[2]].map(c => c.toUpperCase()),
      'Canvas triad cells must be palette teal, red, honey in draw order'
    );
  });

  it('native theme.h carries exactly the web values', function () {
    // theme.js keeps the tile and neon tables by colour string, and the neon one unexported.
    const web = vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/shared/theme.js'), 'utf8')
      + ';({ TILE_COLORS, neonColor })');
    const rgb = (hex) => parseInt(hex.slice(1), 16);
    const byCellId = (paint) => Array.from({ length: 10 }, (_, id) => (web.TILE_COLORS[id] ? rgb(paint(web.TILE_COLORS[id])) : 0));
    const firstLevel = (tier) => Array.from({ length: 99 }, (_, i) => i + 1).find((level) => getStyleTier(level) === tier);
    const { bg, text, accent, ko, nearClear, triple } = THEME.color;
    assert.deepEqual(readNativeTheme(), {
      TILE_COLORS: byCellId((color) => color),
      NEON_COLORS: byCellId(web.neonColor),
      PLAYER_COLORS: PLAYER_COLORS.map(rgb),
      BG_PRIMARY: rgb(bg.primary),
      BG_BOARD: rgb(bg.board),
      BG_NEON_BOARD: rgb(bg.neonBoard),
      BG_NEON_GRID: rgb(bg.neonGrid),
      BG_CARD: rgb(bg.card),
      TEXT_PRIMARY: rgb(text.primary),
      TEXT_SECONDARY: rgb(text.secondary),
      TEXT_WHITE: rgb(text.white),
      ACCENT_SECONDARY: rgb(accent.secondary),
      KO_TEXT: rgb(ko.text),
      NEAR_CLEAR: rgb(nearClear),
      TRIPLE: rgb(triple),
      OVERLAY_OPACITY: THEME.opacity.overlay,
      BLOCK_GAP: THEME.size.blockGap,
      PILLOW_LEVEL: firstLevel(STYLE_TIERS.PILLOW),
      NEON_LEVEL: firstLevel(STYLE_TIERS.NEON_FLAT),
    });
  });
});
