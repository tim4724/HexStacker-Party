// @ts-check
const { test, expect } = require('@playwright/test');
const { displayState, from, waitForFont } = require('./helpers');

test.describe('Slow relay', () => {
  test('unanswered joins reach Reconnect and the button recovers the same lobby', { tag: '@smoke' }, async ({ page }) => {
    let first, client, confirmJoin, recover = false;
    const joins = [];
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
          if (recover) confirmJoin = () => send({ type: 'joined', room: 'TEST', peers: [1] });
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
    expect((await displayState(page)).snapshot.hostPeerIndex).toBe(1);
    await expect(page.locator('#start-btn')).toBeEnabled();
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
