// @ts-check
const { test, expect } = require('@playwright/test');
const { atlasWidths, displayState, fakeRelay, from, openScenario, relayFrames, watchAtlas } = require('./helpers');

// No case here looks at a board.
const scenario = (page, query) => openScenario(page, 'nosurface=1&scenario=' + query);

test('each web app loads its font faces from the app stylesheet', async ({ page }) => {
  for (const path of ['/?test=1&nosurface=1', '/GALLERY?scenario=lobby-host']) {
    await page.goto(path);
    await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(1);
    // Load both Outfit subsets, including the one outside the preload list.
    const count = await page.evaluate(async () =>
      (await document.fonts.load('700 16px Outfit', 'AĀ')).length);
    expect(count).toBe(2);
  }
});

test('ordinary pages skip the harness and gallery pages use the same app bundle', async ({ page }) => {
  await page.route(/https:\/\/ws\.hexstacker\.com\//, route => route.fulfill({ json: {} }));
  await page.routeWebSocket(/wss:\/\/ws\.hexstacker\.com/, () => {});

  const requested = new Set();
  page.on('request', request => requested.add(new URL(request.url()).pathname));

  for (const [path, scenario] of [
    ['/', 'lobby'],
    ['/GALLERY', 'lobby-host'],
  ]) {
    requested.clear();
    await page.goto(path);
    const entry = page.locator('script[data-test-harness]');
    const bundle = await entry.getAttribute('src');
    const harness = await entry.getAttribute('data-test-harness');
    expect(harness).toMatch(/-harness\.[0-9a-f]{10}\.js$/);
    expect(requested.has(bundle)).toBe(true);
    expect(requested.has(harness)).toBe(false);

    requested.clear();
    await page.goto(`${path}?scenario=${scenario}`);
    await expect(page.locator('#lobby-screen:not(.hidden)')).toBeVisible();
    expect(requested.has(bundle)).toBe(true);
    expect(requested.has(harness)).toBe(true);
  }
});

test('a muted display waits for unmute to load music, even after GO', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('stacker_muted', '1'));
  await scenario(page, 'lobby&players=1');
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.trackRequests = 0;
    window.fetch = (...args) => {
      if (String(args[0]).endsWith('.mp3')) window.trackRequests++;
      return fetch(...args);
    };
  });
  await page.locator('#start-btn').click();
  await page.waitForFunction(() => window.music.playing);
  await expect(page.locator('#countdown-number')).toHaveText('GO');
  expect(await page.evaluate(() => window.trackRequests)).toBe(0);

  // Toggling again during the download must share the same request.
  const muteBtn = page.locator('#mute-btn');
  for (const on of ['true', 'false', 'true']) {
    await muteBtn.evaluate((button) => button.click());
    await expect(muteBtn).toHaveAttribute('aria-checked', on);
  }
  await page.waitForFunction(() => !!window.music.source);
  expect(await page.evaluate(() => window.trackRequests)).toBe(1);
});

test('the welcome and lobby buttons distinguish creating and starting a game', async ({page}) => {
  await scenario(page, 'welcome&lang=en');
  await expect(page.locator('#new-game-btn')).toHaveText('New game');
  await expect(page.locator('#welcome-screen svg.menu-piece')).toHaveCount(4);
  await scenario(page, 'lobby&players=4&lang=en');
  await expect(page.locator('#start-btn')).toHaveText('Start game');
  await page.goto('/ABCD?scenario=lobby-host&players=4&lang=en');
  await expect(page.locator('#start-btn')).toHaveText('Start game (4 players)');
  await page.locator('#color-btn').click();
  await expect(page.locator('#color-picker .rose-cell > svg')).toHaveCount(7);
  await expect(page.locator('#color-picker .taken')).toHaveCount(1);
});

test('Scatter frames the welcome controls on wide and portrait displays', async ({page}) => {
  await scenario(page, 'welcome&lang=fr');
  await page.evaluate(async () => {
    document.documentElement.classList.add('device-choice-dismissed');
    await document.fonts.ready;
    for (const a of document.getAnimations()) {
      if (a.effect.getTiming().iterations === 1) a.finish();
    }
  });
  for (const [width, height] of [[1440,810], [1024,768], [768,1024], [390,844]]) {
    await page.setViewportSize({width, height});
    const layout = await page.evaluate(() => {
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const button = bounds('#new-game-btn');
      const content = ['#welcome-screen h1', '.welcome-hint', '#new-game-btn',
        '#watch-trailer-btn', '#welcome-footer'].map(bounds);
      // SVG view boxes include padding. Check the actual tile outlines.
      const tiles = Array.from(document.querySelectorAll('.welcome-scatter g > path:first-child'),
        path => path.getBoundingClientRect()).filter(r => r.width > 0);
      return {
        buttonY: (button.y + button.height/2) / innerHeight,
        visible: tiles.length,
        overlap: tiles.some(a => content.some(b =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)),
      };
    });
    expect(layout.visible).toBeGreaterThan(0);
    expect(layout.overlap).toBe(false);
    expect(layout.buttonY).toBeGreaterThan(.46);
    expect(layout.buttonY).toBeLessThan(.61);
  }
});

