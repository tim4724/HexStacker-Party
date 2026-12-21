'use strict';

// ============================================================
// Shared hex paths and tile painters for the welcome background,
// the display’s sprite sheet and the TV asset bake.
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

function hexStampSize(tier, size) {
  var cr = size / _SQRT3;  // circumradius for hex path
  // The neon halo is painted once into the stamp, including the space
  // outside the tube. Other styles only need the antialiasing margin.
  var pad = tier === STYLE_TIERS.NEON_FLAT ? Math.ceil(size * .25) + 1
    : Math.max(2, Math.ceil(size * .04) + 1);
  var w = Math.ceil(2 * cr) + pad * 2;
  var h = Math.ceil(size) + pad * 2;
  return [w, h];
}

function createHexStamp(tier, color, size, dpr) {
  var [w, h] = hexStampSize(tier, size);
  var pw = Math.ceil(w * dpr);
  var ph = Math.ceil(h * dpr);
  var oc;
  if (typeof OffscreenCanvas !== 'undefined') oc = new OffscreenCanvas(pw, ph);
  else { oc = document.createElement('canvas'); oc.width = pw; oc.height = ph; }
  oc.cssW = w;
  oc.cssH = h;
  var c = oc.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  paintHexStamp(c, tier, color, size, w, h);
  return oc;
}

// The sheet draws at 1:1, independent of the welcome background’s device scale.
function paintHexStamp(c, tier, color, size, w, h) {
  var cr = size / _SQRT3;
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

// Only Latin needs to finish loading for the common path.
var _brandFontLoaded = false;
function getBrandFont() {
  if (!_brandFontLoaded) _brandFontLoaded = document.fonts?.check?.('700 12px Outfit') ?? false;
  return _brandFontLoaded ? 'Outfit, system-ui, sans-serif' : 'system-ui, sans-serif';
}
