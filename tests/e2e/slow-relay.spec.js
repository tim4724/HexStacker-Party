// @ts-check
const { test, expect } = require('@playwright/test');
const { displayState, from, waitForFont } = require('./helpers');

test.describe('Slow relay', () => {
  test('unanswered joins reach Reconnect and the button recovers the same lobby', { tag: '@smoke' }, async ({ page }) => {
    let first, client, confirmJoin, recover = false;
    const joins = [];
    const routes = [];
    await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
      const send = frame => socket.send(JSON.stringify(frame));
      socket.onMessage(message => {
        const frame = JSON.parse(String(message));
        if (frame.type === 'create') {
          first = socket;
          client = frame.clientId;
          send({ type: 'created', room: 'TEST', instance: 'eu1' });
          send({ type: 'peer_joined', index: 1 });
          send(from(1, { type: 'hello', name: 'Alex' }));
        } else if (frame.type === 'join') {
          joins.push(frame);
          routes.push(socket.url());
          if (recover) confirmJoin = () => send({ type: 'joined', room: 'TEST', index: 0, peers: [1] });
        } else if (frame.type === 'send' && frame.to === 0 && (socket === first || recover)) {
          send(from(0, frame.data));
        }
      });
    });

    await page.clock.install();
    await page.goto('/?test=1&nosurface=1');
    await page.locator('#new-game-btn').click();
    await expect(page.locator('#player-list')).toContainText('Alex');
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
    await first.close({ code: 1001 });
    // Let each socket open, but never answer its join. Advance the display
    // clock through the retry budget without making CI wait a minute.
    const retry = page.locator('#reconnect-btn');
    for (let second = 0; second < 75 && !await retry.isVisible(); second++) {
      await page.clock.fastForward(1000);
    }
    await expect(retry).toBeVisible();
    expect(joins).toHaveLength(5);

    recover = true;
    await page.clock.resume();
    await retry.click();
    // A real retry keeps the overlay until the relay confirms the room.
    await expect.poll(() => joins.length).toBe(6);
    await expect(retry).toBeHidden();
    await expect(page.locator('#reconnect-overlay')).toBeVisible();
    confirmJoin();
    await expect(page.locator('#reconnect-overlay')).toBeHidden();
    expect(joins).toHaveLength(6);
    for (const join of joins) expect(join).toMatchObject({ room: 'TEST', clientId: client });
    expect(routes[0]).toMatch(/\/TEST\?instance=eu1$/);
    for (const url of routes.slice(1)) expect(url).toMatch(/\/TEST$/);
    await expect(page.locator('#join-url')).toHaveAttribute('data-join-url', /\/TEST$/);
    expect((await displayState(page)).snapshot.hostPeerIndex).toBe(1);
    await expect(page.locator('#start-btn')).toBeEnabled();
  });

  test('the display moves the match to a fresh room when its machine disappears', async ({ page }) => {
    let first;
    const routes = [];
    const creates = [];
    await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
      const url = new URL(socket.url());
      routes.push(url.pathname + url.search);
      // The old machine is gone. A pinned socket cannot even report a missing room.
      if (url.searchParams.has('instance')) return socket.close({ code: 1001 });
      const send = frame => socket.send(JSON.stringify(frame));
      socket.onMessage(text => {
        const frame = JSON.parse(String(text));
        if (frame.type === 'create') {
          creates.push(frame.clientId);
          if (!first) {
            first = socket;
            send({ type: 'created', room: 'Mu5h6Z', instance: 'old' });
            send({ type: 'peer_joined', index: 1 });
            send(from(1, { type: 'hello', name: 'Alex' }));
          } else {
            send({ type: 'created', room: 'Next42', instance: 'new' });
          }
        } else if (frame.type === 'join') {
          expect(frame).toMatchObject({ room: 'Mu5h6Z', clientId: creates[0] });
          send({ type: 'error', message: 'Room not found' });
        } else if (frame.type === 'send' && frame.to === 0) {
          send(from(0, frame.data));
          if (socket === first) send(from(1, { type: 'ping' }));
        }
      });
    });

    await page.goto('/?test=1&nosurface=1');
    await page.locator('#new-game-btn').click();
    await page.locator('#start-btn').click();
    await page.waitForFunction(() => window.__TEST__.state().elapsed > 0);
    await first.close({ code: 1001 });
    await expect(page.locator('#reconnect-overlay')).toBeVisible();
    const frozen = (await displayState(page)).elapsed;
    await expect.poll(() => routes.length, { timeout: 8000 }).toBeGreaterThanOrEqual(4);
    expect(routes).toEqual(['/', '/Mu5h6Z?instance=old', '/Mu5h6Z', '/']);
    await expect(page.locator('#reconnect-overlay')).toBeHidden();
    expect(creates).toHaveLength(2);
    expect(creates[1]).not.toBe(creates[0]);
    const state = await displayState(page);
    expect(state).toMatchObject({ room: 'Next42', instance: 'new', roomState: 'playing',
      elapsed: frozen, pauseReason: 'auto', link: { state: 'ok' } });
    expect(state.disconnected).toEqual(state.order);
    expect(state.seats).toHaveLength(1);
    await expect(page.locator('#join-url')).toHaveAttribute('data-join-url', /\/Next42#new$/);
  });

  // Previously a room that arrived after New Game was kept for the next
  // click instead of being opened.
  test('lobby appears even when relay is slow to create room', async ({ page }) => {
    // Intercept WebSocket to the relay and withhold the "created" response
    // until the lobby is up, so the click always comes before the room.
    let held = [];

    await page.routeWebSocket(/ws\.hexstacker\.com/, (ws) => {
      const server = ws.connectToServer();

      ws.onMessage((msg) => {
        server.send(msg);
      });

      server.onMessage((msg) => {
        let parsed;
        try { parsed = JSON.parse(msg); } catch { parsed = null; }

        if (held && parsed && parsed.type === 'created') {
          held.push(() => ws.send(msg));
        } else {
          ws.send(msg);
        }
      });
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await waitForFont(page);

    // Dismiss device-choice overlay if visible
    const hint = page.locator('#device-choice-continue');
    if (await hint.isVisible()) await hint.click();

    // Click "New Game" — this is the critical moment
    await page.click('#new-game-btn');

    // Lobby should appear (possibly empty, waiting for relay)
    await page.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
    await expect(page.locator('#join-url')).toBeEmpty();
    for (const deliver of held) deliver();
    held = null;

    // Once relay responds, QR and join URL should populate
    await page.waitForFunction(() => {
      const joinUrl = document.getElementById('join-url');
      return joinUrl && joinUrl.textContent && joinUrl.textContent.length > 0;
    }, null, { timeout: 10000 });
  });
});

