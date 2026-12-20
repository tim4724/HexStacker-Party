// Assemble scripts/gallery/gallery.html from the captured shots: one row per
// scenario in scenarios.json, three columns (web reference | tvOS | Android TV)
// for side-by-side gap review across every platform that renders the display.
// Run after any of the capture scripts in README.md; what a platform has not
// captured comes from its committed device shots (shots-device/), or renders an
// explicit gap, not a silent skip.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { sourceHash } from '../../native/scripts/source-hash.mjs';
import { readTour } from './tours.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { scenarios } = JSON.parse(readFileSync(join(here, 'scenarios.json'), 'utf8'));

const PLATFORMS = [
  ['web', 'web reference'],
  ['tvos', 'tvOS'],
  ['android', 'Android TV'],
];

const shotFile = (row) => `${row.key}.${row.clip ? 'mp4' : 'png'}`;
const shotPath = (platform, row) => join(here, 'shots', platform, shotFile(row));

// Where a native column's shots came from, written by the gallery workflow when
// it reused an artifact from another commit/branch (e.g. "main @ abc1234").
// Empty for freshly-captured columns and local runs.
const shotSource = (platform) => {
  const p = join(here, 'shots', platform, '.source');
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : '';
};

const hasShots = (platform) => {
  const dir = join(here, 'shots', platform);
  return existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.png'));
};

// The committed pictures of a real device (collect-shots.mjs device): key -> { sha, device,
// native }. The page gets copies in shots/, which is all that ships with it.
const deviceShots = Object.fromEntries(PLATFORMS.map(([platform]) => {
  const manifest = join(here, 'shots-device', platform, 'manifest.json');
  return [platform, existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {}];
}));
const nativeNow = sourceHash(join(here, '..', '..'));

function deviceShot(platform, row) {
  const shot = deviceShots[platform][row.key];
  const file = `${row.key}.${row.clip ? 'mp4' : 'webp'}`;
  const kept = join(here, 'shots-device', platform, file);
  if (!shot || !existsSync(kept)) return null;
  mkdirSync(join(here, 'shots', 'device', platform), { recursive: true });
  copyFileSync(kept, join(here, 'shots', 'device', platform, file));
  const stale = shot.native === nativeNow ? ''
    : `<span class="stale" title="native/ has changed since">captured at ${shot.sha}</span>`;
  return { src: `shots/device/${platform}/${file}`, note: `<span class="note">${shot.device}</span>${stale}` };
}

// Pick up any captured states not in the manifest, so nothing is silently dropped.
const known = new Set(scenarios.map((s) => s.key));
const rows = [...scenarios];
for (const [platform] of PLATFORMS) {
  const dir = join(here, 'shots', platform);
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.png'))) {
    const key = f.replace(/\.png$/, '');
    if (known.has(key)) continue;
    known.add(key);
    rows.push({ key, title: key, unlisted: true });
  }
}

const cell = (row, platform, label) => {
  // A fresh shot first: it is of this commit.
  const shot = existsSync(shotPath(platform, row))
    ? { src: `shots/${platform}/${shotFile(row)}`, note: '' } : deviceShot(platform, row);
  if (shot) {
    const media = row.clip
      ? `<video src="${shot.src}" autoplay muted loop playsinline controls preload="auto"></video>`
      : `<img loading="lazy" src="${shot.src}">`;
    const play = row.key === 'game-garbage' && platform === 'web'
      ? '<a class="play" href="/?test=1&amp;scenario=garbage-attack" target="_blank" rel="noopener">▶ Play triple clear ↗</a>' : '';
    return `<figure><figcaption>${label}${shot.note}${play}</figcaption>${media}</figure>`;
  }
  const why = platform === 'web' && row.tvOnly ? 'no equivalent' : 'not captured';
  return `<figure class="missing"><figcaption>${label}</figcaption><div class="none">${why}</div></figure>`;
};

const sections = rows
  .map((row) => {
    const cells = PLATFORMS.map(([p, label]) => cell(row, p, label)).join('');
    const flag = row.unlisted ? ' <span class="key">(not in scenarios.json)</span>' : '';
    return `<section class="state"><h2>${row.title} <span class="key">${row.key}</span>${flag}</h2><div class="trio">${cells}</div></section>`;
  })
  .join('\n');

// Per-column provenance strip: which commit each native column's shots came
// from, shown only when the workflow reused an artifact (any .source present).
// The web column is captured fresh in the gallery job, so it's excluded.
const nativePlatforms = PLATFORMS.filter(([p]) => p !== 'web');
const provenance = nativePlatforms.some(([p]) => shotSource(p))
  ? nativePlatforms
      .map(([p, label]) => `${label}: <b>${shotSource(p) || (hasShots(p) ? 'this run' : 'not captured')}</b>`)
      .join(' &nbsp;·&nbsp; ')
  : '';