test('a pre-created room waits for the LAN address before painting and copying its QR link', async ({page}) => {
  const base = 'http://192.168.100.123:4100';
  const link = base + '/WXYZ#eu%2F1';
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/api/baseurl', async route => {
    await pending;
    await route.fulfill({ json: {baseUrl: base + '/'} });
  });
  await fakeRelay(page, {room: 'WXYZ', instance: 'eu/1'});
  await page.goto('/?test=1&bg=1&nosurface=1&lang=de');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {
      writeText: async value => { window.copiedLink = value; }
    }});
  });
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#lobby-screen')).toBeVisible();
  const url = page.locator('#join-url');
  await expect(page.locator('#qr-container')).toBeHidden();
  await expect(url).toBeEmpty();
  await expect(page.locator('#qr-code')).not.toHaveAttribute('data-qr-sig', /.+/);
  release();
  await expect(page.locator('#qr-container')).toBeVisible();
  await expect(url).toHaveText('192.168.100.123:4100/WXYZ');
  await expect(url).toHaveAttribute('data-join-url', link);
  const sameQR = await page.evaluate(expected => {
    const qr = document.querySelector('#qr-code');
    const copy = document.createElement('canvas');
    window.renderQR(copy, window.buildQRMatrix(expected), qr.getBoundingClientRect().width);
    return qr.toDataURL() === copy.toDataURL();
  }, link);
  expect(sameQR).toBe(true);
  await url.click();
  expect(await page.evaluate(() => window.copiedLink)).toBe(link);
  await page.goto('/WXYZ?scenario=lobby-host&lang=de');
  await expect(page.locator('#lobby-join-url')).toHaveText(base + '/WXYZ');
});

for (const reveal of ['Continue', 'resize']) {
  test(`the phone chooser defers Wasm and the room until ${reveal}`, { tag: '@smoke' }, async ({page}) => {
    const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
    await watchAtlas(page);
    const engine = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (/\.wasm$|\/atlas-/.test(path)) engine.push(path);
    });
    await page.setViewportSize({width: 390, height: 844});
    await page.goto('/', {waitUntil: 'networkidle'});
    const chooser = page.locator('#device-choice');
    await expect(chooser).toBeVisible();
    expect(engine).toEqual([]);
    expect(await atlasWidths(page)).toEqual([]);
    expect(relay.socket).toBeUndefined();

    if (reveal === 'Continue') await page.locator('#device-choice-continue').click();
    else await page.setViewportSize({width: 1280, height: 720});
    await expect(chooser).toBeHidden();
    await expect.poll(() => !!relay.socket).toBe(true);
    const socket = relay.socket;
    expect(engine).toEqual([expect.stringMatching(/\.wasm$/)]);
    if (reveal === 'Continue') {
      await page.goBack();
      await expect(chooser).toBeVisible();
      await page.goForward();
      await expect(chooser).toBeHidden();
    }
    await page.locator('#new-game-btn').click();
    await expect(page.locator('#join-url')).toContainText('WXYZ');
    await expect.poll(() => atlasWidths(page)).toEqual([1024]);
    expect(engine).toEqual([expect.stringMatching(/\.wasm$/)]);
    expect(relay.socket).toBe(socket);
  });
}

test('a keyboard shortcut past the chooser still starts the display', async ({page}) => {
  await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  await expect(page.locator('#device-choice')).toBeVisible();
  // The chooser covers the welcome screen but does not trap keyboard focus.
  await page.locator('#new-game-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#join-url')).toContainText('WXYZ');
});

test('the lobby paints one sheet at the current resolution after leaving welcome', { tag: '@smoke' }, async ({page}) => {
  const requests = [];
  page.on('request', request => { if (/\/atlas-/.test(request.url())) requests.push(request.url()); });
  await watchAtlas(page);
  await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&bg=1');
  await page.waitForFunction(() => window.__TEST__.state().preCreated);
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.evaluate(async () => { for (let n = 0; n < 5; n++) await new Promise(requestAnimationFrame); });
  expect(await atlasWidths(page)).toEqual([]);
  await page.locator('#new-game-btn').click();
  await page.waitForFunction(() => window.__TEST__.state().ready);
  expect(await atlasWidths(page)).toEqual([2048]);
  expect(requests).toEqual([]);
});

test('board labels still load when canvas only reports text width', { tag: '@smoke' }, async ({page}) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const measure = CanvasRenderingContext2D.prototype.measureText;
    // @ts-expect-error Emulate a browser with partial TextMetrics support.
    CanvasRenderingContext2D.prototype.measureText = function(text) {
      return { width: measure.call(this, text).width };
    };
  });
  await openScenario(page, 'scenario=playing&players=2');
  await expect.poll(() => page.evaluate(() => window.__TEST__.state().ready)).toBe(true);
  expect(errors).toEqual([]);
});

test('a cached display restored after pagehide opens a fresh room', { tag: '@smoke' }, async ({page}) => {
  const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('WXYZ');
  await expect(page.locator('#welcome-screen')).toBeHidden();
  // Playwright disables the back/forward cache in Chromium.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  relay.room = 'ABCD';
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.locator('#welcome-screen')).toBeVisible();
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('ABCD');
});

test('New Game uses a fresh room if the pre-created display was replaced', async ({page}) => {
  const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&nosurface=1');
  await page.waitForFunction(() => window.__TEST__?.state().preCreated);
  const first = relay.socket;
  relay.room = 'ABCD';
  await first.close({code: 4000, reason: 'replaced'});
  await expect.poll(() => relay.socket !== first).toBe(true);
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('ABCD');
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
});

