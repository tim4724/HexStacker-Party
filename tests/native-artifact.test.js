'use strict';

// The browser engine is checked in. CI and check:artifact must catch a stale
// commit even when local auto-rebuilds and ctest have passed.
//
// The source hash covers bytes, so a comment-only edit counts too. Finish the
// native/ edits, rebuild once, and check with `npm run check:artifact`.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ENGINE_ASSETS } = require('../scripts/render-shell.js');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p));
const REBUILD = 'run npm run build:wasm and commit public/display/engine/';

const stamp = JSON.parse(read('public/display/engine/BUILD_STAMP.json'));

test('the committed engine was built from the current native/ sources', async () => {
  const { sourceHash } = await import('../native/scripts/source-hash.mjs');
  assert.equal(stamp.sourceHash, sourceHash(ROOT),
    `hexcore.wasm is stale: ${REBUILD} (what counts: node native/scripts/source-hash.mjs --files)`);
});

test('the committed atlas was baked from the current painters', async () => {
  const { staleAtlas } = await import('../scripts/bake-atlas.mjs');
  assert.equal(staleAtlas(), null);
});

test('only the TV apps package sprite sheets', () => {
  const sheets = dir => fs.readdirSync(path.join(ROOT, dir)).filter(f => f.startsWith('atlas-')).sort();
  assert.deepEqual(sheets('native/art'), ['atlas-1x.zst', 'atlas-full.zst']);
  assert.deepEqual(sheets('public/display/engine'), []);
  assert.deepEqual(ENGINE_ASSETS, ['hexcore.wasm']);
});

test('each engine carries the notices for the code it ships', () => {
  const web = read('public/display/engine-licenses.txt').toString();
  assert.equal(web.trim(), 'double-conversion\n\n' + read('native/vendor/double-conversion/LICENSE').toString().trim(), REBUILD);
  const license = read('native/vendor/zstd/LICENSE').toString().trim();
  assert.equal(read('android/tv/src/main/res/raw/license_zstd.txt').toString().trim(), license);
  const swift = read('appletv/Sources/HexStackerTV/LicensesView.swift').toString();
  assert.ok(swift.replace(/^    /gm, '').includes(license));
});
