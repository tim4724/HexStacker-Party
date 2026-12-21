// @ts-check
const { test, expect } = require('@playwright/test');

const BACKGROUND = [0x14, 0x1C, 0x33];

async function open(page, query) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/engine-smoke.html?${query}`);
  await ready(page);
  return errors;
}
const ready = (page) => page.waitForFunction(() => window.smoke?.ready);

// What is on the surface. `band`: painted pixels near the names and timer, in the
// top `header` of the height.
// `boards`: the share of the rest that is not background.
// `hash`: of the part in `box`, left, top, width and height. `outside`: painted pixels
// around it.
async function look(page, box, header = .06) {
  return page.evaluate(async ([background, box, header]) => {
    const { presented, width, height, pixels } = window.smoke.shot();
    const [left, top, w, h] = box || [0, 0, width, height];
    const part = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) part.set(pixels.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4), y * w * 4);
    const strip = Math.floor(height * header);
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
  }, [BACKGROUND, box, header]);
}

// One per style tier. After 25 s every board holds tiles.
for (const [players, level, least, header] of [[1, 11, .15, .06], [4, 6, .45, .12], [8, 1, .3, .06]]) {
  test(`the engine draws ${players} board(s) at level ${level}, with text`, async ({ page }) => {
    const errors = await open(page, `players=${players}&level=${level}&t=25000`);
    const picture = await look(page, undefined, header);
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
      [0xFF4444, 125, 395, 225, 456],    // KO on board 1
      [0xFFF5DF, 661, 96, 929, 120],     // Hold and Next on board 3
      [0x00FFE5, 1050, 490, 1120, 580],  // the falling piece on board 4
      [0x7CFF00, 40, 172, 309, 670]      // the tiles of board 1, bright only without the dim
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

test('moving an inset area moves the same picture without a second margin', async ({ page, context }) => {
  await open(page, 'players=4&t=25000&safe=96,54,160,26');
  const inset = await look(page, [96, 54, 1024, 640]);
  expect(inset.outside).toBe(0);
  // The same 1024 x 640 safe area centred on the screen. Both sets of
  // insets already cover the game's minimum 2.5% screen margin.
  const centred = await context.newPage();
  await open(centred, 'players=4&t=25000&safe=128,40,128,40');
  // Elsewhere on the canvas a browser may round a few mixed pixels the other way.
  const pixels = (p, left, top) => p.evaluate(([x, y]) => {
    const { width, pixels: all } = window.smoke.shot();
    return Array.from({ length: 640 }, (_, row) => all.slice(((y + row) * width + x) * 4, ((y + row) * width + x + 1024) * 4).join()).join();
  }, [left, top]).then((text) => text.split(','));
  const [moved, own] = await Promise.all([pixels(page, 96, 54), pixels(centred, 128, 40)]);
  expect(own.length).toBe(1024 * 640 * 4);
  expect(own.filter((v, i) => Math.abs(+v - +moved[i]) > 2).length).toBeLessThan(10);
});

test('the canvas paints only the requested sheet when crossing the resolution threshold', async ({ page }) => {
  const errors = await open(page, 'players=1&t=25000');
  const before = await look(page);
  for (const [width, height] of [[2560, 1440], [3000, 1600], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(w => document.getElementById('board').width === w, width);
    await ready(page);
  }
  expect(await page.evaluate(() => window.smoke.pages)).toEqual(['atlas-1x', 'atlas-full', 'atlas-1x']);
  expect((await look(page)).hash).toBe(before.hash);
  expect(errors).toEqual([]);
});

test('a frozen match draws nothing, a running one every frame', async ({ page }) => {
  await open(page, 'players=2&t=25000');
  // Level 1 without a gap to pulse and without garbage: nothing a clock moves.
  // Since the last call, so it is asked once for each.
  const perf = () => page.evaluate(async () => {
    window.smoke.perf();
    for (let i = 0; i < 20; i++) await new Promise(requestAnimationFrame);
    return window.smoke.perf();
  });
  const still = await perf();
  await open(page, 'players=2');
  expect((await perf()).presented).toBeGreaterThan(5);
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

test('twenty new surfaces show the same picture and leak no memory', async ({ page }) => {
  const errors = await open(page, 'players=8&t=25000');
  const before = await look(page);
  let warm = 0;
  for (let n = 1; n <= 20; n++) {
    await page.evaluate(() => window.smoke.restart());
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await ready(page);
    if (n === 3) warm = await page.evaluate(() => window.smoke.heap());
  }
  expect((await look(page)).hash).toBe(before.hash);
  // The text and geometry buffers should be reusable across surfaces.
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
