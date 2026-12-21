'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { brotliDecompressSync } = require('node:zlib');

test('the site precompresses the web bundles and SVGs and excludes old sprite sheets', t => {
  // Run the real production copy against a small manifest without rebuilding
  // the developer's bundles or replacing their site directory.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hex-site-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const write = (file, data) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), data);
  };
  for (const script of ['build-site', 'asset-manifest', 'render-shell']) {
    const file = 'scripts/' + script + '.js';
    write(file, fs.readFileSync(path.join(__dirname, '..', file)));
  }
  const manifest = {
    controller: { js: 'controller.0000000001.js', css: 'controller.0000000002.css' },
    display: { js: 'display.0000000003.js', css: 'display.0000000004.css' },
    'controller-ac': { js: 'controller-ac.0000000005.js' },
    'display-ac': { js: 'display-ac.0000000006.js' },
    engine: ['hexcore.0000000007.wasm'],
  };
  write('package.json', JSON.stringify({ version: '1.0.0' }));
  write('dist/web-manifest.json', JSON.stringify(manifest));
  const compressed = [
    'controller/' + manifest.controller.js, 'controller/' + manifest.controller.css,
    'display/' + manifest.display.js, 'display/' + manifest.display.css,
    'display/' + manifest.engine[0], 'shared/device-setup.svg', 'artwork/badges/apple-tv-en.svg',
  ];
  const stale = ['display/atlas-1x.aaaaaaaaaa.zst', 'display/atlas-full.bbbbbbbbbb.png', 'display/engine/atlas-full.zst'];
  for (const file of [...compressed, ...stale]) write('public/' + file, file);
  execFileSync(process.execPath, ['scripts/build-site.js'], { cwd, env: { ...process.env, APP_ENV: 'production' } });
  const output = file => path.join(cwd, 'site', file);
  for (const file of compressed) {
    assert.equal(fs.readFileSync(output(file), 'utf8'), file);
    assert.equal(brotliDecompressSync(fs.readFileSync(output(file + '.br'))).toString(), file);
  }
  for (const file of stale) assert.ok(!fs.existsSync(output(file)), file);
});
