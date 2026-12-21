'use strict';

// Run with the local dev server, e.g. PORT=4100 node artwork/generate.js.
// Capture the same deterministic three tiers and phones as the web gallery.
// No live room, network relay or independently maintained board state.
const { chromium } = require('playwright');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { PLAYER_COLORS } = require('../public/shared/theme.js');
const NAMES = ['Emma', 'Jake', 'Sofia'];
const base = 'http://localhost:' + (process.env.PORT || 4100);

async function capture(browser, route, width, height, hide) {
  const page = await browser.newPage({ viewport: {width, height}, deviceScaleFactor: 2 });
  try {
    await page.goto(base + route);
    await page.locator('#game-screen').waitFor({state: 'visible'});
    // A phone has no state() and is drawn by now.
    await page.waitForFunction(() => !window.__TEST__.state || window.__TEST__.state().ready);
    await page.addStyleTag({ content: hide + ' { visibility: hidden !important; }' });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const src = 'data:image/png;base64,' + (await page.screenshot({ animations: 'disabled' })).toString('base64');
    // Only the display lays out boards.
    const boards = await page.evaluate(() => window.__TEST__.state?.().layout.map(({plate}) => plate.x + plate.w));
    return { src, boards };
  } finally {
    await page.close();
  }
}

async function generate() {
  const browser = await chromium.launch();
  try {
    const phones = [];
    for (let i = 0; i < 3; i++) {
      const route = '/ARTW?test=1&scenario=playing&lang=en&color=' + i + '&name=' + encodeURIComponent(NAMES[i]);
      const { src } = await capture(browser, route, 320, 640, '#latency-display');
      phones.push({ src, color: PLAYER_COLORS[i] });
    }
    for (const [ratio, height] of [['2x1', 640], ['16x9', 720]]) {
      const display = await capture(browser, '/?test=1&scenario=playing&variant=tiers&lang=en',
        1280, height, '#game-toolbar, #relay-status-bar');
      const page = await browser.newPage({ viewport: {width: 1280, height}, deviceScaleFactor: 2 });
      await page.goto(pathToFileURL(path.join(__dirname, 'banner.html')).href);
      await page.evaluate(async ({display, phones}) => {
        document.querySelector('.display-img').src = display.src;
        document.querySelectorAll('.phone').forEach((phone, i) => {
          phone.style.left = display.boards[i] + 'px';
          phone.style.borderColor = phones[i].color;
          phone.querySelector('img').src = phones[i].src;
        });
        await Promise.all(Array.from(document.images, img => img.decode()));
      }, {display, phones});
      await page.screenshot({path: path.join(__dirname, 'gameplay-' + ratio + '.png')});
      await page.close();
    }
  } finally {
    await browser.close();
  }

  const source = path.join(__dirname, 'gameplay-2x1.png');
  const dest = path.resolve(__dirname, '../public/artwork/gameplay-2x1');
  for (const w of [640, 960, 1280, 2560]) {
    const output = dest + (w === 2560 ? '' : '-' + w) + '.webp';
    execFileSync('cwebp', ['-quiet', '-q', '85', '-m', '6', '-resize', String(w), '0', source, '-o', output]);
  }
  execFileSync('magick', [source, '-quality', '88', '-strip', '-interlace', 'Plane', dest + '.jpg']);
}

generate().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
