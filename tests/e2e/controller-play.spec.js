// @ts-check
const { test, expect } = require('@playwright/test');

test('all four gesture hints fit beside the touchpad on small phones', async ({page}) => {
  for (const [lang, width, height] of [['de',390,700], ['ru',280,653], ['ja',568,320], ['de',915,260]]) {
    await page.setViewportSize({width,height});
    await page.goto('/ABCD?scenario=playing&lang='+lang);
    await page.evaluate(() => document.fonts.ready);
    const hints = page.locator('#gesture-hints');
    await expect(hints.locator('svg')).toHaveCount(4);
    const fits = await hints.evaluate(el => {
      const pad = document.getElementById('touch-pad').getBoundingClientRect();
      return [...el.querySelectorAll('svg,.hint-bar-item__verb,.hint-bar-item__result')].every(item => {
        const r = item.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth &&
          r.bottom <= innerHeight && (r.right <= pad.left || r.bottom <= pad.top);
      });
    });
    expect(fits, lang+' '+width+'×'+height).toBe(true);
  }
});

test('an interrupted soft drop stops until a fresh gesture', { tag: '@smoke' }, async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/ABCD?scenario=playing');
  await page.waitForFunction(() => window.touchInput != null);
  await page.evaluate(() => {
    window.sent = [];
    window.sendToDisplay = (type, data) => window.sent.push(data?.action || type);
  });
  const drag = async () => {
    await page.mouse.move(150, 260);
    await expect(page.locator('.feedback-glow')).toHaveCount(0);
    await page.mouse.down();
    await page.mouse.move(150, 420);
    await expect(page.locator('.feedback-glow')).toBeVisible();
    expect(await page.evaluate(() => window.sent.at(-1))).toBe('soft_drop');
  };
  await drag();
  await page.evaluate(() => window.onGamePaused());
  await expect(page.locator('.feedback-glow')).toHaveCount(0);
  await page.evaluate(() => window.onGameResumed());
  await page.mouse.up();
  await page.mouse.click(150, 300);
  expect(await page.evaluate(() => window.sent.slice(-2))).toEqual(['soft_drop_end', 'rotate_cw']);

  await drag();
  await page.evaluate(() => {
    window.showScreen('gameover');
    window.onPlayerState({ lines: 1 });
  });
  await page.mouse.up();
  expect(await page.evaluate(() => [window.touchInput, window.sent.at(-1)])).toEqual([null, 'soft_drop_end']);
});

test('eight-player results show the local rank on small phones and fit on taller phones', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/ABCD?scenario=results-loser&rank=8&players=8&names=long');
  const mine = page.locator('#results-list .is-me');
  await expect(mine).toContainText('8');
  await expect(mine).toBeInViewport({ ratio: 0.99 });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ABCD?scenario=results-winner&players=8&names=long&highscores=local');
  await expect(page.locator('#results-list .result-row')).toHaveCount(8);
  await expect(page.locator('#results-list .result-row').last()).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('#new-game-btn')).toBeInViewport({ ratio: 1 });
});

test('Connecting keeps the typed name and the form in place', async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 733 });
  await page.route(/\/room\/ZZZZ/, () => {});
  await page.routeWebSocket(/ws\.hexstacker\.com/, () => {});
  await page.goto('/ZZZZ?test=1&lang=en');
  const field = page.locator('#name-input');
  const join = page.locator('#name-join-btn');
  await field.fill('Plucky Toaster');
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (const a of document.getAnimations()) if (a.effect.getTiming().iterations === 1) a.finish();
  });
  const bounds = async () => [await field.boundingBox(), await join.boundingBox()];
  const before = await bounds();
  await join.click();
  await expect(join).toHaveText('Connecting');
  await expect(field).toBeVisible();
  await expect(field).toBeDisabled();
  await expect(field).toHaveValue('Plucky Toaster');
  expect(await bounds()).toEqual(before);
});

test('countdown unlocks the same touch grid for play', async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 733 });
  const pad = page.locator('#touch-pad');
  const grid = () => pad.evaluate(el => {
    const css = getComputedStyle(el);
    return [css.backgroundImage, css.backgroundSize, css.backgroundPosition];
  });
  await page.goto('/ABCD?scenario=countdown&color=3');
  await expect(pad).toHaveCSS('pointer-events', 'none');
  const countdown = await grid();
  await page.goto('/ABCD?scenario=playing&color=3');
  await expect(pad).toHaveCSS('pointer-events', 'auto');
  expect(await grid()).toEqual(countdown);
});
