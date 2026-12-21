// @ts-check
const { test, expect } = require('@playwright/test');

const errorsOf = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
};
const ready = (page, index) => page.waitForFunction((at) => {
  const frame = [...document.querySelectorAll('.card iframe')].at(at);
  return frame.contentWindow.__TEST__?.state().ready;
}, index, { timeout: 30000 });

test('the TV gallery tour shows each scene and recovers from both disconnects', async ({ page, baseURL }) => {
  test.setTimeout(120000);
  const { playWebTour } = await import('../../scripts/gallery/web-tour.mjs');
  const errors = errorsOf(page);
  const sockets = [];
  page.on('websocket', socket => sockets.push(socket.url()));
  await playWebTour(page, baseURL);
  expect(sockets).toEqual([]);
  expect(errors).toEqual([]);
});

test('every display of the gallery is drawn once it has come near', async ({ page }) => {
  test.setTimeout(120000);
  const errors = errorsOf(page);
  await page.goto('/gallery');
  const cards = await page.locator('.card').count();
  expect(cards).toBeGreaterThan(10);
  for (let i = 0; i < cards; i++) {
    await page.locator('.card').nth(i).scrollIntoViewIfNeeded();
    await ready(page, i);
  }
  expect(errors).toEqual([]);
});

test('a changed setting replaces the displays', async ({ page }) => {
  test.setTimeout(120000);
  // Not what the console says: a display that is replaced while it loads loses its requests.
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/gallery');
  await ready(page, 1);
  for (const language of ['de', 'fr', 'ja']) {
    await page.selectOption('#language', language);
    await page.waitForFunction((lang) => [...document.querySelectorAll('.card iframe')][1].contentWindow.location.search.includes('lang=' + lang), language, { timeout: 30000 });
    await ready(page, 1);
  }
  await page.selectOption('#view-as-player', '2');
  await page.waitForFunction(() => document.querySelectorAll('.card iframe')[2].contentWindow.location.search.includes('host=2'), null, { timeout: 30000 });
  await ready(page, 2);
  expect(errors).toEqual([]);
});
