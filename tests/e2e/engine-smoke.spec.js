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
// `hash`: of the part in `box`, left, top, width and height. `outside`: painted pixels
// around it.
async function look(page, box) {
  return page.evaluate(async ([background, box]) => {
    const { presented, width, height, pixels } = window.smoke.shot();
    const [left, top, w, h] = box || [0, 0, width, height];
    const part = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) part.set(pixels.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4), y * w * 4);
    const strip = Math.floor(height * .06);
    let band = 0, rest = 0, outside = 0;
    const colors = new Set();
    for (let i = 0; i < pixels.length; i += 4) {
      if (background.every((v, c) => Math.abs(pixels[i + c] - v) < 4)) continue;
      const x = i / 4 % width, y = Math.floor(i / 4 / width);
      if (x < left || y < top || x >= left + w || y >= top + h) outside++;
      if (y < strip) band++;
      else rest++;
      colors.add(pixels[i] << 16 | pixels[i + 1] << 8 | pixels[i + 2]);
    }
    return {
      presented, width, height, band, outside, boards: rest / (width * (height - strip)), colors: colors.size,
      corner: Array.from(pixels.slice(0, 3)),
      hash: new Uint8Array(await crypto.subtle.digest('SHA-256', part)).join()
    };
  }, [BACKGROUND, box]);
}

// One per style tier. After 25 s every board holds tiles.
for (const [players, level, least] of [[1, 11, .15], [4, 6, .45], [8, 1, .3]]) {
  test(`the engine draws ${players} board(s) at level ${level}, with text`, async ({ page }) => {
    const errors = await open(page, `players=${players}&level=${level}&t=25000`);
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

// The boards of a frame in which two are out and two still play.
test('the layers lie in order: labels on trays, pieces on wells, KO on the dimmed board', async ({ page }) => {
  await open(page, 'players=4&level=11&t=71834');
  const [ko, labels, piece, dimmed] = await page.evaluate(() => {
    const { width, pixels } = window.smoke.shot();
    return [
      [0xFF4444, 130, 410, 222, 468],    // KO on board 1
      [0xFFF5DF, 680, 115, 953, 136],    // Hold and Next on board 3
      [0x00FFE5, 1060, 505, 1130, 595],  // the falling piece on board 4
      [0x7CFF00, 40, 190, 313, 694]      // the tiles of board 1, bright only without the dim
    ].map(([rgb, left, top, right, bottom]) => {
      let count = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = (y * width + x) * 4;
          count += [16, 8, 0].every((shift, c) => Math.abs(pixels[i + c] - (rgb >> shift & 255)) < 24);
        }
      }
      return count;
    });
  });
  expect(ko).toBeGreaterThan(1000);
  expect(labels).toBeGreaterThan(150);
  expect(piece).toBeGreaterThan(50);
  expect(dimmed).toBe(0);
});

// On one surface. The popup is all its layer holds, so an empty layer has to go as well.
test('a popup appears and goes', async ({ page, context }) => {
  // The yellow of TRIPLE!, of which the tiles have a little too.
  const yellow = (p) => p.evaluate(() => {
    const { pixels } = window.smoke.shot();
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      count += [0xFF, 0xE0, 0x66].every((v, c) => Math.abs(pixels[i + c] - v) < 8);
    }
    return count;
  });
  const fresh = await context.newPage();
  await open(fresh, 'players=2&level=11&t=11300');
  await open(page, 'players=2&level=11&t=10600');
  expect(await yellow(page)).toBeGreaterThan(await yellow(fresh) + 200);
  await page.evaluate(() => window.smoke.show({ scenario: 'bench', players: 2, level: 11, t: 11300 }));
  await ready(page);
  expect((await look(page)).hash).toBe((await look(fresh)).hash);
});

test('twice the pixels show the same picture', async ({ page, browser, baseURL }) => {
  await open(page, 'players=4&t=25000');
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const dense = await context.newPage();
  await open(dense, 'players=4&t=25000');
  // The mean colours of squares of 16 CSS pixels.
  const [one, two] = await Promise.all([page, dense].map((p) => p.evaluate(() => {
    const { width, height, pixels } = window.smoke.shot();
    const side = 16 * devicePixelRatio, columns = width / side;
    const sums = new Array(columns * (height / side) * 3).fill(0);
    for (let i = 0; i < pixels.length; i++) {
      const at = i >> 2, square = Math.floor(Math.floor(at / width) / side) * columns + Math.floor(at % width / side);
      if ((i & 3) < 3) sums[square * 3 + (i & 3)] += pixels[i] / side / side;
    }
    return { width, sums };
  })));
  await context.close();
  expect([one.width, two.width]).toEqual([1280, 2560]);
  expect(Math.max(...one.sums.map((v, i) => Math.abs(v - two.sums[i])))).toBeLessThan(40);   // edges: 20, another layout: 100
});

