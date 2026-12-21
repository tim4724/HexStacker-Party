'use strict';

// No ctest links the module the browser gets, so here the committed one runs, through
// the exports a page uses. What it has to answer is native/test/session_check.cc's
// business, whose recordings these are.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadHexCore } = require('./helpers/hexcore-node');

const ROOT = path.join(__dirname, '..');
const header = fs.readFileSync(path.join(ROOT, 'native/abi/hex.h'), 'utf8');
const EXPORTS = Array.from(header.matchAll(/^HEX_ABI .*?(hex_\w+)\(/gm), (m) => m[1]);
const EVENTS = Object.fromEntries(Array.from(header.matchAll(/HEX_EV_(\w+)\s*=\s*(\d+)/g), (m) => [m[1].toLowerCase(), +m[2]]));

test('the engine exports hex.h, and nothing else of ours', async () => {
  const { core } = await loadHexCore();
  assert.equal(EXPORTS.length, 12);
  assert.deepEqual(Object.keys(core).filter((name) => name.startsWith('_hex_')).sort(), EXPORTS.map((name) => '_' + name).sort());
});

// A recording's `out` from a drain: frames parsed, clientIds numbered as they come, the
// pong of a relay frame among the sends, and no document in which only the rtt moved.
async function play(name) {
  const lines = fs.readFileSync(path.join(ROOT, 'tests/fixtures/session', name + '.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const { platform, seed, stored } = lines.shift();
  const display = await loadHexCore();
  display.boot({ platform, stored, entropy: seed.toString(16).padStart(8, '0') + '7'.repeat(56) });

  const clientIds = [];
  let shown;
  const drained = () => {
    const out = display.drain();
    if (out.send) out.send = out.send.map((text) => {
      const frame = JSON.parse(text);
      if (!frame.clientId) return frame;
      if (!clientIds.includes(frame.clientId)) clientIds.push(frame.clientId);
      return { ...frame, clientId: '#' + (clientIds.indexOf(frame.clientId) + 1) };
    });
    if (out.chrome) {
      out.chrome.relay.rtt = null;
      const document = JSON.stringify(out.chrome);
      if (document === shown) delete out.chrome;
      shown = document;
    }
    return out;
  };

  for (const { t, in: input, out: expected } of lines) {
    const [kind, value] = Object.entries(input)[0];
    let out = {}, answer = '';
    if (kind === 'jump') continue;
    else if (kind === 'boot') out = drained();
    else if (kind === 'frame') out = display.frame(t) ? drained() : {};
    else if (kind === 'tick') out = display.event(EVENTS.tick, 0, t) ? drained() : {};
    else if (kind === 'event') {
      // A timer that is due asks for the socket which then opens.
      const before = value[0] === 'socket_open' && display.event(EVENTS.tick, 0, t) ? drained() : {};
      out = { ...before, ...(display.event(EVENTS[value[0]], value[1], t) ? drained() : {}) };
    } else {
      const result = kind === 'lane' ? display.receive('lane', value[0], value[1], t) : display.receive('relay', 0, value, t);
      answer = result.reply;
      out = result.out ? drained() : {};
    }
    if (answer && kind === 'lane') out.reply = answer;
    else if (answer) (out.send ||= []).push(JSON.parse(answer));
    if (expected.chrome) expected.chrome.relay.rtt = null;
    assert.deepEqual(out, expected, `${name}, t=${t}, ${JSON.stringify(input)}`);
  }
  return display;
}

for (const name of ['lanes', 'solo-play-again', 'airconsole-hold', 'lobby-hello-timeout']) {
  test(`the engine plays the recorded session ${name}`, async () => {
    const display = await play(name);
    assert.equal(display.error(), '');
    assert.ok(display.perf().presented === 0);
  });
}

test('a gallery screen reaches the chrome and the state', async () => {
  const display = await loadHexCore();
  display.boot({});
  display.fixture({ scenario: 'results', players: 4, names: 'long' });
  assert.ok(display.frame(16));
  const out = display.drain();
  assert.deepEqual(Object.keys(out), ['chrome']);
  assert.equal(out.chrome.results.rows.length, 4);
  const state = display.state();
  assert.equal(state.ended, true);
  // Without a surface there is no layout, and no picture to wait for.
  assert.deepEqual([state.layout, state.ready], [[], false]);
  assert.throws(() => display.fixture({ scenario: 'no such' }), /no such scenario/);
});

test('without a surface the renderer takes nothing and breaks nothing', async (t) => {
  const { core, withBytes, withText, boot, error } = await loadHexCore();
  assert.throws(() => boot({ platform: 'ps5' }), /unknown platform/);
  boot({});
  assert.equal(core._hex_surface(0, 0, 0, 1, 0, 0, 0, 0), 1);
  const page = fs.readFileSync(path.join(ROOT, 'public/display/engine/atlas-1x.png'));
  assert.equal(withText('atlas-1x', (name) => withBytes(page, (at, length) => core._hex_asset(name, at, length))), 0);
  assert.match(error(), /surface/);
  withBytes(new Uint8Array(4), (at) => core._hex_text(1, 1, 1, 0, at));
  global.document = { querySelector: () => null };
  t.after(() => { delete global.document; });
  assert.equal(withText('#board', (at) => core._hex_surface(at, 1280, 720, 1, 0, 0, 0, 0)), 0);
  assert.match(error(), /2D context/);
});
