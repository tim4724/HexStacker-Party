#!/usr/bin/env node
'use strict';

// AirConsole store artwork. Run node artwork/generate-cover.js [highscores].
// The temporary promotion has its own file so the standard cover stays ready.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { openIconPage, renderIcon } = require('./tv-icon.js');

const stage = process.argv[2] || 'cover';
if (stage !== 'cover' && stage !== 'highscores') {
  throw new Error('Expected cover or highscores. Use generate-social.js for social artwork.');
}
const output = path.join(__dirname, stage === 'cover' ? 'cover-art.png' : 'cover-art-highscores.png');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await openIconPage(browser);
    const mode = stage === 'cover' ? 'cover' : 'cover highscores';
    fs.writeFileSync(output, await renderIcon(page, mode, 2048, 2048));
    console.log('Wrote', output);
  } finally {
    await browser.close();
  }
})();