function admitPhone(socket, { index = 1, url, sendState = () => true, onJoin = () => {} } = {}) {
  const send = frame => socket.send(JSON.stringify(frame));
  socket.onMessage(text => {
    const msg = JSON.parse(String(text));
    if (msg.type === 'join') { onJoin(msg); send({ type: 'joined', index, url }); }
    if (msg.data?.type === 'ping') send(from(0, { type: 'pong', t: msg.data.t }));
    if (msg.data?.type === 'hello' && sendState()) {
      send({ type: 'state', data: {
        roomState: 'lobby', players: { [index]: { name: 'Alice', color: 1 } }, hostPeerIndex: index
      } });
    }
  });
}

for (const mode of ['app', 'older app', 'browser']) {
  test(`a missing room after joining uses the supported message in the ${mode}`, async ({ page }) => {
    // Cover a rejected socket as well as a lost pin confirmed by code-only lookup.
    let first;
    let missing = false;
    await page.route(/\/room\/TEST/, route => route.fulfill(missing ? { status: 404 } : { json: {} }));
    await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
      if (!first) {
        first = socket;
        admitPhone(socket);
      } else {
        socket.onMessage(() => socket.send(JSON.stringify({ type: 'error', message: 'Room not found' })));
      }
    });
    if (mode === 'browser') {
      await page.setViewportSize({ width: 375, height: 640 });
    } else {
      await page.addInitScript(supported => {
        window.ended = [];
        window.PaperBalloonHost = { name: 'Alice', gameEnded: reason => window.ended.push(reason) };
        if (supported) window.PaperBalloonHost.supportsRoomLost = () => true;
      }, mode === 'app');
    }
    await page.goto('/TEST?test=1&fastlane=0' + (mode === 'app' ? '#eu1' : ''));
    if (mode === 'browser') await page.click('#name-join-btn');
    await expect(page.locator('#player-identity')).toBeVisible();
    missing = true;
    await first.close({ code: 1001 });
    if (mode === 'browser') {
      await expect(page.locator('#device-choice-toast')).toHaveText(
        'Connection lost. Scan your QR code on the big screen to rejoin.', { timeout: 15000 });
    } else {
      await expect.poll(() => page.evaluate(() => window.ended), { timeout: 15000 })
        .toEqual([mode === 'app' ? 'room_lost' : 'room_not_found']);
    }
  });
}

