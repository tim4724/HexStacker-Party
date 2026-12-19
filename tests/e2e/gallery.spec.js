// @ts-check
const { test, expect } = require('@playwright/test');

// Counts the display pages alive in the cards, on every frame: `max` at once, and
// the titles of all that have had their turn.
async function openGallery(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Chromium says so when a page holds more contexts than it may.
  page.on('console', (m) => { if (m.type() === 'error' || /WebGL contexts|CONTEXT_LOST/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const live = { max: 0, titles: new Set() };
    window.live = live;
    (function count() {
      const alive = [...document.querySelectorAll('.card iframe')].filter((f) => f.contentWindow.__TEST__);
      live.max = Math.max(live.max, alive.length);
      alive.forEach((f) => live.titles.add(f.title));
      requestAnimationFrame(count);
    })();
  });
  await page.goto('/gallery');
  return errors;
}

const ready = (page, index) => page.waitForFunction((at) => {
  const frame = [...document.querySelectorAll('.card iframe')].at(at);
  return frame.contentWindow.__TEST__?.state().ready;
}, index, { timeout: 30000 });

test('scrolling through shows every display while fewer than eight are alive', async ({ page }) => {
  test.setTimeout(120000);
  const errors = await openGallery(page);
  await ready(page, 0);
  for (let bottom = false; !bottom;) {
    bottom = await page.evaluate(() => {
      scrollBy(0, innerHeight / 2);
      return scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
    });
    // Nothing on screen that is still to come.
    await page.waitForFunction(() => [...document.querySelectorAll('.card')].every((card) => {
      const box = card.getBoundingClientRect();
      return box.top >= innerHeight || box.bottom <= 0 || card.querySelector('iframe').contentWindow.__TEST__;
    }), null, { timeout: 30000 });
  }
  await ready(page, -1);
  // And a card that had its turn comes back.
  await page.evaluate(() => scrollTo(0, 0));
  await ready(page, 0);

  const { max, titles, cards } = await page.evaluate(() => ({
    max: window.live.max, titles: window.live.titles.size, cards: document.querySelectorAll('.card').length
  }));
  expect(titles).toBe(cards);
  expect(max).toBeLessThan(8);
  expect(errors).toEqual([]);
});

test('a stored column count leaves no card on screen without a display', async ({ page }) => {
  // What the page stored while it still offered more columns than can be live.
  await page.addInitScript(() => localStorage.setItem('hex_gallery_state_v1', JSON.stringify({ displayCardsPerRow: 4 })));
  await openGallery(page);
  await page.waitForFunction(() => [...document.querySelectorAll('.card')].every((card) =>
    card.getBoundingClientRect().top >= innerHeight
      || card.querySelector('iframe').contentWindow.__TEST__?.state().ready), null, { timeout: 30000 });
});

test('a changed setting replaces the displays', async ({ page }) => {
  test.setTimeout(120000);
  const errors = await openGallery(page);
  await ready(page, 1);
  for (const language of ['de', 'fr', 'ja']) {
    await page.selectOption('#language', language);
    await ready(page, 1);
  }
  await page.selectOption('#view-as-player', '2');
  await page.waitForFunction(() => document.querySelectorAll('.card iframe')[2].contentWindow.location.search.includes('host=2'));
  await ready(page, 2);
  expect(await page.evaluate(() => window.live.max)).toBeLessThan(8);
  expect(errors).toEqual([]);
});
