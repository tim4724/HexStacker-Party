// @ts-check
const { test, expect } = require('@playwright/test');
const {
  createRoom,
  joinController,
  waitForDisplayPlayers,
  waitForDisplayGame,
  waitForControllerGame,
} = require('./helpers');

// Longer timeout — we're waiting for a real game to finish
const GAME_TIMEOUT = 60000;

async function waitForDisplayResults(page) {
  await page.waitForSelector('#results-screen:not(.hidden)', { timeout: GAME_TIMEOUT });
}

async function waitForControllerResults(page) {
  await page.waitForSelector('#gameover-screen:not(.hidden)', { timeout: GAME_TIMEOUT });
}

/**
 * Collect console errors from a page.
 * Returns an array that accumulates errors throughout the test.
 */
function trackConsoleErrors(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    errors.push(err.message);
  });
  return errors;
}

test.describe('Game Lifecycle', () => {
  test.setTimeout(90000);

  test('single player: lobby → game → results with no errors', async ({ page, context }) => {
    const displayErrors = trackConsoleErrors(page);

    // Create room and join with one controller at high level
    const { roomCode } = await createRoom(page);
    const controller = await joinController(context, roomCode, 'Alice');
    const controllerErrors = trackConsoleErrors(controller);

    await waitForDisplayPlayers(page, 1);

    // Set start level to 15 via controller so the game ends quickly
    await controller.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await controller.waitForTimeout(200);

    // Host starts the game
    await controller.click('#start-btn');
    await waitForDisplayGame(page);
    await waitForControllerGame(controller);

    // Counterpart to paperballoon.spec.js's "name is hidden": outside the launcher
    // BOTH in-game name surfaces must carry it, the portrait top-bar label and
    // the landscape touch-area overlay. Text, not visibility: this project's
    // viewport is landscape, where CSS hides the label by design.
    expect(await controller.evaluate(() => [
      document.getElementById('player-name').textContent,
      document.getElementById('touch-area').getAttribute('data-player-name'),
    ])).toEqual(['Alice', 'Alice']);

    // Wait for game to end (high level should top out within 60s)
    await waitForDisplayResults(page);
    await waitForControllerResults(controller);

    expect(displayErrors).toEqual([]);
    expect(controllerErrors).toEqual([]);
  });

  test('highscores: the display shows its stored board, the phone its own best', async ({ page, context }) => {
    // Earlier sessions on this display and phone (one origin, so one storage).
    // Seeded on every load, which is fine: nothing reloads after the round.
    await context.addInitScript(() => {
      localStorage.setItem('stacker_highscores', JSON.stringify([{ name: 'Old', lines: 40 }, { name: 'Pat', lines: 12 }]));
      localStorage.setItem('stacker_best_lines', '9');
    });
    const { roomCode } = await createRoom(page);
    // The board's #1 waits in the lobby.
    await expect(page.locator('#lobby-records .lobby-record')).toHaveText(/^Highscore\s*Old\s*40 lines$/);
    await expect(page.locator('#lobby-records')).toBeVisible();

    const controller = await joinController(context, roomCode, 'Alice');
    await waitForDisplayPlayers(page, 1);
    await controller.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await controller.waitForTimeout(200);
    await controller.click('#start-btn');
    await waitForDisplayResults(page);
    await waitForControllerResults(controller);

    // Beside the standings: only the names it holds, the stored #1 on top.
    await expect(page.locator('#results-screen')).toHaveClass(/has-global/);
    await expect(page.locator('#global-board-list .global-board-empty')).toHaveCount(0);
    await expect(page.locator('#global-board-list .result-row').first()).toContainText('Old');
    const board = await page.evaluate(() => JSON.parse(localStorage.getItem('stacker_highscores')));
    expect(board[0]).toEqual({ name: 'Old', lines: 40 });

    await expect(controller.locator('#my-highscores')).toBeVisible();
    await expect(controller.locator('.my-highscore__lines')).toContainText('lines');
  });

  test('the X steps back out of the room to the name screen', async ({ page, context }) => {
    const { roomCode } = await createRoom(page);
    const controller = await joinController(context, roomCode, 'Ben');
    await waitForDisplayPlayers(page, 1);

    // A back chevron in the browser; the Paper Balloon launcher shows an X instead.
    await expect(controller.locator('#lobby-leave-btn .leave-btn__back')).toBeVisible();
    await expect(controller.locator('#lobby-leave-btn .leave-btn__close')).toBeHidden();
    await expect(controller.locator('#lobby-leave-btn')).toHaveAttribute('aria-label', 'Back');
    // The pause menu's Leave Game is launcher-only: a browser has the tab.
    expect(await controller.evaluate(() =>
      getComputedStyle(document.getElementById('pause-leave-btn')).display)).toBe('none');

    // The name was chosen on the name screen; in a browser the lobby card
    // shows it but offers no rename (only the Paper Balloon and AirConsole shells do).
    await expect(controller.locator('#identity-trigger')).toBeDisabled();

    // Out of the room, back on the name screen with the typed name kept, and
    // no focus on the field (it would raise the phone keyboard).
    await controller.click('#lobby-leave-btn');
    await expect(controller.locator('#name-screen')).toBeVisible();
    await expect(controller.locator('#name-input')).toHaveValue('Ben');
    await expect(controller.locator('#name-input')).not.toBeFocused();
    await expect(page.locator('#player-list .player-card:not(.empty)')).toHaveCount(0);
    // The name screen is the way in, not a room: in a browser it has no X.
    await expect(controller.locator('#name-leave-btn')).toBeHidden();
  });

  test('single player: controller reload during results causes no errors', async ({ page, context }) => {
    const displayErrors = trackConsoleErrors(page);

    const { roomCode } = await createRoom(page);
    const controller = await joinController(context, roomCode, 'Bob');
    trackConsoleErrors(controller);

    await waitForDisplayPlayers(page, 1);

    // Set high level
    await controller.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await controller.waitForTimeout(200);

    await controller.click('#start-btn');
    await waitForDisplayGame(page);
    await waitForControllerGame(controller);

    await waitForDisplayResults(page);
    await waitForControllerResults(controller);

    // Reload controller during results — this used to crash the display render loop
    await controller.reload();
    await page.waitForTimeout(2000);

    expect(displayErrors).toEqual([]);
  });

  test('two players: full game lifecycle with no errors', async ({ page, context }) => {
    const displayErrors = trackConsoleErrors(page);

    const { roomCode } = await createRoom(page);
    const c1 = await joinController(context, roomCode, 'Alice');
    const c2 = await joinController(context, roomCode, 'Bob');
    const c1Errors = trackConsoleErrors(c1);
    const c2Errors = trackConsoleErrors(c2);

    await waitForDisplayPlayers(page, 2);

    // Set high level on both
    for (const c of [c1, c2]) {
      await c.evaluate(() => {
        const plus = document.getElementById('level-plus-btn');
        for (let i = 0; i < 14; i++) plus.click();
      });
    }
    await c1.waitForTimeout(200);

    // Host starts
    await c1.click('#start-btn');
    await waitForDisplayGame(page);

    // Wait for results
    await waitForDisplayResults(page);

    expect(displayErrors).toEqual([]);
    expect(c1Errors).toEqual([]);
    expect(c2Errors).toEqual([]);
  });

  // A tap that swaps in a new surface must not land on it too. Phones send the
  // compatibility mousedown/click after the pointerup that opened the overlay,
  // and the sensitivity slider sits right under the pause menu's Settings
  // button, so the ghost mousedown used to set the slider to the tap position.
  test('pause → settings tap does not bleed into the sensitivity slider', async ({ page, browser }, testInfo) => {
    const { roomCode } = await createRoom(page);
    const phone = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
    });
    const controller = await joinController(phone, roomCode, 'Alice');
    await controller.click('#start-btn');
    await waitForDisplayGame(page);
    await waitForControllerGame(controller);

    await controller.tap('#pause-btn');
    await controller.waitForSelector('#pause-overlay:not(.hidden)');
    const sensitivity = () => controller.evaluate(() => ControllerSettings.getSensitivity());
    const before = await sensitivity();
    const btn = await controller.locator('#pause-settings-btn').boundingBox();
    await controller.touchscreen.tap(btn.x + btn.width * 0.8, btn.y + btn.height / 2);
    await expect(controller.locator('#settings-overlay')).toBeVisible();
    await controller.waitForTimeout(300);
    expect(await sensitivity()).toBe(before);
    await phone.close();
  });
});
