'use strict';

// Run with the local dev server, e.g. PORT=4100 node artwork/generate.js.
// Capture the deterministic four-player match of the Top Shelf images and its phones.
// No live room, network relay or independently maintained board state.
const { chromium } = require('playwright');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { PLAYER_COLORS } = require('../public/shared/theme.js');
const NAMES = ['Emma', 'Jake', 'Sofia', 'Liam'];
const base = 'http://localhost:' + (process.env.PORT || 4100);

async function capture(browser, route, width, height, hide, scale = 2) {
  const page = await browser.newPage({ viewport: {width, height}, deviceScaleFactor: scale });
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

async function capturePhones(browser, count) {
  const phones = [];
  for (let i = 0; i < count; i++) {
    const route = '/ARTW?test=1&scenario=playing&lang=en&color=' + i + '&name=' + encodeURIComponent(NAMES[i]);
    const { src } = await capture(browser, route, 320, 640, '#latency-display');
    phones.push({ src, color: PLAYER_COLORS[i] });
  }
  return phones;
}

// The boards of a playing scenario with a phone at each.
async function renderBanner(browser, phones, query, width, height, scale, dest, css = '') {
  const display = await capture(browser, '/?test=1&scenario=playing&lang=en&' + query,
    width, height, '#game-toolbar, #relay-status-bar', scale);
  const page = await browser.newPage({ viewport: {width, height}, deviceScaleFactor: scale });
  await page.goto(pathToFileURL(path.join(__dirname, 'banner.html')).href);
  if (css) await page.addStyleTag({ content: css });
  await page.evaluate(async ({display, phones}) => {
    document.querySelector('.display-img').src = display.src;
    const overhang = Math.min(52, (innerWidth - display.boards.at(-1)) / 2);
    phones.forEach(({src, color}, i) => {
      const phone = document.createElement('div');
      phone.className = 'phone';
      phone.style.left = display.boards[i] + overhang + 'px';
      phone.style.borderColor = color;
      phone.append(Object.assign(new Image(), {src}));
      document.body.append(phone);
    });
    await Promise.all(Array.from(document.images, img => img.decode()));
  }, {display, phones});
  await page.screenshot({path: dest});
  await page.close();
}

async function generate() {
  const browser = await chromium.launch();
  try {
    const phones = await capturePhones(browser, 4);
    for (const [ratio, height] of [['2x1', 640], ['16x9', 720]]) {
      await renderBanner(browser, phones, 'variant=topshelf&adclip=1', 1280, height, 2, path.join(__dirname, 'gameplay-' + ratio + '.png'));
    }
    // paperballoon.games stands its own phones in front of this one.
    await renderBanner(browser, [], 'variant=topshelf&adclip=1', 1280, 720, 2, path.join(__dirname, 'boards-16x9.png'));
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

if (require.main === module) {
  generate().catch(err => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = { capturePhones, renderBanner };
