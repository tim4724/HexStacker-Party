// @ts-check
const { test, expect } = require('@playwright/test');

test('an interrupted soft drop stops until a fresh gesture', async ({ page }) => {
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
