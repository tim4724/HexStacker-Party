// Records tests/fixtures/session/<scenario>.jsonl: what the real web display
// sends, plays, stores and shows for a scripted run of relay frames, fastlane
// packets and host events, under a fake clock and without a network. The native
// session replays the inputs and must put out the same.
//
// Usage:
//   node scripts/gen-session-corpus.mjs            rewrite the fixtures
//   node scripts/gen-session-corpus.mjs --check    re-record, require the same bytes
//   --only <scenario>                              one scenario, without the coverage statement
//   --root <dir>                                   record the display of another checkout
//
// First line: {"corpus":"session","version":1,"platform","seed","stored","viewport"}.
// Then one line per input, {"t","in","out"}, t in milliseconds:
//
//   in    one of  {"boot":true}            the display has loaded and shows its lobby
//                 {"frame":true}           an animation frame with the timestamp t
//                 {"tick":true}            the interval of a display that gets no frames
//                 {"relay":"<text>"}       one relay frame, verbatim
//                 {"lane":[peer,"<text>"]} one fastlane packet, verbatim
//                 {"event":[name,arg]}     HEX_EV_<NAME> of native/abi/hex.h
//                 {"jump":ms}              the host stalls for ms: no call, the next line comes late
//   out   what left the display since the previous line, by channel: the lists
//         `link`, `send` (parsed, clientIds as "#1", "#2", ...), `rtc` and `audio`
//         in order, `store` and `reply` as in the native drain, and `chrome`, the
//         whole chromeModel() document when it changed. A pong to a relay frame is
//         among the sends, where the web sent it, not in `reply`. The display's own
//         __rtc signals are not recorded.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';
import { chromium } from 'playwright';
import { installRecorder } from './session-scenarios/page.mjs';
import { Session } from './session-scenarios/driver.mjs';
import { SCENARIOS } from './session-scenarios/index.mjs';
import { checkCoverage } from './session-scenarios/coverage.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(repo, 'tests', 'fixtures', 'session');
const args = process.argv.slice(2);
const check = args.includes('--check');
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = resolve(option('--root', repo));
const only = option('--only');

const ORIGIN = 'https://hexstacker.com';
const BOTS = '/__corpus-ai.mjs';
const VIEWPORT = [1280, 720];
const START = new Date('2026-01-15T12:00:00Z');
const BOOT_AT = 5;

function sortedKeys(key, value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]));
}

// The page's own files, read once from the checkout's dev server and served
// under the production origin, which is where the join URL comes from.
function assets(base) {
  const cache = new Map();
  return (path) => {
    if (!cache.has(path)) {
      cache.set(path, path === BOTS
        ? { contentType: 'text/javascript', body: readFileSync(join(repo, 'scripts/lib/corpus-ai.mjs')) }
        : fetch(base + path).then(async (res) => ({
          status: res.status, contentType: res.headers.get('content-type'), body: Buffer.from(await res.arrayBuffer()),
        })));
    }
    return cache.get(path);
  };
}

async function record(browser, asset, name, scenario) {
  const { platform = 'web', seed = 534, stored = {} } = scenario;
  // The lobby's drifting background is no part of the session.
  const context = await browser.newContext({
    viewport: { width: VIEWPORT[0], height: VIEWPORT[1] }, locale: 'en-US', reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.stack));
    page.on('console', (m) => {
      // The network errors are the assets left out below.
      if (m.type() === 'error' && !/^Failed to load resource|^Party-Server error/.test(m.text())) errors.push(m.text());
    });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === 'www.airconsole.com') return route.fulfill({ contentType: 'text/javascript', body: '' });
      if (!['document', 'script', 'stylesheet'].includes(route.request().resourceType())) return route.abort();
      return route.fulfill(await asset(url.pathname));
    });

    // Paused before it is installed: in between, the clock would follow real time.
    await page.clock.pauseAt(START);
    await page.clock.install({ time: START });
    await page.clock.runFor(BOOT_AT);
    await page.addInitScript(installRecorder, { platform, seed, stored });
    await page.goto(ORIGIN + (platform === 'airconsole' ? '/screen.html' : '/'));
    await page.evaluate(async (bots) => { window.__ai = await import(bots); }, BOTS);

    const session = new Session(page);
    session.now = await page.evaluate(() => { window.__rec.boot(); return performance.now(); });
    if (session.now !== BOOT_AT) throw new Error('booted at ' + session.now);
    await scenario.run(session);
    // Whatever a timer left behind belongs to the next frame.
    if (!scenario.endsHere) await session.run(16);

    const { lines, recorderErrors } = await page.evaluate(() => ({ lines: window.__rec.lines, recorderErrors: window.__rec.errors }));
    errors.push(...recorderErrors);
    if (errors.length) throw new Error(errors.join('\n'));
    return [{ corpus: 'session', version: 1, platform, seed, stored, viewport: VIEWPORT }, ...lines];
  } catch (error) {
    throw new Error(name + ': ' + error.message);
  } finally {
    await context.close();
  }
}

const names = Object.keys(SCENARIOS).filter((name) => !only || name === only);
if (!names.length) throw new Error('no scenario named ' + only);

// Writes the ignored public/display/screen.html, the AirConsole page.
execFileSync(process.execPath, [join(root, 'scripts', 'generate-airconsole-html.js')]);
const { server } = createRequire(import.meta.url)(join(root, 'server', 'index.js'));
await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
const browser = await chromium.launch();
const recorded = new Map();
const failed = [];
try {
  const asset = assets('http://127.0.0.1:' + server.address().port);
  const queue = names.slice();
  await Promise.all(Array.from({ length: Math.min(6, cpus().length) }, async () => {
    for (let name; (name = queue.shift());) {
      try {
        recorded.set(name, await record(browser, asset, name, SCENARIOS[name]));
      } catch (error) {
        failed.push(error.message);
      }
    }
  }));
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}

const problems = failed;
if (!only && !failed.length) problems.push(...checkCoverage([...recorded.values()]));

const file = (name) => join(fixtures, name + '.jsonl');
const text = (lines) => lines.map((line) => JSON.stringify(line, sortedKeys)).join('\n') + '\n';
mkdirSync(fixtures, { recursive: true });
const committed = readdirSync(fixtures).map((f) => f.replace(/\.jsonl$/, ''));
if (check) {
  for (const name of names) {
    if (!recorded.has(name)) continue;
    const fresh = text(recorded.get(name));
    const was = committed.includes(name) ? readFileSync(file(name), 'utf8') : '';
    if (fresh === was) continue;
    const old = was.split('\n');
    problems.push(name + ': differs from a fresh recording, first at line ' + (fresh.split('\n').findIndex((l, i) => l !== old[i]) + 1));
  }
  if (!only) for (const name of committed) if (!names.includes(name)) problems.push(name + ': a fixture without a scenario');
} else if (!problems.length) {
  if (!only) for (const name of committed) if (!names.includes(name)) rmSync(file(name));
  for (const [name, lines] of recorded) writeFileSync(file(name), text(lines));
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
const count = [...recorded.values()].reduce((sum, lines) => sum + lines.length, 0);
console.log('session corpus ' + (check ? 'matches' : 'written') + ' (' + recorded.size + ' scenarios, ' + count + ' lines)');
