'use strict';

// ============================================================
// Shared Canvas Utilities — used by BoardRenderer, UIRenderer,
// and display.js for common drawing operations
// ============================================================

var _hexToRgbCache = new Map();
function hexToRgb(hex) {
  let cached = _hexToRgbCache.get(hex);
  if (cached !== undefined) return cached;
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  cached = result ? {
    r: parseInt(result[1], 16),
    g: parseInt(result[2], 16),
    b: parseInt(result[3], 16)
  } : null;
  _hexToRgbCache.set(hex, cached);
  return cached;
}

// Feature-detect native ctx.roundRect (Chrome 99+, Safari 15.4+, Firefox 112+).
var _hasNativeRoundRect = false;
if (typeof document !== 'undefined') {
  try { _hasNativeRoundRect = typeof document.createElement('canvas').getContext('2d').roundRect === 'function'; } catch(e) {}
} else if (typeof OffscreenCanvas !== 'undefined') {
  try { _hasNativeRoundRect = typeof new OffscreenCanvas(1,1).getContext('2d').roundRect === 'function'; } catch(e) {}
}

// Add a rounded-rect sub-path (no beginPath — for compound paths / batching).
var _addRoundRectSubPath = _hasNativeRoundRect
  ? function(ctx, x, y, w, h, r) {
      ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    }
  : function(ctx, x, y, w, h, r) {
      r = Math.min(r, w / 2, h / 2);
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    };

var _lightenCache = new Map();
function lightenColor(hex, percent) {
  const key = hex + '_' + percent;
  let cached = _lightenCache.get(key);
  if (cached !== undefined) return cached;
  const rgb = hexToRgb(hex);
  if (!rgb) { _lightenCache.set(key, hex); return hex; }
  const factor = 1 + percent / 100;
  const r = Math.min(255, Math.round(rgb.r * factor));
  const g = Math.min(255, Math.round(rgb.g * factor));
  const b = Math.min(255, Math.round(rgb.b * factor));
  cached = `rgb(${r}, ${g}, ${b})`;
  _lightenCache.set(key, cached);
  return cached;
}

var _darkenCache = new Map();
function darkenColor(hex, percent) {
  const key = hex + '_' + percent;
  let cached = _darkenCache.get(key);
  if (cached !== undefined) return cached;
  const rgb = hexToRgb(hex);
  if (!rgb) { _darkenCache.set(key, hex); return hex; }
  const factor = 1 - percent / 100;
  const r = Math.round(rgb.r * factor);
  const g = Math.round(rgb.g * factor);
  const b = Math.round(rgb.b * factor);
  cached = `rgb(${r}, ${g}, ${b})`;
  _darkenCache.set(key, cached);
  return cached;
}

var _SQRT3 = Math.sqrt(3);

// Precomputed unit vertices for flat-top hexagons (0°, 60°, 120°, ...).
// Flat array [cos0, sin0, cos1, sin1, ...] for cache-line friendliness.
var HEX_UNIT_VERTICES = [];
for (var _vi = 0; _vi < 6; _vi++) {
  var _va = Math.PI / 3 * _vi;
  HEX_UNIT_VERTICES.push(Math.cos(_va), Math.sin(_va));
}

// Trace a flat-top hex path centered at (cx, cy) with circumradius `size`.
function hexPath(ctx, cx, cy, size) {
  ctx.beginPath();
  ctx.moveTo(cx + size * HEX_UNIT_VERTICES[0], cy + size * HEX_UNIT_VERTICES[1]);
  for (var i = 2; i < 12; i += 2) {
    ctx.lineTo(cx + size * HEX_UNIT_VERTICES[i], cy + size * HEX_UNIT_VERTICES[i + 1]);
  }
  ctx.closePath();
}

// Rounded-corner flat-top hex path. `radius` is the corner arc radius.
// Starts at the midpoint of the V5→V0 edge so the first arcTo has a valid tangent.
function hexPathRounded(ctx, cx, cy, size, radius) {
  if (radius <= 0) { hexPath(ctx, cx, cy, size); return; }
  var V = HEX_UNIT_VERTICES;
  ctx.beginPath();
  ctx.moveTo(cx + size * (V[10] + V[0]) / 2, cy + size * (V[11] + V[1]) / 2);
  for (var i = 0; i < 6; i++) {
    var a = (i * 2) % 12;
    var b = ((i + 1) * 2) % 12;
    ctx.arcTo(cx + size * V[a], cy + size * V[a + 1],
              cx + size * V[b], cy + size * V[b + 1], radius);
  }
  ctx.closePath();
}

