// @ts-check
const { test, expect } = require('@playwright/test');
const { createRoom, joinController, waitForDisplayPlayers } = require('./helpers');

/**
 * The two relay closes PartyConnection treats as terminal (it clears
 * _shouldReconnect and stops retrying), and which therefore cannot be handed to
 * the reconnect overlay: it gets attempt 0 of 0, so it paints a counter that
 * counts nothing and never reaches the escalation that reveals its RECONNECT
 * button. Before they were split out, either one left the
 * display wedged on that overlay with no way out.
 *
 *   4001 room closed — the room is gone, so recover into a fresh one.
 *   4000 replaced    — another client took our slot; terminal by design, no
 *                      button, because rejoining would start a takeover war.
 *
 * Both are driven by intercepting the relay socket and closing the page side
 * with the code, while still proxying to the real relay so the room is created
 * for real first.
 */

/** Proxy the relay socket, exposing the live route so a test can close it. */
function interceptRelay(page, state) {
  return page.routeWebSocket(/ws\.hexstacker\.com/, (ws) => {
    state.route = ws;
    state.sockets++;
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => ws.send(m));
  });
}

test.describe('Terminal relay closes', () => {
  test('4001 room-closed recovers into a fresh room', async ({ page }) => {
    const state = { route: null, sockets: 0 };
    await interceptRelay(page, state);

    const { roomCode } = await createRoom(page);
    expect(state.sockets).toBe(1);

    // The relay tore the room down under us.
    await state.route.close({ code: 4001, reason: 'room closed' });

    // resetToWelcome: back to the welcome screen, with a brand-new socket
    // opened for the replacement room rather than a dead pinned one.
    await page.waitForSelector('#welcome-screen:not(.hidden)', { timeout: 10000 });
    await expect.poll(() => state.sockets, { timeout: 10000 }).toBeGreaterThan(1);

    // The dead room must disappear immediately, even while the next
    // connection is pending. The replacement code should be different.
    await expect(page.locator('#join-url')).toBeEmpty();
    await expect(page.locator('#qr-code')).not.toHaveAttribute('data-qr-sig', /.+/);
    await page.click('#new-game-btn');
    await page.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
    await page.waitForFunction((old) => {
      const el = document.querySelector('#join-url .join-url__code');
      const code = el && el.textContent.trim();
      return !!code && code !== old;
    }, roomCode, { timeout: 15000 });
  });

  test('4000 replaced shows a terminal disconnect with no retry button', async ({ page }) => {
    const state = { route: null, sockets: 0 };
    await interceptRelay(page, state);

    await createRoom(page);

    // Another client claimed slot 0.
    await state.route.close({ code: 4000, reason: 'replaced' });

    await page.waitForSelector('#reconnect-overlay:not(.hidden)', { timeout: 10000 });
    // The regression: attempt 0 of 0 used to render here, above a button that
    // was hidden and could never be revealed. A terminal close has no count.
    await expect(page.locator('#reconnect-status')).toHaveText('');
    await expect(page.locator('#reconnect-btn')).toBeHidden();
    // Heading is the same DISCONNECTED copy the exhausted-backoff path ends on,
    // so this asserts it is set rather than left blank or stale.
    await expect(page.locator('#reconnect-heading')).not.toHaveText('');

    // Terminal means terminal: no silent reconnect behind the overlay.
    await page.waitForTimeout(2000);
    expect(state.sockets).toBe(1);
  });

  // The display's half of 4001: a closing page has one last moment to send
  // close_room, and no frame or timer runs after it. A controller that only sees
  // the display vanish waits on the reconnect overlay for two minutes instead.
  test('closing the display page closes the room for a joined controller', async ({ page, browser, browserName }) => {
    const { roomCode } = await createRoom(page);
    // A context of its own, so the interception leaves the display's socket alone.
    const phone = await browser.newContext();
    try {
      const closes = [];
      await phone.routeWebSocket(/ws\.hexstacker\.com/, (ws) => {
        const server = ws.connectToServer();
        server.onClose((code, reason) => {
          closes.push(code);
          ws.close({ code, reason });
        });
      });
      const controller = await joinController(phone, roomCode, 'Alice');
      await waitForDisplayPlayers(page, 1);

      // A real tab close: without the option Playwright skips the page's own handlers.
      // In WebKit it leaves the page running all the same, so go somewhere else there.
      if (browserName === 'webkit') await page.goto('about:blank');
      else await page.close({ runBeforeUnload: true });

      await expect.poll(() => closes, { timeout: 5000 }).toEqual([4001]);
      await expect.poll(() => new URL(controller.url()).pathname, { timeout: 5000 }).toBe('/');
    } finally {
      await phone.close();
    }
  });
});
