// Capture the web display reference screens (the states in scenarios.json with
// a `web` mapping) using the production display test harness, for side-by-side
// gap review against the native TV ports. Writes shots/web/<key>.png at 1920x1080,
// and shots/web/<key>.mp4 for the clips (needs ffmpeg; skipped without it).
//
// Usage:
//   node capture-web.mjs <baseURL>      e.g. node capture-web.mjs http://localhost:8770
//
// Requires a running server (node server/index.js) serving the repo, and
// Playwright (`npx playwright install chromium` once). Best-effort: if
// Playwright is unavailable the native-only gallery still works.
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const base = (process.argv[2] || 'http://localhost:8770').replace(/\/$/, '');
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, 'shots', 'web');
mkdirSync(outDir, { recursive: true });

const { scenarios } = JSON.parse(readFileSync(join(here, 'scenarios.json'), 'utf8'));
const states = scenarios.filter((s) => s.web);

function url(s) {
  const p = new URLSearchParams({ test: '1', bg: '1', lang: 'en', scenario: s.web.scenario,
                                  players: String(s.web.players ?? 4), level: '1' });
  for (const [k, v] of Object.entries(s.web.params ?? {})) p.set(k, String(v));
  return `${base}/?${p.toString()}`;
}

let chromium;
try { ({ chromium } = await import('playwright')); }
catch { console.error('playwright not installed — skipping web capture (run: npx playwright install chromium)'); process.exit(2); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

// Fail loudly rather than shipping a gallery of welcome screens. A missing
// script leaves the harness init half-dead and every state falls back to the
// welcome screen, which still screenshots fine, so without this the run stays
// green and the gap review silently compares the wrong pixels.
const problems = [];
page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
page.on('response', (r) => {
  if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);
});

// A fixed beat per state, long enough for its entrance: the results rows
// stagger in over ~1.2s (8 players), and the highscore board follows them,
// its new best glowing twice (done ~4.2s in).
const settleMs = (s) => {
  if (s.web.scenario === 'effects-combo') return 1400;
  if (s.web.scenario === 'results') return s.web.params?.highscores ? 4500 : 1500;
  return 700;
};

for (const s of states.filter((s) => !s.clip)) {
  await page.goto(url(s), { waitUntil: 'networkidle' });
  await page.waitForTimeout(settleMs(s));
  // The comparison has its own Play link. Don't bake inert replay controls
  // into the still underneath it.
  await page.screenshot({
    path: join(outDir, `${s.key}.png`),
    style: s.key === 'game-garbage' ? '#game-toolbar { display: none !important }' : undefined,
  });
  console.log('  captured', s.key);
}

// Clips: film the page through Chrome's screencast (frames arrive as the page
// paints, stamped), from the moment the scenario starts (__TEST__.replay) for
// CLIP_SECONDS, then resample them to 30 fps on their timestamps.
const CLIP_SECONDS = 5;
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
for (const s of states.filter((s) => s.clip)) {
  if (!hasFfmpeg) { console.warn('  skipped clip', s.key, '(no ffmpeg)'); continue; }
  await page.goto(url(s), { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ data: f.data, t: f.metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080 });
  for (let i = 0; i < 50 && !frames.length; i++) await page.waitForTimeout(100);
  const start = await page.evaluate(() => { window.__TEST__.replay(); return Date.now() / 1000; });
  await page.waitForTimeout(CLIP_SECONDS * 1000 + 300);
  await cdp.send('Page.stopScreencast');
  await cdp.detach();
  writeClip(s.key, frames, start);
  console.log('  recorded', s.key, `(${frames.length} frames)`);
}
await browser.close();

// Resample the stamped frames onto a 30 fps grid over [start, start +
// CLIP_SECONDS]: each output frame is the one on screen at its time (a still
// page sends none, so the last one holds).
function writeClip(key, frames, start) {
  if (!frames.length) { problems.push(`clip ${key}: no frames`); return; }
  const dir = mkdtempSync(join(tmpdir(), 'clip-'));
  let f = 0;
  for (let k = 0; k < CLIP_SECONDS * 30; k++) {
    const t = start + k / 30;
    while (f + 1 < frames.length && frames[f + 1].t <= t) f++;
    writeFileSync(join(dir, `${String(k).padStart(4, '0')}.jpg`), Buffer.from(frames[f].data, 'base64'));
  }
  const out = join(outDir, `${key}.mp4`);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '30', '-i', join(dir, '%04d.jpg'),
    '-vf', 'format=yuv420p', '-c:v', 'libx264', '-crf', '23', '-movflags', '+faststart', out]);
  if (r.status !== 0) problems.push(`clip ${key}: ffmpeg failed: ${r.stderr}`);
  rmSync(dir, { recursive: true, force: true });
}

if (problems.length) {
  console.error('web capture is not trustworthy; the display page reported:');
  for (const p of [...new Set(problems)]) console.error('  ' + p);
  process.exit(1);
}
console.log('done ->', outDir);