test('Back from a disconnected match keeps the displaced lobby covered', async ({page}) => {
  const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('WXYZ');
  relay.join(1, {name: 'Emma'});
  await page.locator('#start-btn:enabled').click();
  await expect(page.locator('#game-screen')).toBeVisible();
  await relay.socket.close({code: 4000, reason: 'replaced'});
  const overlay = page.locator('#reconnect-overlay:not(.closing)');
  await expect(overlay).toBeVisible();
  await page.goBack();
  await expect(page.locator('#lobby-screen')).toBeVisible();
  await expect(overlay).toBeVisible();
  await expect(page.locator('#reconnect-btn')).toBeHidden();
  await page.locator('#start-btn').dispatchEvent('click');
  expect((await displayState(page)).roomState).toBe('lobby');
  await page.goBack();
  await expect(page.locator('#welcome-screen')).toBeVisible();
  await expect(overlay).toBeHidden();
});

test('pausing and resuming as GO fades cannot bring it back over the live board', async ({page}) => {
  const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.clock.install();
  await page.goto('/?test=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('WXYZ');
  relay.join(1, {name: 'Emma'});
  await expect(page.locator('#start-btn')).toBeEnabled();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 500));
  await page.locator('#start-btn').dispatchEvent('click');
  await page.clock.runFor(2000);
  // The fake relay's real clock barely moves while we advance the page.
  await relayFrames(page, from(1, {type: 'ping', t: 1}));
  await page.clock.runFor(1530);
  expect((await displayState(page)).roomState).toBe('playing');
  const overlay = page.locator('#countdown-overlay');
  await expect(overlay).toHaveClass(/closing/);
  await page.locator('#pause-btn').dispatchEvent('click');
  await page.clock.runFor(32);
  expect((await displayState(page)).pauseReason).toBe('manual');
  await page.locator('#pause-continue-btn').dispatchEvent('click');
  await page.clock.runFor(600);
  expect((await displayState(page)).paused).toBe(false);
  await expect(overlay).toBeHidden();
});

test('Play Again keeps a single history entry for the match', { tag: '@smoke' }, async ({page}) => {
  const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('WXYZ');
  relay.join(1, {name: 'Emma'});
  await page.locator('#start-btn:enabled').click();
  await expect(page.locator('#game-screen')).toBeVisible();
  await page.evaluate(() => window.__TEST__.fixture({scenario: 'results', players: 1}));
  await expect(page.locator('#results-screen')).toBeVisible();
  await page.locator('#play-again-btn').click();
  await expect(page.locator('#results-screen')).toBeHidden();
  await page.goBack();
  await expect(page.locator('#lobby-screen')).toBeVisible();
  expect(await page.evaluate(() => history.state.screen)).toBe('lobby');
  await page.goBack();
  await expect(page.locator('#welcome-screen')).toBeVisible();
});

test('the relay chip shows the round trip in whole milliseconds', async ({page}) => {
  await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&bg=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#relay-chip')).toHaveAttribute('data-tooltip', /^FRA · \d+ ms RTT$/);
});

test('Back leaves the lobby while the engine is still loading, and the next game works', async ({page}) => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route(/hexcore\.[^/]*wasm/, async route => { await pending; await route.continue(); });
  await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&bg=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#lobby-screen')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#welcome-screen')).toBeVisible();
  await expect(page.locator('#lobby-screen')).toBeHidden();
  release();
  await page.waitForFunction(() => window.__TEST__.state().preCreated);
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('WXYZ');
});

test('a lobby opened again after a failed engine load offers the reload again', async ({page}) => {
  await page.route(/hexcore\.[^/]*wasm/, route => route.abort());
  await page.goto('/?test=1&bg=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#reconnect-btn')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#welcome-screen')).toBeVisible();
  await expect(page.locator('#reconnect-btn')).toBeHidden();
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#reconnect-btn')).toBeVisible();
});

test('Back fades the lobby out over the welcome screen', async ({page}) => {
  await fakeRelay(page, {room: 'WXYZ', instance: 'eu'});
  await page.goto('/?test=1&bg=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('WXYZ');
  const steps = await page.evaluate(async () => {
    const lobby = document.getElementById('lobby-screen'), seen = [];
    const watch = new MutationObserver(() => seen.push({at: performance.now(), hidden: lobby.classList.contains('hidden')}));
    watch.observe(lobby, {attributeFilter: ['class']});
    const gone = new Promise(resolve => {
      const check = new MutationObserver(() => { if (lobby.classList.contains('hidden')) resolve(); });
      check.observe(lobby, {attributeFilter: ['class']});
    });
    history.back();
    await gone;
    return seen;
  });
  const start = steps.find(step => !step.hidden), end = steps.find(step => step.hidden);
  expect(start).toBeTruthy();
  expect(end.at - start.at).toBeGreaterThan(100);
});

test('a mid-game rejoin paints the new QR at full lobby resolution', async ({page}) => {
  await page.setViewportSize({width:1920, height:1080});
  const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu1'});
  await page.goto('/?test=1&nosurface=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url .join-url__code')).toHaveText('WXYZ');
  relay.join(1, {name: 'Emma'});
  await page.locator('#start-btn:enabled').click();
  await expect.poll(async () => (await displayState(page)).roomState).toBe('playing');
  await expect(page.locator('#qr-code')).toBeHidden();

  relay.room = 'ABCDEF';
  await relay.socket.close({code: 1001});
  await expect.poll(async () => (await displayState(page)).room).toBe('ABCDEF');
  await expect(page.locator('#lobby-screen')).toBeHidden();
  await page.evaluate(() => window.__TEST__.event('LOBBY'));
  await expect(page.locator('#qr-code')).toBeVisible();
  const sizes = await page.evaluate(() => {
    const qr = document.getElementById('qr-code');
    const matrix = window.buildQRMatrix(document.getElementById('join-url').dataset.joinUrl);
    const width = qr.getBoundingClientRect().width;
    const copy = document.createElement('canvas');
    window.renderQR(copy, matrix, width);
    return { width, actual:qr.width, expected:Math.floor(width * devicePixelRatio / matrix.size) * matrix.size,
      sameCode:qr.toDataURL() === copy.toDataURL() };
  });
  expect(sizes.sameCode).toBe(true);
  expect(sizes.width).toBeGreaterThan(180);
  expect(sizes.actual).toBe(sizes.expected);
  await expect(page.locator('#join-url .join-url__code')).toHaveText('ABCDEF');
});

