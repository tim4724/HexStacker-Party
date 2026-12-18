'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Use the web game's own controller, typography and cover renderer. Only the
// moving finger and the projection onto each handset are added in the edit.
module.exports = async function captureArtwork(browser, baseURL, output) {
  const file = name => path.join(output, name);
  const page = await browser.newPage({
    viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, locale: 'en-US',
  });
  try {
    const phones = [];
    for (let slot = 0; slot < 5; slot++) {
      await page.goto(`${baseURL}/controller/index.html?scenario=playing&color=${slot}&lang=en`);
      await page.locator('#touch-pad').waitFor({ state: 'visible' });
      await page.addStyleTag({ content: `
        #game-top-bar { padding: 26px 12px 0 }
        .game-name-label { font-size: 34px }
        #pause-btn, #game-bottom-bar, #pad-label { display: none }
        #touch-area { padding-bottom: 20px }
      ` });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: file(`phone-${slot}.png`), animations: 'disabled' });
      phones.push(await page.evaluate(() => {
        const { left, top, right, bottom } = document.querySelector('#touch-pad').getBoundingClientRect();
        return {
          color: PLAYER_COLORS[playerColorIndex],
          pad: [left, top, right, bottom].map(x => Math.round(x * devicePixelRatio)),
          header: Math.round(document.querySelector('#game-top-bar').offsetHeight * devicePixelRatio),
        };
      }));
    }

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../../airconsole-cover.html')).href);
    await page.evaluate(() => document.fonts.ready);
    // Keep the five floating pieces in their original positions. Use the same
    // renderer to build one sprite per tile for the animated stack below.
    const { pieces, atlas, layout } = await page.evaluate(() => {
      const pieces = canvas.toDataURL();
      canvas.width = 6 * 320;
      canvas.height = 288;
      for (let i = 0; i < 6; i++) cell(320*i + 160, 144, r, i + 1);
      const atlas = canvas.toDataURL();
      canvas.remove();
      document.body.style.background = 'transparent';
      const theme = getComputedStyle(document.body);
      const layout = {
        columns, ink: theme.getPropertyValue('--bg-primary-rgb'),
        wipe: [TILE_COLORS[2], TILE_COLORS[3], TILE_COLORS[1]],
      };
      return { pieces, atlas, layout };
    });
    fs.writeFileSync(file('cover.png'), Buffer.from(pieces.split(',')[1], 'base64'));
    fs.writeFileSync(file('tiles.png'), Buffer.from(atlas.split(',')[1], 'base64'));
    fs.writeFileSync(file('layout.json'), JSON.stringify({ ...layout, phones }));
    await page.locator('h1').screenshot({ path: file('brand.png'), omitBackground: true });
    await page.evaluate(() => {
      document.body.innerHTML = '<div id="caption"></div>';
      document.querySelector('#caption').style.cssText =
        'display:inline-block;padding:8px;font:800 80px/1.2 var(--font-brand);letter-spacing:-.02em;color:var(--text-primary)';
    });
    for (const [name, text, size] of [
      ['scan', 'Scan the QR code to join', 78],
      ['play', 'Play on your TV', 90],
      ['control', 'Control it with your phone', 77],
      ['group', 'Up to 8 players', 96],
      ['link', 'hexstacker.com', 68],
    ]) {
      const caption = page.locator('#caption');
      await caption.evaluate((el, { text, size }) => {
        el.textContent = text;
        el.style.fontSize = size + 'px';
      }, { text, size });
      await caption.screenshot({ path: file(name + '.png'), omitBackground: true });
    }
  } finally {
    await page.close();
  }
};