// The native tours are recorded with the boards enabled. Keep the two
// columns independent of whichever screenshot jobs happened to run.
const tourDir = join(here, 'shots', 'tours');
mkdirSync(tourDir, { recursive: true });
copyFileSync(join(here, 'tour-player.js'), join(tourDir, 'player.js'));
const films = ['tvos', 'android'].map(platform => {
  const info = readTour(platform);
  const name = platform === 'tvos' ? 'Apple TV' : 'Android TV';
  const device = platform === 'tvos' ? 'Simulator' : 'Emulator';
  const file = platform + '-' + info.sha;
  for (const ext of ['mp4', 'jpg']) {
    copyFileSync(join(here, 'shots-device', platform, 'tour.' + ext), join(tourDir, file + '.' + ext));
  }
  const stamp = info.stale ? 'Sources changed since ' : 'Recorded at ';
  return { ...info, html: `<figure>
    <figcaption><strong>${name}</strong> · ${device}
      <a href="shots/tours/${file}.mp4" download>Download MP4</a>
    </figcaption>
    <video aria-label="${name} tour" controls muted playsinline preload="none"
      poster="shots/tours/${file}.jpg" src="shots/tours/${file}.mp4"></video>
    <small class="${info.stale ? 'older' : ''}">${stamp}${info.sha}</small>
  </figure>` };
});
const time = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const chapters = films[0].chapters.map(([at, label]) => {
  const other = films[1].chapters.find(([, title]) => title === label);
  if (!other) return '';
  return `<button class="ctrl" data-times="${at},${other[0]}"><time>${time(at)}</time>${label}</button>`;
}).join('');

// Header, nav, and base styling come from the shared gallery chrome
// (/gallery.css + /gallery-nav.js), so this page is a visual sibling of the
// live Display/Phone galleries; only the comparison grid below is
// page-local. Both assets resolve on the dev server and on the deployed
// preview host (the gallery pod serves them itself).
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TV Gallery — HexStacker Party</title>
<link rel="stylesheet" href="/gallery.css">
<style>
  .legend { margin: 16px 20px 0; color: #8888aa; font-size: 12px; }
  main { padding: 16px 20px 64px; display: flex; flex-direction: column; gap: 36px; }
  .state h2 { font-size: 14px; margin: 0 0 10px; font-weight: 700; letter-spacing: .05em; }
  .state h2 .key { color: #6f6790; font-weight: 400; font-size: 12px; margin-left: 8px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .trio { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; align-items: start; }
  figure { margin: 0; background: #10101f; border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; overflow: hidden; }
  figcaption { padding: 6px 10px; font-size: 12px; color: #8888aa; border-bottom: 1px solid rgba(255,255,255,0.1);
    text-transform: uppercase; letter-spacing: .08em; }
  figcaption .note { float: right; text-transform: none; letter-spacing: 0; color: #6f6790; font-style: italic; }
  figcaption .stale { float: right; margin-right: 8px; padding: 0 6px; border-radius: 4px; background: #ffcf55; color: #10101f;
    text-transform: none; letter-spacing: 0; }
  figcaption .play { float: right; color: #ffcf55; text-transform: none; letter-spacing: 0; }
  figure img, figure video { display: block; width: 100%; height: auto; background: #000; }
  figure.missing .none { display: grid; place-items: center; aspect-ratio: 16/9; color: #5c5578; font-style: italic; }
  .tours { padding: 20px; border-bottom: 1px solid #25253e; }
  .tours h2 { font-size: 19px; letter-spacing: -.02em; }
  .tours h2 span { font-size: 13px; font-weight: 400; color: #aaaac7; margin-left: 8px; }
  .films { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .films figcaption { padding: 10px 12px; color: #bfbfda; text-transform: none; letter-spacing: normal; }
  .films strong { font-size: 14px; color: #fff; }
  .films a { float: right; color: #b6c4ff; }
  .films small { display: block; padding: 7px 12px; font-size: 11px; color: #aaaac7; }
  .films small.older { color: #ffcf55; }
  .films video { aspect-ratio: 16/9; }
  .chapters { display: flex; flex-wrap: wrap; gap: 6px; margin: 14px 0; }
  .chapters button.ctrl { padding: 8px 11px; cursor: pointer; }
  .chapters time { color: #aaaac7; margin-right: 7px; font-variant-numeric: tabular-nums; }
  .chapters button:first-child { background: #ffcf55; color: #10101f; font-weight: 700; }
  .chapters button:hover, .chapters button:focus-visible { border-color: #ffcf55; }
  @media (max-width: 860px) { .films { grid-template-columns: 1fr; } }
  @media (max-width: 1200px) { .trio { grid-template-columns: 1fr; } }
</style></head>
<body>
<header>
  <h1>HEX STACKER · TV</h1>
  <nav data-gallery-nav></nav>
</header>
<section class="tours" id="tours">
  <h2>TV tours <span>${time(films[0].durationMs / 1000)} · 1080p · Silent</span></h2>
  <div class="chapters" role="group" aria-label="Play both tours from a chapter">
    <button class="ctrl" id="play-both">Play both</button>${chapters}
  </div>
  <div class="films">${films.map(f => f.html).join('')}</div>
  <p role="status"></p>
</section>
<p class="legend">Web reference vs native tvOS vs native Android TV, one frozen row per display state, plus clips of the transitions (fixtures: <code>native/session/hex/fixtures.cc</code>, scenario map: <code>scripts/gallery/scenarios.json</code>). Regenerate per <code>scripts/gallery/README.md</code>.</p>
${provenance ? `<p class="legend">Native shot source: ${provenance}. Web reference is captured fresh each run.</p>` : ''}
<main>
${sections}
</main>
<script src="/gallery-nav.js"></script>
<script src="shots/tours/player.js"></script>
</body></html>
`;

const out = join(here, 'gallery.html');
writeFileSync(out, html);
console.log('wrote', out);