test('the phone lobby keeps player controls in view on short landscape screens', async ({page}) => {
  await page.setViewportSize({width:568, height:320});
  await page.goto('/ABCD?scenario=lobby-host&lang=fr&players=8');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter(a =>
      a.effect.getTiming().iterations === 1).map(a => a.finished.catch(()=>{})));
  });
  for (const selector of ['#player-identity-card', '#level-plus-btn', '#color-btn', '#start-btn']) {
    await expect(page.locator(selector)).toBeInViewport({ratio:1});
  }
});

test('the four-player lobby centres Start under two rows of two cards with or without a QR', async ({page}) => {
  for (const lobby of ['lobby','airconsole-lobby']) {
    await scenario(page, lobby+'&players=4&highscores=1');
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a =>
        a.effect.getTiming().iterations === 1).map(a => a.finished.catch(()=>{})));
    });
    const grid = await page.locator('#player-list').boundingBox();
    const cards = await page.locator('.player-slot:visible').evaluateAll(slots =>
      slots.map(s => {const r=s.getBoundingClientRect();return [r.x,r.y];}));
    await expect(page.locator('#lobby-screen .menu-piece')).toHaveCount(0);
    const start = await page.locator('#start-btn').boundingBox();
    const records = await page.locator('#lobby-records').boundingBox();
    expect(records.y).toBeGreaterThan(start.y + start.height);
    const pieces = await page.locator('.player-card:not(.empty) svg.card-piece').evaluateAll(art =>
      art.map(svg => {
        const card = svg.parentElement.getBoundingClientRect();
        const rect = svg.getBoundingClientRect();
        const content = svg.getBBox();
        const view = svg.viewBox.baseVal;
        return rect.right < card.right && rect.bottom < card.bottom &&
          content.x >= view.x && content.y >= view.y &&
          content.x + content.width <= view.x + view.width &&
          content.y + content.height <= view.y + view.height;
      }));
    expect(pieces).toEqual([true, true, true, true]);
    expect(cards.length).toBe(4);
    expect(new Set(cards.map(([x])=>x)).size).toBe(2);
    expect(new Set(cards.map(([,y])=>y)).size).toBe(2);
    expect(Math.abs(start.x+start.width/2-page.viewportSize().width/2)).toBeLessThan(1);
    expect(start.y).toBeGreaterThan(grid.y+grid.height);
    if (lobby==='lobby') {
      const chip = await page.locator('#relay-chip').boundingBox();
      const { width, height } = page.viewportSize();
      expect(chip.x + chip.width).toBeGreaterThan(width * .95);
      expect(chip.y + chip.height).toBeGreaterThan(height * .95);
      const join = await page.locator('#qr-container').boundingBox();
      expect(join.y).toBeCloseTo(grid.y,0);
      expect(join.height).toBeCloseTo(grid.height,0);
      const qr = await page.locator('#qr-code').boundingBox();
      expect(Math.abs(qr.y+qr.height/2-grid.y-grid.height/2)).toBeLessThan(1);
    }
  }
});

test('the join card and player grid stay aligned as the lobby fills', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await scenario(page, 'lobby&bg=1&players=0&lang=de&highscores=1');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('#bg-canvas')).toBeHidden();
  await expect(page.locator('#start-btn')).toBeDisabled();
  for (let count=0;count<=8;count++) {
    if (count) await page.evaluate(players => window.__TEST__.fixture({
      scenario:'lobby', players, names:['Plucky Toaster'], highscores:true
    }),count);
    for (const [width,height] of [[1280,720],[800,720],[568,320],[390,844]]) {
      await page.setViewportSize({width,height});
      const layout = await page.evaluate(async () => {
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const join = bounds('#qr-container'), roster = bounds('#player-list'), button = bounds('#start-btn');
        const cards = document.querySelectorAll('#player-list .player-card:not(.empty)');
        const overlaps = [...cards].some(card => {
          const a = card.querySelector('.identity-name').getBoundingClientRect();
          const b = card.querySelector('.card-piece').getBoundingClientRect();
          return a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
        });
        return {
          count:cards.length, overlaps,
          centered:Math.abs(button.left+button.width/2-innerWidth/2)<1,
          aligned:innerWidth>innerHeight
            ? Math.abs(join.top-roster.top)<1 && Math.abs(join.bottom-roster.bottom)<1 && join.right<roster.left
            : join.bottom<roster.top,
          fits:join.left>=0 && roster.right<=innerWidth && button.top>roster.bottom &&
            button.bottom<bounds('#lobby-records').top
        };
      });
      expect(layout, count+' players at '+width+'×'+height).toEqual({
        count,overlaps:false,centered:true,aligned:true,fits:true
      });
    }
  }
});

async function openEmptyLobbyWithPausedClock(page) {
  await page.clock.install();
  await scenario(page, 'lobby&players=0');
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 500));
}

