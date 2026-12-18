#!/usr/bin/env node
'use strict';

// AirConsole store artwork. Run node artwork/generate-cover.js [highscores].
// The temporary promotion has its own file so the standard cover stays ready.
const { chromium } = require('playwright');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const stage = process.argv[2] || 'cover';
if (stage !== 'cover' && stage !== 'highscores') {
  throw new Error('Expected cover or highscores. Use generate-social.js for social artwork.');
}
const url = pathToFileURL(path.join(__dirname, 'airconsole-cover.html'));
if (stage === 'highscores') url.search = 'highscores';
const output = path.join(__dirname, stage === 'cover' ? 'cover-art.png' : 'cover-art-highscores.png');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 2048, height: 2048 } });
    let pageError;
    page.once('pageerror', error => { pageError = error; });
    await page.goto(url.href);
    await page.evaluate(async () => {
      await document.fonts.ready;
      if (!document.fonts.check('810 48px Outfit')) throw new Error('Outfit failed to load');
    });
    if (pageError) throw pageError;
    await page.screenshot({ path: output });
    console.log('Wrote', output);
  } finally {
    await browser.close();
  }
})();
