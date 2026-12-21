// Ad-clip capture — Playwright drives the composite page for each clip,
// CDP screencast streams JPEG frames to disk at the browser's native paint
// rate (~95 fps), and the frames are resampled to a fixed FPS for the
// compositor in trailer/.
//
// Why screencast (not Page.captureScreenshot per frame): screencast is the
// purpose-built API for streaming captures and runs at the browser's natural
// paint rate without round-tripping every frame through the WebSocket. A
// per-frame captureScreenshot loop tops out at ~30 fps on this hardware
// because each call serialises a full JPEG over CDP.
//
// Usage:
//   node artwork/ad-clip/capture.js
//
// Output: output/raw/trailer/clip-<name>-16x9/frame-%04d.jpg + meta.json per clip.

'use strict';

const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

const PORT = parseInt(process.env.PORT, 10) || 4100;
const BASE_URL = `http://localhost:${PORT}`;
const OUTPUT_RAW = path.resolve(__dirname, 'output', 'raw', 'trailer');

// Game-speed scale during recording. < 1 slows the in-page clock so each
// wall-clock second covers less game-time, giving the browser more time to
// paint per game-frame at the target 60fps output. Patches performance.now
// and the frames' timestamps in the composite and iframe contexts.
// Capture wall-clock time becomes durationMs / TIME_SCALE per clip.
const TIME_SCALE = 0.25;

// Render scale. The page always lays out at ASPECTS' CSS size (1920×1080),
// so SCALE never changes composition — only raster density. SCALE=2 emits
// true 3840×2160 frames at ~4× the per-frame cost.
//
// This needs BOTH knobs, and they do different jobs:
//   --force-device-scale-factor (browser-level, applied in main()) is what
//     actually widens the screencast frame. CDP screencast emits frames at
//     the CSS viewport size, so Playwright's deviceScaleFactor alone is
//     invisible to it — DSF=2 rasterises internally at 4K but still hands
//     back a downsampled 1080p JPEG. The launch flag moves the whole
//     device-pixel grid instead, so frames come out at 3840×2160.
//   deviceScaleFactor (context-level, below) is what sets window.devicePixel-
//     Ratio in the page. The display sizes its canvas by DPR, so without it
//     the board would render at 1920×1080 and merely be scaled up into the
//     4K frame — sharp DOM text, mushy hexes.
// Set one without the other and you get resolution with no detail, or detail
// with no resolution.
const SCALE = 2;

const JPEG_QUALITY = 98;

// Per-clip threshold (ms of output/game-time) for the post-capture freeze
// sniff. The resampled frames are run through ffmpeg freezedetect; a visual
// freeze longer than this means either the iframe's compositor cache went
// stale or the page's main thread stalled mid-capture, and we retry.
const FREEZE_THRESHOLD_MS = {
  normal4p: 1000,
  pillow4p: 1000,
  neon4p:   250,
  chaos8p:  1000,
};
const MAX_CAPTURE_ATTEMPTS = 3;

// Output frame rate. Native screencast emits at ~95 fps at 1080p, so 60 fps
// output gets near-1:1 nearest-neighbour copies (rare duplicates).
const FPS = 60;
// Bump when the game, its moments or the framing change so earlier frames are recaptured.
const TAKE = 6;
// Tail buffer captured past the clip's `durationMs` so the closing animation
// frame lands fully inside the captured timeline. Mirrors the trailing
// wait(120) at the end of composite.js's run().
const TAIL_MS = 120;

// Capture viewport size. Single 16:9 aspect; 1080p CSS pixels.
const ASPECTS = [
  { name: '16x9', width: 1920, height: 1080 },
];

// What a clip shows is defined in composite/clips/.
const CLIPS = [
  { name: 'duel',     durationMs: 7600 },
  // The AirConsole cut only: the others record their own four- and eight-player matches.
  { name: 'normal4p', durationMs: 7000 },
  { name: 'pillow4p', durationMs: 6000 },
  { name: 'neon4p',   durationMs: 5500 },
  { name: 'chaos8p',  durationMs: 7000 },
];

