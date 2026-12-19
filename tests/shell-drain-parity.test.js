'use strict';

// The native session puts out names and each shell performs them. One it has no
// case for is dropped without a word, so every shell spells all of them out.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const strings = (source, list) =>
  source.match(new RegExp(list + '\\[\\] = \\{([^}]*)\\}'))[1].match(/\w+/g);

const OUTPUTS = read('native/session/hex/outputs.h');
// The table in the header's comment: "//   send    complete relay frames, ..."
const DRAIN_KEYS = [...OUTPUTS.matchAll(/^\/\/ {3}([a-z]+) {2,}\S/gm)].map((m) => m[1]);
const CUES = strings(OUTPUTS, 'CUE_NAMES');
const LINK_STATES = strings(read('native/session/hex/link.h'), 'LINK_STATE_NAMES');
// The scene's: lists of keys, and keys passed or set one by one.
const TEXT_KEYS = ['hud_hold', 'hud_next', 'hud_empty', 'hud_level', 'n_lines', 'ko', 'double', 'triple',
  'disconnected', 'scan_to_rejoin'];
const EVENTS = Object.fromEntries([...read('native/abi/hex.h').matchAll(/\bHEX_EV_(\w+)\s*= (\d+)/g)]
  .map((m) => [m[1], Number(m[2])]));

test('the lists are read from the native headers', () => {
  for (const key of ['send', 'link', 'rtc', 'audio', 'store', 'chrome']) assert.ok(DRAIN_KEYS.includes(key), key);
  assert.equal(CUES.length, 6);
  assert.equal(LINK_STATES.length, 5);
  assert.equal(EVENTS.REDUCED_MOTION, 18);
  const scene = read('native/scene/hex/text_slots.cc');
  for (const key of TEXT_KEYS) assert.ok(scene.includes(`"${key}"`), key + ' is no text of the scene any more');
});

test('the web performs every output', () => {
  const core = read('public/display/DisplayCore.js');
  const audio = read('public/display/DisplayAudio.js');
  const text = read('public/display/DisplayText.js');
  const ui = read('public/display/DisplayUI.js');
  const missing = [
    ...DRAIN_KEYS.filter((key) => !core.includes('out.' + key)),
    ...CUES.filter((cue) => !audio.includes(`case '${cue}'`)),
    ...LINK_STATES.filter((state) => !ui.includes(`link.state === '${state}'`)),
    ...TEXT_KEYS.filter((key) => !text.includes(`case '${key}'`)),
  ];
  assert.deepEqual(missing, []);
});

test('the web performs them in the order of outputs.h', () => {
  const core = read('public/display/DisplayCore.js');
  const at = DRAIN_KEYS.map((key) => core.indexOf('out.' + key));
  assert.deepEqual(at, at.toSorted((a, b) => a - b));
});

test('the web numbers the host events as hex.h does', () => {
  const [, table] = read('public/display/DisplayCore.js').match(/const HEX_EV = \{([^}]*)\}/);
  const web = Object.fromEntries([...table.matchAll(/(\w+): (\d+)/g)].map((m) => [m[1], Number(m[2])]));
  assert.ok(Object.keys(web).length > 0);
  for (const [name, value] of Object.entries(web)) assert.equal(value, EVENTS[name], name);
});
