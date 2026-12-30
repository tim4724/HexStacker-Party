// @ts-check
const { test, expect, chromium, firefox, devices } = require('@playwright/test');
const path = require('path');
const { atlasWidths, waitForFont, watchAtlas } = require('./helpers');

/**
 * AirConsole E2E tests — runs against the real AirConsole platform by default,
 * or with a mock SDK when AC_MOCK=1.
 *
 * Live mode (default):
 *   Uses Firefox + http://http.airconsole.com to load the game from localhost.
 *   Tests the real AirConsole SDK, messaging, and onboarding flow.
 *
 * Mock mode (AC_MOCK=1):
 *   Blocks the real SDK and injects a mock. Faster, works headless, no network.
 *
 * Remote mode (AC_GAME_URL=https://...):
 *   Uses Chrome + real AirConsole with a deployed HTTPS URL.
 *
 * Run:
 *   npx playwright test --project=e2e-airconsole           # live, localhost
 *   AC_MOCK=1 npx playwright test --project=e2e-airconsole # mock
 *   AC_GAME_URL=https://... npx playwright test --project=e2e-airconsole # remote
 */

const USE_MOCK = process.env.AC_MOCK === '1' || !!process.env.CI;
// Port matches playwright.config.js webServer.port (PW_PORT override).
const GAME_URL = process.env.AC_GAME_URL || `http://localhost:${process.env.PW_PORT || 4100}`;
const IS_LOCAL = GAME_URL.includes('localhost') || GAME_URL.includes('127.0.0.1');
const MOCK_SCRIPT = path.join(__dirname, 'airconsole-mock.js');

// ---------------------------------------------------------------------------
// Setup helpers — abstract the difference between live and mock modes
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} AirConsoleSession
 * @property {import('@playwright/test').Frame} screenFrame
 * @property {import('@playwright/test').Frame} ctrlFrame
 * @property {import('@playwright/test').Page} screenPage
 * @property {import('@playwright/test').Page} ctrlPage
 */

// ---- Mock mode helpers ----

async function setupMockPage(page, opts = {}) {
  await page.route('**/airconsole-*.js', (route) => {
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '// blocked' });
  });
  if (opts.nickname || opts.deviceId) {
    await page.addInitScript((o) => {
      if (o.nickname) window.__AC_NICKNAME = o.nickname;
      if (o.deviceId) window.__AC_DEVICE_ID = o.deviceId;
    }, opts);
  }
  // Kill CSS animations/transitions so Playwright's actionability "stable"
  // check never races a one-shot entrance animation (e.g. the lobby start
  // button's fadeUp) or the layout reflow when a player joins. Test-only —
  // production animations are untouched. Elements with fill-mode both/
  // forwards/backwards land on their end state instantly, so visibility and
  // layout are correct, just not animated.
  await page.addInitScript(() => {
    const apply = () => {
      const style = document.createElement('style');
      style.textContent = '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;scroll-behavior:auto!important;}';
      (document.head || document.documentElement).appendChild(style);
    };
    if (document.head) apply();
    else document.addEventListener('DOMContentLoaded', apply, { once: true });
  });
  await page.addInitScript({ path: MOCK_SCRIPT });
}

async function createMockSession(context, screenPage, query = '?nosurface=1') {
  await setupMockPage(screenPage);
  await screenPage.setViewportSize({ width: 1280, height: 720 });
  await screenPage.goto('/screen.html' + query);
  await waitForFont(screenPage);
  await screenPage.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });

  const ctrlPage = await context.newPage();
  await setupMockPage(ctrlPage, { nickname: 'TestPlayer', deviceId: 101 });
  await ctrlPage.setViewportSize({ width: 390, height: 844 });
  await ctrlPage.goto('/controller.html');
  await waitForFont(ctrlPage);

  await ctrlPage.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
  await ctrlPage.waitForSelector('#player-identity:not(.hidden)', { timeout: 10000 });

  return {
    screenFrame: screenPage.mainFrame(),
    ctrlFrame: ctrlPage.mainFrame(),
    screenPage,
    ctrlPage,
  };
}

// ---- What the display says of itself (both modes) ----

const displayPlayers = (frame) => frame.evaluate(() => DisplayCore.state().snapshot.players);

async function waitForPlayers(frame, count) {
  await frame.waitForFunction((n) => {
    const { snapshot } = DisplayCore.state();
    return snapshot && Object.keys(snapshot.players).length === n;
  }, count, { timeout: 15000 });
}

// A digit lasts a second. One that outlives it is not counting.
async function expectCountdownHeld(frame) {
  await frame.waitForFunction(() => coreDoc.pause, null, { timeout: 5000 });
  const digit = await frame.evaluate(() => coreDoc.countdown);
  expect(digit).not.toBeNull();
  await frame.waitForTimeout(1300);
  expect(await frame.evaluate(() => coreDoc.countdown)).toBe(digit);
}

// ---- Live mode helpers ----

async function waitForFrame(page, urlSubstring, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const frame = page.frames().find(f => f.url().includes(urlSubstring));
    if (frame) return frame;
    await page.waitForTimeout(500);
  }
  throw new Error('Frame "' + urlSubstring + '" not found within ' + timeout + 'ms');
}

// Find our HexStacker frame inside the AC simulator. The HTTP simulator
// hosts the game iframe at about:blank (injecting our HTML rather than
// navigating), so we can't match by URL — identify by `body.airconsole`,
// which is unique to the AC build of screen.html / controller.html.
async function waitForAppFrame(page, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    for (const f of page.frames()) {
      try {
        const isOurs = await f.evaluate(() =>
          document.body && document.body.classList && document.body.classList.contains('airconsole')
        );
        if (isOurs) return f;
      } catch (_) { /* cross-origin or detached frame */ }
    }
    await page.waitForTimeout(500);
  }
  throw new Error('App frame (body.airconsole) not found within ' + timeout + 'ms');
}

