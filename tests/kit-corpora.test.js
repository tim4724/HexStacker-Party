'use strict';

// These corpora hold the C++ to JavaScript that lives on: the kit, which other games
// use as it is, and JSON.stringify.

const { test } = require('node:test');
const path = require('path');
const { execFileSync } = require('node:child_process');

for (const name of ['roomflow', 'framing', 'fastlane', 'json-escape']) {
  test(`the ${name} corpus is what the JS does today`, () => {
    execFileSync(process.execPath, [path.join(__dirname, `../scripts/gen-${name}-corpus.mjs`), '--check'], { stdio: 'pipe' });
  });
}
