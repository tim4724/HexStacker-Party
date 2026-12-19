// @ts-check
const { test, expect } = require('@playwright/test');
const { waitForFont } = require('./helpers');

/**
 * Verifies that clicking "New Game" shows the lobby even when the relay
 * server is slow to respond. Previously, if no room was ready yet when the
 * button was clicked, the lobby would never appear: the room that arrived
 * later was kept for the next click instead of being opened.
 */
test.describe('Slow relay', () => {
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
