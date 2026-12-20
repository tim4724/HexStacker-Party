'use strict';

// =====================================================================
// Display Core: the host of the C++ core (native/abi/hex.h), which runs the
// room, the match, the relay link and the picture. Everything that happens to
// this page goes in as a frame, an event or the bytes of a message. What the
// page has to do about it comes back as one JSON object, the drain, whose keys
// are explained in native/session/hex/outputs.h.
// =====================================================================

const HEX_OUT = 1 << 16;
const HEX_SRC_RELAY = 0, HEX_SRC_LANE = 1;
const HEX_EV = {
  TICK: 0, SOCKET_OPEN: 1, SOCKET_CLOSED: 2, LANE_RESET: 3, LANE_CLOSED: 4, START: 5, LOBBY: 6, PAUSE: 7,
  MUTE: 9, RECONNECT: 10, QUIT: 13, RESET: 14, HOLD: 15, MASTER: 16, RETEXT: 17, REDUCED_MOTION: 18
};

const DisplayCore = (function () {
  const INBOUND_BYTES = 64 * 1024;   // more than the core takes, so it is the one to refuse
  const REPLY_BYTES = 4096;

  let core = null;
  let inbound, reply;      // buffers in the wasm heap
  let assetUrls = [];

  const now = () => performance.now();
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const string = (at) => core.UTF8ToString(at);

  function withBytes(bytes, call) {
    const at = core._malloc(bytes.length);
    core.HEAPU8.set(bytes, at);
    try { return call(at, bytes.length); } finally { core._free(at); }
  }
  const withString = (text, call) => withBytes(encoder.encode(text + '\0'), call);

  // ---- calls and what they leave to do ------------------------------------------------

  let pumping = false;     // frames come: what is owed goes out with the next one
  let owed = false;
  let draining = false;

  function settle(result) {
    if (result & HEX_OUT) owed = true;
    if (!pumping) drain();
  }

  function drain() {
    if (draining) return;   // a close performed below reports back
    draining = true;
    try {
      while (owed) {
        owed = false;
        perform(JSON.parse(string(core._hex_drain())));
      }
    } finally {
      draining = false;
    }
  }

  // In this order: a closing display sends its close_room first.
  function perform(out) {
    for (const frame of out.send || []) DisplaySocket.send(frame);
    for (const link of out.link || []) {
      if (link.op === 'open') DisplaySocket.open(link.url);
      else DisplaySocket.close();
    }
    for (const { peer, signal, close } of out.rtc || []) {
      if (!fastlane) continue;
      if (close) fastlane.close(peer);
      else fastlane.handleSignal(peer, signal);
    }
    for (const cue of out.audio || []) playCue(cue);
    for (const page of out.asset || []) {
      // Not behind the welcome screen: a phone sees nothing else.
      if (welcomeUp) heldPage = page;
      else loadAsset(page);
    }
    for (const request of out.text || []) {
      const { width, height, baseline, pixels } = DisplayText.rasterise(request);
      withBytes(pixels, (at) => core._hex_text(request.id, width, height, baseline, at));
    }
    if (out.store) storeSettings(out.store);
    if (out.chrome) showDocument(out.chrome);
  }

  function event(ev, arg = 0) {
    if (core) settle(core._hex_event(ev, arg, now()));
  }

  // The answer to the sender, null for none.
  function receive(src, peer, text) {
    if (!core) return null;
    const { read, written } = encoder.encodeInto(text, core.HEAPU8.subarray(inbound, inbound + INBOUND_BYTES));
    if (read < text.length) return null;
    const result = core._hex_in(src, peer, inbound, written, now(), reply, REPLY_BYTES);
    const length = result & 0xFFFF;
    const answer = length ? decoder.decode(core.HEAPU8.subarray(reply, reply + length)) : null;
    settle(result);
    return answer;
  }

  function relay(text) {
    const pong = receive(HEX_SRC_RELAY, 0, text);
    if (pong) DisplaySocket.send(pong);
  }

  // ---- the clock ------------------------------------------------------------------------

  let sawFrame = false;

  function frame(timestamp) {
    requestAnimationFrame(frame);
    sawFrame = pumping = true;
    if (core._hex_frame(timestamp) & HEX_OUT) owed = true;
    drain();
  }

  // Runs for the whole session. The browser stops the frames of a hidden tab, and
  // of an iframe it does not show without calling that hidden: the room lives on.
  function tick() {
    if (!sawFrame) {
      pumping = false;
      event(HEX_EV.TICK);
    }
    sawFrame = false;
  }

  // ---- the surface ------------------------------------------------------------------------

  const surface = urlParams.get('nosurface') !== '1';   // off in the specs that look at no board

  function attach() {
    const scale = window.devicePixelRatio || 1;
    const el = document.getElementById('game-canvas');
    const width = Math.round(innerWidth * scale), height = Math.round(innerHeight * scale);
    if (el.width !== width) el.width = width;
    if (el.height !== height) el.height = height;
    return withString('#game-canvas', (at) => core._hex_surface(at, width, height, scale, 0, 0, 0, 0));
  }

  // Follows the window's size.
  function resize() {
    if (core && surface) attach();
  }

  const pages = new Map();   // atlas page -> its bytes, kept for a surface that starts over
  const loading = new Set();   // the core asks again at every resize: one attempt at a time
  let heldPage = null;       // the one asked for behind the welcome screen

  function welcomeLeft() {
    if (heldPage) loadAsset(heldPage);
    heldPage = null;
  }

  function assetUrl(name) {
    return assetUrls.find((url) => url.split('/').pop().startsWith(name + '.'));
  }

  async function loadAsset(name, retry = false) {
    if (loading.has(name)) return;
    loading.add(name);
    if (!pages.has(name)) {
      // A broken 200 response may have been cached under the immutable URL.
      pages.set(name, fetch(assetUrl(name), { cache: retry ? 'reload' : 'default' }).then((res) => {
        if (!res.ok) throw new Error(name + ': ' + res.status);
        return res.arrayBuffer();
      }));
    }
    try {
      const png = new Uint8Array(await pages.get(name));
      const accepted = withString(name, (at) => withBytes(png, (bytes, length) => core._hex_asset(at, bytes, length)));
      if (!accepted) throw new Error(string(core._hex_error()));
      loading.delete(name);
    } catch (err) {
      pages.delete(name);
      console.error('[core] no atlas page:', err);
      // Without it no board shows.
      setTimeout(() => {
        loading.delete(name);
        loadAsset(name, true);
      }, 2000);
    }
  }

  // ---- boot ------------------------------------------------------------------------------------

  // `urls` are the engine's files, `fixture` a scenario for hex_fixture or null.
  // Rejects where the engine cannot run.
  async function boot(urls, fixture) {
    assetUrls = urls;
    const [module, baseUrl] = await Promise.all([
      createHexCore({ locateFile: () => assetUrl('hexcore') }),
      new Promise(resolveJoinBaseUrl)
    ]);
    core = module;
    try {
      inbound = core._malloc(INBOUND_BYTES);
      reply = core._malloc(REPLY_BYTES);
      const config = {
        platform: window.airconsole ? 'airconsole' : 'web',
        relayUrl: RELAY_URL,
        baseUrl,
        entropy: displayEntropy,
        reducedMotion: reducedMotion.matches,
        hideTimer: urlParams.get('adclip') === '1',
        stored: storedSettings()
      };
      if (!withString(JSON.stringify(config), (at) => core._hex_boot(at))) throw new Error(string(core._hex_error()));
      if (surface && !attach()) throw new Error(string(core._hex_error()));
    } catch (err) {
      core = null;
      throw err;
    }
    if (fixture) playFixture(fixture);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) resize();   // a tab that comes back may have lost its picture
    });
    // The crash of a GPU process clears every canvas, the ones behind the picture as well.
    document.getElementById('game-canvas').addEventListener('contextrestored', () => {
      core._hex_surface(0, 0, 0, 1, 0, 0, 0, 0);
      attach();
    });
    document.fonts.addEventListener('loadingdone', () => event(HEX_EV.RETEXT));
    reducedMotion.addEventListener('change', () => event(HEX_EV.REDUCED_MOTION, reducedMotion.matches ? 1 : 0));
    // No frame comes after this one, so it goes out here. It also fires when the
    // browser freezes the page instead, where the frame may not get out: the
    // controllers then notice by themselves.
    window.addEventListener('pagehide', () => {
      pumping = false;
      event(HEX_EV.QUIT);
    });
    // Back/forward cache restores the old DOM and heap without booting again.
    // QUIT closed that room, so its QR and players are no longer usable.
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && !window.airconsole && !fixture) event(HEX_EV.RESET);
    });

    requestAnimationFrame(frame);
    setInterval(tick, 1000);
    if (urlParams.get('perf') === '1') setInterval(() => console.log('HexPerf ' + string(core._hex_perf())), 1000);
    owed = true;   // the first document and the relay connection
    drain();
  }

  // Takes the session off the network for good.
  function playFixture(scenario) {
    if (!withString(JSON.stringify(scenario), (at) => core._hex_fixture(at))) {
      console.error('[core] ' + string(core._hex_error()) + ':', scenario);
    }
  }

  // What the core says of itself, for the specs. Nothing before it has booted.
  const state = () => (core ? JSON.parse(string(core._hex_state())) : {});

  return { boot, event, resize, relay, welcomeLeft, lane: (peer, text) => receive(HEX_SRC_LANE, peer, text), playFixture, state };
})();
