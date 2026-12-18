// Run node artwork/generate-favicon-svg.js to refresh the web icons.
// The favicon and home-screen shortcut use the welcome screen's beveled
// tiles. Keep the older transparent triad for the existing trailer artwork.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const os = require('os');
const { PIECES } = require('../server/Piece.js');
const { PARTY_PALETTE, TILE_COLORS, THEME } = require('../public/shared/theme.js');

const SQRT3 = Math.sqrt(3);

// The trailer's triad retains its original palette and geometry.
const CELLS = [
  { q: 0, r: 0, color: PARTY_PALETTE[1] }, // teal
  { q: 0, r: 1, color: PARTY_PALETTE[0] }, // red
  { q: 1, r: 0, color: PARTY_PALETTE[2] }, // honey
];

// Original pillow shading for the triad.
const CORNER_FRAC       = 0.15;   // cornerR / circumradius
const HL_OUTER_FRAC     = 1.1;    // gradient outer radius / circumradius
const HL_FOCAL_DX_FRAC  = -0.05;  // focal point offset (upper-left light)
const HL_FOCAL_DY_FRAC  = -0.10;
const STROKE_FRAC       = 0.04;   // stroke width / cell-size (size = r*√3)

// Nudge the triad's optical centre toward its area centroid.
const OPTICAL_K = 0.35;
const TOUCH_ICON_SIZE = 180;

// Rounded-hex SVG path. Each vertex is replaced by a tangent arc of radius
// `cornerR`, matching CanvasUtils.hexPathRounded (canvas arcTo semantics:
// the path leaves the edge at tangent length cornerR/tan(60°) from the
// vertex, NOT at cornerR — trimming by the full radius makes the arc
// bulge past the edges and reads as a little circle on every corner).
function roundedHexPath(cx, cy, r, cornerR) {
  const tangent = cornerR / Math.tan(Math.PI / 3);
  const verts = [];
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    verts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  let d = '';
  for (let i = 0; i < 6; i++) {
    const prev = verts[(i + 5) % 6];
    const curr = verts[i];
    const next = verts[(i + 1) % 6];
    const inLen  = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    const outLen = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
    const inDx  = (curr[0] - prev[0]) / inLen;
    const inDy  = (curr[1] - prev[1]) / inLen;
    const outDx = (next[0] - curr[0]) / outLen;
    const outDy = (next[1] - curr[1]) / outLen;
    const ex = curr[0] - tangent * inDx,  ey = curr[1] - tangent * inDy;
    const xx = curr[0] + tangent * outDx, xy = curr[1] + tangent * outDy;
    d += (i === 0 ? 'M' : 'L') + `${ex.toFixed(3)},${ey.toFixed(3)}`;
    d += `A${cornerR.toFixed(3)},${cornerR.toFixed(3)} 0 0 1 ${xx.toFixed(3)},${xy.toFixed(3)}`;
  }
  return d + 'Z';
}

// The triad's drawable parts plus the optically-centered box that frames it.
function markGeometry() {
  const R = 10;            // hex circumradius used for layout math
  const DRAW_R = R * 0.94; // draw slightly small so adjacent cells keep a gap
  const cornerR   = DRAW_R * CORNER_FRAC;
  const lineInset = cornerR / SQRT3;
  const strokeW   = DRAW_R * SQRT3 * STROKE_FRAC;
  const hexH = SQRT3 * R;

  // Flat-top layout: cx = 1.5 * R * q, cy = hexH * (r + q/2). Cells use the
  // full R for spacing but each hex is drawn at DRAW_R so adjacent cells have
  // a small gap between them (matches the game's blockGap).
  const centers = CELLS.map(({ q, r }) => [1.5 * R * q, hexH * (r + q / 2)]);

  const drawHexH = SQRT3 * DRAW_R;
  const allX = centers.flatMap(([cx]) => [cx - DRAW_R, cx + DRAW_R]);
  const allY = centers.flatMap(([, cy]) => [cy - drawHexH / 2, cy + drawHexH / 2]);
  const minX = Math.min(...allX);
  const minY = Math.min(...allY);
  const maxX = Math.max(...allX);
  const maxY = Math.max(...allY);

  const pad = 0.5;
  // Optically center on X: frame is symmetric about a point OPTICAL_K of the way
  // from the bbox center toward the area centroid (see OPTICAL_K note). That
  // slides the mark right; the frame grows on the honey side so nothing clips
  // and the tight side keeps its `pad` margin. Y stays bbox-centered (the triad
  // is already vertically symmetric).
  const bboxCx   = (minX + maxX) / 2;
  const centroidX = centers.reduce((s, [cx]) => s + cx, 0) / centers.length;
  const frameCx  = bboxCx - OPTICAL_K * (bboxCx - centroidX);
  const halfW    = Math.max(frameCx - minX, maxX - frameCx) + pad;
  const vbX = frameCx - halfW;
  const vbY = minY - pad;
  const vbW = halfW * 2;
  const vbH = maxY - minY + pad * 2;

  // One radial gradient per cell — focal point sits upper-left of cell center.
  const defs = centers.map(([cx, cy], i) => {
    const fx = cx + DRAW_R * HL_FOCAL_DX_FRAC;
    const fy = cy + DRAW_R * HL_FOCAL_DY_FRAC;
    const gr = DRAW_R * HL_OUTER_FRAC;
    return `    <radialGradient id="hl${i}" cx="${cx.toFixed(3)}" cy="${cy.toFixed(3)}" r="${gr.toFixed(3)}" fx="${fx.toFixed(3)}" fy="${fy.toFixed(3)}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="white" stop-opacity="0.3"/>
      <stop offset="1" stop-color="white" stop-opacity="0"/>
    </radialGradient>`;
  }).join('\n');

  // Per cell: filled rounded hex + gradient overlay (clipped by re-using the
  // same path) + a thin dark line along the bottom edge with the lineInset
  // shortening so it doesn't touch the rounded corners.
  const cells = centers.map(([cx, cy], i) => {
    const d = roundedHexPath(cx, cy, DRAW_R, cornerR);
    const v1x = cx + DRAW_R * Math.cos(Math.PI / 3);
    const v1y = cy + DRAW_R * Math.sin(Math.PI / 3);
    const v2x = cx + DRAW_R * Math.cos(2 * Math.PI / 3);
    const v2y = cy + DRAW_R * Math.sin(2 * Math.PI / 3);
    return `  <path d="${d}" fill="${CELLS[i].color}"/>
  <path d="${d}" fill="url(#hl${i})"/>
  <line x1="${(v1x - lineInset).toFixed(3)}" y1="${v1y.toFixed(3)}" x2="${(v2x + lineInset).toFixed(3)}" y2="${v2y.toFixed(3)}" stroke="black" stroke-opacity="0.25" stroke-width="${strokeW.toFixed(3)}"/>`;
  }).join('\n');

  return { defs, cells, vbX, vbY, vbW, vbH };
}

