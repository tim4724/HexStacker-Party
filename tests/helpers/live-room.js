'use strict';

// A room of the shipped core with a relay and controllers that are nothing but their
// frames. What the display publishes is snapshot().

const { loadHexCore } = require('./hexcore-node.js');

const TICK = 0, SOCKET_OPEN = 1, START = 5, LOBBY = 6;   // native/abi/hex.h
const STEP_MS = 100;
const SETTLE_MS = 600;                                   // longer than a publish is held back

async function liveRoom() {
  const core = await loadHexCore();
  const present = new Set();
  let now = 0, published = null, document = null;

  const relay = (frame) => core.receive('relay', 0, JSON.stringify(frame), now);
  function drain() {
    const out = core.drain();
    if (out.chrome) document = out.chrome;
    for (const frame of (out.send || []).map((text) => JSON.parse(text))) {
      if (frame.type === 'set_state') published = frame.data;
      else if (frame.type === 'send' && frame.to === 0) relay({ type: 'message', from: 0, data: frame.data });
    }
  }
  const room = {
    // What a controller says, and the same for "I am still here".
    say(peer, data) {
      relay({ type: 'message', from: peer, data });
      drain();
    },
    wait(ms = SETTLE_MS) {
      for (const end = now + ms; now < end;) {
        now += STEP_MS;
        present.forEach((peer) => room.say(peer, { type: 'ping', t: now }));
        core.frame(now);
        core.event(TICK, 0, now);
        drain();
      }
    },
    // `hello` null: the relay has announced the peer, who has not spoken yet.
    join(peer, hello) {
      relay({ type: 'peer_joined', index: peer });
      if (hello) {
        present.add(peer);
        room.say(peer, { type: 'hello', ...hello });
      }
      room.wait();
    },
    leave(peer) {
      present.delete(peer);
      relay({ type: 'peer_left', index: peer });
      room.wait();
    },
    start() {
      core.event(START, 0, now);
      drain();
    },
    play() {
      room.start();
      while (published.roomState !== 'playing') room.wait(STEP_MS);
    },
    lobby() {
      core.event(LOBBY, 0, now);
      room.wait();
    },
    // Piles up until the board is full.
    knockOut(peer) {
      for (let drops = 0; published.players[peer].alive !== false && published.roomState === 'playing'; drops++) {
        if (drops > 100) throw new Error(`peer ${peer} does not go down`);
        room.say(peer, { type: 'input', action: 'hard_drop' });
        room.wait(2 * STEP_MS);   // a faster repeat is swallowed
      }
    },
    snapshot: () => published,
    chrome: () => document
  };

  core.boot({});
  drain();
  core.event(SOCKET_OPEN, 0, now);
  relay({ type: 'created', room: 'TEST', instance: '', region: '' });
  // Nothing publishes before somebody is here.
  relay({ type: 'peer_joined', index: 1 });
  relay({ type: 'peer_left', index: 1 });
  drain();
  return room;
}

module.exports = { liveRoom };
