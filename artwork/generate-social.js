#!/usr/bin/env node
'use strict';

// The wide layout of the AirConsole art shares the shipped web wordmark.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const SOCIAL_WIDTH = 1280;
const SOCIAL_HEIGHT = 640;
const ARTWORK_DIR = __dirname;
const COVER = path.resolve(ARTWORK_DIR, 'airconsole-cover.html');
const OUTPUT = path.resolve(ARTWORK_DIR, '..', 'public', 'artwork', 'social-preview.png');

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: SOCIAL_WIDTH, height: SOCIAL_HEIGHT },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  let pageError;
  page.once('pageerror', error => { pageError = error; });
  await page.goto(require('node:url').pathToFileURL(COVER).href);
  await page.evaluate(() => document.fonts.ready);
  if (pageError) throw pageError;
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  await page.screenshot({ path: OUTPUT });
  await browser.close();
  console.log(`Wrote ${OUTPUT} (${SOCIAL_WIDTH}x${SOCIAL_HEIGHT} @2x)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