test('pongs without a seat snapshot exhaust the join budget and allow retry', async ({ page }) => {
  let recover = false;
  await page.route(/\/room\/TEST/, route => route.fulfill({ json: {} }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => admitPhone(socket, { sendState: () => recover }));
  await page.clock.install();
  await page.goto('/TEST?test=1&fastlane=0');
  await page.click('#name-join-btn');
  await page.waitForFunction(() => peerIndex === 1);
  await page.evaluate(() => { party.maxReconnectAttempts = 1; });
  const button = page.locator('#reconnect-rejoin-btn');
  for (let i = 0; i < 30 && !await button.isVisible(); i++) await page.clock.fastForward(1000);
  await expect(button).toBeVisible();
  recover = true;
  await button.click();
  await expect(page.locator('#player-identity')).toBeVisible();
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
});

test('the last phone admitted cannot be evicted by its own room lookup', async ({ page }) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(/\/room\/TEST/, async route => {
    await gate;
    await route.fulfill({ json: {clients: 9, maxClients: 9} });
  });
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
    socket.onMessage(text => {
      if (JSON.parse(String(text)).type === 'join') socket.send(JSON.stringify({type:'joined', index:8}));
    });
  });
  await page.addInitScript(() => { window.PaperBalloonHost = {name:'Alice', gameEnded: () => { window.ended = true; }}; });
  await page.goto('/TEST?test=1&fastlane=0#eu1');
  await page.waitForFunction(() => peerIndex === 8);
  const done = page.waitForEvent('requestfinished', req => req.url().includes('/room/TEST'));
  release();
  await done;
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => [!!window.ended, !!party?.connected])).toEqual([false,true]);
});

test('a failed pinned socket retries by room code after successful discovery', async ({ page }) => {
  const urls = [];
  let unpinned = 0;
  await page.route(/\/room\/TEST/, route => {
    if (!route.request().url().includes('instance=')) unpinned++;
    return route.fulfill({ json: {clients: 1, maxClients: 9} });
  });
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
    urls.push(socket.url());
    if (socket.url().includes('instance=')) return socket.close({ code: 1001 });
    admitPhone(socket);
  });
  await page.goto('/TEST?test=1&fastlane=0#eu1');
  await page.click('#name-join-btn');
  await expect(page.locator('#player-identity')).toBeVisible({timeout:15000});
  expect(unpinned).toBeGreaterThan(0);
  expect(urls[0]).toContain('?instance=eu1');
  expect(urls.at(-1)).toMatch(/\/TEST$/);
});

test('phone retries and Reconnect drop a dead machine even when discovery is unavailable', async ({ page }) => {
  let first, recover = false;
  const routes = [];
  await page.route(/\/room\/TEST/, route => route.request().url().includes('instance=')
    ? route.fulfill({ json: { clients: 1, maxClients: 9 } }) : route.fulfill({ status: 503 }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
    const url = new URL(socket.url());
    routes.push(url.pathname + url.search);
    if (!first) first = socket;
    else if (!recover || url.search) return socket.close({ code: 1001 });
    admitPhone(socket, { url: 'https://hexstacker.com/TEST#eu1' });
  });
  await page.goto('/TEST?test=1&fastlane=0#eu1');
  await page.click('#name-join-btn');
  await expect(page.locator('#player-identity')).toBeVisible();
  await page.evaluate(() => { party.maxReconnectAttempts = 2; });
  await first.close({ code: 1001 });
  const button = page.locator('#reconnect-rejoin-btn');
  await expect(button).toBeVisible({ timeout: 8000 });
  expect(routes).toEqual(['/TEST?instance=eu1', '/TEST?instance=eu1', '/TEST']);
  recover = true;
  await button.click();
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
  expect(routes.at(-1)).toBe('/TEST');
});