async function main() {
  const clips = process.argv.includes('--intro-only') ? CLIPS.slice(0, 1) : CLIPS;

  let chromium;
  try {
    // @playwright/test is what's in devDependencies; it re-exports the same
    // `chromium` namespace as the `playwright` core package, so requiring it
    // directly avoids relying on the implicit transitive dep on `playwright`.
    ({ chromium } = require('@playwright/test'));
  } catch (err) {
    console.error('Playwright not installed. Run `npx playwright install chromium` first.');
    process.exit(1);
  }

  // Idempotent capture: skip clips that already have a meta.json matching
  // the current clip + capture settings, while still recapturing when
  // the settings above change.
  // Set AD_FORCE_RECAPTURE=1 to force a fresh capture of every clip.
  fs.mkdirSync(OUTPUT_RAW, { recursive: true });
  const force = process.env.AD_FORCE_RECAPTURE === '1';
  const toCapture = [];
  const reused = [];
  for (const aspect of ASPECTS) {
    for (const clip of clips) {
      const dir = path.join(OUTPUT_RAW, `clip-${clip.name}-${aspect.name}`);
      const metaPath = path.join(dir, 'meta.json');
      if (!force && fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
          if (meta.gestures?.length && isReusableCapture(meta, aspect, clip)) {
            reused.push(`${clip.name}-${aspect.name}`);
            continue;
          }
        } catch (_) {}
      }
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      toCapture.push({ aspect, clip });
    }
  }
  if (reused.length) console.log(`Reusing existing captures: ${reused.join(', ')}`);

  // Server + browser both live in the try so a `waitForServer` timeout
  // (or any spawn/launch error) still tears down the spawned process —
  // otherwise an orphaned node would hold the port and break the next run.
  let server = null;
  let browser = null;
  try {
    console.log(`Spawning server on port ${PORT}…`);
    server = spawnServer(PORT);
    await waitForServer(PORT, server);
    browser = await chromium.launch({
      headless: true,
      args: [`--force-device-scale-factor=${SCALE}`],
    });
    const room = await browser.newPage({ viewport: { width: 2880, height: 1620 }, deviceScaleFactor: 1 });
    const name = process.env.AD_ROOM || 'midnight';
    const backgrounds = ['midnight', 'coast', 'arcade', 'cabin', 'library'];
    if (!backgrounds.includes(name)) throw new Error('AD_ROOM must be one of ' + backgrounds.join(', '));
    const svg = name === 'midnight' ? 'room.svg' : `rooms/${name}.svg`;
    await room.goto(require('url').pathToFileURL(path.join(__dirname, 'trailer', svg)).href);
    await room.screenshot({ path: path.join(OUTPUT_RAW, 'room.png'), scale: 'css' });
    await room.close();
    await captureLobby(browser);
    await require('./trailer/artwork')(browser, BASE_URL, OUTPUT_RAW);
    for (const { aspect, clip } of toCapture) {
      await captureWithRetry(browser, aspect, clip);
    }
  } finally {
    if (browser) await browser.close();
    if (server) server.kill('SIGTERM');
  }
  console.log('Capture complete →', OUTPUT_RAW);
}

