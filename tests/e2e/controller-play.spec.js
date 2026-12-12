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
