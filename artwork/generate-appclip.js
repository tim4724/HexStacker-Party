#!/usr/bin/env node
'use strict';

// Renders the iOS App Clip card (Apple's 3000x2000 header image): a four-player match with
// its phones, laid out by the display itself at 3:2. The launcher repo uploads it to App
// Store Connect from its store/appclip/.
// Run with the local dev server, e.g. PORT=4100 node artwork/generate-appclip.js.

const { chromium } = require('playwright');
const path = require('node:path');
const { capturePhones, renderBanner } = require('./generate.js');

// Four boards fill the width at 3:2 but not the height: move them up, and let larger
// phones take the room below.
const CSS = `
  body { overflow: hidden; }
  .display-img { margin-top: -64px; }
  .phone { width: 120px; margin-left: -132px; bottom: 40px; border-radius: 22px; }`;

(async () => {
  const browser = await chromium.launch();
  try {
    const phones = await capturePhones(browser, 4);
    await renderBanner(browser, phones, 'variant=topshelf&adclip=1', 1200, 800, 2.5,
      path.join(__dirname, 'hexstacker-appclip-3000x2000.png'), CSS);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
