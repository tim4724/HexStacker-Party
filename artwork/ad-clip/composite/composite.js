// Ad-clip composite orchestrator. Loads the display + 8 controller iframes,
// waits for each to signal readiness, then runs the named clip module
// against them. Sets window.__AD_CLIP_DONE__ when the timeline ends so the
// Node-side capture knows when to close the recording context.

const params = new URLSearchParams(window.location.search);
const CLIP = params.get('clip') || 'normal4p';
const ASPECT = params.get('aspect') === '9x16' ? '9x16' : '16x9';
// Forwarded from capture.js so the card-style logo clip can size its
// hold-time to the slot the variant allocated. 0 means unset.
const DURATION_MS = parseInt(params.get('duration'), 10) || 0;
// Game-speed multiplier applied via patched performance.now.
// 1 = real time. 0.5 = half speed (browser has 2× wall-time per game-frame),
// improves capture quality at high SCALE. Patching happens just before GO.
const TIME_SCALE = parseFloat(params.get('timeScale')) || 1;
// Keep controllers indexed by player color, including hidden slots.
// The duel uses slots 0 and 4, and the phones of chaos8p are offscreen.
const TOTAL_PHONES = 8;
// Phone labels match the controller's FAKE_NAMES[colorIdx] anyway — the
// URL `name=` param is here so the labels stay in sync if those defaults
// ever change. Order matches the lobby's player-card order.
const PHONE_NAMES = ['Emma', 'Jake', 'Sofia', 'Liam', 'Mia', 'Noah', 'Ava', 'Leo'];

document.body.classList.add(`aspect-${ASPECT}`);
document.body.classList.add(`clip-${CLIP}`);
document.body.classList.toggle('trailer', params.get('trailer') === '1');

const displayIframe = document.getElementById('display-iframe');
const phonesEl = document.getElementById('phones');
const titleCard = document.getElementById('title-card');

// Every clip puts its match on the display inside its own stage().
displayIframe.src = '/?adclip=1&lang=en';

// --- Build phone iframes ---
const controllerFrames = [];
for (let i = 0; i < TOTAL_PHONES; i++) {
  const phone = document.createElement('div');
  phone.className = 'phone';
  phone.dataset.slot = String(i);

  const notch = document.createElement('div');
  notch.className = 'phone__notch';

  const screen = document.createElement('div');
  screen.className = 'phone__screen';

  const iframe = document.createElement('iframe');
  iframe.title = `Controller ${i + 1}`;
  iframe.referrerPolicy = 'no-referrer';
  iframe.src = `/controller/index.html?scenario=adclip&color=${i}&name=${encodeURIComponent(PHONE_NAMES[i])}&players=${TOTAL_PHONES}`;
  screen.appendChild(iframe);

  phone.appendChild(notch);
  phone.appendChild(screen);
  phonesEl.appendChild(phone);
  controllerFrames.push(iframe);
}

// --- Ready handshake ---
const readyState = { display: false, controllers: new Set() };
let readyResolve;
const readyPromise = new Promise((r) => { readyResolve = r; });

function checkReady() {
  if (readyState.display && readyState.controllers.size === TOTAL_PHONES) {
    readyResolve();
  }
}

window.addEventListener('message', (e) => {
  const msg = e.data;
  if (!msg || msg.type !== 'adclip-ready') return;
  if (msg.role === 'display') {
    readyState.display = true;
  } else if (msg.role === 'controller') {
    readyState.controllers.add(msg.color);
  }
  checkReady();
});