for (const changed of ['slot', 'machine']) {
  test(`a changed ${changed} on reconnect stops a phone sending HELLO to a reused code`, async ({ page }) => {
    let first, sentHello = false;
    const url = 'https://hexstacker.com/TEST#eu1';
    await page.addInitScript(() => {
      window.PaperBalloonHost = {
        name: 'Alice', supportsRoomLost: () => true, gameEnded: reason => { window.ended = reason; }
      };
    });
    await page.route(/\/room\/TEST/, route => route.request().url().includes('instance=')
      ? route.fulfill({ json: { clients: 1, maxClients: 9 } }) : route.fulfill({ status: 503 }));
    await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
      if (!first) {
        first = socket;
        return admitPhone(socket, { url });
      }
      if (socket.url().includes('instance=')) return socket.close({ code: 1001 });
      admitPhone(socket, {
        index: changed === 'slot' ? 2 : 1,
        url: changed === 'machine' ? 'https://hexstacker.com/TEST#eu2' : url,
        sendState() { sentHello = true; return false; }
      });
    });
    await page.goto('/TEST?test=1&fastlane=0#eu1');
    await expect(page.locator('#player-identity')).toBeVisible();
    await first.close({ code: 1001 });
    await expect.poll(() => page.evaluate(() => window.ended), { timeout: 8000 }).toBe('room_lost');
    expect(sentHello).toBe(false);
  });
}

for (const miss of ['lookup', 'join']) {
  test(`a pinned ${miss} miss falls back to code-only discovery`, async ({ page }) => {
    let missed = false;
    await page.route(/\/room\/TEST/, route => {
      if (miss === 'lookup' && route.request().url().includes('instance=')) {
        missed = true;
        return route.fulfill({ status: 404 });
      }
      return route.fulfill({ json: { clients: 1, maxClients: 9 } });
    });
    await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
      if (!socket.url().includes('instance=')) return admitPhone(socket);
      if (miss === 'join') socket.onMessage(() => {
        missed = true;
        socket.send(JSON.stringify({ type: 'error', message: 'Room not found' }));
      });
    });
    await page.goto('/TEST?test=1&fastlane=0#eu1');
    if (miss === 'lookup') await page.waitForFunction(() => !instanceId);
    await page.click('#name-join-btn');
    await expect(page.locator('#player-identity')).toBeVisible();
    expect(missed).toBe(true);
  });
}

// A phone in the launcher on a relay that does what the test says: `onJoin` and
// `onHello` answer its frames, `dials` are the sockets it opened.
async function launcherPhone(page, { hash = '', onJoin, onHello = () => {} }) {
  const phone = { dials: [], frames: 0, hellos: 0, names: [], sent: [], onJoin, onHello, onOther: () => {},
    send: frame => phone.dials.at(-1).send(JSON.stringify(frame)),
    error: message => phone.send({ type: 'error', message }),
    seat: (room = {}) => phone.send({ type: 'state', data: { roomState: 'lobby', hostPeerIndex: 1, participants: [1],
      players: { 1: { name: 'Alice', color: 1 } }, ...room } }),
    host: () => page.evaluate(() => ({ ended: window.ended, left: window.left, back: window.backMode })),
    hide: () => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))),
    // The iOS launcher sends this where WebKit saw nothing change.
    show: () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  };
  await page.addInitScript(() => {
    window.ended = [];
    window.left = 0;
    window.PaperBalloonHost = { name: 'Alice', supportsRoomLost: () => true, leave: () => { window.left++; },
      gameEnded: reason => window.ended.push(reason), setBackMode: mode => { window.backMode = mode; } };
  });
  await page.route(/\/room\/TEST/, route => route.fulfill({ json: { clients: 1, maxClients: 9 } }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
    phone.dials.push(socket);
    socket.onMessage(text => {
      const frame = JSON.parse(String(text));
      phone.frames++;
      if (frame.type === 'join') return phone.onJoin();
      if (frame.data.type === 'ping') return;
      phone.sent.push(frame.data.type);
      if (frame.data.type === 'hello') { phone.hellos++; phone.names.push(frame.data.name); phone.onHello(); }
      else phone.onOther(frame.data);
    });
  });
  phone.open = () => page.goto('/TEST?test=1&fastlane=0' + hash);
  phone.admit = () => phone.send({ type: 'joined', index: 1, peers: [0] });
  return phone;
}