// Bare triad on transparency for the trailer.
function generateMarkSVG() {
  const { defs, cells, vbX, vbY, vbW, vbH } = markGeometry();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}">
  <defs>
${defs}
  </defs>
${cells}
</svg>
`;
}

// The long diagonal of the four-cell piece runs corner to corner at 45°,
// giving it equal width and height without distorting any of the hexes.
const ICON_SIZE = 256;
async function webPiece(browser) {
  const page = await browser.newPage();
  try {
    await page.addScriptTag({ path: path.join(__dirname, '../public/shared/HexArt.js') });
    return await page.evaluate(({ cells, colors, size }) => {
      const art = centeredPieceArt(cells, size, size);
      Array.from(art.children).forEach((tile, i) => tile.setAttribute('color', colors[i]));
      const { x, y } = art.viewBox.baseVal;
      return `<g transform="rotate(-45 ${size / 2} ${size / 2}) translate(${-x} ${-y})" fill="currentColor">
    ${art.innerHTML}
  </g>`;
    }, { cells: PIECES.o, colors: [2, 1, 3, 4].map(id => TILE_COLORS[id]), size: ICON_SIZE });
  } finally {
    await page.close();
  }
}

// Browsers use the rounded square as drawn. iOS supplies its own mask.
function framedIconSVG(piece, rounded) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}">
  <rect width="100%" height="100%"${rounded ? ' rx="22%"' : ''} fill="${THEME.color.bg.primary}"/>
  ${piece}
</svg>
`;
}

async function renderPNG(browser, svg, size, dest, opaque) {
  // Inline the SVG so setContent doesn't have to fetch it via file:// (which
  // Chromium blocks from data-URL contexts). The viewBox is already square.
  const html = `<!DOCTYPE html><html><head><style>
    html,body { margin:0; padding:0; background:transparent; }
    body { width:${size}px; height:${size}px; display:flex; align-items:center; justify-content:center; }
    svg { width:100%; height:100%; }
  </style></head><body>${svg}</body></html>`;
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(html);
  await page.screenshot({ path: dest, omitBackground: !opaque });
  await page.close();
}

// Bundle the favicon's raster frames into a single .ico via ImageMagick.
// Returns false (with a warning) when `magick` isn't installed — the ICO is a
// fallback for browsers without SVG-favicon support, so it's worth skipping
// rather than failing the whole run.
async function generateICO(browser, svg, icoPath) {
  // spawnSync sets `error` (ENOENT) when the binary is missing, and a
  // non-zero `status` when it ran but failed. Either case is "skip and warn".
  const magick = spawnSync('magick', ['-version'], { encoding: 'utf8' });
  if (magick.error || magick.status !== 0) {
    console.warn('magick not found on PATH — skipping favicon.ico generation.');
    console.warn('Install ImageMagick (e.g. `brew install imagemagick`) and re-run to produce favicon.ico.');
    return false;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'favicon-'));
  try {
    const frames = [];
    for (const size of [16, 32, 48, 64]) {
      const framePath = path.join(tmp, `favicon-${size}.png`);
      await renderPNG(browser, svg, size, framePath, false);
      frames.push(framePath);
    }
    execFileSync('magick', [...frames, icoPath], { stdio: 'inherit' });
    return true;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const publicDir = path.resolve(__dirname, '..', 'public');
const svgPath = path.resolve(publicDir, 'favicon.svg');
const icoPath = path.resolve(publicDir, 'favicon.ico');
const touchPath = path.resolve(publicDir, 'apple-touch-icon.png');
const markPath = path.resolve(publicDir, 'shared', 'brand-mark.svg');

const rel = (p) => path.relative(process.cwd(), p);

(async () => {
  const browser = await require('playwright').chromium.launch();
  try {
    const piece = await webPiece(browser);
    const faviconSVG = framedIconSVG(piece, true);
    fs.writeFileSync(svgPath, faviconSVG);
    console.log(`Generated: ${rel(svgPath)}`);
    fs.writeFileSync(markPath, generateMarkSVG());
    console.log(`Generated: ${rel(markPath)}`);
    await renderPNG(browser, framedIconSVG(piece, false), TOUCH_ICON_SIZE, touchPath, true);
    console.log(`Generated: ${rel(touchPath)}`);
    if (await generateICO(browser, faviconSVG, icoPath)) console.log(`Generated: ${rel(icoPath)}`);
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exit(1); });
