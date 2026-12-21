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

test('the browser paints named pages with no image bytes and checks the canvas dimensions', async t => {
  const { core, withText, boot, error } = await loadHexCore();
  global.document = { querySelector: () => ({ getContext: () => ({}) }) };
  t.after(() => { delete global.document; });
  boot({});
  assert.equal(withText('#board', at => core._hex_surface(at, 1920, 1080, 1, 0, 0, 0, 0)), 1);
  const load = name => withText(name, id => core._hex_asset(id, 0, 0));
  const calls = [];
  let canvas;
  core.paintAtlas = name => { calls.push(name); return canvas; };
  assert.equal(load('unknown'), 0);
  assert.match(error(), /unknown atlas/);
  assert.equal(withText('atlas-1x', id => core._hex_asset(id, id, 1)), 0);
  assert.deepEqual(calls, []);
  assert.equal(load('atlas-1x'), 0);
  assert.match(error(), /paint atlas/);
  canvas = { width: 1024, height: 1638 };
  assert.equal(load('atlas-1x'), 1);
  assert.equal(load('atlas-full'), 0);
  canvas = { width: 2048, height: 2104 };
  assert.equal(load('atlas-full'), 1);
  assert.deepEqual(calls, ['atlas-1x', 'atlas-1x', 'atlas-full', 'atlas-full']);
  const log = t.mock.method(console, 'error', () => {});
  core.paintAtlas = () => { throw new Error('canvas unavailable'); };
  assert.equal(load('atlas-full'), 0);
  assert.equal(log.mock.callCount(), 1);
  core.paintAtlas = () => canvas;
  assert.equal(load('atlas-full'), 1);
});

test('without a surface the renderer takes nothing and breaks nothing', async (t) => {
  const { core, withBytes, withText, boot, error } = await loadHexCore();
  assert.throws(() => boot({ platform: 'ps5' }), /unknown platform/);
  boot({});
  assert.equal(core._hex_surface(0, 0, 0, 1, 0, 0, 0, 0), 1);
  assert.equal(withText('atlas-1x', name => core._hex_asset(name, 0, 0)), 0);
  assert.match(error(), /surface/);
  withBytes(new Uint8Array(4), (at) => core._hex_text(1, 1, 1, 0, at));
  global.document = { querySelector: () => null };
  t.after(() => { delete global.document; });
  assert.equal(withText('#board', (at) => core._hex_surface(at, 1280, 720, 1, 0, 0, 0, 0)), 0);
  assert.match(error(), /2D context/);
});

test('a socket stuck opening is retried even with a large platform clock', async () => {
  const d = await loadHexCore();
  d.boot({});
  d.drain();
  const start = 123456789;
  d.frame(start);
  assert.deepEqual(d.drain(), {});
  d.frame(start + 8100);
  assert.deepEqual(d.drain().link, [{op:'close'}]);
  d.frame(start + 9200);
  assert.equal(d.drain().link[0].op, 'open');
});

test('a waiting phone gets a lobby after a paused countdown or results lose every participant', async () => {
  for (const phase of ['countdown', 'results', 'returning']) {
    const d = await loadHexCore();
    d.boot({});
    d.drain();
    let time = 0;
    const peers = new Set();
    function relay(frame) {
      d.receive('relay', 0, JSON.stringify(frame), time);
      d.drain();
    }
    const send = (from, type, fields = {}) => relay({type:'message', from, data:{type, ...fields}});
    function join(index) {
      peers.add(index);
      relay({type:'peer_joined', index});
      send(index, 'hello', {name:'Player' + index});
    }
    function leave(index) {
      peers.delete(index);
      relay({type:'peer_left', index});
    }
    function advance(ms) {
      const end = time + ms;
      while (time < end) {
        time += 20;
        if (d.frame(time)) d.drain();
        if (time % 1000 === 0) {
          send(0, '_heartbeat');
          for (const id of peers) send(id, 'ping', {t:time});
        }
      }
    }
    d.event(EVENTS.socket_open, 0, time);
    d.drain();
    relay({type:'created', room:'ABCD', index:0});
    join(1);
    if (phase === 'results') join(2);
    send(1, 'start_game');
    if (phase === 'results') {
      advance(4500);
      leave(2);
      for (let n = 0; n < 35 && !d.state().ended; n++) {
        send(1, 'input', {action:'hard_drop'});
        advance(200);
      }
      assert.equal(d.state().roomState, 'results');
    } else {
      send(1, 'pause_game');
    }
    leave(1);
    join(3);
    advance(3000);
    assert.equal(d.state().snapshot.hostPeerIndex, null);
    if (phase === 'returning') join(1);
    advance(5000);
    if (phase === 'returning') {
      assert.equal(d.state().pauseReason, 'manual');
      assert.equal(d.state().snapshot.hostPeerIndex, 1);
    } else {
      assert.equal(d.state().roomState, 'lobby');
      assert.equal(d.state().snapshot.hostPeerIndex, 3);
      assert.deepEqual(d.state().order, [3]);
    }
  }
});
