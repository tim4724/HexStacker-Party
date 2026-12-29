// @ts-check

async function waitForFont(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(100);
}

// Observe the two possible sheet sizes at the canvas boundary. Optionally
// fail an allocation to exercise the display's recovery path.
async function watchAtlas(page, failures = 0) {
  await page.addInitScript(failures => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.atlasCanvases = [];
    HTMLCanvasElement.prototype.getContext = function(type, options) {
      if (type === '2d' && options?.willReadFrequently &&
          ((this.width === 1536 && this.height === 1706) || (this.width === 2048 && this.height === 3113))) {
        window.atlasCanvases.push(this);
        if (window.atlasCanvases.length <= failures) return null;
      }
      return getContext.call(this, type, options);
    };
  }, failures);
}

function atlasWidths(page) {
  return page.evaluate(() => window.atlasCanvases.map(canvas => canvas.width));
}

// The display as window.__TEST__ reports it, the only way a relay spec looks
// into it (public/display/DisplayTestHarness.js).
function displayState(page) {
  return page.evaluate(() => window.__TEST__.state());
}

// A page in a scenario of the harness, as soon as the scenario stands.
async function openScenario(page, query) {
  await page.goto('/?test=1&' + query);
  await page.waitForFunction(() => window.__TEST__?.state().roomState);
}

// Frames off the relay, into a scenario too: one that never had a socket gets one
// that nothing answers.
async function relayFrames(page, ...frames) {
  await page.evaluate((list) => {
    if (!window.__TEST__.state().room) window.__TEST__.reconnect();
    list.forEach(window.__TEST__.relay);
  }, frames);
}
const from = (peer, data) => ({ type: 'message', from: peer, data });

// The relay of a live session, for the cases the real one would leave to chance. Its
// controllers are only their frames, and ping like real ones.
async function fakeRelay(page, { room, instance }) {
  const peers = new Set();
  const relay = {
    room,
    send(frame) { relay.socket.send(JSON.stringify(frame)); },
    join(peer, hello) {
      peers.add(peer);
      relay.send({ type: 'peer_joined', index: peer });
      relay.send(from(peer, { type: 'hello', ...hello }));
    },
    leave(peer) {
      peers.delete(peer);
      relay.send({ type: 'peer_left', index: peer });
    }
  };
  await page.routeWebSocket(/^wss:\/\/ws\.hexstacker\.com/, (socket) => {
    relay.socket = socket;
    const pings = setInterval(() => peers.forEach((peer) => relay.send(from(peer, { type: 'ping', t: 1 }))), 500);
    socket.onClose(() => clearInterval(pings));
    socket.onMessage((text) => {
      const frame = JSON.parse(String(text));
      if (frame.type === 'create') relay.send({ type: 'created', room: relay.room, instance, region: 'fra' });
      if (frame.type === 'join') relay.send({ type: 'joined', room: relay.room, index: 0, peers: [...peers] });
      if (frame.type === 'send' && frame.to === 0) relay.send(from(0, frame.data));
    });
  });
  return relay;
}

// What the QR code of a room opens on a phone. It names the relay machine the room is on.
// By the code alone the relay has to look for it, and now and then finds no such room.
const instances = new Map();   // room code -> '#<instance>'
const phonePath = (roomCode, query = '') => `/${roomCode}?test=1${query}${instances.get(roomCode) ?? ''}`;

async function createRoom(page) {
  // Display page needs a desktop viewport even when running in the controller project
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?test=1&nosurface=1', { waitUntil: 'networkidle' });
  await waitForFont(page);
  const continueBtn = page.locator('#device-choice-continue');
  if (await continueBtn.isVisible()) {
    await continueBtn.click();
  }
  await page.click('#new-game-btn');
  await page.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 30000 });
  await page.waitForFunction(() => {
    const codeEl = document.querySelector('#join-url .join-url__code');
    const qrCanvas = document.getElementById('qr-code');
    return codeEl && codeEl.textContent.trim().length > 0
      && qrCanvas && qrCanvas.width > 0;
  }, null, { timeout: 10000 });

  const joinUrl = (await page.textContent('#join-url')).trim();
  const roomCode = (await page.textContent('#join-url .join-url__code')).trim();
  instances.set(roomCode, new URL(await page.getAttribute('#join-url', 'data-join-url')).hash);
  return { joinUrl, roomCode };
}

async function joinController(context, roomCode, name) {
  const page = await context.newPage();
  // Clear the shared-localStorage clientId on each navigation so each
  // controller starts as a fresh player. Reconnect tests that need identity
  // persistence should open their own controller page without this helper.
  await page.addInitScript((rc) => localStorage.removeItem('clientId_' + rc), roomCode);
  await page.goto(phonePath(roomCode));
  await waitForFont(page);
  await page.fill('#name-input', name);
  await page.click('#name-join-btn');
  await page.waitForSelector('#player-identity:not(.hidden)', { timeout: 10000 });
  return page;
}

async function waitForDisplayPlayers(page, count) {
  await page.waitForFunction((expected) => {
    return document.querySelectorAll('#player-list .player-card:not(.empty)').length >= expected;
  }, count);
}

async function waitForDisplayGame(page) {
  await page.waitForSelector('#game-screen:not(.hidden)');
  await page.waitForFunction(() => {
    return document.getElementById('countdown-overlay').classList.contains('hidden');
  }, null, { timeout: 10000 });   // the countdown alone takes four seconds
  await page.waitForTimeout(150);
}

async function stabilizeControllerUI(page) {
  await page.evaluate((url) => {
    // Freeze latency display to default text
    var latency = document.getElementById('latency-display');
    if (latency) {
      latency.textContent = '- ms';
      latency.className = 'latency-display';
    }
    // Null out the module-level reference so future updates are no-ops
    if (typeof latencyDisplay !== 'undefined') latencyDisplay = null;
    // Standardize join URL hints
    var nameUrl = document.getElementById('name-join-url');
    var lobbyUrl = document.getElementById('lobby-join-url');
    if (nameUrl) nameUrl.textContent = url;
    if (lobbyUrl) lobbyUrl.textContent = url;
  }, STABLE_URL);
}

const STABLE_URL = 'https://hexstacker.com/ABCD';

async function waitForControllerGame(page) {
  await page.waitForSelector('#game-screen:not(.hidden):not(.countdown)');
  await stabilizeControllerUI(page);
  await page.waitForTimeout(150);
}

async function waitForControllerResults(page) {
  await page.waitForSelector('#gameover-screen:not(.hidden)', { timeout: 30000 });
  // Buttons are gated by the resultsButtonsEnter CSS animation (1.5s delay
  // then 0.4s fade). pointer-events flips to auto midway through the fade,
  // so polling it tells us the buttons are actually clickable.
  await page.waitForFunction(
    () => getComputedStyle(document.getElementById('gameover-buttons')).pointerEvents === 'auto',
    { timeout: 5000 }
  );
  await page.waitForTimeout(200);
}

module.exports = {
  atlasWidths,
  watchAtlas,
  createRoom,
  displayState,
  fakeRelay,
  from,
  joinController,
  phonePath,
  openScenario,
  relayFrames,
  stabilizeControllerUI,
  waitForControllerGame,
  waitForControllerResults,
  waitForDisplayGame,
  waitForDisplayPlayers,
  waitForFont,
};
