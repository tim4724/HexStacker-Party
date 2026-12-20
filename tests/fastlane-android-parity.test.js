'use strict';

// Android TV <-> web fastlane signaling guard. The packets on the DataChannel are the
// engine's (tests/fixtures/fastlane-corpus.jsonl); the WebRTC handshake is the shell's,
// and a drifted key is silent: the display just stops hearing low-latency input and
// falls back to the relay.
//
// Canonical shapes: tests/helpers/fastlane-wire.js, read off partyplug/PartyFastlane.js.
// Kotlin is read with narrow regexes over the source.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WIRE = require('./helpers/fastlane-wire.js');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const TRANSPORT = read('android/tv/src/main/java/com/hexstacker/tv/net/WebRtcFastlane.kt');

test('the signaling envelope key matches partyplug', () => {
  const m = TRANSPORT.match(/const val RTC_KEY = "([^"]+)"/);
  assert.ok(m, 'Kotlin const RTC_KEY not found');
  assert.equal(m[1], WIRE.RTC_KEY);
});

test('the signaling kinds it handles and emits are the ones the web speaks', () => {
  // Answer-only display, so a SUBSET of the web's kinds; each one it does name
  // must carry the web's payload key. (`when` branch -> first payload read.)
  const handled = [...TRANSPORT.matchAll(/"(\w+)" -> \{[\s\S]*?data\["(\w+)"\]/g)];
  assert.ok(handled.length, 'no signaling branches found in WebRtcFastlane.kt');
  for (const [, kind, payload] of handled) {
    assert.equal(payload, WIRE.EMITTED_SIGNALS[kind],
      `handled '${kind}' reads data["${payload}"]; the web sends '${WIRE.EMITTED_SIGNALS[kind]}'`);
  }

  const emitted = [...TRANSPORT.matchAll(/put\(RTC_KEY, "(\w+)"\)\s*\n\s*putJsonObject\("(\w+)"\)/g)];
  assert.ok(emitted.length, 'no signaling sends found in WebRtcFastlane.kt');
  for (const [, kind, payload] of emitted) {
    assert.ok(WIRE.HANDLED_SIGNALS.includes(kind), `emits '${kind}', which the web ignores`);
    assert.equal(payload, WIRE.EMITTED_SIGNALS[kind],
      `emits '${kind}' with "${payload}"; the web reads '${WIRE.EMITTED_SIGNALS[kind]}'`);
  }
});
