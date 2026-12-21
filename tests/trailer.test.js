'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('the welcome screen and the artwork gallery name the same trailer', () => {
  const read = name => fs.readFileSync(path.resolve(__dirname, '..', name));
  assert.equal(read('public/artwork/trailer.mp4').subarray(4, 8).toString(), 'ftyp');
  const url = file => read(file).toString().match(/src="(\/artwork\/trailer\.mp4\?v=[^"]+)"/)?.[1];
  const welcome = url('public/display/index.html');
  assert.ok(welcome);
  assert.equal(url('public/gallery-artwork.html'), welcome);
});
