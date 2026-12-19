// @ts-check

async function waitForFont(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(100);
}

// The display as window.__TEST__ reports it, the only way a relay spec looks
// into it (public/display/DisplayTestHarness.js).
function displayState(page) {
  return page.evaluate(() => window.__TEST__.state());
}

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
  return { joinUrl, roomCode };
}

async function joinController(context, roomCode, name) {
  const page = await context.newPage();
  // Clear the shared-localStorage clientId on each navigation so each
  // controller starts as a fresh player. Reconnect tests that need identity
  // persistence should open their own controller page without this helper.
  await page.addInitScript((rc) => localStorage.removeItem('clientId_' + rc), roomCode);
  await page.goto(`/${roomCode}?test=1`);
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
  });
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
  createRoom,
  displayState,
  joinController,
  stabilizeControllerUI,
  waitForControllerGame,
  waitForControllerResults,
  waitForDisplayGame,
  waitForDisplayPlayers,
  waitForFont,
};
