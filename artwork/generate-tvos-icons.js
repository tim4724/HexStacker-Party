#!/usr/bin/env node
'use strict';

// Render the Two players badge and lobby wordmark on the moving foreground.
// The dim game pieces stay on the opaque back layer.
//   node artwork/generate-tvos-icons.js

const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const { openIconPage, renderIcon } = require('./tv-icon.js');

const ROOT = path.resolve(__dirname, '..');
const XC = path.resolve(ROOT,
  'appletv/Sources/HexStackerTV/Assets.xcassets/App Icon & Top Shelf Image.brandassets');

const ICONSTACK = path.join(XC, 'App Icon.imagestack');
const APPSTORE = path.join(XC, 'App Icon - App Store.imagestack');

const ASSETS = [
  // small App Icon — layered
  [path.join(ICONSTACK, 'Back.imagestacklayer/Content.imageset/back-400x240.png'),   'back', 400, 240],
  [path.join(ICONSTACK, 'Back.imagestacklayer/Content.imageset/back-800x480.png'),   'back', 800, 480],
  [path.join(ICONSTACK, 'Front.imagestacklayer/Content.imageset/front-400x240.png'), 'front', 400, 240],
  [path.join(ICONSTACK, 'Front.imagestacklayer/Content.imageset/front-800x480.png'), 'front', 800, 480],
  // App Store icon — layered, single scale
  [path.join(APPSTORE, 'Back.imagestacklayer/Content.imageset/appstore-back-1280x768.png'),   'back', 1280, 768],
  [path.join(APPSTORE, 'Front.imagestacklayer/Content.imageset/appstore-front-1280x768.png'), 'front', 1280, 768],
];

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await openIconPage(browser);
    for (const [dest, layer, width, height] of ASSETS) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, await renderIcon(page, layer, width, height));
      console.log('asset  ', path.relative(ROOT, dest));
    }
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
