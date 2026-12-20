'use strict';

// ============================================================
// Design Tokens — single source of truth for the visual layer
// ============================================================

// --- Party Palette — 8 slots, single source of truth for players
// and UI accents.
// Slots 1/2/3 (red/teal/honey) also color the brand-mark triad
// (shared/brand-mark.svg); the artwork generators (artwork/builder.html)
// still mirror the full 8-slot spectrum. If you tweak a slot, sync both.
const PARTY_PALETTE = Object.freeze([
  '#FF6B6B', // 1 Red        ← UI accent (primary)
  '#4ECDC4', // 2 Teal
  '#FFE066', // 3 Honey      ← UI accent (tertiary)
  '#A78BFA', // 4 Violet
  '#7BED6F', // 5 Mint
  '#F178D8', // 6 Magenta
  '#5B7FFF', // 7 Indigo
  '#FF8C42'  // 8 Tangerine  ← UI accent (secondary)
]);

// Shared piece IDs and base colors used by the native ports and parity checks.
// Keep player identity separate from the web renderer's tile treatments.
const PIECE_COLORS = Object.freeze({
  0: '#000000', 1: PARTY_PALETTE[0], 2: PARTY_PALETTE[1], 3: PARTY_PALETTE[2],
  4: PARTY_PALETTE[3], 5: PARTY_PALETTE[4], 6: PARTY_PALETTE[5], 9: '#808080'
});

// The web board, menu pieces and artwork share these face colors.
const TILE_COLORS = Object.freeze({
  0: PIECE_COLORS[0], 1: '#FF7666', 2: '#40DFC7', 3: '#FFCF55',
  4: '#AC95FF', 5: '#A2E66C', 6: '#FF91C9', 9: '#8995AE'
});

// Shared by the canvas tiles and SVG colour picker. Fade through the
// base colour into a soft shadow, without a second highlight at the foot.
const PILLOW_STOPS = Object.freeze([
  [0, '#ffffff', .56], [.34, '#ffffff', .26], [.62, '#ffffff', 0],
  [.62, '#081126', 0], [.80, '#081126', .08], [1, '#081126', .29]
]);

// Only the lit tubes use the saturated palette. The type-to-colour
// mapping and neutral garbage remain recognisable across levels.
const NEON_COLORS = Object.freeze({
  [TILE_COLORS[1]]: '#FF2441', [TILE_COLORS[2]]: '#00FFE1',
  [TILE_COLORS[3]]: '#FFCD00', [TILE_COLORS[4]]: '#9853FF',
  [TILE_COLORS[5]]: '#83FF00', [TILE_COLORS[6]]: '#FF129A'
});

function neonColor(color) {
  return NEON_COLORS[color] || color;
}

// Player accent colors — reordered from PARTY_PALETTE to follow the visible
// spectrum across player slots: red, tangerine, honey, mint, teal, indigo, violet, magenta.
const PLAYER_COLORS = Object.freeze([
  PARTY_PALETTE[0], // Red
  PARTY_PALETTE[7], // Tangerine
  PARTY_PALETTE[2], // Honey
  PARTY_PALETTE[4], // Mint
  PARTY_PALETTE[1], // Teal
  PARTY_PALETTE[6], // Indigo
  PARTY_PALETTE[3], // Violet
  PARTY_PALETTE[5], // Magenta
]);

const PLAYER_NAMES = ['Player 1', 'Player 2', 'Player 3', 'Player 4', 'Player 5', 'Player 6', 'Player 7', 'Player 8'];

// Level-based style tiers
const STYLE_TIERS = Object.freeze({
  NORMAL: 'normal',         // Lv 1–5
  PILLOW: 'pillow',         // Lv 6–10
  NEON_FLAT: 'neonFlat'     // Lv 11+
});

function getStyleTier(level) {
  if (level >= 11) return STYLE_TIERS.NEON_FLAT;
  if (level >= 6)  return STYLE_TIERS.PILLOW;
  return STYLE_TIERS.NORMAL;
}

// --- Theme tokens ---
const THEME = Object.freeze({

  // ---- Colors ----
  color: Object.freeze({
    bg: Object.freeze({
      primary:   '#141C33',    // Midnight blue
      board:     '#090F20',    // deep navy for board canvas
      neonBoard: '#000000',
      neonGrid:  '#1E2739',
      card:      '#233050',    // slate blue
    }),
    text: Object.freeze({
      primary:   '#FFF5DF',    // warm cream
      secondary: '#B7C4DF',
      white:     '#ffffff',
    }),
    accent: Object.freeze({
      secondary: '#FF8C42',    // palette slot 8 Tangerine — UI secondary
    }),
    nearClear: '#FFF5DF',     // Cream outline pulse — extends the "cream = clear-related" vocabulary shared with the clear preview (cream fill) and clear glow. Outline-only + animated keeps it distinct from the static preview.
    ko: Object.freeze({
      text: '#ff4444',
    }),
    // Animation-specific named colors (palette-aligned). Triple is the top
    // celebration tier with the casual bag (quad is unreachable, see Piece.js).
    triple:  '#FFE066',        // palette slot 3 Honey
  }),

  opacity: Object.freeze({ overlay: 0.75 }),

  // ---- Stroke Widths (× cellSize) ----
  stroke: Object.freeze({
    grid:   0.03,
    neonGrid: 0.08, // fraction of tile height
  }),

  // ---- Sizing Constants ----
  size: Object.freeze({
    blockGap:    0.03,  // half-gap between blocks (× cellSize)
  }),
});

// Hex → "rgba(r, g, b, a)" string. Used by call sites that set CSS
// variables to player-colored values where color-mix() cannot be
// used (old browsers reject invalid custom-property substitutions).
function rgbaFromHex(hex, alpha) {
  var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
  if (!m) return 'transparent';
  return 'rgba(' + parseInt(m[1], 16) + ', ' + parseInt(m[2], 16) + ', ' + parseInt(m[3], 16) + ', ' + alpha + ')';
}

// Export for both Node.js and browser
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    THEME,
    PARTY_PALETTE,
    PIECE_COLORS, TILE_COLORS,
    STYLE_TIERS, getStyleTier, PLAYER_COLORS, PLAYER_NAMES,
    rgbaFromHex
  };
}