// Capture the real gallery lobby, which uses the permanent site QR. Never
// record a live room code that will expire before the trailer is published.
async function captureLobby(browser) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, locale: 'en-US',
  });
  try {
    // Install before navigation so the faint falling pieces share the clock
    // with the join animations throughout the entire six-beat shot.
    const start = new Date('2026-01-01T00:00:00Z');
    await page.clock.install({ time: start });
    await page.goto(`${BASE_URL}/?scenario=lobby&players=0&adclip=1&seed=42`);
    await page.locator('#qr-code').waitFor({ state: 'visible', timeout: 5000 });
    await page.addStyleTag({ content: '#relay-status-bar { display: none !important }' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);

    // The drop lands on a JS timer. Step that timer and the browser's
    // animation timeline together, including the overlapping second join.
    await page.clock.pauseAt(new Date(start.getTime() + 10000));
    const beat = 60 / 132;
    const dropFrame = n => Math.round((n * beat - 0.2) * FPS);
    const players = [
      { frame: dropFrame(3), name: 'Emma', colorIndex: 0 },
      { frame: dropFrame(4), name: 'Mia', colorIndex: 4 },
    ];
    await page.evaluate(() => window.__TEST__.reconnect());
    const dir = path.join(OUTPUT_RAW, 'joins');
    fs.mkdirSync(dir, { recursive: true });
    const frameCount = Math.round(6 * beat * FPS);
    for (let frame = 0; frame < frameCount; frame++) {
      const ms = Math.round(frame * 1000 / FPS);
      const player = players.find(p => p.frame === frame);
      if (player) {
        // What the relay says of a phone that joins. The page shows it with its next frame.
        await page.evaluate(({ name, colorIndex }) => {
          const from = colorIndex + 1;
          const { relay } = window.__TEST__;
          relay({ type: 'peer_joined', index: from });
          relay({ type: 'message', from, data: { type: 'hello', name, colorIndex } });
          relay({ type: 'message', from, data: { type: 'set_level', level: 2 } });
        }, player);
      }
      if (frame) await page.clock.runFor(ms - Math.round((frame - 1) * 1000 / FPS));
      await page.evaluate(({ joins, ms }) => {
        if (joins && !document.querySelector('.join-drop')) throw new Error('Missing lobby join animation');
        // CSS and Element.animate run on the compositor clock, independently
        // of setTimeout. Freeze each new effect at its captured start time.
        for (const effect of document.getAnimations()) {
          if (!effect.effect?.target?.closest('.join-drop, .player-card.join-pop')) continue;
          if (effect.previewStart === undefined) {
            effect.previewStart = ms;
            effect.pause();
          }
          effect.currentTime = ms - effect.previewStart;
        }
      }, { joins: !!player, ms });
      await page.screenshot({ path: path.join(dir, `frame-${frame}.png`) });
    }
  } finally {
    await page.close();
  }
}