// --- Run clip ---
async function run() {
  // Race against a timeout so a controller iframe that fails to send
  // adclip-ready (JS error, sandbox rejection, etc.) surfaces *which* slot
  // never reported instead of a generic 15s waitForFunction failure upstream.
  const readyTimeout = new Promise((_, rej) => setTimeout(() => {
    const missing = [];
    if (!readyState.display) missing.push('display');
    for (let i = 0; i < TOTAL_PHONES; i++) {
      if (!readyState.controllers.has(i)) missing.push(`controller-${i}`);
    }
    rej(new Error(`adclip-ready timeout — never received from: ${missing.join(', ')}`));
  }, 12000));
  await Promise.race([readyPromise, readyTimeout]);
  document.body.classList.remove('loading');

  await wait(150);
  const clipModule = await import(`./clips/${clipFileFor(CLIP)}.js`);

  const ctx = {
    display: displayIframe.contentWindow,
    controllers: controllerFrames.map((iframe) => iframe.contentWindow),
    titleCard,
    clip: CLIP,
    durationMs: DURATION_MS,
    // The display's clock at `speed` of the clip's, from now on.
    slowDisplay: (speed) => applyTimeScale(displayIframe.contentWindow, TIME_SCALE * speed),
    // Sleep in game-time. Clip modules must use this rather than setTimeout
    // whenever their pacing should track the time-scaled clock.
    waitScaled,
  };

  // Stage the scene BEFORE recording starts, so the iframe never shows its
  // welcome screen when the screencast goes live.
  await clipModule.stage(ctx);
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

  // Apply time-scale right before clip start so staging is unaffected. The
  // display gets its own in slowDisplay(); scaleCssAnimations covers the
  // compositor-driven CSS transitions that the clock patch can't reach.
  let cssPoller = null;
  if (TIME_SCALE !== 1) {
    applyTimeScale(window, TIME_SCALE);
    cssPoller = scaleCssAnimations([document, ...controllerFrames.map((iframe) => iframe.contentDocument)]);
  }

  if (params.get('trailer') === '1') window.__AD_GESTURES__ = [];
  window.__AD_CLIP_T_START__ = performance.now();
  await clipModule.run(ctx);
  window.__AD_CLIP_T_END__ = performance.now();
  if (cssPoller !== null) clearInterval(cssPoller);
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

// Sleep for `ms` of GAME time. performance.now is patched by applyTimeScale,
// so polling it via RAF yields a wall-clock sleep of ms / TIME_SCALE.
function waitScaled(ms) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    (function poll() {
      if (performance.now() - t0 >= ms) return resolve();
      requestAnimationFrame(poll);
    })();
  });
}

// CSS animations and transitions run on the compositor's own clock, so the
// applyTimeScale patch above cannot reach them — a CSS fade plays at
// wall-clock speed even inside a slowed clip. At 4K that's a real defect:
// the screencast emits ~40fps, so the logo card's 600ms fade lands ~40
// distinct frames into a 60fps output and visibly steps.
//
// The Web Animations API is the way in: every CSS animation/transition is
// reflected as an Animation object with a settable playbackRate. Slowing
// them to TIME_SCALE stretches the fade across 1/TIME_SCALE× more wall-clock,
// so the screencast's real frame rate covers it densely and capture.js's
// resampler maps it back to a smooth 60fps fade in game-time.
//
// Polled rather than applied once: a transition only becomes an Animation
// when the class that triggers it lands, which happens after GO. That is the
// title card's fade, and on the phones the glow of every gesture.
function scaleCssAnimations(docs) {
  const seen = new WeakSet();
  const apply = () => {
    for (const anim of docs.flatMap((doc) => doc.getAnimations())) {
      if (seen.has(anim)) continue;
      seen.add(anim);
      anim.playbackRate = TIME_SCALE;
    }
  };
  apply();
  // Unpatched setInterval — the poller itself must run in wall-clock.
  return setInterval(apply, 16);
}

// Standalone clip files have their own module; everything else routes to
// gameplay-clip which keys per-tier config off the clip name. Unknown names
// throw — the silent chaos8p fallback used to hide typos in the capture log.
const STANDALONE_CLIPS = new Set(['logo']);
const GAMEPLAY_CLIPS = new Set(['duel', 'normal4p', 'pillow4p', 'neon4p', 'chaos8p']);
function clipFileFor(name) {
  if (STANDALONE_CLIPS.has(name)) return name;
  if (GAMEPLAY_CLIPS.has(name)) return 'gameplay-clip';
  throw new Error(`Unknown clip "${name}". Known: ${[...STANDALONE_CLIPS, ...GAMEPLAY_CLIPS].join(', ')}`);
}

run().catch((err) => {
  console.error('[ad-clip] run failed:', err);
  // Set done so the capture script won't hang forever; the resulting clip
  // will be obviously broken and easy to spot.
  window.__AD_CLIP_DONE__ = true;
  window.__AD_CLIP_ERROR__ = String(err && err.stack || err);
});
