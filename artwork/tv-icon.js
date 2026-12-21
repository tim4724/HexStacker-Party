'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The tvOS layers, Android launcher, Play banner and AirConsole cover share a
// single composition.
// Load both Outfit weights before a screenshot can capture fallback text.
async function openIconPage(browser) {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(path.join(__dirname, 'tvos-icon.html')).href);
  await page.evaluate(async () => {
    if (!window.__TVOS_READY__) throw new Error('TV icon renderer failed to load');
    for (const weight of [810, 850]) {
      const faces = await document.fonts.load(weight + ' 100px Outfit');
      if (!faces.length) throw new Error('Missing Outfit font');
    }
    await document.fonts.ready;
  });
  return page;
}

async function renderIcon(page, mode, width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate(mode => prepareIcon(mode), mode);
  return page.screenshot({ omitBackground: !/back|banner|cover/.test(mode) });
}

module.exports = { openIconPage, renderIcon };