test('a busy relay does not end the game, and a lost HELLO goes out again', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => {
    if (phone.hellos === 1) phone.error('Server busy');
    else phone.seat({ roomState: 'playing' });
  } });
  await phone.open();
  await expect(page.locator('#game-screen')).toBeVisible({ timeout: 6000 });
  expect(phone.hellos).toBe(2);
  phone.error('Server busy');
  await page.waitForTimeout(300);
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
  expect((await phone.host()).ended).toEqual([]);
  expect(phone.dials).toHaveLength(1);
});

test('a join the relay refuses for now offers Reconnect at once', async ({ page }) => {
  let full = true;
  const phone = await launcherPhone(page, { onJoin: () => full ? phone.error('Server full') : phone.admit(), onHello: () => phone.seat() });
  await phone.open();
  const retry = page.locator('#reconnect-rejoin-btn');
  await expect(retry).toBeVisible({ timeout: 1000 });
  await expect(page.locator('#reconnect-overlay .leave-btn')).toBeVisible();
  expect(await phone.host()).toEqual({ ended: [], left: 0, back: 'leave' });
  full = false;
  await retry.click();
  await expect(page.locator('#player-identity')).toBeVisible();
});

test('a first join waits for an absent display and greets it on its return', async ({ page }) => {
  let away = true;
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(),
    onHello: () => away ? phone.error('Target peer not found') : phone.seat() });
  await page.clock.install();
  await phone.open();
  await expect(page.locator('#reconnect-status')).toHaveText('Display reconnecting...');
  await page.clock.fastForward(60000);
  await expect(page.locator('#reconnect-rejoin-btn')).toBeVisible();
  expect(phone.dials).toHaveLength(1);
  expect((await phone.host()).ended).toEqual([]);
  away = false;
  phone.send({ type: 'peer_joined', index: 0 });
  await expect(page.locator('#player-identity')).toBeVisible();
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
});

test('the pause menu opens and closes without an answer from the display', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat({ roomState: 'playing' }) });
  await phone.open();
  await expect(page.locator('#game-screen')).toBeVisible();
  await page.click('#pause-btn');
  await expect(page.locator('#pause-overlay')).toBeVisible();
  expect((await phone.host()).back).toBe('page');
  await page.click('#pause-continue-btn');
  await expect(page.locator('#pause-overlay')).toBeHidden();
  expect(phone.sent.slice(-2)).toEqual(['pause_game', 'resume_game']);
  // One the display confirmed is the display's to close.
  await page.click('#pause-btn');
  await expect(page.locator('#pause-overlay')).toBeVisible();
  phone.seat({ roomState: 'playing', paused: true });
  await expect(page.locator('#game-screen')).toHaveClass(/paused/);
  await page.click('#pause-continue-btn');
  await expect(page.locator('#pause-overlay')).toBeVisible();
  await page.click('#pause-leave-btn');
  expect((await phone.host()).left).toBe(1);
});

test('Back leaves from the reconnect screen over a paused game', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat({ roomState: 'playing', paused: true }) });
  await phone.open();
  await expect(page.locator('#pause-overlay')).toBeVisible();
  await expect.poll(async () => (await phone.host()).back).toBe('page');
  phone.onJoin = () => {};
  await phone.dials[0].close({ code: 1013 });
  await expect(page.locator('#reconnect-overlay')).toBeVisible();
  await expect.poll(async () => (await phone.host()).back).toBe('leave');
});

test('the reconnect screen covers open settings, so Leave stays in reach', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat() });
  await phone.open();
  await page.click('#lobby-settings-btn');
  await expect(page.locator('#settings-overlay')).toBeVisible();
  phone.onJoin = () => {};
  await phone.dials[0].close({ code: 1013 });
  await expect.poll(async () => (await phone.host()).back).toBe('leave');
  await page.click('#reconnect-overlay .leave-btn');
  expect((await phone.host()).left).toBe(1);
});

for (const how of ['a drop', 'the background']) {
  test(`after ${how} nothing is sent before the relay names our room`, async ({ page }) => {
    let greeted = false;
    const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => { greeted = true; if (how !== 'a drop') phone.seat(); } });
    await phone.open();
    await expect.poll(() => greeted).toBe(true);
    phone.onJoin = () => {};
    if (how === 'a drop') await phone.dials[0].close({ code: 1013 });
    else { await phone.hide(); await phone.show(); }
    await expect.poll(() => phone.dials.length).toBe(2);
    const before = phone.frames;
    await page.evaluate(() => applyLiveRename('Lin'));
    await page.waitForTimeout(4000);
    expect(phone.frames - before).toBeLessThanOrEqual(1);   // the join itself
    expect(phone.hellos).toBe(1);
    phone.admit();
    await expect.poll(() => phone.names.at(-1)).toBe('Lin');
  });
}