// Trace the hex board outline as a closed canvas path (for stroking/clipping).
// Wraps the pure GameConstants.computeHexOutlineVerts math with canvas calls so
// the engine constants module stays portable (ctx-free). cols/visRows: counts.
function traceHexOutline(ctx, bx, by, hs, hexH, colW, cols, visRows) {
  var verts = GameConstants.computeHexOutlineVerts(bx, by, hs, hexH, colW, cols, visRows);
  ctx.beginPath();
  ctx.moveTo(verts[0][0], verts[0][1]);
  for (var i = 1; i < verts.length; i++) {
    ctx.lineTo(verts[i][0], verts[i][1]);
  }
  ctx.closePath();
}

// Compute ghost-piece colors from any hex piece color.
// Lightens dark channels for visibility on dark backgrounds, with alpha
// scaled by luminance (darker pieces get higher alpha).
// Returns { outline: 'rgba(...)', fill: 'rgba(...)' } for direct use in rendering.
var _ghostColorCache = new Map();
function ghostColor(hex) {
  var cached = _ghostColorCache.get(hex);
  if (cached) return cached;
  const rgb = hexToRgb(hex);
  if (!rgb) return { outline: 'rgba(255,255,255,0.3)', fill: 'rgba(255,255,255,0.15)' };
  var r = Math.min(255, Math.max(80, Math.round(rgb.r + (255 - rgb.r) * 0.3)));
  var g = Math.min(255, Math.max(80, Math.round(rgb.g + (255 - rgb.g) * 0.3)));
  var b = Math.min(255, Math.max(80, Math.round(rgb.b + (255 - rgb.b) * 0.3)));
  var lum = (rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114) / 255;
  var a = +(0.3 + (1 - lum) * 0.15).toFixed(2);
  var fillA = +(a * 0.5).toFixed(2);
  var result = {
    outline: 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')',
    fill: 'rgba(' + r + ',' + g + ',' + b + ',' + fillA + ')'
  };
  _ghostColorCache.set(hex, result);
  return result;
}

// ============================================================
// Hex stamp cache — pre-renders each (tier, color, size) hex
// to an offscreen canvas for single drawImage() blits.
// Rendered at devicePixelRatio resolution for crisp display.
// size = drawn cell height.
// ============================================================
var _stampCache = new Map();
var _stampDpr = (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;

function clearStampCache() {
  _stampDpr = (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
  _stampCache.clear();
}

function getHexStamp(tier, color, size) {
  var sizeKey = Math.round(size * 10);
  var key = 'hx_' + tier + '_' + color + '_' + sizeKey + '_' + _stampDpr;
  var stamp = _stampCache.get(key);
  if (stamp) return stamp;
  stamp = createHexStamp(tier, color, size, _stampDpr);
  _stampCache.set(key, stamp);
  return stamp;
}

function createHexStamp(tier, color, size, dpr) {
  var cr = size / _SQRT3;  // circumradius for hex path
  // The neon halo is painted once into the stamp, including the space
  // outside the tube. Other styles only need the antialiasing margin.
  var pad = tier === STYLE_TIERS.NEON_FLAT ? Math.ceil(size * .25) + 1
    : Math.max(2, Math.ceil(size * .04) + 1);
  var w = Math.ceil(2 * cr) + pad * 2;
  var h = Math.ceil(size) + pad * 2;
  var pw = Math.ceil(w * dpr);
  var ph = Math.ceil(h * dpr);
  var oc;
  if (typeof OffscreenCanvas !== 'undefined') oc = new OffscreenCanvas(pw, ph);
  else { oc = document.createElement('canvas'); oc.width = pw; oc.height = ph; }
  oc.cssW = w;
  oc.cssH = h;
  var c = oc.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  var cx = w / 2, cy = h / 2;

  if (tier === 'ghost') {
    hexPathRounded(c, cx, cy, cr, cr * 0.32);
    c.fillStyle = rgbaFromHex(color, 0.22);
    c.fill();
    c.strokeStyle = color;
    c.lineWidth = Math.max(1, size * 0.035);
    c.stroke();
  } else if (tier === STYLE_TIERS.PILLOW) {
    _stampHexPillow(c, cx, cy, cr, size, color);
  } else if (tier === STYLE_TIERS.NEON_FLAT) {
    _stampHexNeonFlat(c, cx, cy, cr, size, color);
  } else {
    _stampHexNormal(c, cx, cy, cr, size, color);
  }

  return oc;
}

function _stampHexNormal(c, cx, cy, cr, size, color) {
  // Bake the side wall and raised face into one reusable stamp.
  hexPathRounded(c, cx, cy, cr, cr * 0.32);
  c.fillStyle = darkenColor(color, 27);
  c.fill();
  hexPathRounded(c, cx, cy - cr * 0.085, cr * 0.92, cr * 0.29);
  c.fillStyle = color;
  c.fill();
  c.save();
  c.clip();
  hexPathRounded(c, cx, cy + cr * 0.055, cr * 0.95, cr * 0.3);
  c.strokeStyle = 'rgba(255,255,255,.42)';
  c.lineWidth = cr * 0.17;
  c.stroke();
  c.restore();
}

// A single curved cushion. All six sides bow out, including the flats.
function _stampHexPillow(c, cx, cy, cr, size, color) {
  c.save();
  c.translate(cx, cy);
  c.scale(cr, cr);
  c.beginPath();
  c.moveTo(0, -.87);
  for (var i = 0; i < 6; i++) {
    c.bezierCurveTo(.43, -.87, .54, -.8, .75344, -.435);
    c.rotate(Math.PI / 3);
  }
  c.closePath();
  c.fillStyle = color;
  c.fill();
  c.clip();

  var dome = c.createRadialGradient(-.26, -.4, 0, 0, -.10, 1);
  for (const [offset, paint, opacity] of PILLOW_STOPS) {
    dome.addColorStop(offset, rgbaFromHex(paint, opacity));
  }
  c.fillStyle = dome;
  c.fillRect(-1,-1,2,2);
  c.strokeStyle = 'rgba(255,255,255,.71)';
  c.lineWidth = .135;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-.55,-.39);
  c.quadraticCurveTo(-.42,-.64,-.13,-.64);
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,.84)';
  c.beginPath();
  c.arc(.09,-.63,.068,0,Math.PI*2);
  c.fill();
  c.restore();
}