test('the insets move the picture of the smaller surface', async ({ page, context }) => {
  await open(page, 'players=4&t=25000&safe=96,54,160,26');
  const inset = await look(page, [96, 54, 1024, 640]);
  expect(inset.outside).toBe(0);
  const small = await context.newPage();
  await small.setViewportSize({ width: 1024, height: 640 });
  await open(small, 'players=4&t=25000');
  expect((await look(small)).hash).toBe(inset.hash);
});

test('a late atlas page does not stay on a surface that wants another', async ({ page }) => {
  let release = () => {};
  const held = new Promise((resolve) => { release = () => resolve(undefined); });
  await page.route('**/atlas-1x.png', async (route) => { await held; await route.continue(); });
  const asked = page.waitForRequest('**/atlas-1x.png');
  await page.goto('/engine-smoke.html?players=1&t=25000');
  await asked;
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.waitForFunction(() => window.smoke.pages.includes('atlas-full'));
  release();
  await page.waitForFunction(() => window.smoke.pages.includes('atlas-1x'));
  await ready(page);
  expect(await page.evaluate(() => window.smoke.pages)).toEqual(['atlas-full', 'atlas-1x', 'atlas-full']);
});

test('a frozen match draws nothing, a running one every frame', async ({ page }) => {
  await open(page, 'players=2&t=25000');
  // Level 1 without a gap to pulse and without garbage: nothing a clock moves.
  await page.evaluate(() => window.smoke.perf());
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 300); }));
  const still = await page.evaluate(() => window.smoke.perf());
  await open(page, 'players=2');
  await page.waitForFunction(() => window.smoke.perf().presented > 5);
  expect(still.frameMs.p50).toBeGreaterThan(0);
  expect(still.presented).toBe(0);
});

// At a moment without effects: those do not move to another layout.
test('the engine follows a resize', async ({ page, context }) => {
  await open(page, 'players=2&t=9500');
  const wide = await look(page);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForFunction(() => document.getElementById('board').width === 900);
  await page.evaluate(() => new Promise(requestAnimationFrame));   // the strings of the new layout
  await ready(page);
  const resized = await look(page);
  expect([wide.width, wide.height, resized.width, resized.height]).toEqual([1280, 720, 900, 700]);

  const fresh = await context.newPage();
  await fresh.setViewportSize({ width: 900, height: 700 });
  await open(fresh, 'players=2&t=9500');
  expect((await look(fresh)).hash).toBe(resized.hash);
});

const loseContext = (page) => page.evaluate(() => {
  window.lostCanvas = document.getElementById('board');
  window.lostCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
});

test('the engine comes back from lost contexts, but not without end', async ({ page }) => {
  await open(page, 'players=4&t=25000');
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
  const errors = await open(page, 'players=8&t=25000');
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

// An iframe that is not displayed has a window of no size, and so has the surface.
for (const query of ['scenario=playing&players=4', 'scenario=effects-combo&players=2&t=500']) {
  test(`a display hidden from the start draws once it is shown: ${query}`, async ({ page, baseURL }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/engine-smoke.html?players=1&t=0');
    await page.evaluate((src) => {
      const frame = document.createElement('iframe');
      frame.id = 'hidden'; frame.src = src; frame.style.cssText = 'display:none;position:fixed;inset:0;width:960px;height:540px';
      document.body.append(frame);
    }, `${baseURL}/?test=1&${query}`);
    const frame = await (await page.waitForSelector('#hidden', { state: 'attached' })).contentFrame();
    // By time: a frame that is not displayed has no animation frames.
    await frame.waitForFunction(() => window.__TEST__?.state().seats?.length, null, { polling: 100 });
    expect(await frame.evaluate(() => window.__TEST__.state().layout)).toEqual([]);
    await page.evaluate(() => { document.getElementById('hidden').style.display = 'block'; });
    await frame.waitForFunction(() => window.__TEST__.state().ready && window.__TEST__.state().layout.length);
    expect(errors).toEqual([]);
  });
}
