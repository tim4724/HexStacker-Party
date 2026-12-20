'use strict';

// Apple TV <-> web fastlane lockstep guard.
//
// WebRTCFastlane.swift hand-mirrors the signaling envelope of
// partyplug/PartyFastlane.js, which controllers speak. Nothing links them, and a
// drift is invisible: the display just ignores the offer and stays on the relay.
// The packets on the channel are the shared core's.
//
// The canonical shapes come from tests/helpers/fastlane-wire.js, which RUNS the
// real PartyFastlane rather than reading it. The Swift side is read with narrow
// regexes over the source text.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WIRE = require('./helpers/fastlane-wire.js');

const TRANSPORT = fs.readFileSync(
  path.join(__dirname, '..', 'appletv/Sources/HexStackerTV/WebRTCFastlane.swift'), 'utf8');

test('the signaling envelope key matches partyplug', () => {
  const keys = [...TRANSPORT.matchAll(/\["(__\w+)"[\]:]/g)].map((m) => m[1]);
  assert.ok(keys.length >= 3, 'the key was not found where signals are read and written');
  assert.deepEqual([...new Set(keys)], [WIRE.RTC_KEY]);
});

test('the signaling kinds it handles and emits are the ones the web speaks', () => {
  // The display is answer-only (controllers offer), so it handles and emits a SUBSET
  // of the web's bidirectional set. What must hold is that every kind it names
  // exists on the web side and carries the same payload key.
  const handled = [...TRANSPORT.matchAll(/case "(\w+)":\s*if let \w+ = data\["(\w+)"\]/g)];
  assert.deepEqual(handled.map((m) => m[1]), ['offer', 'ice']);
  for (const [, kind, payload] of handled) {
    assert.equal(payload, WIRE.EMITTED_SIGNALS[kind],
      `handled '${kind}' reads data["${payload}"]; the web sends '${WIRE.EMITTED_SIGNALS[kind]}'`);
  }

  const emitted = [...TRANSPORT.matchAll(/\["__\w+":\s*"(\w+)",\s*"(\w+)":/g)];
  assert.deepEqual(emitted.map((m) => m[1]).sort(), ['answer', 'ice']);
  for (const [, kind, payload] of emitted) {
    assert.ok(WIRE.HANDLED_SIGNALS.includes(kind), `emits '${kind}', which the web ignores`);
    assert.equal(payload, WIRE.EMITTED_SIGNALS[kind],
      `emits '${kind}' with "${payload}"; the web reads '${WIRE.EMITTED_SIGNALS[kind]}'`);
  }
});