async function captureOne(browser, aspect, clip, opts) {
  const skipFreezeCheck = !!(opts && opts.skipFreezeCheck);
  // `timeScale` triggers in-page time patching so the game runs slower than
  // wall-clock for higher-quality recording (see TIME_SCALE).
  const clipTimeScale = TIME_SCALE;
  const url = `${BASE_URL}/artwork/ad-clip/index.html?clip=${encodeURIComponent(clip.name)}&aspect=${aspect.name}&duration=${clip.durationMs}&timeScale=${clipTimeScale}`;
  const targetDir = path.join(OUTPUT_RAW, `clip-${clip.name}-${aspect.name}`);
  const stagingDir = path.join(targetDir, '_staging');
  fs.mkdirSync(stagingDir, { recursive: true });

  const outW = Math.round(aspect.width * SCALE);
  const outH = Math.round(aspect.height * SCALE);
  console.log(`  capture ${clip.name} ${aspect.name} → ${outW}×${outH} frames (${aspect.width}×${aspect.height} CSS @ ${SCALE}×)`);

  const context = await browser.newContext({
    viewport: { width: aspect.width, height: aspect.height },
    deviceScaleFactor: SCALE,
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.warn(`    [pageerror] ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.warn(`    [console.error] ${msg.text()}`);
  });

  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.enable');

  // Frames stream straight to disk (bounded memory regardless of clip
  // length), tagged with their CDP wall-clock timestamp for the resampler.
  const frames = [];
  let gestures;
  let screencastActive = false;
  let firstFrameResolve = null;
  const firstFramePromise = new Promise((r) => { firstFrameResolve = r; });
  let ackErrorWarned = false;

  cdp.on('Page.screencastFrame', async (frame) => {
    if (screencastActive) {
      const seq = frames.length;
      const stagingPath = path.join(stagingDir, `f${String(seq).padStart(6, '0')}.jpg`);
      fs.writeFileSync(stagingPath, Buffer.from(frame.data, 'base64'));
      frames.push({ t: frame.metadata.timestamp, path: stagingPath });
      if (firstFrameResolve) { firstFrameResolve(); firstFrameResolve = null; }
    }
    // Ack failures are expected during teardown (page closing races with
    // pending frames). Warn once so a real ack failure mid-clip is visible.
    try {
      await cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId });
    } catch (err) {
      if (!ackErrorWarned) {
        console.warn(`    [screencast ack] ${err.message} — further occurrences suppressed`);
        ackErrorWarned = true;
      }
    }
  });

  let actualClipMs = clip.durationMs;
  let clipError = null;

  try {
    await page.goto(url, { timeout: 10000 });
    await page.waitForFunction(() => window.__AD_CLIP_READY__ === true, null, { timeout: 15000 });

    // Set the gate BEFORE the screencast start so we never drop a frame
    // that arrives in the resolve-microtask of cdp.send.
    screencastActive = true;
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: JPEG_QUALITY,
      everyNthFrame: 1,
    });

    // Wait for the first frame to confirm the recorder is live before
    // releasing the clip — animation will then begin inside the captured
    // timeline rather than racing the screencast.
    await Promise.race([
      firstFramePromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error('no screencast frame within 2s')), 2000)),
    ]);

    await page.evaluate(() => { window.__AD_CLIP_GO__ = true; });
    await page.waitForFunction(() => window.__AD_CLIP_DONE__ === true, null, {
      // Wall-clock budget: clip's game-time slot stretched by
      // 1/clipTimeScale, plus the existing 12s safety margin for staging +
      // teardown.
      timeout: Math.round(clip.durationMs / clipTimeScale) + 12000,
    });

    screencastActive = false;
    await cdp.send('Page.stopScreencast');

    const result = await page.evaluate(() => ({
      err: window.__AD_CLIP_ERROR__ || null,
      tStart: window.__AD_CLIP_T_START__,
      tEnd: window.__AD_CLIP_T_END__,
      gestures: window.__AD_GESTURES__,
    }));
    gestures = result.gestures;
    clipError = result.err;
    if (typeof result.tStart === 'number' && typeof result.tEnd === 'number') {
      actualClipMs = Math.round(result.tEnd - result.tStart);
    }
  } finally {
    await context.close();
  }

  if (clipError) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    throw new Error(`clip "${clip.name}" reported error: ${clipError}`);
  }
  if (frames.length === 0) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    throw new Error(`clip "${clip.name}" produced no frames`);
  }

  console.log(`    captured ${frames.length} frames @ ~${(frames.length / actualClipMs * 1000).toFixed(1)} fps native`);

  // Resample staging frames → fixed-FPS sequence in targetDir. Both inputs
  // and output ticks are sorted by time, so a moving cursor finds nearest-
  // neighbour for every output tick in O(N).
  //
  // Output length follows actualClipMs (= run() return time, in game-time
  // since the page's perf.now is patched by TIME_SCALE) rather than the
  // configured durationMs, and is capped at it so a runaway clip still stops.
  //
  // Source frames carry wall-clock timestamps from CDP, so when
  // clipTimeScale < 1 they're spread across more wall-clock time than the
  // output covers. For each output frame f we want the source frame whose
  // game-time matches f/FPS — i.e. wall-clock f / (FPS × clipTimeScale)
  // past t0.
  const effectiveMs = Math.min(actualClipMs, clip.durationMs);
  const totalOutMs = effectiveMs + TAIL_MS;
  const totalOutFrames = Math.round((totalOutMs / 1000) * FPS);
  const t0 = frames[0].t;
  const tEndSec = t0 + (totalOutMs / 1000) / clipTimeScale;

  let cursor = 0;
  let writeIdx = 0;
  for (let f = 0; f < totalOutFrames; f++) {
    const targetT = t0 + f / (FPS * clipTimeScale);
    if (targetT > tEndSec) break;
    while (cursor + 1 < frames.length &&
           Math.abs(frames[cursor + 1].t - targetT) <= Math.abs(frames[cursor].t - targetT)) {
      cursor++;
    }
    const dst = path.join(targetDir, `frame-${String(writeIdx).padStart(4, '0')}.jpg`);
    fs.copyFileSync(frames[cursor].path, dst);
    writeIdx++;
  }

  // Freeze sniff — run ffmpeg freezedetect over the resampled output frames
  // and take the longest reported visual freeze. Runs on output frames (not
  // staging) because they're uniformly timed (60fps game-time), so the
  // thresholds read directly as visible-freeze milliseconds regardless of
  // TIME_SCALE. If it exceeds this clip's threshold, the capture stalled
  // (stale compositor cache or a main-thread hang) and the caller retries.
  // skipFreezeCheck=true is used by the last-resort retry path in
  // captureWithRetry so that we always commit frames to disk after the
  // attempt budget is exhausted (otherwise the edit would fail with no
  // input dir for this clip).
  const threshold = FREEZE_THRESHOLD_MS[clip.name] != null ? FREEZE_THRESHOLD_MS[clip.name] : 1000;
  const maxFreezeMs = detectMaxFreezeMs(targetDir, writeIdx);
  if (!skipFreezeCheck && maxFreezeMs > threshold) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    fs.rmSync(targetDir, { recursive: true, force: true });
    return { freezeDetected: true, maxFreezeMs, threshold };
  }

  fs.writeFileSync(path.join(targetDir, 'meta.json'), JSON.stringify({
    frameCount: writeIdx,
    take: TAKE,
    gestures,
    fps: FPS,
    durationMs: clip.durationMs,
    actualClipMs,
    // captureWidth/Height = actual screencast frame dimensions in pixels
    // (viewport CSS size × SCALE, via --force-device-scale-factor).
    // the source size of the edit.
    captureWidth: outW,
    captureHeight: outH,
    scale: SCALE,
    jpegQuality: JPEG_QUALITY,
    timeScale: clipTimeScale,
  }, null, 2));

  fs.rmSync(stagingDir, { recursive: true, force: true });
  console.log(`    → ${path.relative(process.cwd(), targetDir)} (${writeIdx} frames, ~${actualClipMs}ms, max freeze ${maxFreezeMs.toFixed(0)}ms)`);
  return { freezeDetected: false, maxFreezeMs };
}

function isReusableCapture(meta, aspect, clip) {
  return meta.take === TAKE &&
    meta.durationMs === clip.durationMs &&
    meta.fps === FPS &&
    meta.captureWidth === Math.round(aspect.width * SCALE) &&
    meta.captureHeight === Math.round(aspect.height * SCALE) &&
    meta.scale === SCALE &&
    meta.jpegQuality === JPEG_QUALITY &&
    meta.timeScale === TIME_SCALE;
}

// Wrap captureOne with retry-on-freeze. Up to MAX_CAPTURE_ATTEMPTS
// freeze-checked attempts; each is a fresh browser context, so transient
// compositor-cache issues from one run don't carry over. If all of them
// freeze, ONE additional last-resort capture runs with skipFreezeCheck so
// the pipeline always commits frames to disk for the edit — making the
// real worst case MAX_CAPTURE_ATTEMPTS + 1 captureOne invocations.
async function captureWithRetry(browser, aspect, clip) {
  for (let attempt = 1; attempt <= MAX_CAPTURE_ATTEMPTS; attempt++) {
    const result = await captureOne(browser, aspect, clip);
    if (!result.freezeDetected) return result;
    if (attempt < MAX_CAPTURE_ATTEMPTS) {
      // "retry N/M" counts user-visible retries (M = MAX-1). The Mth iteration
      // doesn't print a retry line — it falls through to the last-resort path
      // below, which runs one more captureOne with the freeze check disabled.
      console.warn(`    ⚠ freeze ${result.maxFreezeMs.toFixed(0)}ms > ${result.threshold}ms — retry ${attempt}/${MAX_CAPTURE_ATTEMPTS - 1}`);
    } else {
      console.warn(`    ⚠ freeze persists after ${MAX_CAPTURE_ATTEMPTS} attempts — shipping the last one anyway`);
      // Last-resort capture: skip the freeze check so we always commit
      // frames to disk regardless of staleness. Without this, a 4th attempt
      // that also freezes would rmSync its own targetDir and the edit would
      // bail with "missing inputs" — defeating the "ship anyway" intent.
      return await captureOne(browser, aspect, clip, { skipFreezeCheck: true });
    }
  }
}

// Longest visual freeze (ms) in a resampled frame directory, via ffmpeg
// freezedetect. n=0.001 was validated against a shipped 1.5s neon4p hang: any real
// gameplay change is orders of magnitude above it. d=0.1 is just the reporting floor; the
// caller compares the max against the per-clip threshold.
function detectMaxFreezeMs(frameDir, frameCount) {
  if (frameCount < 2) return 0;
  const res = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'info',
    '-framerate', String(FPS), '-i', path.join(frameDir, 'frame-%04d.jpg'),
    '-vf', 'freezedetect=n=0.001:d=0.1',
    '-f', 'null', '-',
  ], { encoding: 'utf-8' });
  if (res.error || res.status !== 0) {
    const msg = res.error ? res.error.message : `exit ${res.status}`;
    console.warn(`    [freeze sniff] ffmpeg unavailable or failed (${msg}), skipping sniff`);
    return 0;
  }
  // freezedetect logs freeze_start / freeze_duration pairs to stderr. A
  // freeze still active at EOF gets a start but no duration; close it
  // against the sequence end.
  let maxSec = 0;
  let openStart = null;
  for (const [, key, value] of res.stderr.matchAll(/freezedetect\.freeze_(start|duration): ([\d.]+)/g)) {
    if (key === 'start') openStart = parseFloat(value);
    else { maxSec = Math.max(maxSec, parseFloat(value)); openStart = null; }
  }
  if (openStart != null) maxSec = Math.max(maxSec, frameCount / FPS - openStart);
  return maxSec * 1000;
}

function spawnServer(port) {
  const proc = spawn('node', [path.resolve(__dirname, '..', '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(port) },
    // stdout inherits so it can't fill the OS pipe buffer (~64KB) and block
    // the server during long captures. stderr is piped+drained for the
    // [server] prefix on warnings/errors.
    stdio: ['ignore', 'inherit', 'pipe'],
  });
  proc.stderr.on('data', (chunk) => process.stderr.write('[server] ' + chunk));
  // waitForServer() polls /health AND proc.exitCode for readiness — much
  // sturdier than parsing stdout for a magic "running on" string, and
  // surfaces a server crash immediately instead of waiting the full timeout.
  return proc;
}

async function waitForServer(port, proc, timeoutMs = 10000) {
  const url = `http://localhost:${port}/health`;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    // Fail-fast on a server crash. proc.exitCode flips to a non-null value
    // the moment the child exits; without this check, a startup error
    // (port in use, missing dep, syntax error) would burn the full
    // timeoutMs before reporting a misleading "did not respond" message.
    if (proc && proc.exitCode != null) {
      throw new Error(`Server exited early (code ${proc.exitCode}) before /health became reachable`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server did not respond at ${url} within ${timeoutMs}ms`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
