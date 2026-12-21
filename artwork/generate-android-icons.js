#!/usr/bin/env node
'use strict';

// Render Android TV banners and pre-adaptive launcher icons with the same
// badge and Outfit wordmark as tvOS. Needs cwebp (brew install webp).
//   node artwork/generate-android-icons.js

const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { openIconPage, renderIcon } = require('./tv-icon.js');

const ROOT = path.resolve(__dirname, '..');
const RES = path.resolve(ROOT, 'android/tv/src/main/res');

// Standard 48dp launcher ladder.
const DENSITIES = [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]];
const SHAPES = [['square', 'ic_launcher'], ['round', 'ic_launcher_round']];
// Leanback banner ladder (16:9, xhdpi baseline 320x180).
const BANNERS = [['mdpi', 160, 90], ['hdpi', 240, 135], ['xhdpi', 320, 180], ['xxhdpi', 480, 270], ['xxxhdpi', 640, 360]];

(async () => {
  execFileSync('cwebp', ['-version'], { stdio: 'ignore' });
  const browser = await chromium.launch();
  try {
    const page = await openIconPage(browser);
    async function write(density, name, mode, width, height) {
      const dest = path.join(RES, 'mipmap-' + density, name + '.webp');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const png = await renderIcon(page, mode, width, height);
      execFileSync('cwebp', ['-lossless', '-z', '9', '-quiet', '-o', dest, '--', '-'], { input: png });
      console.log('asset  ', path.relative(ROOT, dest));
    }
    for (const [density, size] of DENSITIES) {
      for (const [shape, name] of SHAPES) await write(density, name, 'launcher ' + shape, size, size);
    }
    for (const [density, w, h] of BANNERS) await write(density, 'app_banner', 'banner', w, h);
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
