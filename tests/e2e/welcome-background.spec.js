// @ts-check
const { test, expect } = require('@playwright/test');
const { openScenario } = require('./helpers');

/**
 * WelcomeBackground restores the boxes its pieces cover (_pieceBox)
 * instead of the whole canvas each frame. That is only correct
 * while _pieceBox bounds everything _drawPiece paints: if a piece ever draws
 * outside it, the partial repaint leaves trails. Two instances fed the same
 * pieces and random stream, one forced to repaint fully every frame, must end
 * up pixel-identical after nudging, a click-spawned extra and recycling.
 *
 * Also pins the phone landing page: the opaque device-choice overlay covers
 * the canvas, so neither the loop nor the gradient bake may run under it.
 */

// Runs in the page: steps both copies and returns the diff.
function compareRepaints({frames = 600, seed = 0} = {}) {
  /* global welcomeBg, WelcomeBackground */
  welcomeBg.stop();
  const mk = () => {
    const c = document.createElement('canvas');
    document.body.appendChild(c);
    const bg = new WelcomeBackground(c, 15, welcomeBg.gradient);
    bg.resize(welcomeBg.w, welcomeBg.h);
    return bg;
  };
  const partial = mk();
  const full = mk();
  const realRaf = window.requestAnimationFrame;
  const realRandom = Math.random;
  window.requestAnimationFrame = () => 0; // frames are driven by hand below
  // Same seed per call site on both copies: recycled and spawned shapes match.
  const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  try {
    if (seed) {
      Math.random = seeded(seed);
      partial.pool = [];
      partial._initPool();
    }
    // Pull both copies into view with identical starting positions.
    const initial = seed ? partial.pool : welcomeBg.pool;
    partial.pool = initial.map(p => ({ ...p, y: Math.abs(p.y) % welcomeBg.h, box: undefined, ext: undefined }));
    full.pool = partial.pool.map(p => ({ ...p }));
    partial._cols = full._cols = welcomeBg._cols;
    partial._nextCol = full._nextCol = 0;
    for (let f = 0; f < frames; f++) {
      const t = 1000 + f * 16.7 + (f % 7) * 3; // uneven frame times
      for (const bg of [partial, full]) {
        if (f === 100) bg.setPointer(300, 300);
        if (f === 150) { Math.random = seeded(42); bg.spawnAt(320, 200); }
        if (f === 400) bg.setPointer(null);
        if (bg === full) bg._fullRedraw = true;
        Math.random = seeded(Math.round(t));
        bg._loop(t);
      }
    }
  } finally {
    window.requestAnimationFrame = realRaf;
    Math.random = realRandom;
  }

  const a = partial.ctx.getImageData(0, 0, partial.canvas.width, partial.canvas.height).data;
  const b = full.ctx.getImageData(0, 0, full.canvas.width, full.canvas.height).data;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  // Guard against a vacuous pass: the reference frame must show pieces.
  let ink = 0;
  for (let i = 0; i < b.length; i += 4) if (b[i] !== b[0] || b[i + 1] !== b[1] || b[i + 2] !== b[2] || b[i + 3] !== b[3]) ink++;
  return { diff, ink, pieces: full.pool.length };
}

