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
  await page.screenshot({ path: join(outDir, `${s.key}.png`) });
  console.log('  captured', s.key);
}

// Clips: film the page through Chrome's screencast (frames arrive as the page
// paints, stamped), from the moment the scenario starts (__TEST__.replay) for
// CLIP_SECONDS, then lay the frames out on their own timestamps at 30 fps.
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
  await page.waitForTimeout(300);
  const start = await page.evaluate(() => { window.__TEST__.replay(); return Date.now() / 1000; });
  await page.waitForTimeout(CLIP_SECONDS * 1000 + 300);
  await cdp.send('Page.stopScreencast');
  await cdp.detach();
  writeClip(s.key, frames, start);
  console.log('  recorded', s.key, `(${frames.length} frames)`);
}
await browser.close();

// The frames that were on screen across [start, start + CLIP_SECONDS], each
// held until the next one (a still page sends none), as an ffmpeg concat list.
function writeClip(key, frames, start) {
  const dir = mkdtempSync(join(tmpdir(), 'clip-'));
  const end = start + CLIP_SECONDS;
  const shown = frames.filter((f, i) => f.t < end && (i + 1 === frames.length || frames[i + 1].t > start));
  if (!shown.length) { problems.push(`clip ${key}: no frames`); return; }
  const list = shown.map((f, i) => {
    const file = join(dir, `${String(i).padStart(4, '0')}.jpg`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    const from = Math.max(f.t, start);
    const to = Math.min(i + 1 < shown.length ? shown[i + 1].t : end, end);
    return `file '${file}'\nduration ${(to - from).toFixed(4)}`;
  });
  // The concat demuxer drops the last entry's duration unless it is repeated.
  list.push(`file '${join(dir, `${String(shown.length - 1).padStart(4, '0')}.jpg`)}'`);
  writeFileSync(join(dir, 'list.txt'), list.join('\n') + '\n');
  const out = join(outDir, `${key}.mp4`);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'),
    '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '23', '-movflags', '+faststart', out]);
  if (r.status !== 0) problems.push(`clip ${key}: ffmpeg failed: ${r.stderr}`);
  rmSync(dir, { recursive: true, force: true });
}

if (problems.length) {
  console.error('web capture is not trustworthy; the display page reported:');
  for (const p of [...new Set(problems)]) console.error('  ' + p);
  process.exit(1);
}
console.log('done ->', outDir);
