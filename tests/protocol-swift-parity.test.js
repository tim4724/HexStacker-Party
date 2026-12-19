'use strict';

// The addresses the Apple TV app configures the shared core with, against the
// web's own. What goes over the wire is the core's and has its corpora.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { RELAY_URL, STUN_URL } = require('../public/shared/protocol.js');

const SWIFT = fs.readFileSync(
  path.join(__dirname, '..', 'appletv/Sources/HexStackerKit/Net/Protocol.swift'), 'utf8');

test('relay, STUN and controller addresses mirror the web', () => {
  const consts = {};
  for (const m of SWIFT.matchAll(/static let (\w+) = "([^"]*)"/g)) consts[m[1]] = m[2];
  assert.deepStrictEqual(consts, {
    relayURL: RELAY_URL,
    stunURL: STUN_URL,
    // The web display derives this one from window.location.
    controllerBaseURL: 'https://hexstacker.com',
  });
});