test('a level the relay dropped gives way to the one of the display', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat() });
  phone.onOther = () => phone.error('Server busy');
  await phone.open();
  await expect(page.locator('#player-identity')).toBeVisible();
  await page.click('#level-plus-btn');
  await expect.poll(() => phone.sent.at(-1)).toBe('set_level');
  await expect(page.locator('#level-display')).toHaveText('1');
});

test('a lost HELLO goes out again after the replay of an old roster named us', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => { phone.admit(); phone.seat(); }, onHello: () => {
    if (phone.hellos > 1) return phone.seat();
    phone.error('Server busy');
    phone.seat({ players: { 1: { name: 'HX-1', color: 1, helloSeen: false } } });
  } });
  await phone.open();
  await expect.poll(() => phone.hellos, { timeout: 6000 }).toBe(2);
});

test('no WebRTC offer goes out before the relay names our room', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat() });
  await page.goto('/TEST?test=1');
  await expect(page.locator('#player-identity')).toBeVisible();
  let rejoined = false;
  phone.onJoin = () => { rejoined = true; };
  await phone.dials[0].close({ code: 1013 });
  await expect.poll(() => rejoined).toBe(true);
  phone.sent.length = 0;
  await page.evaluate(() => fastlane.sendSignal(0, { type: 'offer' }));   // headless makes no offer of its own in time
  await page.waitForTimeout(300);
  expect(phone.sent).toEqual([]);
});

test('Leave from the reconnect screen closes the settings under it in a browser', async ({ page }) => {
  let first;
  await page.route(/\/room\/TEST/, route => route.fulfill({ json: {} }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => { if (!first) { first = socket; admitPhone(socket); } });
  await page.goto('/TEST?test=1&fastlane=0&claim=1');
  await page.click('#lobby-settings-btn');
  await expect(page.locator('#settings-overlay')).toBeVisible();
  await first.close({ code: 1013 });
  await page.click('#reconnect-overlay .leave-btn');
  await expect(page.locator('#settings-overlay')).toBeHidden();
  await expect(page.locator('#name-join-btn')).toBeVisible();
});

test('the pageshow of the first load does not wake a page in the background', async ({ page }) => {
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat() });
  await phone.open();
  await expect(page.locator('#player-identity')).toBeVisible();
  await phone.hide();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })));
  await page.waitForTimeout(500);
  expect(phone.dials.length).toBe(1);
});

test('a room lookup from before the background does not end the page', async ({ page }) => {
  let release;
  await page.route(/\/room\/TEST/, async route => {
    if (route.request().url().includes('instance=')) return route.fulfill({ status: 503 });
    await new Promise(resolve => { release = resolve; });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/TEST?test=1&fastlane=0#eu1');
  await expect.poll(() => !!release).toBe(true);
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const answered = page.waitForResponse(response => response.status() === 404);
  release();
  await answered;
  await page.waitForTimeout(300);
  expect(page.url()).toContain('/TEST');
  await expect(page.locator('#name-join-btn')).toBeEnabled();
});

test('a damaged room record starts over', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('clientId_TEST', '{"clientId'));
  const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat() });
  await phone.open();
  await expect(page.locator('#player-identity')).toBeVisible();
});

test('a browser keeps one slot past a claim link, a reload and Leave', async ({ page }) => {
  const ids = [];
  const url = 'https://hexstacker.com/TEST#eu1';
  let hellos = 0;
  await page.route(/\/room\/TEST/, route => route.fulfill({ json: { clients: 1, maxClients: 9 } }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
    admitPhone(socket, { url, onJoin: join => ids.push(join.clientId), sendState: () => { hellos++; return true; } });
  });
  await page.goto('/TEST?test=1&fastlane=0&claim=1');
  await expect(page.locator('#player-identity')).toBeVisible();
  await page.reload();
  await expect(page.locator('#player-identity')).toBeVisible();
  await page.click('#lobby-leave-btn');
  await expect(page.locator('#name-join-btn')).toBeEnabled();
  await page.reload();
  await expect(page.locator('#name-join-btn')).toBeEnabled();
  await page.waitForTimeout(300);
  expect(hellos).toBe(2);
  await page.click('#name-join-btn');
  await expect(page.locator('#player-identity')).toBeVisible();
  expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
  expect(new Set(ids).size).toBe(1);
});

