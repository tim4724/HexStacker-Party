// The page half of the session recorder. It is injected before any script of
// the display runs, on top of Playwright's fake clock, and replaces everything
// the display reaches the world through: sockets, WebRTC, the AirConsole SDK,
// audio output, storage and entropy. The display's own logic is untouched.
//
// One line per input. What leaves the display between two inputs belongs to the
// second one, because the native session fires a deadline at the start of the
// next call it gets.

// Serialised into the page: it can only use its argument and the page's globals.
export function installRecorder({ platform, seed, stored }) {
  const airconsole = platform === 'airconsole';
  const rec = window.__rec = { lines: [], errors: [], echo: true, hidden: false, bots: new Map() };
  const clock = { setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame };
  const now = () => performance.now();
  const fail = (text) => rec.errors.push('t=' + now() + ': ' + text);

  let line = null;
  let pending = {};
  let inTimer = false;
  let shownChrome = '';

  function outputs() {
    if (!line || line.t !== now()) return pending;
    // The native session fires a deadline before the input of the same millisecond.
    if (inTimer) fail('a timer fired in the same millisecond as the input before it');
    return line.out;
  }
  function push(channel, value) {
    const out = outputs();
    (out[channel] = out[channel] || []).push(value);
  }

  function input(what, run) {
    if (line && what.frame === undefined && !what.jump && now() % 2 === 0) fail('input at an even millisecond');
    line = { t: now(), in: what, out: pending };
    pending = {};
    rec.lines.push(line);
    run();
    // relay.rtt rides along with the next document and never causes one.
    const doc = chromeModel(chromeInputs());
    const key = JSON.stringify(doc, (k, v) => (k === 'rtt' ? undefined : v));
    if (key !== shownChrome) line.out.chrome = doc;
    shownChrome = key;
  }

  // ---- timers: the page's own, watched
  const due = new Map(); // id -> next due time, in creation order
  function watched(schedule, repeat) {
    return (run, delay = 0, ...args) => {
      const id = schedule(() => {
        if (repeat) due.set(id, now() + delay);
        else due.delete(id);
        inTimer = true;
        try { run(...args); } finally { inTimer = false; }
      }, delay);
      due.set(id, now() + delay);
      return id;
    };
  }
  window.setTimeout = watched(clock.setTimeout, false);
  window.setInterval = watched(clock.setInterval, true);
  window.clearTimeout = (id) => { due.delete(id); clock.clearTimeout(id); };
  window.clearInterval = (id) => { due.delete(id); clock.clearInterval(id); };

  // A stalled host. The fake clock fires what is overdue once, in creation
  // order; a real one does it in due order, and the native session treats a
  // deadline missed by 250 ms or less as on time. Both must agree here.
  rec.stall = (ms) => {
    rec.echo = false;
    rec.quiet();
    const end = now() + ms;
    const overdue = [...due.values()].filter((at) => at <= end);
    if (overdue.some((at, i) => at < overdue[i - 1])) fail('the stall fires timers out of due order');
    if (overdue.some((at) => end - at <= 250)) fail('the stall ends within 250 ms of a timer');
    input({ jump: ms }, () => {});
  };

  // ---- frames: one line per animation frame, whether or not the page asked for it
  let asked = new Map();
  let askId = 0;
  window.requestAnimationFrame = (run) => { asked.set(++askId, run); return askId; };
  window.cancelAnimationFrame = (id) => { asked.delete(id); };
  function frame(timestamp) {
    clock.requestAnimationFrame(frame);
    if (rec.hidden) return;
    input({ frame: true }, () => {
      const runs = asked;
      asked = new Map();
      for (const run of runs.values()) run(timestamp);
    });
    for (const bot of rec.bots.values()) clock.setTimeout(() => play(bot), 3);
  }

  // ---- relay socket
  let socket = null;
  const tokens = new Map(); // clientId -> '#1', '#2', ...
  window.WebSocket = class {
    constructor(url) {
      this.readyState = 0;
      socket = this;
      push('link', { op: 'open', url });
    }
    send(text) {
      const msg = JSON.parse(text);
      if (msg.clientId) {
        if (!/^display-[0-9a-f]{32}$/.test(msg.clientId)) fail('clientId ' + msg.clientId);
        if (!tokens.has(msg.clientId)) tokens.set(msg.clientId, '#' + (tokens.size + 1));
        msg.clientId = tokens.get(msg.clientId);
      }
      sent(msg);
      if (rec.echo && msg.to === 0) {
        clock.setTimeout(() => {
          if (this.readyState === 1) rec.relay({ type: 'message', from: 0, data: msg.data });
        }, now() % 2 ? 30 : 31);
      }
    }
    close() {
      if (this.readyState > 1) return;
      this.readyState = 3;
      this.routed = false;
      push('link', { op: 'close' });
    }
  };
  function sent(msg) {
    // The host frames WebRTC signals itself; they never enter the native session.
    if (msg.data && msg.data.__rtc) return;
    push('send', msg);
  }

  rec.relay = (msg) => {
    const text = typeof msg === 'string' ? msg : JSON.stringify(msg);
    if (!airconsole) {
      if (socket.readyState !== 1) fail('relay frame without an open socket: ' + text);
      // From here on the relay passes the controllers' messages to this socket.
      if (msg.type === 'created' || msg.type === 'joined') socket.routed = true;
    }
    input({ relay: text }, () => (airconsole ? fromSdk(msg) : socket.onmessage({ data: text })));
  };

  // ---- controllers that stay alive: a ping a second, as a phone sends
  const pings = new Map();
  rec.ping = (peer) => {
    rec.quiet(peer);
    pings.set(peer, clock.setInterval(() => {
      if (airconsole || socket.routed) rec.relay({ type: 'message', from: peer, data: { type: 'ping', t: now() } });
    }, 1000));
  };
  rec.quiet = (peer) => {
    for (const id of peer === undefined ? [...pings.keys()] : [peer]) {
      clock.clearInterval(pings.get(id));
      pings.delete(id);
    }
  };

  // ---- WebRTC: the peer connections do nothing, the channels are the input
  window.RTCPeerConnection = class {
    constructor() { this.signalingState = 'stable'; this.connectionState = 'new'; }
    async setRemoteDescription(sdp) { this.remoteDescription = sdp; }
    async setLocalDescription(sdp) { this.localDescription = sdp; }
    async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
    async addIceCandidate() {}
    close() { this.connectionState = 'closed'; }
  };
  const channel = (peer) => fastlane.peers.get(peer).channel;
  rec.lane = (peer, text) => input({ lane: [peer, text] }, () => channel(peer).onmessage({ data: text }));

  // ---- audio: the display's own Music and beep, over a silent context
  const param = (onSweep) => ({
    value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {},
    exponentialRampToValueAtTime: onSweep || (() => {}),
  });
  window.AudioContext = class {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    addEventListener() {}
    createGain() { return { gain: param(), connect() {}, disconnect() {} }; }
    createOscillator() {
      let cue = 'beep'; // only GO sweeps its pitch
      return { frequency: param(() => { cue = 'go'; }), connect() {}, start: () => push('audio', cue), stop() {} };
    }
    async resume() {}
    async suspend() {}
  };
  // A cue is a change: stopping silence or pausing a stopped track is none.
  function wrapMusic() {
    const changes = {
      start: (m) => !m.playing,
      stop: (m) => m.playing || m._paused,
      pause: (m) => m.playing,
      resume: (m) => !m.playing && m._paused,
    };
    for (const [op, changesIt] of Object.entries(changes)) {
      const real = Music.prototype[op];
      Music.prototype[op] = function () {
        if (changesIt(this)) push('audio', 'music_' + op);
        real.call(this);
      };
    }
  }

  // ---- storage and entropy
  if (stored.highscores !== undefined) localStorage.setItem('stacker_highscores', stored.highscores);
  if (stored.muted !== undefined) localStorage.setItem('stacker_muted', stored.muted ? '1' : '0');
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this, key, value);
    const out = outputs();
    if (key === 'stacker_highscores') out.store = { ...out.store, highscores: value };
    if (key === 'stacker_muted') out.store = { ...out.store, muted: value === '1' };
  };
  let drawn = 0;
  crypto.getRandomValues = (array) => {
    // One 32-bit word is the display's random stream, sixteen bytes a clientId.
    if (array instanceof Uint32Array) array[0] = seed;
    else array.forEach((_, i) => { array[i] = ++drawn; });
    return array;
  };

  // The browser's history is the web shell's business. It answers back()
  // asynchronously, in real time.
  history.pushState = history.replaceState = history.back = () => {};

  // ---- AirConsole: relay frames go in through the SDK callback the shim gets them from
  let master;
  let sdk = null;
  function fromSdk(msg) {
    if (msg.type === 'created') sdk.onReady(msg.room);
    else if (msg.type === 'peer_joined') sdk.onConnect(msg.index);
    else if (msg.type === 'peer_left') sdk.onDisconnect(msg.index);
    else if (msg.type === 'message') sdk.onMessage(msg.from, msg.data);
    else throw new Error('no AirConsole callback for ' + msg.type);
  }
  if (airconsole) {
    window.AirConsole = class {
      constructor() { sdk = this; }
      getLanguage() { return 'en'; }
      getControllerDeviceIds() { return []; }
      getMasterControllerDeviceId() { return master; }
      getUID(id) { return 'uid_' + id; }
      message(to, data) { sent(JSON.parse(JSON.stringify({ type: 'send', to, data }))); }
      setCustomDeviceState(data) { sent(JSON.parse(JSON.stringify({ type: 'set_state', data }))); }
      // The global boards and the ad belong to the shim: they never answer.
      requestHighScores() {}
      storeHighScore() {}
      showAd() {}
    };
    window.AirConsole.SCREEN = 0;
  }

  // ---- host events, by the names of HEX_EV_*, through the display's real buttons
  const click = (id) => document.getElementById(id).click();
  const events = {
    socket_open() { socket.readyState = 1; socket.onopen(); },
    socket_closed(code) { socket.readyState = 3; socket.routed = false; socket.onclose({ code }); },
    lane_reset(peer) {
      fastlane.peers.get(peer).pc.ondatachannel({
        channel: { readyState: 'open', send: (text) => { outputs().reply = text; }, close() { this.readyState = 'closed'; } },
      });
      channel(peer).onopen();
    },
    lane_closed(peer) { channel(peer).onclose(); },
    start() { click(roomState === ROOM_STATE.RESULTS ? 'play-again-btn' : 'start-btn'); },
    lobby() { click(roomState === ROOM_STATE.RESULTS ? 'new-game-results-btn' : 'pause-newgame-btn'); },
    pause() { click(pauseOverlayUp ? 'pause-continue-btn' : 'pause-btn'); },
    mute(on) { if (muted !== !!on) click('mute-btn'); },
    reconnect() { click('reconnect-btn'); },
    reset() { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); },
    quit() { window.dispatchEvent(new Event('pagehide')); },
    hold(on) { if (on) sdk.onAdShow(); else sdk.onAdComplete(); },
    // The shim passes the master on before every connect and disconnect, and the
    // session publishes for it. That is the SDK's own premium callback.
    master(peer) { master = peer < 0 ? undefined : peer; sdk.onPremium(); },
  };
  rec.event = (name, arg) => input({ event: [name, arg] }, () => events[name](arg));
  rec.tick = () => input({ tick: true }, () => {});

  // ---- bots: the engine corpus's placement player, pressing through the relay
  function play(bot) {
    if (!displayGame || paused || !displayGame.boards.has(bot.id)) return;
    for (const [op, id, arg] of bot.act(displayGame, { constants: GameConstants, Piece: PieceModule })) {
      const data = op === 'input' ? { type: 'input', action: arg } : { type: 'soft_drop', speed: arg };
      rec.relay({ type: 'message', from: id, data });
    }
  }

  // The page has loaded: it holds a fresh connection behind its welcome screen.
  // That screen belongs to the web shell, so the session starts in the lobby and
  // a reset stays there, which is what the AirConsole shim does to showScreen too.
  rec.boot = () => {
    wrapMusic();
    const drawEvent = renderEngineEvent;
    renderEngineEvent = (event) => {
      if (event.type === 'piece_lock' && rec.bots.has(event.playerId)) rec.bots.get(event.playerId).pieceLocked();
      drawEvent(event);
    };
    if (!airconsole) {
      const show = showScreen;
      showScreen = (name) => show(name === SCREEN.WELCOME ? SCREEN.LOBBY : name);
      const signal = PartyFastlane.prototype.handleSignal;
      PartyFastlane.prototype.handleSignal = function (from, data) {
        const taken = signal.call(this, from, data);
        if (taken) push('rtc', { peer: from, signal: data });
        return taken;
      };
      const teardown = PartyFastlane.prototype._teardownPeer;
      PartyFastlane.prototype._teardownPeer = function (peer) {
        if (this.peers.has(peer)) push('rtc', { peer, close: true });
        teardown.call(this, peer);
      };
    }
    input({ boot: true }, () => {
      if (airconsole) return;
      showScreen(SCREEN.LOBBY);
      initMusic();
    });
    clock.requestAnimationFrame(frame);
  };
}
