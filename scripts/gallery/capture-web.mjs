// Capture the web display reference screens (scenarios.json without the `tvOnly` rows),
// each row's `fixture` handed to the display test harness, for side-by-side gap review
// against the native TV ports. Writes shots/web/<key>.png at 1920x1080.
//
// Usage:
//   node capture-web.mjs <baseURL>      e.g. node capture-web.mjs http://localhost:8770
//
// Requires a running server (node server/index.js) serving the repo, and
// Playwright (`npx playwright install chromium` once). Best-effort: if
// Playwright is unavailable the native-only gallery still works.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';

const base = (process.argv[2] || 'http://localhost:8770').replace(/\/$/, '');
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, 'shots', 'web');
mkdirSync(outDir, { recursive: true });

const { scenarios } = JSON.parse(readFileSync(join(here, 'scenarios.json'), 'utf8'));
const states = scenarios.filter((s) => !s.tvOnly);

// The harness takes the keys of a fixture as they are, true as 1. The seed keeps
// the pieces behind the lobby the same from run to run.
function url(s) {
  const p = new URLSearchParams({ test: '1', bg: '1', lang: 'en', seed: '1' });
  for (const [k, v] of Object.entries(s.fixture)) p.set(k, String(v === true ? 1 : v));
  return `${base}/?${p.toString()}`;
}

let chromium;
try { ({ chromium } = await import('playwright')); }
catch { console.error('playwright not installed — skipping web capture (run: npx playwright install chromium)'); process.exit(2); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

// Fail loudly rather than shipping a gallery of welcome screens. A missing
// script or a fixture the core refuses leaves the welcome screen or an empty
// lobby, which still screenshots fine, so without this the run stays green and
// the gap review silently compares the wrong pixels.
const problems = [];
page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
page.on('response', (r) => {
  if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);
});

// The picture is complete, in the page's final fonts.
async function open(s) {
  await page.goto(s.webPage ? base + s.webPage : url(s));
  if (s.webPage) return page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.fonts.status === 'loaded' && window.__TEST__?.state().ready);
}

for (const s of states) {
  await open(s);
  // A player's card fills when the hex that drops into it has landed. 'disabled'
  // takes every other entrance to its end.
  await page.waitForFunction(() => !document.querySelector('.join-drop'));
  await page.screenshot({
    path: join(outDir, `${s.key}.png`),
    animations: 'disabled',
    // The comparison has its own Play link. Don't bake inert replay controls
    // into the still underneath it.
    style: s.key === 'game-garbage' ? '#game-toolbar { display: none !important }' : undefined,
  });
  console.log('  captured', s.key);
}

await browser.close();

if (problems.length) {
  console.error('web capture is not trustworthy; the display page reported:');
  for (const p of [...new Set(problems)]) console.error('  ' + p);
  process.exit(1);
}
console.log('done ->', outDir);