test('a try at another room keeps the slot in this one', async ({ page }) => {
  const ids = [];
  await page.route(/\/room\/(TEST|ELSE)/, route => route.fulfill({ json: {} }));
  await page.routeWebSocket(/ws\.hexstacker\.com\/TEST/, socket => admitPhone(socket, { onJoin: join => ids.push(join.clientId) }));
  await page.routeWebSocket(/ws\.hexstacker\.com\/ELSE/, socket =>
    socket.onMessage(() => socket.send(JSON.stringify({ type: 'error', message: 'Room is full' }))));
  await page.goto('/TEST?test=1&fastlane=0&claim=1');
  await expect(page.locator('#player-identity')).toBeVisible();
  await page.goto('/ELSE?test=1&fastlane=0&claim=1');
  await page.waitForURL(/bail=game_full/);
  await page.goto('/TEST?test=1&fastlane=0');
  await expect(page.locator('#player-identity')).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});

test('an id stored by 4.11.0 keeps its slot', async ({ page }) => {
  let id;
  await page.route(/\/room\/TEST/, route => route.fulfill({ json: {} }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
    admitPhone(socket, { onJoin: join => { id = join.clientId; } });
  });
  await page.addInitScript(() => localStorage.setItem('clientId_TEST', 'AbCdEf123456'));
  await page.goto('/TEST?test=1&fastlane=0');
  await expect(page.locator('#player-identity')).toBeVisible();
  expect(id).toBe('AbCdEf123456');
});

test('nothing dials while the launcher is in the background', async ({ page }) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const phone = await launcherPhone(page, { hash: '#eu1', onJoin: () => {}, onHello: () => phone.seat() });
  await page.route(/\/room\/TEST/, async route => {
    if (route.request().url().includes('instance=')) return route.abort();
    await gate;
    await route.fulfill({ json: { clients: 1, maxClients: 9 } });
  });
  const lookup = page.waitForRequest(req => /\/room\/TEST$/.test(req.url()));
  await phone.open();
  await lookup;
  await phone.hide();
  const done = page.waitForEvent('requestfinished', req => /\/room\/TEST$/.test(req.url()));
  release();
  await done;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1500);
  expect(phone.dials).toHaveLength(1);

  phone.onJoin = () => phone.admit();
  await phone.show();
  await phone.show();
  await expect(page.locator('#player-identity')).toBeVisible();
  expect(phone.dials).toHaveLength(2);
});

for (const reused of [false, true]) {
  test(`after a reload the phone still knows its room when ${reused ? 'the code is reused' : 'the room is gone'}`, async ({ page }) => {
    const phone = await launcherPhone(page, { onJoin: () => phone.admit(), onHello: () => phone.seat({ roomState: 'playing' }) });
    await phone.open();
    await expect(page.locator('#game-screen')).toBeVisible();
    phone.onJoin = () => reused ? phone.send({ type: 'joined', index: 2, peers: [0] }) : phone.error('Room not found');
    await page.reload();
    await expect.poll(async () => (await phone.host()).ended).toEqual(['room_lost']);
    expect(phone.hellos).toBe(1);
  });
}

test('lobby recovery reconciles a lost level and leaving cancels the display timeout', async ({ page }) => {
  let link;
  await page.route(/\/room\/TEST/, route => route.fulfill({ json: {} }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, socket => {
    link = socket;
    admitPhone(socket);
  });
  await page.clock.install();
  await page.goto('/TEST?test=1&fastlane=0');
  await page.click('#name-join-btn');
  await page.click('#level-plus-btn');
  await expect(page.locator('#level-display')).toHaveText('2');
  await link.close({ code: 1001 });
  await expect(page.locator('#reconnect-overlay')).toBeVisible();
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
  await expect(page.locator('#level-display')).toHaveText('1');
  link.send(JSON.stringify({type:'peer_left', index:0}));
  await expect(page.locator('#reconnect-overlay')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#name-join-btn')).toBeEnabled();
  await page.clock.fastForward(31000);
  await expect(page.locator('#name-join-btn')).toBeVisible();
});
