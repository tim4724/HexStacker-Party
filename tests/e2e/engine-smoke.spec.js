// @ts-check
const { test, expect } = require('@playwright/test');

const BACKGROUND = [0x14, 0x1C, 0x33];

async function open(page, query) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Chromium says so when a page holds more contexts than it may.
  page.on('console', (m) => { if (/WebGL contexts|CONTEXT_LOST/.test(m.text())) errors.push(m.text()); });
  await page.goto(`/engine-smoke.html?${query}`);
  await ready(page);
  return errors;
}
const ready = (page) => page.waitForFunction(() => window.smoke?.ready);

// What is on the surface. `band`: painted pixels of the strip with the timer, where
// nothing but text is drawn. `boards`: the share of the rest that is not background.
async function look(page) {
  return page.evaluate(async (background) => {
    const { presented, width, height, pixels } = window.smoke.shot();
    const strip = Math.floor(height * .06);
    let band = 0, rest = 0;
    const colors = new Set();
    for (let i = 0; i < pixels.length; i += 4) {
      if (background.every((v, c) => Math.abs(pixels[i + c] - v) < 4)) continue;
      if (i < strip * width * 4) band++;
      else rest++;
      colors.add(pixels[i] << 16 | pixels[i + 1] << 8 | pixels[i + 2]);
    }
    return {
      presented, width, height, band, boards: rest / (width * (height - strip)), colors: colors.size,
      corner: Array.from(pixels.slice(0, 3)),
      hash: new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)).join()
    };
  }, BACKGROUND);
}

// One per style tier. At tick 1500 every board holds tiles.
for (const [players, level, least] of [[1, 11, .15], [4, 6, .45], [8, 1, .3]]) {
  test(`the engine draws ${players} board(s) at level ${level}, with text`, async ({ page }) => {
    const errors = await open(page, `players=${players}&level=${level}&t=1500`);
    const picture = await look(page);
    expect(picture.presented).toBe(true);
    expect(picture.corner).toEqual(BACKGROUND);
    expect(picture.boards).toBeGreaterThan(least);
    expect(picture.colors).toBeGreaterThan(500);
    expect(picture.band).toBeGreaterThan(400);
    const perf = await page.evaluate(() => window.smoke.perf());
    expect(perf.dropped).toBe(0);
    // Ten glyphs and a colon, eight labels, a name and a stats line per board.
    expect(perf.textUploads).toBeGreaterThanOrEqual(19 + 2 * players);
    expect(errors).toEqual([]);
  });
}

test('a frozen match draws nothing, a running one every frame', async ({ page }) => {
  await open(page, 'players=2&t=1500');
  // Level 1 without a gap to pulse and without garbage: nothing a clock moves.
  await page.evaluate(() => window.smoke.perf());
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 300); }));
  const still = await page.evaluate(() => window.smoke.perf());
  await open(page, 'players=2');
  await page.waitForFunction(() => window.smoke.perf().presented > 5);
  expect(still.frameMs.p50).toBeGreaterThan(0);
  expect(still.presented).toBe(0);
});

test('the engine follows a resize', async ({ page, context }) => {
  await open(page, 'players=4&t=1500');
  const wide = await look(page);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForFunction(() => document.getElementById('board').width === 900);
  await page.evaluate(() => new Promise(requestAnimationFrame));   // the strings of the new layout
  await ready(page);
  const resized = await look(page);
  expect([wide.width, wide.height, resized.width, resized.height]).toEqual([1280, 720, 900, 700]);

  const fresh = await context.newPage();
  await fresh.setViewportSize({ width: 900, height: 700 });
  await open(fresh, 'players=4&t=1500');
  expect((await look(fresh)).hash).toBe(resized.hash);
});

const loseContext = (page) => page.evaluate(() => {
  window.lostCanvas = document.getElementById('board');
  window.lostCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
});

test('the engine comes back from lost contexts, but not without end', async ({ page }) => {
  await open(page, 'players=4&t=1500');
  const before = await look(page);
  for (let n = 1; n <= 3; n++) {
    await loseContext(page);
    await page.waitForFunction((count) => window.smoke.rebuilds === count, n);
    expect(await page.evaluate(() => window.lostCanvas.isConnected)).toBe(false);
    // Building an engine on the lost context would abort the module.
    expect(await page.evaluate(() => window.smoke.attachOnLost)).toBe(0);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await ready(page);
    expect((await look(page)).hash).toBe(before.hash);
  }
  await loseContext(page);
  await page.waitForFunction(() => !window.smoke.ready);
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 1200); }));
  expect(await page.evaluate(() => window.smoke.rebuilds)).toBe(3);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => window.smoke.rebuilds === 4 && window.smoke.ready);
  expect((await look(page)).hash).toBe(before.hash);
});

test('twenty rebuilds leak neither contexts nor memory', async ({ page }) => {
  const errors = await open(page, 'players=8&t=1500');
  const before = await look(page);
  let warm = 0;
  for (let n = 1; n <= 20; n++) {
    await page.evaluate(() => window.smoke.rebuild());
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await ready(page);
    if (n === 3) warm = await page.evaluate(() => window.smoke.heap());
  }
  expect((await look(page)).hash).toBe(before.hash);
  // An atlas page alone is 4 MB.
  expect(await page.evaluate(() => window.smoke.heap())).toBe(warm);
  expect(errors).toEqual([]);
});
