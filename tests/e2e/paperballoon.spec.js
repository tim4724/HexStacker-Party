// @ts-check
const { test, expect } = require('@playwright/test');
const {
  createRoom,
  waitForControllerGame,
  waitForControllerResults,
  waitForDisplayGame,
  waitForDisplayPlayers,
  waitForFont,
  phonePath
} = require('./helpers');

/**
 * Paper Balloon Controller Contract against a stubbed launcher bridge
 * (window.PaperBalloonHost is the shell gate): the launcher's name replaces the
 * name screen, the lobby rename opens the launcher's sheet (editName), the X
 * buttons leave through leave(), and terminal session ends surface through
 * gameEnded(reason) instead of a navigation to the display root.
 */

// window.__pb.renameTo is what the next editName() resolves to (null = the
// player dismissed the sheet).
function hostStub(name) {
  window.__pb = { renameTo: null, edits: [], left: 0, ended: [], back: [], haptics: [] };
  window.PaperBalloonHost = {
    name,
    supportsRoomLost: () => true,
    editName: () => {
      window.__pb.edits.push(getComputedStyle(document.documentElement).accentColor);
      const next = window.__pb.renameTo;
      if (next) window.PaperBalloonHost.name = next;
      return Promise.resolve(next);
    },
    leave: () => { window.__pb.left++; },
    gameEnded: (reason) => window.__pb.ended.push(reason),
    setBackMode: (mode) => window.__pb.back.push(mode),
    haptic: (primitive, scale) => window.__pb.haptics.push([primitive, scale]),
  };
}

async function joinPaperBalloonController(context, roomCode, name) {
  const page = await context.newPage();
  await page.addInitScript((rc) => localStorage.removeItem('clientId_' + rc), roomCode);
  await page.addInitScript(hostStub, name);
  await page.goto(phonePath(roomCode));
  await waitForFont(page);
  await page.waitForSelector('#player-identity:not(.hidden)', { timeout: 10000 });
  return page;
}

const pb = (page) => page.evaluate(() => window.__pb);

