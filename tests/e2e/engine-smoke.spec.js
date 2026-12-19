// @ts-check
const { test, expect } = require('@playwright/test');

// The picture of native/render/smoke.cc, checked against what a 2D canvas makes
// of the same colours and the same PNG.
async function look(page) {
  return page.evaluate(async () => {
    const { presented, pixels } = window.smoke.shot();
    const at = (x, y) => Array.from(pixels.slice((y * 640 + x) * 4, (y * 640 + x) * 4 + 4));

    const png = new Image();
    png.src = '/display/engine/atlas-1x.png';
    await png.decode();
    const want = new OffscreenCanvas(640, 360).getContext('2d');
    want.fillStyle = '#141C33';
    want.fillRect(0, 0, 640, 360);
    want.drawImage(png, 0, 0, 256, 256, 32, 32, 256, 256);
    const expected = want.getImageData(32, 32, 256, 256).data;
    let worst = 0, painted = 0;
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const got = ((y + 32) * 640 + x + 32) * 4, i = (y * 256 + x) * 4;
      let fromBackground = 0;
      for (let c = 0; c < 3; c++) {
        worst = Math.max(worst, Math.abs(pixels[got + c] - expected[i + c]));
        fromBackground = Math.max(fromBackground, Math.abs(pixels[got + c] - at(4, 4)[c]));
      }
      if (fromBackground > 8) painted++;
    }
    return {
      presented, worst, painted,
      background: at(4, 4), solid: at(370, 100), dimmed: at(430, 100),
      textTop: at(400, 236), textBottom: at(400, 268),
      hash: new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)).join(),
    };
  });
}

function expectPicture(picture) {
  expect(picture.presented).toBe(1);
  expect(picture.background).toEqual([0x14, 0x1C, 0x33, 255]);
  // The atlas at scale 1: every texel where it belongs, blended like a canvas.
  expect(picture.painted).toBeGreaterThan(20000);
  expect(picture.worst).toBeLessThanOrEqual(3);
  // A later batch lies over an earlier one.
  expect(picture.solid).toEqual([0xFF, 0xCF, 0x55, 255]);
  expect(picture.dimmed).toEqual([0x7F, 0x67, 0x2A, 255]);
  // The text texture, row 0 on top.
  expect(picture.textTop).toEqual([255, 255, 255, 255]);
  expect(picture.textBottom).toEqual([0xFF, 0x44, 0x44, 255]);
}

test('the engine draws the atlas and comes back from a lost context', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/engine-smoke.html');
  await page.waitForFunction(() => window.smoke.ready);
  const before = await look(page);
  expectPicture(before);

  await page.evaluate(() => {
    window.lostCanvas = document.getElementById('board');
    window.lostCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
  });
  await page.waitForFunction(() => window.smoke.rebuilds === 1);
  expect(await page.evaluate(() => window.lostCanvas.isConnected)).toBe(false);
  // Building an engine on the lost context would abort the module.
  expect(await page.evaluate(() => window.smoke.attachOnLost)).toBe(0);
  const after = await look(page);
  expectPicture(after);
  expect(after.hash).toBe(before.hash);
  expect(errors).toEqual([]);
});
