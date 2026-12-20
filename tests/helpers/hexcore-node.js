'use strict';

// The browser engine as it ships (public/display/engine/), in Node and without a
// surface: everything but the picture. One module per display, as there is one
// per page. What the calls mean is in native/abi/hex.h.

const createHexCore = require('../../public/display/engine/hexcore.js');

const HEX_OUT = 1 << 16;
const SOURCES = { relay: 0, lane: 1 };
const REPLY_CAPACITY = 4096;

async function loadHexCore() {
  const core = await createHexCore();
  const withBytes = (bytes, call) => {
    const at = core._malloc(bytes.length);
    core.HEAPU8.set(bytes, at);
    try { return call(at, bytes.length); } finally { core._free(at); }
  };
  const withText = (text, call) => withBytes(Buffer.from(text + '\0'), call);
  const read = (call) => JSON.parse(core.UTF8ToString(call()));
  const error = () => core.UTF8ToString(core._hex_error());
  const reply = core._malloc(REPLY_CAPACITY);

  return {
    core,
    withBytes,
    withText,
    error,
    boot(config) {
      const defaults = {
        platform: 'web', relayUrl: 'wss://ws.hexstacker.com', baseUrl: 'https://hexstacker.com', entropy: '0'.repeat(64)
      };
      if (!withText(JSON.stringify({ ...defaults, ...config }), core._hex_boot)) throw new Error(error());
    },
    fixture(scenario) {
      if (!withText(JSON.stringify(scenario), core._hex_fixture)) throw new Error(error());
    },
    // These three say whether there is something to drain; receive() has the reply too.
    frame: (now) => !!(core._hex_frame(now) & HEX_OUT),
    event: (event, arg, now) => !!(core._hex_event(event, arg, now) & HEX_OUT),
    receive(source, peer, text, now) {
      const result = withBytes(Buffer.from(text), (at, length) => (
        core._hex_in(SOURCES[source], peer, at, length, now, reply, REPLY_CAPACITY)));
      return { out: !!(result & HEX_OUT), reply: Buffer.from(core.HEAPU8.slice(reply, reply + (result & 0xFFFF))).toString() };
    },
    drain: () => read(core._hex_drain),
    state: () => read(core._hex_state),
    perf: () => read(core._hex_perf)
  };
}

module.exports = { loadHexCore };