test('the first join drops and lands in the colour the phone brings to the lobby', async ({page}) => {
  await openEmptyLobbyWithPausedClock(page);
  // Give the display several frames with only the relay's provisional red seat.
  await relayFrames(page, {type:'peer_joined', index:1});
  await page.clock.runFor(80);
  expect((await displayState(page)).snapshot.players[1]).toMatchObject({helloSeen:false, color:0});
  await expect(page.locator('.join-drop')).toHaveCount(0);
  await expect(page.locator('#start-btn')).toBeDisabled();

  const green = 'rgb(123, 237, 111)';
  await relayFrames(page, from(1, {type:'hello', name:'Ann', colorIndex:3}));
  await page.clock.runFor(32);
  await expect(page.locator('.join-drop path').first()).toHaveCSS('fill', green);
  await expect(page.locator('.player-card:not(.empty)')).toHaveCount(0);
  await page.clock.runFor(200);
  await expect(page.locator('.join-drop path[stroke]')).toHaveCSS('stroke', green);
  await expect(page.locator('.player-card:not(.empty)')).toHaveCSS('background-color', green);
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', green);

  await relayFrames(page, {type:'peer_left', index:1});
  await page.clock.runFor(32);
  await expect(page.locator('.join-drop')).toHaveCount(0);
});

test('a silent phone gets a fallback drop and a late greeting updates the same card', async ({page}) => {
  await openEmptyLobbyWithPausedClock(page);
  const cards = page.locator('.player-card:not(.empty)');
  await relayFrames(page, {type:'peer_joined', index:1});
  await page.clock.runFor(700);
  await expect(page.locator('.join-drop')).toHaveCount(0);
  await expect(cards).toHaveCount(0);

  // The display can show the reserved seat without acknowledging HELLO for the phone.
  await page.clock.runFor(100);
  await expect(page.locator('.join-drop path').first()).toHaveCSS('fill', 'rgb(255, 107, 107)');
  await page.clock.runFor(200);
  await expect(cards).toHaveCSS('background-color', 'rgb(255, 107, 107)');
  await expect(page.locator('#start-btn')).toBeEnabled();
  expect((await displayState(page)).snapshot.players[1].helloSeen).toBe(false);

  await relayFrames(page, from(1, {type:'hello', name:'Ann', colorIndex:3}));
  await page.clock.runFor(32);
  await expect(cards.locator('.identity-name')).toHaveText('Ann');
  await expect(cards).toHaveCSS('background-color', 'rgb(123, 237, 111)');
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', 'rgb(123, 237, 111)');
});

test('one silent phone never delays or replays another player’s drop', async ({page}) => {
  await openEmptyLobbyWithPausedClock(page);
  await relayFrames(page, {type:'peer_joined', index:1}, {type:'peer_joined', index:2},
    from(2, {type:'hello', name:'Bo', colorIndex:3}));
  await page.clock.runFor(300);
  const landed = page.locator('.player-card:not(.empty) .identity-name');
  await expect(landed).toHaveText(['Bo']);
  await page.clock.runFor(500);
  await expect(landed).toHaveText(['Bo']);
  await expect(page.locator('.player-slot:first-child .join-drop path').first()).toHaveCSS('fill', 'rgb(255, 107, 107)');
  await relayFrames(page, {type:'peer_left', index:1});
  await page.clock.runFor(250);
  await expect(landed).toHaveText(['Bo']);
  await expect(page.locator('.player-card:not(.empty)')).toHaveCSS('background-color', 'rgb(123, 237, 111)');
});

test('overlapping joins keep each drop in sync with its card when both phones want green', async ({page}) => {
  await openEmptyLobbyWithPausedClock(page);
  // The second phone answers first. The first gets the free red slot.
  await relayFrames(page, {type:'peer_joined', index:1}, {type:'peer_joined', index:2},
    from(2, {type:'hello', name:'Bo', colorIndex:3}));
  await page.clock.runFor(64);
  await relayFrames(page, from(1, {type:'hello', name:'Ann', colorIndex:3}));
  await page.clock.runFor(32);
  const drops = await page.locator('.join-drop').evaluateAll(nodes =>
    nodes.map(node => getComputedStyle(node.querySelector('path')).fill));
  await page.clock.runFor(200);
  const cards = page.locator('.player-card:not(.empty)');
  await expect(cards.locator('.identity-name')).toHaveText(['Ann','Bo']);
  const colours = await cards.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor));
  expect(colours).toEqual(['rgb(255, 107, 107)', 'rgb(123, 237, 111)']);
  expect(drops).toEqual(colours);
});

test('all eight lobby colours have unique, unclipped pieces that follow their player', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await scenario(page, 'lobby&players=8');
  const art = () => page.locator('.player-card:not(.empty) .card-piece').evaluateAll(nodes =>
    nodes.map(svg => {
      const {x,y,width,height} = svg.getBBox();
      const box = svg.viewBox.baseVal;
      if (x < box.x || y < box.y || x+width > box.x+box.width || y+height > box.y+box.height) return null;
      return [...svg.querySelectorAll('g')].map(g => g.getAttribute('transform')).sort().join('|');
    }));
  const original = await art();
  expect(original).not.toContain(null);
  expect(new Set(original).size).toBe(8);
  await relayFrames(page, {type:'peer_left', index:1});
  await expect.poll(art).toEqual(original.slice(1));
  await relayFrames(page, from(2, {type:'set_color', colorIndex:0}));
  await expect.poll(async () => (await art())[0]).toBe(original[0]);
});

