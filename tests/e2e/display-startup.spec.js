// @ts-check
const { test, expect } = require('@playwright/test');

test('each web app loads its font faces from the app stylesheet', async ({ page }) => {
  for (const path of ['/?test=1', '/GALLERY?scenario=lobby-host']) {
    await page.goto(path);
    await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(1);
    // Load both Baloo subsets, including the one outside the preload list.
    // A broken relative URL rejects load(), and a missing face returns [].
    const counts = await page.evaluate(async () => {
      const brand = await document.fonts.load('700 16px "Baloo 2"', 'AĀ');
      const display = await document.fonts.load('700 16px Orbitron', '1');
      return [brand.length, display.length];
    });
    expect(counts).toEqual([2, 1]);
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
  await page.goto('/?test=1');
  const muted = await page.evaluate(() => {
    const fetch = window.fetch;
    window.trackRequests = 0;
    window.fetch = (...args) => {
      if (String(args[0]).endsWith('.mp3')) window.trackRequests++;
      return fetch(...args);
    };
    window.initMusic();
    window.__TEST__.injectCountdownGo();
    return { playing: window.music.playing, requests: window.trackRequests };
  });
  expect(muted).toEqual({ playing: true, requests: 0 });

  // Toggling again during the download must share the same request.
  await page.evaluate(() => {
    window.setDisplayMuted(false);
    window.setDisplayMuted(true);
    window.setDisplayMuted(false);
  });
  await page.waitForFunction(() => !!window.music.source);
  expect(await page.evaluate(() => window.trackRequests)).toBe(1);
});