test.describe('Welcome background', () => {
  test('Scatter rests between clicks, drifts in the lobby and stops behind results', async ({ page }) => {
    await page.emulateMedia({reducedMotion:'no-preference'});
    await openScenario(page, 'bg=1&nosurface=1&scenario=welcome');
    const spawned = await page.evaluate(() => {
      const bg = window.welcomeBg;
      const idle = !bg.rafId;
      bg.spawnAt(20, 20);
      const active = !!bg.rafId;
      bg.pool.at(-1).y = bg.h + 250;
      return {idle, active};
    });
    expect(spawned).toEqual({idle:true, active:true});
    await page.waitForFunction(() => !window.welcomeBg.rafId && window.welcomeBg.extras === 0);

    const show = (screen) => page.evaluate((name) => window.__TEST__.fixture({scenario: name, players: 2}), screen);
    await show('lobby');
    await expect(page.locator('#lobby-screen')).toBeVisible();
    expect(await page.evaluate(() => !!window.welcomeBg.rafId)).toBe(true);
    await show('results');
    await expect(page.locator('#results-screen')).toBeVisible();
    expect(await page.evaluate(() => {
      const bg = window.welcomeBg;
      return !bg.rafId && !bg.running && bg.canvas.classList.contains('hidden');
    })).toBe(true);
    await page.evaluate(() => window.__TEST__.event('RESET'));
    await expect(page.locator('#welcome-screen')).toBeVisible();
    expect(await page.evaluate(() => [window.welcomeBg.running, !!window.welcomeBg.rafId])).toEqual([true, false]);
  });

  test('lobby pieces fall immediately and clicks only add pieces on the backdrop', async ({ page }) => {
    await page.emulateMedia({reducedMotion:'no-preference'});
    await openScenario(page, 'bg=1&nosurface=1&scenario=lobby&players=4');
    await page.waitForFunction(() => window.welcomeBg.pool.some(p => p.box));
    const first = await page.evaluate(() => window.welcomeBg.pool[0].y);
    await page.waitForFunction(y => window.welcomeBg.pool[0].y > y, first);
    await page.locator('#qr-code').click();
    await page.locator('.player-card').first().click();
    expect(await page.evaluate(() => window.welcomeBg.extras)).toBe(0);
    await page.mouse.click(35, 75);
    await page.waitForFunction(() => window.welcomeBg.pool.some(p => p.extra && p.box && p.x === 35 && p.y > 75));
    expect(await page.evaluate(() => window.welcomeBg.extras)).toBe(1);
    await page.emulateMedia({reducedMotion:'reduce'});
    await expect(page.locator('#bg-canvas')).toBeHidden();
    await page.mouse.click(35, 75);
    expect(await page.evaluate(() => [window.welcomeBg.extras, !!window.welcomeBg.rafId])).toEqual([1,false]);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await expect(page.locator('#bg-canvas')).toBeVisible();
    await page.locator('#start-btn').click();
    await expect(page.locator('#bg-canvas')).toBeHidden();
    expect(await page.evaluate(() => window.welcomeBg.running)).toBe(false);
  });

  test('recycling background pieces does not grow the board stamp cache', async ({ page }) => {
    await page.goto('/?test=1&bg=1&nosurface=1');
    const sizes = await page.evaluate(() => {
      const bg = window.welcomeBg;
      bg.stop();
      window.clearStampCache();
      for (let i = 0; i < 50; i++) {
        const piece = bg._recycleShape();
        piece.y = 100;
        bg._pieceBox(piece);
        bg._drawPiece(bg.ctx, piece);
      }
      const background = window._stampCache.size;
      window.getHexStamp(window.getStyleTier(6), '#ff4444', 24);
      return [background, window._stampCache.size];
    });
    expect(sizes).toEqual([0, 1]);
  });

  test('offscreen pieces leave no trails and do no further painting until visible', async ({ page }) => {
    await page.emulateMedia({reducedMotion:'no-preference'});
    await openScenario(page, 'bg=1&nosurface=1&scenario=lobby');
    await page.waitForFunction(() => window.welcomeBg?.gradientBitmap);
    const frames = await page.evaluate(() => {
      const bg = window.welcomeBg;
      bg.stop();
      const p = bg.pool[0];
      bg.pool = [p];
      p.x = bg.w / 2;
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = () => 0;
      let paints = 0, draws = 0;
      const paint = bg._paint.bind(bg);
      const draw = bg._drawPiece.bind(bg);
      bg._paint = (...args) => { paints++; paint(...args); };
      bg._drawPiece = (...args) => { draws++; draw(...args); };
      try {
        bg._loop(0);
        return [100, -500, -500, 100].map((y, i) => {
          p.y = y;
          bg._loop((i + 1) * 16);
          return [paints, draws];
        });
      } finally {
        window.requestAnimationFrame = raf;
      }
    });
    expect(frames).toEqual([[1, 1], [2, 1], [2, 1], [3, 2]]);
  });

  test('display: partial repaint over the dithered gradient matches a full repaint', async ({ page }) => {
    await page.goto('/?test=1&bg=1&nosurface=1');
    await page.waitForFunction(() => typeof welcomeBg !== 'undefined' && welcomeBg && welcomeBg.gradientBitmap);
    const r = await page.evaluate(compareRepaints);
    expect(r.ink).toBeGreaterThan(1000);
    expect(r.diff).toBe(0);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true });

    test('controller: partial repaint on a transparent canvas matches a full repaint', async ({ page }) => {
      await page.goto('/GALLERY?test=1&bg=1&scenario=lobby-host');
      await page.waitForFunction(() => typeof welcomeBg !== 'undefined' && welcomeBg && welcomeBg.w > 0);
      // This exact arrangement exposed a clip-dependent edge colour at DPR 2.625.
      const edges = await page.evaluate(compareRepaints, {seed:56, frames:5});
      expect(edges.diff).toBe(0);
      expect(edges.ink).toBeGreaterThan(1000);
      const r = await page.evaluate(compareRepaints);
      expect(r.ink).toBeGreaterThan(1000);
      expect(r.diff).toBe(0);
    });

    test('display: the loop and gradient bake wait under the device-choice overlay', async ({ page }) => {
      await page.goto('/?nosurface=1');
      await expect(page.locator('#device-choice')).toBeVisible();
      const state = () => page.evaluate(() => ({
        running: welcomeBg.running, ticking: !!welcomeBg.rafId, baked: !!welcomeBg.gradientBitmap,
      }));
      // Covered from the start: neither the frames nor the gradient bake run.
      await expect.poll(state).toEqual({ running: true, ticking: false, baked: false });

      await page.locator('#device-choice-continue').click();
      await expect(page.locator('#device-choice')).toBeHidden();
      await expect.poll(state).toEqual({ running: true, ticking: false, baked: true });

      await page.goBack();
      await expect(page.locator('#device-choice')).toBeVisible();
      await expect.poll(state).toEqual({ running: true, ticking: false, baked: true });
    });
  });
});
