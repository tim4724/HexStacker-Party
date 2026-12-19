'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('the welcome screen serves the same trailer as the QR store export', () => {
  const read = name => fs.readFileSync(path.resolve(__dirname, '..', name));
  const trailer = read('public/artwork/trailer.mp4');
  assert.equal(trailer.subarray(4, 8).toString(), 'ftyp');
  assert.ok(trailer.equals(read('artwork/ad-clip/exports/hexstacker-party-youtube-play-store.mp4')));
  const url = file => read(file).toString().match(/src="(\/artwork\/trailer\.mp4\?v=[^"]+)"/)?.[1];
  const welcome = url('public/display/index.html');
  assert.ok(welcome);
  assert.equal(url('public/gallery-artwork.html'), welcome);
});
