// Smoke-test the actual assembled gallery, using the same browser as capture-web.
import { chromium, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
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
  await expect(films).toHaveCount(3);
  await expect(page.locator('.state video')).toHaveCount(0);
  const shots = await page.locator('.state img').evaluateAll(imgs => imgs.map(img => img.getAttribute('src')));
  expect(shots.length).toBeGreaterThan(0);
  for (const src of shots) {
    const file = new URL(src, import.meta.url);
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10);
    expect(file.searchParams.get('v'), src).toBe(hash);
  }
  if (process.env.HEAD_SHA) await expect(page.locator('.legend').last()).toContainText(process.env.HEAD_SHA.slice(0, 8));
  expect(downloads).toEqual([]);
  const chapter = page.getByRole('button', { name: /Triple clear/ });
  await expect(chapter).toBeVisible();
  if (await films.first().evaluate(v => v.canPlayType('video/mp4; codecs="avc1.640028"'))) {
    await chapter.click();
    async function checkPlayback(start) {
      await expect.poll(() => films.evaluateAll((videos, at) => {
        const times = videos.map(v => v.currentTime);
        return videos.every(v => !v.paused && !v.seeking && v.currentTime > at + .5 && v.currentTime < at + 5)
          && Math.max(...times) - Math.min(...times) < .35;
      }, start), { timeout: 15000 }).toBe(true);
    }
    await checkPlayback(13);
    await page.getByRole('button', { name: 'Pause all' }).click();
    await expect.poll(() => films.evaluateAll(videos => videos.every(v => v.paused))).toBe(true);
    await page.getByRole('button', { name: /Results/ }).click();
    await checkPlayback(61);
    await page.getByRole('button', { name: /About \+ licenses/ }).click();
    await checkPlayback(71.5);
    console.log('All three tours play and seek together.');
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