test('winner confetti follows each lobby piece and clears for ordinary solo play', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await scenario(page, 'lobby&players=8');
  const pieces = selector => page.locator(selector).evaluateAll(nodes =>
    nodes.map(svg => [...svg.querySelectorAll('g')].map(g => g.getAttribute('transform'))));
  const lobby = await pieces('.player-card .card-piece');
  await scenario(page, 'results&players=2');
  for (let i=0; i<8; i++) {
    // The core's document with another winner: its fixtures always have the first player win.
    await page.evaluate(color => {
      const { results } = coreDoc;
      const rows = results.rows.map((row, k) => ({...row, color: (color+k)%8}));
      showDocument({...coreDoc, results: {...results, rows, winner: {...results.winner, color}}});
    },i);
    expect(await pieces('.winner-confetti svg')).toEqual(Array(4).fill(lobby[i]));
    const color = await page.locator('#round-winner').evaluate(el => getComputedStyle(el).color);
    await expect(page.locator('.winner-confetti')).toHaveCSS('color',color);
  }
  await scenario(page, 'results&players=1');
  await expect(page.locator('.winner-confetti')).toBeEmpty();
});

test('solo confetti follows the new local record even when the standings stay the same', async ({page}) => {
  await scenario(page, 'results&players=1&highscores=1&lang=en');
  const art = page.locator('.winner-confetti');
  const record = await page.evaluate(() => coreDoc.results.highscores[0]);
  await expect(page.locator('#round-winner')).toHaveText('Emma');
  await expect(page.locator('#global-board-list .new-best .result-name')).toHaveText('Emma');
  await expect(art.locator('svg')).toHaveCount(4);
  await expect(art.locator(':scope > i').first()).toBeVisible();
  await expect(art).toHaveCSS('color', await page.locator('#round-winner').evaluate(el => getComputedStyle(el).color));

  // A tie leaves the previous record in place. A lower score can still
  // enter the board in the player's colour without earning "New best".
  const showScores = highscores => page.evaluate(scores => {
    showDocument({...coreDoc, results: {...coreDoc.results, highscores: scores}});
  }, highscores);
  for (const lines of [record.lines, record.lines + 1]) {
    await showScores([
      {rank: 1, name: 'Nova', lines, best: false, color: null},
      {...record, rank: 2, best: false}
    ]);
    await expect(page.locator('#global-board-list .new-best')).toHaveCount(0);
    await expect(art).toBeEmpty();
  }

  // The very first record also gets the celebration.
  await showScores([record]);
  await expect(art.locator('svg')).toHaveCount(4);
  await expect(page.locator('#global-board-list .new-best')).toHaveCount(1);

  // Missing the top ten keeps both lists visible, with Emma only in this match.
  const leaders = Array.from({length: 10}, (_, i) => ({
    rank: i + 1, name: 'HX-' + (i + 1), lines: record.lines + 10 - i, best: false, color: null
  }));
  await showScores(leaders);
  await expect(page.locator('#results-list .result-name')).toHaveText('Emma');
  await expect(page.locator('#global-board')).toBeVisible();
  await expect(page.locator('#global-board-list .result-name')).toHaveText(leaders.map(entry => entry.name));
  await expect(art).toBeEmpty();
});

test('both rounds of the transition tour show local highscores beside the standings', async ({page}) => {
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await scenario(page, 'transitions&players=4&host=0&lang=en');
  const results = page.locator('#results-screen');
  // Step through the tour without depending on the exact dwell times.
  async function advanceToResults(visible) {
    for (let i = 0; i < 90 && await results.isVisible() !== visible; i++) {
      await page.clock.runFor(500);
    }
    expect(await results.isVisible()).toBe(visible);
  }
  for (let round = 0; round < 2; round++) {
    await advanceToResults(true);
    await expect(page.locator('#global-board-list .new-best .result-name')).toHaveText('Emma');
    await expect(page.locator('#global-board-list')).toContainText('Nova');
    await advanceToResults(false);
  }
  await page.clock.runFor(1000);
  await expect(page.locator('#lobby-screen')).toBeVisible();
  await expect(page.locator('#qr-code')).toBeVisible();
  await expect(page.locator('#player-list .player-card:not(.empty)')).toHaveCount(4);
  expect(await page.evaluate(() => localStorage.getItem('stacker_highscores'))).toBeNull();
});

test('winner art frames one list or spans the screen around two lists', async ({page}) => {
  // Portuguese has wide buttons and the Russian AirConsole tabs wrap on 4:3.
  for (const [players,highscores,lang,screen = 'results'] of [
    [1,1,'en'], [2,0,'de'], [3,0,'de'], [8,1,'de'], [8,1,'pt'], [8,0,'ru','airconsole-results']
  ]) {
    await page.setViewportSize({width:1280, height:720});
    await scenario(page, screen+'&lang='+lang+'&players='+players+'&highscores='+highscores);
    await page.evaluate(() => document.fonts.ready);
    if (highscores || screen !== 'results') await expect(page.locator('#results-screen')).toHaveClass(/has-global/);
    for (const [width,height] of [[1280,720],[1024,768],[800,380],[640,360],[390,844],[768,1024],[1080,1920]]) {
      await page.setViewportSize({width,height});
      const clear = await page.evaluate(() => {
        const wide = innerWidth > innerHeight && document.querySelector('#results-screen.has-global');
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const buttons = bounds('#results-buttons');
        if (buttons.left < 0 || buttons.right > innerWidth) return false;
        const title = bounds('#round-winner');
        const scores = bounds(wide ? '#global-board-list' : '#results-body');
        const art = [...document.querySelectorAll('.winner-confetti svg,.winner-confetti i')];
        if (wide) {
          const left = bounds('#round-board'), right = bounds('#global-board');
          if (left.width < Math.min(innerWidth * .41, innerHeight * .74)) return false;
          const scraps = art.filter(item => item.matches('i')).map(item => item.getBoundingClientRect());
          const behind = list => scraps.some(b => b.width && b.left > list.left && b.right < list.right &&
            b.top > list.top && b.bottom < list.bottom);
          if (!behind(bounds('#results-list')) || !behind(scores)) return false;
          if (!scraps.some(b => b.width && b.left > left.right && b.right < right.left)) return false;
        }
        return art.every(item => {
          const b = item.getBoundingClientRect();
          const misses = p => !b.width || !p.width || b.right <= p.left ||
            b.left >= p.right || b.bottom <= p.top || b.top >= p.bottom;
          // Only the small scraps pass behind the two lists.
          return misses(buttons) && ((wide && item.matches('i')) || (misses(scores) && misses(title)));
        });
      });
      expect(clear, screen+' '+lang+' '+players+' players at '+width+'×'+height).toBe(true);
    }
  }
});

