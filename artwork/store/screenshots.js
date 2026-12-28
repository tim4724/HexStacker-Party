#!/usr/bin/env node
'use strict';

// Store screenshots for the App Store (Apple TV) and Google Play (Android TV) in
// every store language, built from the tvOS gallery captures (see README.md).
// Captions live in locales.json. Writes artwork/store/output/:
//   appstore/<lang>/01..07.png  captioned, 3840x2160
//   play/<lang>/01..08.png      the captioned frames minus the phone opener, plus
//                               two unaltered captures (TV quality criterion TV-G4)
//   play-feature-graphic.png    1024x500, the wide layout of the cover
//   play-tv-banner.png          1280x720, the leanback banner lockup
//   play-icon.png               512x512, the unmasked launcher badge
// Usage: node artwork/store/screenshots.js [lang ...]   (default: all languages)

const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, 'output');
const { openIconPage, renderIcon } = require('../tv-icon.js');
const LOCALES = require('./locales.json');
const shotsDir = (app) => path.join(ROOT, 'scripts/gallery/shots', app === 'en' ? 'tvos' : `tvos-${app}`);

// [output name, capture key]; the opener is a fixed composite, not a capture.
const FRAMES = [
  ['01-phone-controller', null],
  ['02-lobby', 'lobby'],
  ['03-head-to-head', 'game-2p'],
  ['04-four-players', 'game-4p'],
  ['05-eight-players', 'game-8p'],
  ['06-high-level', 'game-lv12'],
  ['07-highscores', 'results-highscores'],
];
const PLAIN = [['07-lobby-8p-plain', 'lobby-8p'], ['08-game-3p-plain', 'game-3p']];

// Outfit only covers Latin; other scripts get a macOS face.
const SCRIPT_FACE = { ja: "'Hiragino Sans', ", zh: "'PingFang SC', ", ko: "'Apple SD Gothic Neo', ", ru: 'system-ui, ' };
const SHARED = `file://${path.join(ROOT, 'public/shared')}`;

const frameHTML = (locale, caption, img) => `<!doctype html><html lang="${locale.asc}"><head><meta charset="utf-8">
<link rel="stylesheet" href="${SHARED}/fonts/outfit.css"><link rel="stylesheet" href="${SHARED}/theme.css"><style>
html,body{margin:0;width:1920px;height:1080px;overflow:hidden}
body{background:var(--bg-board);font-family:${SCRIPT_FACE[locale.app] || ''}var(--font-brand);color:var(--text-primary)}
.cap{position:absolute;top:0;left:0;right:0;height:196px;display:flex;align-items:center;justify-content:center;
  font-weight:800;font-size:70px;letter-spacing:0.005em;text-align:center;padding:0 120px;box-sizing:border-box;white-space:nowrap}
.shot{position:absolute;left:50%;top:200px;width:1480px;height:832.5px;transform:translateX(-50%);
  border-radius:22px;overflow:hidden;box-shadow:0 28px 80px rgba(0,0,0,.55),0 0 0 1.5px rgba(255,248,236,.10)}
.shot img{width:100%;height:100%;object-fit:cover;display:block}
</style></head><body><div class="cap">${caption}</div><div class="shot"><img src="file://${img}"></div></body></html>`;

// Play screenshots must omit the alpha channel that Simulator captures carry.
const flatten = (from, to) => execFileSync('magick', [from, '-background', '#141C33', '-alpha', 'remove', '-alpha', 'off', to]);

async function renderLocale(page, locale) {
  const shots = shotsDir(locale.app);
  if (!fs.existsSync(shots)) throw new Error(`no captures for ${locale.app} in ${shots}`);
  const appstore = path.join(OUT, 'appstore', locale.app);
  const play = path.join(OUT, 'play', locale.app);
  fs.mkdirSync(appstore, { recursive: true });
  fs.mkdirSync(play, { recursive: true });
  for (const [i, [name, key]] of FRAMES.entries()) {
    const img = key ? path.join(shots, `${key}.png`) : path.join(ROOT, 'artwork/gameplay-16x9.png');
    // A file:// page, so the frame may load the file:// capture and fonts.
    const html = path.join(OUT, `_frame-${locale.app}.html`);
    fs.writeFileSync(html, frameHTML(locale, locale.captions[i], img));
    await page.goto(`file://${html}`, { waitUntil: 'load' });
    fs.unlinkSync(html);
    await page.evaluate(async () => {
      await document.fonts.ready;
      // Long translations shrink to fit one line inside the gutter.
      const cap = document.querySelector('.cap');
      let size = 70;
      while (cap.scrollWidth > cap.clientWidth && size > 44) cap.style.fontSize = `${--size}px`;
    });
    await page.screenshot({ path: path.join(appstore, `${name}.png`) });
  }
  // Play: the same frames minus the phone-mockup opener (Play discourages device imagery).
  FRAMES.slice(1).forEach(([name], i) =>
    fs.copyFileSync(path.join(appstore, `${name}.png`), path.join(play, `${String(i + 1).padStart(2, '0')}${name.slice(2)}.png`)));
  for (const [name, key] of PLAIN) flatten(path.join(shots, `${key}.png`), path.join(play, `${name}.png`));
  console.log(`${locale.app}: ${FRAMES.length} App Store + ${FRAMES.length - 1 + PLAIN.length} Play screenshots`);
}

async function renderPlayGraphics(browser) {
  const feature = await browser.newPage({ viewport: { width: 1024, height: 500 } });
  await feature.goto(`file://${path.join(ROOT, 'artwork/wide-cover.html')}`);
  await feature.evaluate(() => document.fonts.ready);
  await feature.screenshot({ path: path.join(OUT, 'play-feature-graphic.png') });

  const iconPage = await openIconPage(browser);
  fs.writeFileSync(path.join(OUT, 'play-tv-banner.png'), await renderIcon(iconPage, 'banner', 1280, 720));

  // Play applies its own mask and requires RGBA even for a fully opaque icon.
  const icon = await renderIcon(iconPage, 'launcher', 512, 512);
  execFileSync('magick', ['png:-', '-strip', `PNG32:${path.join(OUT, 'play-icon.png')}`], { input: icon });
  console.log('Play feature graphic, TV banner + icon');
}

(async () => {
  const wanted = process.argv.slice(2);
  const locales = wanted.length ? LOCALES.filter((l) => wanted.includes(l.app)) : LOCALES;
  if (locales.length !== (wanted.length || LOCALES.length)) throw new Error(`unknown language in: ${wanted.join(' ')}`);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  for (const locale of locales) await renderLocale(page, locale);
  await renderPlayGraphics(browser);
  await browser.close();
  console.log(`Wrote ${OUT}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
