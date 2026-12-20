'use strict';

// The endpoints the Android TV shell hands to the engine and to WebRTC. Everything else
// of the protocol is the engine's, which the shell links. The strings analog is
// tests/i18n-android-parity.test.js, the base URL is held to tvOS's in
// tests/protocol-swift-parity.test.js.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { RELAY_URL, STUN_URL } = require('../public/shared/protocol.js');

const PROTOCOL = fs.readFileSync(path.join(__dirname, '..',
  'android/core/src/commonMain/kotlin/com/hexstacker/core/net/Protocol.kt'), 'utf8');

function kotlinConst(name) {
  const m = PROTOCOL.match(new RegExp(`const val ${name} = "([^"]*)"`));
  assert.ok(m, `Kotlin const ${name} not found`);
  return m[1];
}

test('relay, STUN and controller endpoints mirror the web', () => {
  assert.strictEqual(kotlinConst('RELAY_URL'), RELAY_URL);
  assert.strictEqual(kotlinConst('STUN_URL'), STUN_URL);
  assert.strictEqual(kotlinConst('DEFAULT_CONTROLLER_BASE_URL'), 'https://hexstacker.com');
});