test('all eight accents match the picker on the display and controller', async ({page,context}) => {
  const display = await context.newPage();
  await scenario(display, 'lobby&players=1');
  await page.goto('/ABCD?scenario=lobby-host&color=5');
  await page.locator('#color-btn').click();
  const swatches = await page.evaluate(() => {
    const colors = [];
    for (let color=0; color<8; color++) {
      window.renderColorPicker();
      const swatch = document.querySelector('.rose-cell[data-idx="'+color+'"]');
      const expected = getComputedStyle(swatch).color;
      colors.push(expected);
      window.applyOwnIdentity({color});
      for (const selector of ['#player-identity-card','.color-btn__swatch','#start-btn']) {
        if (getComputedStyle(document.querySelector(selector)).backgroundColor !== expected) {
          throw new Error('Controller accent mismatch for '+selector+' at slot '+color);
        }
      }
    }
    return colors;
  });
  expect(new Set(swatches).size).toBe(8);
  for (const [colorIndex,expected] of swatches.entries()) {
    await relayFrames(display, from(1, {type:'set_color', colorIndex}));
    await expect(display.locator('#player-list .player-card:not(.empty)')).toHaveCSS('background-color',expected);
    await expect(display.locator('#start-btn')).toHaveCSS('background-color',expected);
  }
});

test('the German results title and names leave room for descenders', async ({browser}) => {
  const page = await browser.newPage({viewport:{width:1728,height:908},deviceScaleFactor:2});
  try {
    await scenario(page, 'results&lang=de&players=3&highscores=1');
    await page.evaluate(async () => {
      await document.fonts.ready;
      document.querySelector('#results-list .result-name').textContent = 'Ziggy';
      for (const a of document.getAnimations()) if (a.effect.getTiming().iterations === 1) a.finish();
    });
    await expect(page.locator('#round-winner')).toContainText('gewinnt!');
    // A short label should paint exactly as it would without the overflow
    // rule used for long labels. Include pixels just below the line box.
    for (const selector of ['#round-winner','#results-list .result-name']) {
      const el = page.locator(selector).first();
      const bounds = await el.boundingBox();
      const clip = {...bounds, height:bounds.height+12};
      const rendered = await page.screenshot({clip});
      await el.evaluate(node => node.style.overflow = 'visible');
      expect(rendered.equals(await page.screenshot({clip})), selector).toBe(true);
    }
  } finally {
    await page.close();
  }
});

test('display actions follow the host through recolouring and handoff, independently of the winner', async ({page}) => {
  const relay = await fakeRelay(page, {room: 'WXYZ', instance: 'eu1'});
  await page.goto('/?test=1&nosurface=1&lang=en');
  const coral = 'rgb(255, 118, 102)';
  const teal = 'rgb(78, 205, 196)';
  const honey = 'rgb(255, 224, 102)';
  const violet = 'rgb(167, 139, 250)';
  const neutral = 'rgb(52, 70, 103)';
  await expect(page.locator('#new-game-btn')).toHaveCSS('background-color', coral);
  await page.locator('#new-game-btn').click();
  await expect.poll(async () => (await displayState(page)).room).toBe('WXYZ');
  relay.join(1, {name:'Emma', colorIndex:4});
  relay.join(2, {name:'Jake', colorIndex:6});
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', teal);
  relay.send(from(1, {type:'set_color', colorIndex: 2}));
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', honey);
  await page.locator('#start-btn').click();
  // Emma piles up until she is out, so Jake wins.
  await expect.poll(async () => {
    relay.send(from(1, {type:'input', action:'hard_drop'}));
    return (await displayState(page)).roomState;
  }, {timeout: 15000, intervals: [100]}).toBe('results');
  await expect(page.locator('#round-winner')).toHaveText('Jake wins!');
  await expect(page.locator('#round-winner')).toHaveCSS('color', violet);
  await expect(page.locator('#play-again-btn')).toHaveCSS('background-color', honey);
  relay.leave(1);
  await expect(page.locator('#play-again-btn')).toHaveCSS('background-color', violet);
  await expect(page.locator('#new-game-results-btn')).toHaveCSS('background-color', neutral);
  await page.evaluate(() => window.__TEST__.event('RESET'));
  await expect(page.locator('#welcome-screen')).toBeVisible();
  await expect(page.locator('#new-game-btn')).toHaveCSS('background-color', coral);
});