async function getPairingCode(screenPage) {
  const acFrame = await waitForFrame(screenPage, 'frontend', 15000);
  // Match a digit/whitespace run anchored at digits on both ends. AC's
  // simulator has used "1393", "132 084", and "131 32" across versions —
  // the grouping isn't stable, so we accept any whitespace pattern and
  // rely on the post-strip 4–10 digit guard below to filter out short
  // page numbers (player counts, timers, etc.).
  const CODE_RE = /\b\d[\d\s]{2,18}\d\b/;
  await acFrame.waitForFunction((reSrc) => {
    const m = document.body.innerText.match(new RegExp(reSrc));
    if (!m) return false;
    const code = m[0].replace(/\s/g, '');
    return code.length >= 4 && code.length <= 10;
  }, CODE_RE.source, { timeout: 30000 });
  return await acFrame.evaluate((reSrc) => {
    const m = document.body.innerText.match(new RegExp(reSrc));
    if (!m) return null;
    const code = m[0].replace(/\s/g, '');
    return (code.length >= 4 && code.length <= 10) ? code : null;
  }, CODE_RE.source);
}

// AirConsole's HTTP simulator now prompts for a Game ID via a native
// dialog before it'll route the session. Auto-fill it on every page so
// the dialog doesn't sit open and re-fire.
const AC_GAME_ID = 'com.couchgames.stacker';
function autoAnswerAcGameId(page) {
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'prompt') dialog.accept(AC_GAME_ID).catch(() => {});
    else dialog.accept().catch(() => {});
  });
}

