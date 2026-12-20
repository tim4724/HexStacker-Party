// Smoke-test the actual assembled gallery, using the same browser as capture-web.
import { chromium, expect } from '@playwright/test';
import { once } from 'node:events';
import { server } from '../../server/index.js';

const browser = await chromium.launch();
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const page = await browser.newPage();
  const errors = [], downloads = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => {
    if (req.url().includes('/shots/tours/') && req.url().endsWith('.mp4')) downloads.push(req.url());
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/gallery-tv/`);
  const films = page.locator('.films video');
  await expect(films).toHaveCount(2);
  expect(downloads).toEqual([]);
  const chapter = page.getByRole('button', { name: /Triple clear/ });
  await expect(chapter).toBeVisible();
  if (await films.first().evaluate(v => v.canPlayType('video/mp4; codecs="avc1.640028"'))) {
    await chapter.click();
    const times = () => films.evaluateAll(videos => videos.map(v => v.currentTime));
    await expect.poll(async () => Math.min(...await times()), { timeout: 15000 }).toBeGreaterThan(14);
    await page.getByRole('button', { name: 'Pause both' }).click();
    await expect.poll(() => films.evaluateAll(videos => videos.every(v => v.paused))).toBe(true);
    const [apple, android] = await times();
    expect(Math.abs(apple - android)).toBeLessThan(0.5);
    await page.getByRole('button', { name: /About \+ licenses/ }).click();
    await expect.poll(async () => Math.min(...await times())).toBeGreaterThan(71);
    console.log('Both tours play and seek together.');
  } else {
    console.log('No H.264 playback in this Chromium build. Video decoding checked by FFmpeg.');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
} finally {
  await browser.close();
  server.close();
}
