#!/usr/bin/env node
'use strict';

// Renders the tvOS Top Shelf images: a four-player match with its phones, laid out by
// the display itself at the shelf's own proportions. Apple's tvOS HIG wants rich,
// full-bleed key art here (vs a simple logo for the app icon).
// Run with the local dev server, e.g. PORT=4100 node artwork/generate-tvos-topshelf.js.

const { chromium } = require('playwright');
const path = require('node:path');
const { capturePhones, renderBanner } = require('./generate.js');

const XC = path.resolve(__dirname,
  '../appletv/Sources/HexStackerTV/Assets.xcassets/App Icon & Top Shelf Image.brandassets');

// [file, width, scale], all 720 points high
const ASSETS = [
  ['Top Shelf Image.imageset/topshelf-1920x720.png', 1920, 1],
  ['Top Shelf Image.imageset/topshelf-3840x1440.png', 1920, 2],
  ['Top Shelf Image Wide.imageset/topshelfwide-2320x720.png', 2320, 1],
  ['Top Shelf Image Wide.imageset/topshelfwide-4640x1440.png', 2320, 2],
];

(async () => {
  const browser = await chromium.launch();
  try {
    const phones = await capturePhones(browser, 4);
    for (const [file, width, scale] of ASSETS) {
      await renderBanner(browser, phones, 'variant=topshelf&adclip=1', width, 720, scale, path.join(XC, file));
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