async function createLiveSession(screenCtx, ctrlCtx) {
  const screenURL = IS_LOCAL
    ? 'http://http.airconsole.com/?http=1&#' + GAME_URL + '/'
    : 'https://www.airconsole.com/#' + GAME_URL + '/';

  const screenPage = await screenCtx.newPage();
  autoAnswerAcGameId(screenPage);
  await screenPage.setViewportSize({ width: 1280, height: 720 });
  await screenPage.goto(screenURL, { waitUntil: 'domcontentloaded' });
  await screenPage.waitForTimeout(IS_LOCAL ? 20000 : 10000);

  const code = await getPairingCode(screenPage);
  if (!code) throw new Error('Failed to get pairing code');

  const ctrlPage = await ctrlCtx.newPage();
  autoAnswerAcGameId(ctrlPage);
  await ctrlPage.setViewportSize({ width: 390, height: 844 });

  if (IS_LOCAL) {
    await ctrlPage.goto('http://http.airconsole.com/?http=1&role=controller#!code=' + code);
    await ctrlPage.waitForTimeout(5000);
    const cf = await waitForFrame(ctrlPage, 'airconsole-controller', 10000);
    await cf.locator('button', { hasText: /ja|yes/i }).first().click({ timeout: 10000 });
  } else {
    await ctrlPage.goto('http://aircn.sl/_' + code);
    await ctrlPage.waitForTimeout(5000);
    const cf = await waitForFrame(ctrlPage, 'airconsole-controller', 10000);
    await cf.locator('input').fill('TestPlayer');
    await cf.locator('button', { hasText: /weiter|continue/i }).click();
    await ctrlPage.waitForTimeout(2000);
    await cf.locator('button', { hasText: /ja|yes/i }).click({ timeout: 10000 });
  }

  const screenFrame = await waitForAppFrame(screenPage, 30000);
  const ctrlFrame = await waitForAppFrame(ctrlPage, 30000);

  return { screenFrame, ctrlFrame, screenPage, ctrlPage };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// Live mode drives ONE real AirConsole pairing session through a single shared
// browser (see beforeAll), so those tests must stay in order on one worker.
//
// Mock mode shares nothing: beforeAll no-ops, and every test gets its own
// Playwright context — its own storage partition, so the mock's fixed
// BroadcastChannel name ('__airconsole_mock__') cannot leak between tests.
// Serializing it anyway put ~105s of work on one worker and made this file the
// critical path of the whole e2e run; in parallel it overlaps with the rest.
test.describe.configure({ mode: USE_MOCK ? 'parallel' : 'serial' });

test.describe('AirConsole Integration', () => {
  test.setTimeout(USE_MOCK ? 90000 : 180000);

  let browser;
  let screenCtx;
  let ctrlCtx;

  test.beforeAll(async () => {
    if (USE_MOCK) return; // mock mode uses default Playwright browser
    if (IS_LOCAL) {
      browser = await firefox.launch({ headless: false });
      screenCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      ctrlCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    } else {
      browser = await chromium.launch({
        headless: false, channel: 'chrome',
        args: ['--disable-blink-features=AutomationControlled'],
        ignoreDefaultArgs: ['--enable-automation'],
      });
      screenCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const iPhone = devices['iPhone 14'];
      ctrlCtx = await browser.newContext({ ...iPhone });
    }
  });

  test.afterAll(async () => {
    if (browser) await browser.close();
  });

  /** @type {AirConsoleSession|null} */
  let _session = null;

  test.afterEach(async () => {
    if (_session) {
      await _session.screenPage.close().catch(() => {});
      await _session.ctrlPage.close().catch(() => {});
      _session = null;
    }
  });

  /** @returns {Promise<AirConsoleSession>} */
  async function createSession(context, page) {
    _session = USE_MOCK
      ? await createMockSession(context, page)
      : await createLiveSession(screenCtx, ctrlCtx);
    return _session;
  }

  // Mock-only: bring two controllers into a game, disconnect the second one
  // mid-game, and play through to the RESULTS screen with that player still
  // flagged as disconnected. The host (first joiner, device 101) never leaves,
  // so it keeps the host role and its Play Again / New Game buttons. The
  // leaver is device 102. Returns the session plus the leaver's page so the
  // caller can drive a restart and assert the leaver was dropped.
  // In AirConsole the roster is keyed by deviceId (peerIndex === deviceId).
  async function reachResultsWithDisconnectedLeaver(context, page) {
    const s = await createSession(context, page);
    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => currentScreen === 'lobby' && playerColor !== null, null, { timeout: 15000 });

    // Second controller (the player who will disconnect mid-game)
    const leaverPage = await context.newPage();
    await setupMockPage(leaverPage, { deviceId: 102, nickname: 'Leaver' });
    await leaverPage.setViewportSize({ width: 390, height: 844 });
    await leaverPage.goto('/controller.html');
    await waitForFont(leaverPage);
    // 15s, matching every other wait in this helper: these are liveness waits, not
    // latency assertions, and this one is the second full controller booting while
    // the other mock AC tests run their own games on neighbouring workers.
    await leaverPage.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 15000 });
    await waitForPlayers(s.screenFrame, 2);

    // High start level on both boards so the game tops out quickly.
    for (const fr of [s.ctrlFrame, leaverPage.mainFrame()]) {
      await fr.evaluate(() => {
        const plus = document.getElementById('level-plus-btn');
        for (let i = 0; i < 14; i++) plus.click();
      });
    }
    await s.ctrlPage.waitForTimeout(300);

    // Host starts the game; leaver disconnects during the countdown.
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'countdown', null, { timeout: 15000 });
    await leaverPage.evaluate(() => window.airconsole.triggerDisconnect());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().disconnected.includes(102), null, { timeout: 15000 });

    // Game plays out with the host and reaches RESULTS.
    await s.screenFrame.waitForSelector('#results-screen:not(.hidden)', { timeout: 60000 });
    await s.ctrlFrame.waitForSelector('#gameover-screen:not(.hidden)', { timeout: 60000 });

    // Precondition for the bug: the disconnected player is still in the room.
    expect(await displayPlayers(s.screenFrame)).toHaveProperty('102');

    return { s, leaverPage };
  }

  test('screen shows lobby with AirConsoleAdapter', async ({ page, context }) => {
    const s = await createSession(context, page);

    await s.screenFrame.waitForFunction(() => {
      return typeof adapter !== 'undefined' && adapter.connected
        && DisplayCore.state().room && currentScreen === 'lobby';
    }, null, { timeout: 15000 });

    expect(await s.screenFrame.evaluate(() => adapter.constructor.name)).toBe('AirConsoleAdapter');
  });

  // The SDK says everything once and does not wait for the engine to load.
  test('nothing AirConsole says while the engine boots is lost', { tag: '@smoke' }, async ({ page, context }) => {
    test.skip(!USE_MOCK, 'Requires mock SDK events');
    let arrive;
    const arrived = new Promise((resolve) => { arrive = resolve; });
    await page.route('**/hexcore.*.wasm', async (route) => {
      await arrived;
      await route.continue();
    });
    await setupMockPage(page);
    // What the web display left in this browser is not AirConsole's.
    await page.addInitScript(() => localStorage.setItem('stacker_muted', '1'));
    await page.goto('/screen.html?nosurface=1');
    expect(await page.evaluate(() => coreDoc.muted)).toBe(false);

    const open = async (deviceId, nickname) => {
      const ctrl = await context.newPage();
      await setupMockPage(ctrl, { deviceId, nickname });
      await ctrl.goto('/controller.html');
      await ctrl.waitForFunction(() => party && party.connected);
      return ctrl;
    };
    const [host, leaver] = await Promise.all([open(101, 'Early'), open(102, 'Leaver')]);
    await host.evaluate(() => airconsole.triggerProfileChange('Renamed'));
    await leaver.evaluate(() => airconsole.triggerDisconnect());
    await page.evaluate(() => airconsole.triggerAdShow());
    // All of it has come in, and the core is not there yet.
    await page.waitForFunction(() => airconsole.getControllerDeviceIds().join() === '101'
      && unheard.some((frame) => frame.data && frame.data.name === 'Renamed'));
    expect(await page.evaluate(() => DisplayCore.state())).toEqual({});

    arrive();
    await waitForPlayers(page.mainFrame(), 1);
    expect(await displayPlayers(page.mainFrame())).toMatchObject({ 101: { name: 'Renamed' } });
    expect(await page.evaluate(() => coreDoc.muted)).toBe(false);
    // The snapshot reached the phone, and the ad still holds the round.
    await host.locator('#start-btn').click();
    await page.waitForFunction(() => DisplayCore.state().roomState === 'countdown');
    expect(await page.evaluate(() => DisplayCore.state().pauseReason)).toBe('auto');
    await page.evaluate(() => airconsole.triggerAdComplete());
    await page.waitForFunction(() => DisplayCore.state().roomState === 'playing');
  });

  test('the display speaks the language of the AirConsole profile', async ({ page }) => {
    test.skip(!USE_MOCK, 'Requires a mock profile');
    await setupMockPage(page);
    await page.addInitScript(() => { window.__AC_LANGUAGE = 'fr-FR'; });
    await page.goto('/screen.html?nosurface=1');
    await expect(page.locator('#start-btn')).toHaveText('En attente de joueurs');
    await expect(page.locator('.card-level__heading').first()).toHaveText('Niveau');
    await expect(page.locator('#play-again-btn')).toHaveText('Rejouer');
  });

  // 101 joins first, so it hosts whenever AirConsole names no one.
  test('the room follows the AirConsole master as players join, upgrade and leave', async ({ page, context }) => {
    test.skip(!USE_MOCK, 'Requires mock SDK events');
    const s = await createSession(context, page);
    const hostIs = (id) => s.screenFrame.waitForFunction(
      (peer) => DisplayCore.state().snapshot.hostPeerIndex === peer, id, { timeout: 5000 });
    const join = async (deviceId, nickname) => {
      const ctrl = await context.newPage();
      await setupMockPage(ctrl, { deviceId, nickname });
      await ctrl.goto('/controller.html');
      return ctrl;
    };
    await hostIs(101);

    await s.screenPage.evaluate(() => { window.__AC_MASTER = 102; });
    const c2 = await join(102, 'Bob');
    await waitForPlayers(s.screenFrame, 2);
    await hostIs(102);

    const c3 = await join(103, 'Cem');
    await waitForPlayers(s.screenFrame, 3);
    await s.screenPage.evaluate(() => airconsole.triggerPremium(103));
    expect(await s.screenFrame.evaluate(() => DisplayCore.state().snapshot.hostPeerIndex)).toBe(103);

    await s.screenPage.evaluate(() => { window.__AC_MASTER = 102; });
    await c3.evaluate(() => airconsole.triggerDisconnect());
    await waitForPlayers(s.screenFrame, 2);
    await hostIs(102);

    await c2.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'countdown');
  });

  // The other tests run without a surface: no board is drawn.
  test('the match is drawn', async ({ page, context }) => {
    test.skip(!USE_MOCK, 'Requires a mock session');
    await watchAtlas(page);
    const downloads = [];
    page.on('request', request => { if (/\/atlas-/.test(request.url())) downloads.push(request.url()); });
    _session = await createMockSession(context, page, '');
    await _session.ctrlFrame.locator('#start-btn').click();
    await page.waitForFunction(() => {
      const { roomState, ready, layout } = DisplayCore.state();
      return roomState === 'playing' && ready && layout.length === 1;
    }, null, { timeout: 60000 });
    expect(await atlasWidths(page)).toEqual([1536]);
    expect(downloads).toEqual([]);
  });

  // Regression: the AirConsole simulator tears down the master controller's
  // iframe when the screen iframe calls history.back() (observed as the new-
  // host late-joiner navigating to about:blank on NEW GAME). The fix is to
  // neutralize pushState/replaceState/back on the screen in AC mode — lock it
  // in so future refactors can't reintroduce a history.pushState call.
  test('screen neutralizes history APIs in AirConsole mode', async ({ page, context }) => {
    const s = await createSession(context, page);
    await s.screenFrame.waitForFunction(
      () => typeof adapter !== 'undefined' && adapter.connected,
      null, { timeout: 15000 }
    );

    const result = await s.screenFrame.evaluate(() => {
      const beforeLen = history.length;
      const beforeState = history.state;
      history.pushState({ screen: 'game' }, '');
      history.replaceState({ screen: 'x' }, '');
      history.back();
      return {
        lenUnchanged: history.length === beforeLen,
        stateUnchanged: history.state === beforeState,
      };
    });

    expect(result.lenUnchanged).toBe(true);
    expect(result.stateUnchanged).toBe(true);
  });

  test('controller connects and reaches lobby', async ({ page, context }) => {
    const s = await createSession(context, page);

    await waitForPlayers(s.screenFrame, 1);

    await s.ctrlFrame.waitForFunction(() => {
      return typeof currentScreen !== 'undefined' && currentScreen === 'lobby'
        && typeof playerColor !== 'undefined' && playerColor !== null;
    }, null, { timeout: 15000 });

    expect(await s.ctrlFrame.evaluate(() => party.constructor.name)).toBe('AirConsoleAdapter');

    // What the display says to one phone alone gets there. Controllers do not
    // ping by themselves here.
    await s.ctrlFrame.evaluate(() => sendToDisplay(MSG.PING, { t: Date.now() }));
    await s.ctrlFrame.waitForFunction(() => lastPongTime > 0, null, { timeout: 5000 });

    // AirConsole owns leaving and the name: no leave buttons, and the name on
    // the lobby card opens AirConsole's profile editor.
    await expect(s.ctrlFrame.locator('#lobby-leave-btn')).toBeHidden();
    await expect(s.ctrlFrame.locator('#color-btn')).toBeVisible();
    expect(await s.ctrlFrame.evaluate(() =>
      getComputedStyle(document.getElementById('pause-leave-btn')).display)).toBe('none');
    await expect(s.ctrlFrame.locator('#identity-trigger')).toHaveAttribute('aria-label', 'Change name');
    // The legal links ride the lobby here (no name screen) and leave through
    // the SDK, not the iframe.
    await expect(s.ctrlFrame.locator('#lobby-legal-links')).toBeVisible();
    for (const key of ['privacy', 'imprint']) {
      const link = s.screenFrame.locator('#lobby-footer a[data-i18n="' + key + '"]');
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', 'https://paperballoon.games/' + key);
    }
    // Relative, as the ZIP carries the file. It holds the music credit CC BY asks for.
    const licenses = s.screenFrame.locator('#lobby-footer a[data-i18n="licenses_title"]');
    await expect(licenses).toHaveAttribute('href', 'licenses.html');
    expect(await licenses.evaluate(async a => (await fetch(a.href)).text())).toContain('FoxSynergy');

    await expect(s.screenFrame.locator('#lobby-version-label')).toHaveText(/\S/);

    // The SDK calls are only observable on the mock; live they'd open the
    // real profile editor and a browser tab.
    if (USE_MOCK) {
      await s.ctrlFrame.locator('#identity-trigger').click();
      expect(await s.ctrlFrame.evaluate(() => window.__AC_EDIT_PROFILE)).toBe(1);

      const pageCount = context.pages().length;
      await s.screenFrame.locator('#lobby-footer a[data-i18n="imprint"]').click();
      expect(await s.screenFrame.evaluate(() => window.__AC_EXTERNAL_URL)).toBe('https://paperballoon.games/imprint');
      await s.ctrlFrame.locator('#lobby-legal-links a[data-i18n="privacy"]').click();
      expect(await s.ctrlFrame.evaluate(() => window.__AC_EXTERNAL_URL)).toBe('https://paperballoon.games/privacy');
      expect(context.pages()).toHaveLength(pageCount);
    }
  });

  test('two controllers join and host can start game', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Multi-controller test only in mock mode — AirConsole free tier limits to 2 players');
      return;
    }
    const s = await createSession(context, page);

    const c2 = await context.newPage();
    await setupMockPage(c2, { nickname: 'Bob', deviceId: 102 });
    await c2.setViewportSize({ width: 390, height: 844 });
    await c2.goto('/controller.html');
    await c2.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });

    await waitForPlayers(s.screenFrame, 2);

    // A delayed tap from a controller that no longer owns Start is harmless.
    expect(await s.screenFrame.evaluate(() => {
      DisplayCore.relay(JSON.stringify({ type: 'message', from: 102, data: { type: MSG.START_GAME } }));
      return DisplayCore.state().roomState;
    })).toBe('lobby');

    // Wait for the host controller to reflect the 2nd join before clicking —
    // otherwise the click can land mid-re-render. The button is gated on both
    // visibility and the updated player count having propagated.
    await s.ctrlFrame.waitForFunction(() => {
      const btn = document.getElementById('start-btn');
      return btn && !btn.classList.contains('hidden') && playerCount >= 2;
    }, null, { timeout: 10000 });

    await s.ctrlFrame.locator('#start-btn').click();

    await s.screenFrame.waitForSelector('#game-screen:not(.hidden)', { timeout: 10000 });
    await s.screenFrame.waitForFunction(() => {
      return document.getElementById('countdown-overlay').classList.contains('hidden');
    }, null, { timeout: 10000 });
    expect(await s.screenFrame.evaluate(() => {
      DisplayCore.relay(JSON.stringify({ type: 'message', from: 102, data: { type: MSG.RETURN_TO_LOBBY } }));
      return DisplayCore.state().roomState;
    })).toBe('playing');
    await c2.close();
  });

  test('single player: lobby → game → results', async ({ page, context }) => {
    const s = await createSession(context, page);

    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => {
      return currentScreen === 'lobby' && playerColor !== null;
    }, null, { timeout: 15000 });

    // High level for fast game
    await s.ctrlFrame.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await s.ctrlPage.waitForTimeout(300);

    await s.ctrlFrame.locator('#start-btn').click();

    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing', null, { timeout: 15000 });
    await s.ctrlFrame.waitForSelector('#game-screen:not(.hidden):not(.countdown)', { timeout: 15000 });

    // Live mode: game physics run on rAF in the screen window; if it gets
    // occluded by the controller window, Firefox throttles rAF and game time
    // crawls (frame delta is capped at MAX_FRAME_DELTA_MS), so give the game
    // twice the headroom to finish.
    const resultsTimeout = USE_MOCK ? 60000 : 120000;
    await s.screenFrame.waitForSelector('#results-screen:not(.hidden)', { timeout: resultsTimeout });
    await s.ctrlFrame.waitForSelector('#gameover-screen:not(.hidden)', { timeout: resultsTimeout });
    expect(await s.screenFrame.evaluate(() => DisplayCore.state().roomState)).toBe('results');
  });

  test('play again works after results', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Play again test only in mock mode — live AirConsole sessions may timeout');
      return;
    }
    const s = await createSession(context, page);

    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => currentScreen === 'lobby' && playerColor !== null, null, { timeout: 15000 });

    await s.ctrlFrame.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await s.ctrlPage.waitForTimeout(300);

    // First game
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing', null, { timeout: 15000 });
    await s.ctrlFrame.waitForSelector('#game-screen:not(.hidden):not(.countdown)', { timeout: 15000 });
    await s.screenFrame.waitForSelector('#results-screen:not(.hidden)', { timeout: 60000 });
    await s.ctrlFrame.waitForSelector('#gameover-screen:not(.hidden)', { timeout: 60000 });

    await s.ctrlFrame.locator('#play-again-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing', null, { timeout: 15000 });
    await s.ctrlFrame.waitForSelector('#game-screen:not(.hidden):not(.countdown)', { timeout: 15000 });

    expect(await s.screenFrame.evaluate(() => DisplayCore.state().roomState)).toBe('playing');
  });

  test('Play Again drops a player who disconnected mid-game', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Disconnect restart test only in mock mode');
      return;
    }
    const { s, leaverPage } = await reachResultsWithDisconnectedLeaver(context, page);

    try {
      // Host clicks Play Again — the disconnected player must NOT carry over.
      await s.ctrlFrame.locator('#play-again-btn').click();
      await s.screenFrame.waitForFunction(
        () => DisplayCore.state().roomState === 'countdown' || DisplayCore.state().roomState === 'playing', null, { timeout: 15000 });

      expect(Object.keys(await displayPlayers(s.screenFrame))).toEqual(['101']);
    } finally {
      await leaverPage.close();
    }
  });

  test('New Game drops a player who disconnected mid-game', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Disconnect restart test only in mock mode');
      return;
    }
    const { s, leaverPage } = await reachResultsWithDisconnectedLeaver(context, page);

    try {
      // Host clicks New Game — the disconnected player must NOT land in the lobby.
      await s.ctrlFrame.locator('#new-game-btn').click();
      await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'lobby', null, { timeout: 15000 });

      expect(Object.keys(await displayPlayers(s.screenFrame))).toEqual(['101']);
    } finally {
      await leaverPage.close();
    }
  });

  test('controller disconnect detected by display', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Disconnect test only in mock mode — live AirConsole handles disconnect differently');
      return;
    }
    const s = await createSession(context, page);

    await waitForPlayers(s.screenFrame, 1);

    await s.ctrlPage.evaluate(() => window.airconsole.triggerDisconnect());

    await s.screenFrame.waitForFunction(() => {
      return document.querySelectorAll('#player-list .player-card:not(.empty)').length === 0;
    }, null, { timeout: 10000 });
  });

  test('a round started under overlapping ad and platform pauses waits for both', async ({ page, context }) => {
    test.skip(!USE_MOCK, 'Requires mock SDK events');
    const s = await createSession(context, page);
    await s.screenPage.evaluate(() => {
      window.__beats = [];
      // A cue comes out just ahead of the digit it belongs to, in the same task.
      window.playCountdownBeep = () => queueMicrotask(() => window.__beats.push(countdownNumber.textContent));
      airconsole.triggerAdShow();
      airconsole.triggerPause();
    });
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'countdown');
    await s.screenPage.evaluate(() => airconsole.triggerAdComplete());
    await expectCountdownHeld(s.screenFrame);
    expect(await s.screenFrame.evaluate(() => [DisplayCore.state().paused, coreDoc.countdown, window.__beats]))
      .toEqual([true, 3, []]);
    await s.screenPage.evaluate(() => airconsole.triggerResume());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing' && !DisplayCore.state().paused);
    expect(await s.screenFrame.evaluate(() => window.__beats)).toEqual(['3', '2', '1', 'GO']);
    await expect(s.ctrlFrame.locator('#game-screen')).not.toHaveClass(/countdown/);
  });

  test('pause/resume via AirConsole SDK events', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Pause/resume test only in mock mode');
      return;
    }
    const s = await createSession(context, page);

    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => currentScreen === 'lobby' && playerColor !== null, null, { timeout: 15000 });

    // Max level for fast game
    await s.ctrlFrame.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await s.ctrlPage.waitForTimeout(300);

    // Start game — enters COUNTDOWN before PLAYING
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'countdown', null, { timeout: 10000 });

    // Pause/resume during COUNTDOWN
    await s.screenPage.evaluate(() => window.airconsole.triggerPause());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === true, null, { timeout: 5000 });
    await expectCountdownHeld(s.screenFrame);
    await s.screenPage.evaluate(() => window.airconsole.triggerResume());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === false, null, { timeout: 5000 });

    // Countdown resumes and game starts
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing', null, { timeout: 15000 });

    // Pause/resume during PLAYING
    await s.screenPage.evaluate(() => window.airconsole.triggerPause());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === true, null, { timeout: 5000 });
    await s.screenPage.evaluate(() => window.airconsole.triggerResume());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === false, null, { timeout: 5000 });

    expect(await s.screenFrame.evaluate(() => DisplayCore.state().roomState)).toBe('playing');
  });

  // Regression: an AirConsole platform pause rides the display-internal AUTO
  // reason, so without RoomCore's first-freeze-wins rule it would take over a
  // host's manual pause and then lift it on resume — backgrounding the game and
  // coming back would silently restart a match the host stopped, with no one
  // having pressed Continue. Same rule for an ad break. The all-disconnected
  // auto-pause is the same shape and is pinned in the golden op log instead.
  test('a host pause survives an AirConsole platform pause and an ad', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Pause test only in mock mode');
      return;
    }
    const s = await createSession(context, page);

    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => currentScreen === 'lobby' && playerColor !== null, null, { timeout: 15000 });

    // Start level 1: the round has to outlive the whole sequence below.
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing', null, { timeout: 20000 });

    await s.screenFrame.evaluate(() => DisplayCore.event(HEX_EV.PAUSE));
    await s.screenFrame.waitForFunction(() => DisplayCore.state().pauseReason === 'manual', null, { timeout: 5000 });

    for (const [freeze, thaw] of [['triggerPause', 'triggerResume'], ['triggerAdShow', 'triggerAdComplete']]) {
      await s.screenPage.evaluate((m) => window.airconsole[m](), freeze);
      await s.screenFrame.evaluate(() => DisplayCore.event(HEX_EV.PAUSE));
      await s.screenPage.evaluate((m) => window.airconsole[m](), thaw);
      // Still the host's freeze, still frozen, and the controller still sees a
      // pause it can act on.
      expect(await s.screenFrame.evaluate(() => DisplayCore.state().pauseReason)).toBe('manual');
      expect(await s.screenFrame.evaluate(() => DisplayCore.state().paused)).toBe(true);
    }
    await s.ctrlFrame.waitForFunction(
      () => !document.getElementById('pause-overlay').classList.contains('hidden'),
      null, { timeout: 5000 });

    // Continue still works: the pause was never handed to a reason that would
    // refuse it.
    await s.screenFrame.evaluate(() => DisplayCore.event(HEX_EV.PAUSE));
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === false, null, { timeout: 5000 });
    expect(await s.screenFrame.evaluate(() => DisplayCore.state().roomState)).toBe('playing');
  });

  test('ad pause/resume during gameplay', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Ad test only in mock mode');
      return;
    }
    const s = await createSession(context, page);

    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => currentScreen === 'lobby' && playerColor !== null, null, { timeout: 15000 });

    await s.ctrlFrame.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await s.ctrlPage.waitForTimeout(300);

    // Start game — enters COUNTDOWN before PLAYING
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'countdown', null, { timeout: 10000 });

    // Ad during COUNTDOWN
    await s.screenPage.evaluate(() => window.airconsole.triggerAdShow());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === true, null, { timeout: 5000 });
    await expectCountdownHeld(s.screenFrame);
    await s.screenPage.evaluate(() => window.airconsole.triggerAdComplete());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === false, null, { timeout: 5000 });

    // Countdown resumes and game starts
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing', null, { timeout: 15000 });

    // Ad during PLAYING
    await s.screenPage.evaluate(() => window.airconsole.triggerAdShow());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === true, null, { timeout: 5000 });
    await s.screenPage.evaluate(() => window.airconsole.triggerAdComplete());
    await s.screenFrame.waitForFunction(() => DisplayCore.state().paused === false, null, { timeout: 5000 });

    expect(await s.screenFrame.evaluate(() => DisplayCore.state().roomState)).toBe('playing');
  });

  // Regression: a host who changed their AirConsole nickname after joining (the
  // auto HX- name or an earlier nickname is already on other screens) must
  // propagate the new name to the other controllers' "Waiting for <host>"
  // banner. Before the fix, onHello updated the host record but never
  // re-broadcast, so the banner stayed stale.
  test('host nickname change propagates to other controllers\' waiting banner', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Multi-controller rename test only in mock mode');
      return;
    }
    const s = await createSession(context, page); // host = device 101, nickname 'TestPlayer'
    await waitForPlayers(s.screenFrame, 1);

    // Second controller (non-host) — its lobby shows "Waiting for <host>".
    const c2 = await context.newPage();
    await setupMockPage(c2, { nickname: 'Bob', deviceId: 102 });
    await c2.setViewportSize({ width: 390, height: 844 });
    await c2.goto('/controller.html');
    await c2.waitForSelector('#lobby-screen:not(.hidden)', { timeout: 10000 });
    await waitForPlayers(s.screenFrame, 2);

    const c2Frame = c2.mainFrame();
    // Banner starts on the host's initial nickname.
    await c2Frame.waitForFunction(
      () => document.getElementById('waiting-action-text').textContent.indexOf('TestPlayer') !== -1,
      null, { timeout: 15000 });

    // Host edits their AirConsole nickname mid-lobby.
    await s.ctrlPage.evaluate(() => window.airconsole.triggerProfileChange('Captain'));

    // Display roster reflects the new host name (peerIndex === deviceId in AC)...
    await s.screenFrame.waitForFunction(
      () => DisplayCore.state().snapshot.players[101].name === 'Captain', null, { timeout: 15000 });
    // ...and the non-host's waiting banner updates to match (the bug).
    await c2Frame.waitForFunction(
      () => document.getElementById('waiting-action-text').textContent.indexOf('Captain') !== -1,
      null, { timeout: 15000 });

    await c2.close();
  });

  // A nickname change DURING a running game must relabel the player without
  // disrupting play. SET_NAME is answered with no WELCOME, so the controller's
  // live touch handler is never torn down and rebuilt (initTouchInput) the way
  // a re-sent HELLO's restore reply would force.
  test('nickname change mid-game relabels without disrupting play', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Mid-game rename test only in mock mode');
      return;
    }
    const s = await createSession(context, page); // host = device 101
    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => currentScreen === 'lobby' && playerColor !== null, null, { timeout: 15000 });

    // Default (slow) level so the game stays in play while we rename.
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState === 'playing', null, { timeout: 15000 });
    await s.ctrlFrame.waitForSelector('#game-screen:not(.hidden):not(.countdown)', { timeout: 15000 });

    // Snapshot the live touch handler — a restore WELCOME would replace it.
    await s.ctrlFrame.waitForFunction(() => typeof touchInput !== 'undefined' && touchInput !== null, null, { timeout: 15000 });
    await s.ctrlFrame.evaluate(() => { window.__tiBefore = touchInput; });

    await s.ctrlPage.evaluate(() => window.airconsole.triggerProfileChange('MidGame'));

    // Name propagates to the display roster...
    await s.screenFrame.waitForFunction(
      () => DisplayCore.state().snapshot.players[101].name === 'MidGame', null, { timeout: 15000 });

    // ...the game keeps running and the touch handler was never rebuilt.
    expect(await s.screenFrame.evaluate(() => DisplayCore.state().roomState)).toBe('playing');
    expect(await s.ctrlFrame.evaluate(() => currentScreen)).toBe('game');
    expect(await s.ctrlFrame.evaluate(() => touchInput === window.__tiBefore)).toBe(true);
  });

  test('highscores: a scoring player is stored to both boards, one SDK call at a time', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Highscore tests only in mock mode');
      return;
    }
    const s = await createSession(context, page);
    await waitForPlayers(s.screenFrame, 1);

    // A scorer, a player who cleared nothing, and a late joiner who sat out.
    await s.screenFrame.evaluate(() => storeHighScores([
      { id: 101, lines: 12 },
      { id: 102, lines: 0 },
      { id: 103, lines: null, joining: true },
    ]));
    const idle = () => _hsOp === null && _hsQueue.length === 0 && _hsBoards.all !== undefined;
    await s.screenFrame.waitForFunction(idle, null, { timeout: 5000 });

    const stored = await s.screenFrame.evaluate(() => window.__AC_STORED);
    expect(stored.map((e) => [e.uid, e.score, e.score_string])).toEqual([
      ['uid_101', 12, '12 lines'],
      ['uid_101', 12, '12 lines'],
    ]);
    expect(await s.screenFrame.evaluate(() => _hsPlayers)).toEqual({ uid_101: 101, uid_102: 102 });
    // The month first: its answer decides whether the all-time store runs.
    expect(stored[0].level_version).toMatch(/^v1-\d{4}-\d{2}$/);
    expect(stored[1].level_version).toBe('v1-all');
    expect(await s.screenFrame.evaluate(() => window.__AC_HS_OVERLAP)).toBeUndefined();
    // AirConsole answered the stores with a new best, so the entry carries it.
    expect(await s.screenFrame.evaluate(() => _hsBoards.all)).toEqual([
      { rank: 1, name: 'TestPlayer', lines: 12, playerId: 101, best: true },
    ]);
    // Not on the results screen, so nothing shows.
    await expect(s.screenFrame.locator('#global-board')).toBeHidden();
    // Both boards now hold the same single entry (a game's first month): the
    // month would only repeat all-time, so only all-time is kept, in the lobby too.
    expect(await s.screenFrame.evaluate(() => _hsBoards.month)).toBeUndefined();
    await expect(s.screenFrame.locator('#lobby-records .lobby-record')).toHaveCount(1);
    await expect(s.screenFrame.locator('#lobby-records')).toContainText('TestPlayer');
    // On the results, that one list is just "Highscores": no board labels.
    await s.screenFrame.evaluate(() => showGlobalBoards(_hsBoards));
    await expect(s.screenFrame.locator('#global-board-tabs')).toHaveClass(/hidden/);

    // A lower score next round isn't a monthly best, so the all-time store is
    // skipped: one more store, the month's, and no new-best flag.
    await s.screenFrame.evaluate(() => storeHighScores([{ id: 101, lines: 5 }]));
    await s.screenFrame.waitForFunction(idle, null, { timeout: 5000 });
    const after = await s.screenFrame.evaluate(() => window.__AC_STORED.slice(2));
    expect(after.map((e) => [e.level_version, e.score])).toEqual([[expect.stringMatching(/^v1-\d{4}-\d{2}$/), 5]]);
    expect(await s.screenFrame.evaluate(() => _hsBoards.all[0].best)).toBe(false);
  });

  test('highscores: the global top 10 rotates beside the results until Play Again', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Highscore tests only in mock mode');
      return;
    }
    const s = await createSession(context, page);
    await waitForPlayers(s.screenFrame, 1);
    await s.ctrlFrame.waitForFunction(() => currentScreen === 'lobby' && playerColor !== null, null, { timeout: 15000 });

    // All-time: 12 strangers, the player never scored. This month: the
    // player's prior best is #2.
    await s.screenFrame.evaluate(() => {
      const d = new Date();
      const m = d.getUTCMonth() + 1;
      const month = 'v1-' + d.getUTCFullYear() + '-' + (m < 10 ? '0' : '') + m;
      const strangers = (n) => Array.from({ length: n }, (_, i) => ({ uid: 'uid_s' + i, nickname: 'Stranger ' + i, score: 200 - i * 10 }));
      window.__AC_HIGHSCORES = {
        'HexStacker Party|v1-all': strangers(12),
        ['HexStacker Party|' + month]: strangers(3).concat({ uid: 'uid_101', nickname: 'TestPlayer', score: 195 }),
      };
    });

    // High start level: the board tops out fast with no lines cleared, so
    // the round stores nothing and the seeded boards are what shows.
    await s.ctrlFrame.evaluate(() => {
      const plus = document.getElementById('level-plus-btn');
      for (let i = 0; i < 14; i++) plus.click();
    });
    await s.ctrlPage.waitForTimeout(300);
    // Where the phone's ranking sits once the results are in, before the
    // player's scores land (the observer runs right after the results render).
    await s.ctrlFrame.evaluate(() => {
      new MutationObserver(() => { window.__rankingTop = resultsList.getBoundingClientRect().top; })
        .observe(resultsList, { childList: true });
    });
    // And whether the display's results open with the boards laid out, which
    // answer only later, so nothing moves when they land.
    await s.screenFrame.evaluate(() => {
      new MutationObserver((_, observer) => {
        if (resultsScreen.classList.contains('hidden')) return;
        window.__openedWithBoard = resultsScreen.classList.contains('has-global');
        observer.disconnect();
      }).observe(resultsScreen, { attributeFilter: ['class'] });
    });
    await s.ctrlFrame.locator('#start-btn').click();
    await s.screenFrame.waitForSelector('#results-screen:not(.hidden)', { timeout: 60000 });
    expect(await s.screenFrame.evaluate(() => window.__openedWithBoard)).toBe(true);
    await expect(s.screenFrame.locator('#results-screen')).toHaveClass(/has-global/);
    // One ad break, however much the document moves while the results are up.
    expect(await s.screenFrame.evaluate(() => window.__AC_ADS)).toBe(1);
    await s.screenFrame.evaluate(() => DisplayCore.event(HEX_EV.MUTE, 1));
    await s.screenFrame.waitForFunction(() => coreDoc.muted, null, { timeout: 5000 });
    expect(await s.screenFrame.evaluate(() => window.__AC_ADS)).toBe(1);

    const board = s.screenFrame.locator('#global-board');
    const rows = s.screenFrame.locator('#global-board-list .result-row');
    await expect(board).toBeVisible({ timeout: 5000 });
    await expect(s.screenFrame.locator('.global-board-tab.active')).toHaveAttribute('data-board', 'all');
    // Shown even though nobody from this round is on it.
    await expect(rows).toHaveCount(10);
    await expect(rows.first()).toContainText('Stranger 0');
    expect(await rows.evaluateAll((els) => els.filter((el) => el.style.getPropertyValue('--player-color')).length)).toBe(0);

    // Both boards have scores, so the panel rotates to the month, where the
    // player's row takes their colour. The shown label carries the switch
    // timer; a prior best stored no score this round, so nothing is new.
    await expect(s.screenFrame.locator('.global-board-tab.active')).toHaveAttribute('data-board', 'month', { timeout: 10000 });
    await expect(s.screenFrame.locator('.global-board-tab.active')).toHaveClass(/timed/);
    await expect(s.screenFrame.locator('#global-board-tabs')).not.toHaveClass(/hidden/);
    // Four scores, then ranks 5 to 10 as empty slots.
    await expect(rows).toHaveCount(10);
    await expect(s.screenFrame.locator('#global-board-list .global-board-empty')).toHaveCount(6);
    await expect(rows.nth(4)).toContainText('5');
    await expect(rows.nth(1)).toContainText('TestPlayer');
    await expect(s.screenFrame.locator('.global-board-best')).toHaveCount(0);
    expect(await rows.nth(1).evaluate((el) => el.style.getPropertyValue('--player-color'))).not.toBe('');
    expect(await rows.nth(0).evaluate((el) => el.style.getPropertyValue('--player-color'))).toBe('');

    // The player's own entries reach their phone: only this month's, since
    // they have no all-time score.
    const mine = s.ctrlFrame.locator('#my-highscores');
    await expect(mine).toBeVisible({ timeout: 5000 });
    await expect(mine.locator('.my-highscore')).toHaveCount(1);
    await expect(mine.locator('.my-highscore')).toContainText('195');
    await expect(mine.locator('.my-highscore__rank')).toHaveText('#2');
    // Their space was held from the start, so the ranking hasn't moved.
    const shift = await s.ctrlFrame.evaluate(() => {
      myHighscores.getAnimations().forEach((a) => a.finish());
      return resultsList.getBoundingClientRect().top - window.__rankingTop;
    });
    expect(shift).toBe(0);

    await s.ctrlFrame.locator('#play-again-btn').click();
    await s.screenFrame.waitForFunction(() => DisplayCore.state().roomState !== 'results', null, { timeout: 15000 });
    await expect(board).toBeHidden();
    expect(await s.screenFrame.evaluate(() => globalBoardTimer)).toBeNull();
    // The layout stays as it was while the results fade out, so nothing jumps.
    await expect(s.screenFrame.locator('#results-screen')).toHaveClass(/has-global/);
  });

  test('highscores: the lobby shows each board\'s #1 once AirConsole is ready', async ({ page, context }) => {
    if (!USE_MOCK) {
      test.skip(true, 'Highscore tests only in mock mode');
      return;
    }
    // Seeded before load: the boards are requested as soon as AirConsole is ready.
    await page.addInitScript(() => {
      const d = new Date();
      const m = d.getUTCMonth() + 1;
      const month = 'v1-' + d.getUTCFullYear() + '-' + (m < 10 ? '0' : '') + m;
      window.__AC_HIGHSCORES = {
        'HexStacker Party|v1-all': [
          { uid: 'uid_s0', nickname: 'Nova', score: 149 },
          { uid: 'uid_s1', nickname: 'Pixel', score: 138 },
        ],
        ['HexStacker Party|' + month]: [{ uid: 'uid_s2', nickname: 'Echo', score: 79 }],
      };
    });
    const s = await createSession(context, page);

    const records = s.screenFrame.locator('#lobby-records');
    await expect(records).toBeVisible({ timeout: 5000 });
    await expect(records.locator('.lobby-record')).toHaveCount(2);
    await expect(records.locator('.lobby-record').first()).toHaveText(/All-time #1\s*Nova\s*149 lines/);
    await expect(records.locator('.lobby-record').nth(1)).toHaveText(/Monthly #1\s*Echo\s*79 lines/);
  });
});

