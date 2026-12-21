// Ad-clip composite orchestrator. Loads the display iframe, waits for it to
// signal readiness, then runs the named clip module against it. Sets
// window.__AD_CLIP_DONE__ when the timeline ends so the Node-side capture
// knows when to close the recording context.

import { stage, run as play } from './clips/gameplay-clip.js';

const params = new URLSearchParams(window.location.search);
const CLIP = params.get('clip') || 'normal4p';
const DURATION_MS = parseInt(params.get('duration'), 10);
// Game-speed multiplier applied via patched performance.now.
// 1 = real time. 0.5 = half speed (browser has 2× wall-time per game-frame),
// improves capture quality at high SCALE. Patching happens just before GO.
const TIME_SCALE = parseFloat(params.get('timeScale')) || 1;
document.body.classList.add(`clip-${CLIP}`);

const displayIframe = document.getElementById('display-iframe');

// Every clip puts its match on the display inside its own stage().
displayIframe.src = '/?adclip=1&lang=en';

const ready = new Promise((resolve) => window.addEventListener('message', (e) => {
  if (e.data?.type === 'adclip-ready') resolve();
}));

// --- Run clip ---
async function run() {
  await ready;
  await wait(150);

  const ctx = { display: displayIframe.contentWindow, clip: CLIP, durationMs: DURATION_MS };

  // Stage the scene BEFORE recording starts, so the iframe never shows its
  // welcome screen when the screencast goes live.
  await stage(ctx);
  // Staging may have just swapped screens, and showScreen's fade-through
  // exit keeps the outgoing screen (welcome/lobby) visible ABOVE the staged
  // scene as a fixed .closing layer for SCREEN_EXIT_MS. Wait for that fade
  // to finish before declaring the scene staged, or the clip's first frames
  // catch the welcome title cross-fading over the staged content.
  await displayTransitionsSettled();
  // Two RAFs to make sure the canvas paints the staged scene before we
  // hand control to capture.js.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  // Tell the capture harness the scene is staged. Capture.js starts its
  // screencast in response, then writes __AD_CLIP_GO__ when the recorder
  // is live so the animation begins inside the captured timeline.
  window.__AD_CLIP_READY__ = true;
  while (!window.__AD_CLIP_GO__) {
    await new Promise((r) => requestAnimationFrame(() => r()));
  }

  // Apply time-scale right before clip start so staging is unaffected.
  if (TIME_SCALE !== 1) {
    applyTimeScale(window, TIME_SCALE);
    applyTimeScale(displayIframe.contentWindow, TIME_SCALE);
  }

  window.__AD_GESTURES__ = [];
  window.__AD_CLIP_T_START__ = performance.now();
  await play(ctx);
  window.__AD_CLIP_T_END__ = performance.now();
  // Hold the final scene a few frames so the closing cut doesn't slice
  // into the last animation frame.
  await wait(120);
  window.__AD_CLIP_DONE__ = true;
}

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Poll each frame until the display iframe has no running screen-exit fade
// (.closing element, see fadeHide in DisplayState.js). The timeout guard
// keeps a stuck class from hanging the capture; 2s covers SCREEN_EXIT_MS
// (180ms) with a wide margin.
async function displayTransitionsSettled(timeoutMs = 2000) {
  const t0 = performance.now();
  for (;;) {
    const doc = displayIframe.contentDocument;
    if (doc && !doc.querySelector('.closing')) return;
    if (performance.now() - t0 > timeoutMs) return;
    await new Promise((r) => requestAnimationFrame(() => r()));
  }
}

// Patch performance.now and requestAnimationFrame on the given window so the
// in-page clock advances at `scale` × wall-clock. The core's time is the
// timestamp of its frames, so it needs the latter.
function applyTimeScale(win, scale) {
  const origPerf = win.performance.now.bind(win.performance);
  const origRAF = win.requestAnimationFrame.bind(win);
  const startPerf = origPerf();
  const scalePerf = (t) => startPerf + (t - startPerf) * scale;
  win.performance.now = () => scalePerf(origPerf());
  win.requestAnimationFrame = (cb) => origRAF((timestamp) => cb(scalePerf(timestamp)));
}

run().catch((err) => {
  console.error('[ad-clip] run failed:', err);
  // Set done so the capture script won't hang forever; the resulting clip
  // will be obviously broken and easy to spot.
  window.__AD_CLIP_DONE__ = true;
  window.__AD_CLIP_ERROR__ = String(err && err.stack || err);
});
