'use strict';

// The browser engine is checked in (native/scripts/build-web.sh), and nothing
// about editing native/ or a tile painter forces a rebuild: ctest replays the
// C++ sources, so it can be green while the shipped files are older.
//
// The source hash covers bytes, so a comment-only edit counts too. Finish the
// native/ edits, rebuild once, and check with `npm run check:artifact`.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p));
const REBUILD = 'run npm run build:wasm and commit public/display/engine/';

const stamp = JSON.parse(read('public/display/engine/BUILD_STAMP.json'));

test('the committed engine was built from the current native/ sources', async () => {
  const { sourceHash } = await import('../native/scripts/source-hash.mjs');
  assert.equal(stamp.sourceHash, sourceHash(ROOT),
    `hexcore.wasm is stale: ${REBUILD} (what counts: node native/scripts/source-hash.mjs --files)`);
});

test('the committed engine was built against the pinned Filament', () => {
  const pin = read('native/filament.pin').toString().match(/^FILAMENT_COMMIT=([0-9a-f]{40})$/m);
  assert.ok(pin, 'native/filament.pin has no FILAMENT_COMMIT line');
  assert.equal(stamp.filament, pin[1], REBUILD);
});

test('the committed atlas was baked from the current painters', async () => {
  const { staleAtlas } = await import('../scripts/bake-atlas.mjs');
  assert.equal(staleAtlas(), null);
});

test('the engine ships the baked atlas pages', () => {
  const pages = fs.readdirSync(path.join(ROOT, 'native/art')).filter((f) => f.endsWith('.png'));
  assert.ok(pages.length > 0, 'no atlas page in native/art');
  for (const page of pages) {
    assert.ok(read('native/art/' + page).equals(read('public/display/engine/' + page)), `${page} differs: ${REBUILD}`);
  }
});