// Fabricate the relay's answer for a room that must not exist, so the test
// doesn't depend on production-relay state for the negative path: the HTTP
// probe the name screen runs, and the socket the controller joins on.
async function fakeRoomNotFound(page) {
  await page.route(/\/room\/ZZZZ/, (route) => route.fulfill({ status: 404, body: '' }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, (ws) => {
    ws.onMessage(() => {
      ws.send(JSON.stringify({ type: 'error', message: 'Room not found' }));
    });
  });
}

// A link pinned (#<instance>) to a relay machine that's gone: Fly answers the
// probe with a 400 that lacks CORS headers, which the page only sees as a
// network error. The socket never answers.
const GONE_PIN_URL = '/ZZZZ?test=1#d8901edb095111';
async function fakeGonePin(page) {
  await page.route(/\/room\/ZZZZ/, route => route.request().url().includes('instance=')
    ? route.abort() : route.fulfill({ status: 404, body: '' }));
  await page.routeWebSocket(/ws\.hexstacker\.com/, () => {});
}

test.describe('Paper Balloon shell contract', () => {
  test('joins as PaperBalloonHost.name, renames through editName, the X leaves', async ({ page, context }) => {
    const { roomCode } = await createRoom(page);
    const controller = await joinPaperBalloonController(context, roomCode, 'Zoë');

    // Name screen skipped: the launcher's name lands in the lobby directly.
    await expect(controller.locator('#player-identity-name')).toHaveText('Zoë');
    await expect(controller.locator('#name-screen')).toBeHidden();
    await waitForDisplayPlayers(page, 1);
    await expect(page.locator('#player-list')).toContainText('Zoë');

    // The launcher owns the name, so it must not be persisted as the
    // browser's typed name.
    expect(await controller.evaluate(() => localStorage.getItem('stacker_player_name'))).toBeNull();

    // The name on the card opens the launcher's sheet; a dismissal changes
    // nothing.
    await expect(controller.locator('#identity-trigger')).toHaveAttribute('aria-label', 'Change name');
    await controller.click('#identity-trigger');
    await expect.poll(async () => (await pb(controller)).edits.length).toBe(1);
    await expect(controller.locator('#player-identity-name')).toHaveText('Zoë');

    // The sheet's Save button takes the player's color from :root accent-color.
    const playerRgb = await controller.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.color = getComputedStyle(document.body).getPropertyValue('--player-color');
      document.body.appendChild(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      return rgb;
    });
    expect((await pb(controller)).edits[0]).toBe(playerRgb);

    // A saved name reaches the display live.
    await controller.evaluate(() => { window.__pb.renameTo = 'Maxi'; });
    await controller.click('#identity-trigger');
    await expect(controller.locator('#player-identity-name')).toHaveText('Maxi');
    await expect(page.locator('#player-list')).toContainText('Maxi');

    // The launcher's leave button is an X, labelled as leaving.
    await expect(controller.locator('#lobby-leave-btn .leave-btn__close')).toBeVisible();
    await expect(controller.locator('#lobby-leave-btn .leave-btn__back')).toBeHidden();
    await expect(controller.locator('#lobby-leave-btn')).toHaveAttribute('aria-label', 'Leave game');

    // Haptics go to the launcher as primitives: the X is a 'button' effect
    // (click 0.7) at the default Medium tier (x0.75). The X closes the web
    // view through the launcher and does nothing else.
    await controller.click('#lobby-leave-btn');
    expect((await pb(controller)).left).toBe(1);
    expect((await pb(controller)).haptics.at(-1)).toEqual(['click', 0.7 * 0.75]);
    expect(controller.url()).toContain(`/${roomCode}`);
  });

  test('display close → gameEnded', async ({ page, context }) => {
    const { roomCode } = await createRoom(page);
    const controller = await joinPaperBalloonController(context, roomCode, 'Iris');

    // Display navigating away tears the room down (close_room): the 4001
    // close is the controller's terminal end and goes to the launcher
    // bridge, with no navigation off the controller page.
    await page.goto('about:blank');
    await controller.waitForFunction(() => window.__pb.ended.length > 0, null, { timeout: 10000 });
    expect((await pb(controller)).ended).toEqual(['game_ended']);
    expect(controller.url()).toContain(`/${roomCode}`);
  });

  // The launcher's Join button knows the new room's code and nothing of the old seat.
  test('a match outlives a relay restart, and Join gives each phone its own seat back', async ({ page, browser }) => {
    test.setTimeout(60000);
    let restarted = false;
    const sockets = [];
    await page.routeWebSocket(/ws\.hexstacker\.com/, (ws) => {
      const server = ws.connectToServer();
      sockets.push(ws, server);
      ws.onMessage((text) => {
        if (restarted && JSON.parse(String(text)).type === 'join') {
          ws.send(JSON.stringify({ type: 'error', message: 'Room not found' }));
        } else {
          server.send(text);
        }
      });
    });
    const { roomCode } = await createRoom(page);

    const ann = await browser.newContext(), ben = await browser.newContext();   // a phone each
    const annPage = await joinPaperBalloonController(ann, roomCode, 'Ann');
    const benPage = await joinPaperBalloonController(ben, roomCode, 'Ben');
    await waitForDisplayPlayers(page, 2);
    await annPage.click('#start-btn');
    await waitForDisplayGame(page);
    const { elapsed } = await page.evaluate(() => window.__TEST__.state());

    await Promise.all([annPage.close(), benPage.close()]);
    restarted = true;
    for (const socket of sockets) await socket.close({ code: 1001 });
    await page.waitForFunction((old) => {
      const state = window.__TEST__.state();
      return state.room && state.room !== old && state.pauseReason === 'auto';
    }, roomCode, { timeout: 15000 });
    const lost = await page.evaluate(() => window.__TEST__.state());
    expect(lost).toMatchObject({ roomState: 'playing', link: { state: 'ok' } });
    expect(lost.elapsed).toBeGreaterThanOrEqual(elapsed);

    const rejoin = async (context, name) => {
      const phone = await context.newPage();
      await phone.addInitScript(hostStub, name);
      await phone.goto(`/${lost.room}?test=1#${lost.instance ?? ''}`);
      await phone.waitForSelector('#game-screen:not(.hidden)', { timeout: 10000 });
      await phone.waitForFunction(() => peerIndex !== null && !waitingForNextGame);
      return phone.evaluate(() => peerIndex);
    };
    // Ben first: the new room hands out the number Ann had in the old one.
    const benIndex = await rejoin(ben, 'Ben');
    const annIndex = await rejoin(ann, 'Ann');
    await expect.poll(() => page.evaluate(() => window.__TEST__.state().seats.map((seat) => seat.id)))
      .toEqual([annIndex, benIndex]);
    expect(await page.evaluate(() => window.__TEST__.state())).toMatchObject({ paused: false, disconnected: [] });
    await Promise.all([ann.close(), ben.close()]);
  });

  test('system back mode follows the screen and dialogs consume it', async ({ page, context }) => {
    test.setTimeout(90000);
    const { roomCode } = await createRoom(page);
    const controller = await joinPaperBalloonController(context, roomCode, 'Nils');

    const mode = () => controller.evaluate(() => window.__pb.back[window.__pb.back.length - 1]);
    const back = () => controller.evaluate(() => window.PaperBalloon.back());

    // Lobby: the launcher leaves the game itself, the same exit as the X.
    await expect.poll(mode).toBe('leave');

    // Dialogs answer the gesture themselves and the player stays in the room.
    await controller.click('#lobby-settings-btn');
    await expect(controller.locator('#settings-overlay')).toBeVisible();
    await expect.poll(mode).toBe('page');
    expect(await back()).toBe(true);
    await expect(controller.locator('#settings-overlay')).toBeHidden();
    await expect.poll(mode).toBe('leave');

    // The colour picker fades out rather than unmounting (it keeps
    // `display: flex` while hidden), so its class is what "closed" means.
    await controller.click('#color-btn');
    await controller.waitForSelector('#color-picker-overlay:not(.hidden)');
    await expect.poll(mode).toBe('page');
    expect(await back()).toBe(true);
    await controller.waitForSelector('#color-picker-overlay.hidden');
    await expect.poll(mode).toBe('leave');

    // Live game: off, so the screen edges stay drag input. Level 15 tops
    // the solo player out quickly, which carries us to the results screen.
    await controller.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await expect(controller.locator('#level-display')).toHaveText('15');
    await controller.click('#start-btn');
    await waitForDisplayGame(page);
    await waitForControllerGame(controller);
    await expect.poll(mode).toBe('off');

    // Pause overlay: a dialog again, and back resumes the game like Continue.
    await controller.click('#pause-btn');
    await expect(controller.locator('#pause-overlay')).toBeVisible();
    await expect(controller.locator('#pause-leave-btn')).toBeVisible();
    await expect.poll(mode).toBe('page');
    expect(await back()).toBe(true);
    await expect(controller.locator('#pause-overlay')).toBeHidden();
    await expect.poll(mode).toBe('off');

    // Results: leaves, like the lobby.
    await waitForControllerResults(controller);
    await expect.poll(mode).toBe('leave');

    // Back costs the game its screen edges, so the launcher hears about it
    // only when the mode actually changes, not on every snapshot that repaints
    // a screen. Consecutive duplicates would mean the sync is chattering.
    const calls = (await pb(controller)).back;
    expect(calls.filter((m, i) => i > 0 && m === calls[i - 1])).toEqual([]);
  });

  test('a display that never answers still leaves an X on the connecting screen', async ({ context }) => {
    const controller = await context.newPage();
    await controller.addInitScript(hostStub, 'Ada');
    // The relay accepts the socket and swallows HELLO: no snapshot, no error.
    await controller.routeWebSocket(/ws\.hexstacker\.com/, () => {});
    await controller.goto('/ZZZZ?test=1');

    await expect(controller.locator('#name-join-btn')).toHaveText('Connecting');
    await expect(controller.locator('#name-input')).toBeVisible();
    await expect(controller.locator('#name-input')).toHaveValue('Ada');
    await expect(controller.locator('#name-input')).toBeDisabled();
    await expect(controller.locator('#name-leave-btn .leave-btn__close')).toBeVisible();
    await expect(controller.locator('#name-leave-btn')).toHaveAttribute('aria-label', 'Leave game');
    await controller.click('#name-leave-btn');
    expect((await pb(controller)).left).toBe(1);
  });

  // An old Android WebView's bridge has no name/editName, and a launcher may
  // drop or not yet have any other hook: each is feature-detected, so a
  // missing one falls back to the browser's behavior instead of throwing.
  test('a launcher with only leave() still joins, plays and leaves', async ({ page, context }) => {
    test.setTimeout(90000);
    const { roomCode } = await createRoom(page);
    const controller = await context.newPage();
    const errors = [];
    controller.on('pageerror', (e) => errors.push(e.message));
    await controller.addInitScript(() => {
      window.__pb = { left: 0 };
      window.PaperBalloonHost = { leave: () => { window.__pb.left++; } };
    });
    await controller.goto(phonePath(roomCode));
    await waitForFont(controller);

    // No launcher name: the display auto-names the player, and the card is a
    // plain label since there is no sheet to open.
    await controller.waitForSelector('#player-identity:not(.hidden)', { timeout: 10000 });
    await waitForDisplayPlayers(page, 1);
    await expect(controller.locator('#identity-trigger')).toBeDisabled();

    await controller.click('#start-btn');
    await waitForDisplayGame(page);
    await waitForControllerGame(controller);

    await controller.click('#pause-btn');
    await controller.click('#pause-leave-btn');
    expect((await pb(controller)).left).toBe(1);
    expect(errors).toEqual([]);
  });

  test('without the host bridge, the name screen has no X', async ({ context }) => {
    const controller = await context.newPage();
    // Hold the browser's room probe so the name screen stays up.
    await controller.route(/\/room\/ZZZZ/, () => {});
    await controller.goto('/ZZZZ?test=1');
    await expect(controller.locator('#name-screen')).toBeVisible();
    await expect(controller.locator('#name-leave-btn')).toBeHidden();
  });

  test('unknown room surfaces room_not_found through gameEnded', async ({ context }) => {
    const controller = await context.newPage();
    await controller.addInitScript(hostStub, 'Ada');
    await fakeRoomNotFound(controller);
    await controller.goto('/ZZZZ?test=1');
    await controller.waitForFunction(() => window.__pb.ended.length > 0, null, { timeout: 10000 });
    expect((await pb(controller)).ended).toEqual(['room_not_found']);
    expect(controller.url()).toContain('/ZZZZ');
  });

  test('without the host bridge, the normal web bail runs', async ({ context }) => {
    const controller = await context.newPage();
    await fakeRoomNotFound(controller);
    // Wait on the request, not the URL: the landing page strips ?bail= on
    // load, which can land before waitForURL attaches under CI timing.
    const bail = controller.waitForRequest(/\/\?bail=room_not_found$/, { timeout: 10000 });
    await controller.goto('/ZZZZ?test=1');
    await bail;
  });

  test('a pin to a gone relay machine surfaces room_not_found through gameEnded', async ({ context }) => {
    const controller = await context.newPage();
    await controller.addInitScript(hostStub, 'Ada');
    await fakeGonePin(controller);
    await controller.goto(GONE_PIN_URL);
    await controller.waitForFunction(() => window.__pb.ended.length > 0, null, { timeout: 10000 });
    expect((await pb(controller)).ended).toEqual(['room_not_found']);
  });

  test('without the host bridge, a pin to a gone relay machine bails too', async ({ context }) => {
    const controller = await context.newPage();
    await fakeGonePin(controller);
    const bail = controller.waitForRequest(/\/\?bail=room_not_found$/, { timeout: 10000 });
    await controller.goto(GONE_PIN_URL);
    await bail;
  });
});