test.describe('the preferred color of a joining player', () => {
  test.skip(!USE_MOCK, 'the load time is the mock\'s');

  // Every color the lobby shows the player in, in order.
  async function colorsShown(page, context, loadMs) {
    await setupMockPage(page);
    await page.goto('/screen.html?nosurface=1');
    await page.waitForSelector('#lobby-screen:not(.hidden)');
    await page.evaluate(() => {
      window.__colors = [];
      const render = renderRoster;
      renderRoster = (list) => {
        if (list.length && list[0].color !== window.__colors.at(-1)) window.__colors.push(list[0].color);
        render(list);
      };
    });
    const phone = await context.newPage();
    await setupMockPage(phone, { nickname: 'Blue', deviceId: 101 });
    await phone.addInitScript((ms) => {
      window.__AC_PERSISTED = { stacker_color_index: '5' };
      window.__AC_LOAD_MS = ms;
    }, loadMs);
    await phone.goto('/controller.html');
    await phone.waitForFunction(() => playerColorIndex === 5);
    await page.waitForFunction(() => window.__colors.at(-1) === 5);
    return page.evaluate(() => window.__colors);
  }

  test('is there from the start', async ({ page, context }) => {
    expect(await colorsShown(page, context, 300)).toEqual([5]);
  });

  test('follows when AirConsole is slow to load it', async ({ page, context }) => {
    expect(await colorsShown(page, context, 1500)).toEqual([0, 5]);
  });
});

test('a late lobby response cannot become a result board', async ({page}) => {
  test.skip(!USE_MOCK, 'Uses controlled SDK replies');
  await setupMockPage(page);
  await page.goto('/screen.html?nosurface=1');
  await page.waitForFunction(() => adapter.connected && !_hsOp);
  const boards = await page.evaluate(() => {
    const calls = [];
    airconsole.requestHighScores = (_, version) => calls.push(version);
    requestBoards(hsVersions());
    storeHighScores([{id:101, lines:0}]);
    const initial = calls.length;
    for (const score of [10,30,25]) {
      airconsole.onHighScores([{score,uids:['user'],nicknames:['Alice'],ranks:{world:1}}]);
    }
    return [initial,_hsBoards.all[0].lines,_hsBoards.month[0].lines];
  });
  expect(boards).toEqual([1,30,25]);
});