test('the host parameter picks the player whose colour the actions wear', async ({page}) => {
  for (const [screen, button] of [['lobby', '#start-btn'], ['results', '#play-again-btn']]) {
    for (const [host, color] of [[0, 'rgb(255, 107, 107)'], [2, 'rgb(255, 224, 102)']]) {
      await scenario(page, screen+'&players=4&host='+host);
      await expect(page.locator(button)).toHaveCSS('background-color', color);
    }
  }
});

test('phone actions use coral before assignment and the local player colour even as a guest', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('stacker_color_index', '5'));
  await page.goto('/ABCD?scenario=name');
  await expect(page.locator('#name-join-btn')).toHaveCSS('background-color', 'rgb(255, 118, 102)');
  await page.goto('/ABCD?scenario=lobby-host&color=4');
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', 'rgb(78, 205, 196)');
  await page.evaluate(() => window.applyOwnIdentity({color: 6}));
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', 'rgb(167, 139, 250)');
  await page.evaluate(() => window.performDisconnect());
  await expect(page.locator('#name-join-btn')).toHaveCSS('background-color', 'rgb(255, 118, 102)');
  await page.goto('/ABCD?scenario=paused&color=5');
  await expect(page.locator('#pause-continue-btn')).toBeVisible();
  await expect(page.locator('#pause-continue-btn')).toHaveCSS('background-color', 'rgb(91, 127, 255)');
  await expect(page.locator('#pause-settings-btn')).toHaveCSS('background-color', 'rgb(52, 70, 103)');
});

test('the ad clip gets a quiet page without clock or toolbar', async ({page}) => {
  // The composite of artwork/ad-clip: the display in a frame, which says when it is there.
  await page.goto('/GALLERY?scenario=name');
  await page.evaluate(() => {
    window.said = [];
    addEventListener('message', e => window.said.push(e.data));
    document.body.innerHTML = '<iframe id="clip" style="position:fixed;inset:0;width:1280px;height:720px" src="/?adclip=1&lang=en"></iframe>';
  });
  await expect.poll(() => page.evaluate(() => window.said)).toEqual([{type:'adclip-ready', role:'display'}]);
  const clip = page.frameLocator('#clip');
  const inClip = (run) => page.evaluate(`document.getElementById('clip').contentWindow.eval(${JSON.stringify(run)})`);
  const bench = t => `__TEST__.fixture({scenario:'bench', players:2, host:4, level:2, t:${t}})`;
  await inClip(bench(20000));
  await expect(clip.locator('#game-screen')).toBeVisible();
  await expect(clip.locator('#welcome-screen')).toBeHidden();
  await expect(clip.locator('#game-toolbar')).toBeHidden();
  const ready = () => expect.poll(() => inClip('requestAnimationFrame(() => {}), __TEST__.state().ready')).toBe(true);
  await ready();
  expect(await inClip('__TEST__.state().elapsed')).toBeGreaterThan(19900);
  expect(await inClip('__TEST__.state().order')).toEqual([1, 5]);
  expect(await inClip('[__TEST__.state().room, __TEST__.sent().length]')).toEqual([null, 0]);
  // Only the clock draws in this strip. Read the canvas itself so the
  // screen entrance fade and the iframe border cannot affect the pixels.
  const clockVisible = scope => scope.locator('#game-canvas').evaluate(canvas => {
    const strip = canvas.getContext('2d').getImageData(canvas.width / 2 - 100, 0, 200, 50);
    const pixels = new Uint32Array(strip.data.buffer);
    return pixels.some(pixel => pixel !== pixels[0]);
  });
  expect(await clockVisible(clip)).toBe(false);
  await inClip(bench(40000));
  await ready();
  expect(await inClip('__TEST__.state().elapsed')).toBeGreaterThan(39900);
  expect(await clockVisible(clip)).toBe(false);
  // The same boards on an ordinary display must have a visible clock.
  await page.goto('/?test=1&lang=en&scenario=bench&players=2&host=4&level=2&t=40000');
  await page.waitForFunction(() => window.__TEST__?.state().ready);
  expect(await clockVisible(page)).toBe(true);
});

test('Back from a populated lobby closes the abandoned room', async ({page}) => {
  const relay = await fakeRelay(page, {room:'TEST', instance:'eu1'});
  await page.goto('/?test=1&nosurface=1');
  await page.click('#new-game-btn');
  await expect(page.locator('#join-url')).toContainText('TEST');
  relay.join(1, {name:'Alice'});
  await expect(page.locator('#player-list')).toContainText('Alice');
  await page.goBack();
  await expect(page.locator('#welcome-screen')).toBeVisible();
  await expect.poll(() => page.evaluate(() => __TEST__.sent().some(f => f.type === 'close_room'))).toBe(true);
});

test('portrait results refresh local scores before rotating back', async ({page}) => {
  await scenario(page, 'results&players=1&highscores=1');
  const top = page.locator('#global-board-list .result-name').first();
  await expect(top).toHaveText('Emma');
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(() => __TEST__.fixture({scenario:'results',players:1,highscores:true,names:['Casey']}));
  await expect(top).toHaveText('Casey');
  await page.setViewportSize({width:1280,height:720});
  await expect(top).toBeVisible();
  await expect(top).toHaveText('Casey');
});

test('an unavailable text canvas leaves the chooser and reload button usable', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, options) {
      if (options?.willReadFrequently) return null;
      return original.call(this, type, options);
    };
  });
  await page.goto('/?test=1');
  await page.click('#device-choice-continue');
  await page.click('#new-game-btn');
  await expect(page.locator('#reconnect-btn')).toBeVisible();
});