// Build the light in layers instead of blurring each tile during gameplay.
// The dark centre keeps adjacent tubes distinct even on a dense stack.
function _stampHexNeonFlat(c, cx, cy, cr, size, color) {
  var light = neonColor(color);
  var halo = c.createRadialGradient(cx, cy, cr*.62, cx, cy, cr*1.36);
  halo.addColorStop(0, light);
  halo.addColorStop(.38, rgbaFromHex(light,.5));
  halo.addColorStop(.7, rgbaFromHex(light,.12));
  halo.addColorStop(1, rgbaFromHex(light,0));
  c.fillStyle = halo;
  c.fillRect(cx-cr*1.36, cy-cr*1.36, 2.72*cr, 2.72*cr);

  hexPathRounded(c, cx, cy, cr*.83, cr*.12);
  c.fillStyle = '#09091b';
  c.fill();
  var inside = c.createRadialGradient(cx, cy, 0, cx, cy, cr*.78);
  inside.addColorStop(0, rgbaFromHex(light,.13));
  inside.addColorStop(.56, rgbaFromHex(light,.28));
  inside.addColorStop(1, rgbaFromHex(light,.93));
  c.fillStyle = inside;
  c.fill();
  c.strokeStyle = light;
  c.lineWidth = size*.145;
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,.89)';
  c.lineWidth = Math.max(.85, size*.053);
  c.stroke();
}

// Flat-fill hex stamp for effect hexes (sparkles, clear flash, clearing
// glow): a plain AA hex pre-rendered once per (color, circumradius px) and
// blitted per particle, instead of tessellating a fresh path per particle
// per frame. The radius is bucketed to whole css px (particles shrink over
// their life, unbounded keys would thrash the cache); callers scale their
// blit by r / stamp.radius to hit the exact size.
function getFlatHexStamp(color, r) {
  var px = Math.max(1, Math.ceil(r));
  var key = 'fx_' + color + '_' + px + '_' + _stampDpr;
  var stamp = _stampCache.get(key);
  if (stamp) return stamp;
  var pad = 2;  // anti-alias bleed
  var w = 2 * px + pad * 2;
  var h = Math.ceil(_SQRT3 * px) + pad * 2;
  var pw = Math.ceil(w * _stampDpr);
  var ph = Math.ceil(h * _stampDpr);
  var oc;
  if (typeof OffscreenCanvas !== 'undefined') oc = new OffscreenCanvas(pw, ph);
  else { oc = document.createElement('canvas'); oc.width = pw; oc.height = ph; }
  oc.cssW = w;
  oc.cssH = h;
  oc.radius = px;
  var c = oc.getContext('2d');
  c.setTransform(_stampDpr, 0, 0, _stampDpr, 0, 0);
  hexPath(c, w / 2, h / 2, px);
  c.fillStyle = color;
  c.fill();
  _stampCache.set(key, oc);
  return oc;
}

// Switching the family string invalidates retained board tiles when the
// font arrives. Only Latin needs to finish loading for the common path.
var _brandFontLoaded = false;
function getBrandFont() {
  if (!_brandFontLoaded) _brandFontLoaded = document.fonts?.check?.('700 12px Outfit') ?? false;
  return _brandFontLoaded ? 'Outfit, system-ui, sans-serif' : 'system-ui, sans-serif';
}
