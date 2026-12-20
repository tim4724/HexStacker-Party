// Records tests/fixtures/roomflow-corpus.jsonl, the oracle for the C++ RoomFlow
// (native/room/hex/room_flow), from partyplug/RoomFlow.js.
//
// RoomFlow is a clock-free state machine, so its oracle is a script trace:
//
//   line 1  {"liveness":{"graceMs":5000,"timeoutMs":3000}}, what every script runs under
//   line 2+ {"name":..,"steps":[{"op":{..},"ret":..,"digest":{..}}]}
//
// A digest is every read the display has, after the op. `players` is
// [peerIndex, joinedAt, connected, playerName] in roster (Map) order, which
// RoomCore's admitWaiting and expiredPeers expose; `list` is the join order. Events are not recorded: nothing in HexStacker listens.
//
// The random sweeps also make INVALID calls (refused transitions, unknown
// peers), because what those do is part of the contract.
//
// Usage:
//   node scripts/gen-roomflow-corpus.mjs           record
//   node scripts/gen-roomflow-corpus.mjs --check   require byte identity

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { canonicalStringify } from './lib/canonical-json.mjs';

const require = createRequire(import.meta.url);
const RoomFlow = require('../partyplug/RoomFlow.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests/fixtures/roomflow-corpus.jsonl');
const LIVENESS = { timeoutMs: 3000, graceMs: 5000 };   // roomflow_check compares them with the C++

// mulberry32
function makeRng(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// It warns on every refused transition, and the sweeps refuse plenty.
console.warn = () => {};

function runScript({ name, ops }) {
  let master = null;
  let livenessEnabled = true;
  const flow = new RoomFlow({
    masterProvider: () => master,
    liveness: { ...LIVENESS, enabledProvider: () => livenessEnabled },
  });

  const run = {
    add: (op) => flow.addPlayer(op.p, op.fields),
    remove: (op) => flow.removePlayer(op.p),
    rekey: (op) => flow.rekey(op.from, op.to),
    markDisconnected: (op) => flow.markDisconnected(op.p),
    markReconnected: (op) => flow.markReconnected(op.p),
    clearDisconnected: (op) => flow.clearDisconnected(op.t),
    transition: (op) => flow.transitionTo(op.to),
    setActiveOrder: (op) => flow.setActiveOrder(op.order),
    seen: (op) => flow.onSeen(op.p, op.t),
    isExpired: (op) => flow.isExpired(op.p, op.t),
    expiredPeers: (op) => flow.expiredPeers(op.t),
    graceTick: (op) => flow.graceTick(op.t),
    isHost: (op) => flow.isHost(op.p),
    setMaster: (op) => { master = op.p; },
    setLivenessEnabled: (op) => { livenessEnabled = op.on; },
    reset: () => flow.reset(),
  };
  const steps = ops.map((op) => {
    // Copied at once: a returned record is the live one, and later ops write to it.
    const ret = JSON.parse(JSON.stringify(run[op.op](op) ?? null));
    const digest = JSON.parse(JSON.stringify({
      state: flow.state,
      host: flow.host,
      stickyHost: flow.hostPeerIndex,
      size: flow.size,
      connectedCount: flow.connectedCount,
      players: [...flow.players.values()].map((p) => [p.peerIndex, p.joinedAt, p.connected, p.playerName]),
      list: flow.list().map((p) => p.peerIndex),
      disconnected: [...flow.players.keys()].filter((p) => flow.isDisconnected(p)),
      allParticipantsDisconnected: flow.allParticipantsDisconnected(),
      hasLateJoiners: flow.hasLateJoiners(),
    }));
    return { op, ret, digest };
  });
  return { name, steps };
}

const fields = (p) => ({ playerName: 'N' + p, playerIndex: p % 8, startLevel: 1 + (p % 15), helloSeen: p % 2 === 0 });
const add = (p) => ({ op: 'add', p, fields: fields(p) });
const to = (state) => ({ op: 'transition', to: state });

const scripts = [
  { name: 'host-election-and-sticky-reclaim', ops: [
    add(3), add(1), add(7),                     // the first joiner holds the host slot
    to('countdown'), to('playing'),
    { op: 'markDisconnected', p: 3 },           // mid-game the slot stays, the role falls back
    { op: 'markReconnected', p: 3 },            // ...and comes back
    { op: 'markDisconnected', p: 3 },
    { op: 'remove', p: 3 },                     // gone for good mid-game: still no new holder
    to('results'),                              // which is settled here
    to('lobby'),
    add(3),                                     // back in the lobby as the youngest
    { op: 'remove', p: 1 }, { op: 'remove', p: 7 }, { op: 'remove', p: 3 },
    add(5),                                     // an emptied room: the next joiner takes the slot
    { op: 'isHost', p: 5 }, { op: 'isHost', p: 3 },
  ] },
  { name: 'host-leaves-on-results', ops: [
    add(1), add(2), add(3), to('countdown'), to('playing'), add(4), to('results'),
    { op: 'markDisconnected', p: 2 },
    { op: 'remove', p: 1 },                     // 3: 2 is away and 4 sat the round out
    { op: 'remove', p: 3 },                     // only 2 is left of the round: nobody
    { op: 'markReconnected', p: 2 },
    to('lobby'),
  ] },
  { name: 'host-of-an-emptied-round', ops: [
    add(1), to('countdown'), to('playing'), { op: 'remove', p: 1 },
    to('lobby'),                                // nobody to hand the slot to: it stays with 1...
    add(2),                                     // ...so the next joiner hosts without holding it
    add(1),                                     // and gives way
  ] },
  { name: 'every-transition', ops: [
    to('lobby'), to('playing'), to('results'), to('nowhere'),
    to('countdown'), to('countdown'), to('results'), to('lobby'),
    to('countdown'), to('playing'), to('playing'), to('countdown'), to('lobby'),
    to('countdown'), to('playing'), to('results'), to('results'), to('playing'), to('lobby'),
    to('countdown'), to('playing'), to('results'), to('countdown'),
  ] },
  { name: 'late-joiner-grace', ops: [
    add(0), add(1), to('countdown'), to('playing'),
    { op: 'markDisconnected', p: 0 }, { op: 'markDisconnected', p: 1 },
    { op: 'graceTick', t: 500 },                // nobody waits, so nothing arms
    add(2),
    { op: 'graceTick', t: 1000 },               // arms for 6000
    { op: 'graceTick', t: 5999 },
    { op: 'graceTick', t: 6000 },               // fires on the deadline
    { op: 'graceTick', t: 6001 },               // once; this arms the next
    { op: 'markReconnected', p: 1 },
    { op: 'graceTick', t: 20000 },              // somebody is back: cleared
    { op: 'markDisconnected', p: 1 },
    { op: 'graceTick', t: 20001 },              // a full window again
    { op: 'graceTick', t: 25000 },
    { op: 'remove', p: 2 },                     // the one who waited left
    { op: 'graceTick', t: 25001 },
    add(2),
    { op: 'graceTick', t: 25002 },
    to('results'),                              // leaving PLAYING clears it
    { op: 'graceTick', t: 99000 },
    to('countdown'),                            // re-taken from whoever is connected: only 2
    { op: 'graceTick', t: 99001 },
    to('playing'),
    { op: 'graceTick', t: 99002 },
  ] },
  { name: 'liveness', ops: [
    add(0), add(1), add(2),                     // 2 never speaks, so it never expires
    { op: 'seen', p: 0, t: 1000 }, { op: 'seen', p: 1, t: 2000 }, { op: 'seen', p: 9, t: 2000 },
    { op: 'expiredPeers', t: 99999 },           // the lobby does not care...
    { op: 'isExpired', p: 0, t: 99999 },        // ...the peer is silent all the same
    to('countdown'),
    { op: 'isExpired', p: 0, t: 3999 },
    { op: 'isExpired', p: 0, t: 4000 },         // exactly the timeout: alive
    { op: 'isExpired', p: 0, t: 4001 },
    { op: 'isExpired', p: 9, t: 99999 },
    { op: 'expiredPeers', t: 4000 },
    { op: 'expiredPeers', t: 5000 },
    { op: 'expiredPeers', t: 5001 },
    { op: 'markDisconnected', p: 0 },           // applied: not reported again
    { op: 'expiredPeers', t: 5001 },
    { op: 'seen', p: 0, t: 6000 },              // traffic alone does not clear the flag
    { op: 'markReconnected', p: 0 },
    { op: 'expiredPeers', t: 8000 },
    { op: 'setLivenessEnabled', on: false },    // AirConsole: the SDK is the authority
    { op: 'expiredPeers', t: 99999 },
    { op: 'isExpired', p: 0, t: 99999 },
    { op: 'setLivenessEnabled', on: true },
    { op: 'expiredPeers', t: 99999 },
    { op: 'clearDisconnected', t: 99999 },      // re-stamps everyone, with no flag to clear
    { op: 'expiredPeers', t: 102999 },
    { op: 'expiredPeers', t: 103000 },          // 2 has a stamp now as well
    { op: 'remove', p: 1 }, add(1),             // a new record has no stamp
    { op: 'expiredPeers', t: 103000 },
    { op: 'seen', p: 1, t: 50 }, add(1),        // a refreshed one keeps it
    { op: 'isExpired', p: 1, t: 3051 },
  ] },
  { name: 'rekey', ops: [
    add(10), add(11), add(12),
    { op: 'seen', p: 10, t: 1000 },
    to('countdown'), to('playing'),
    { op: 'markDisconnected', p: 10 },
    add(20), { op: 'seen', p: 20, t: 9000 },
    { op: 'rekey', from: 10, to: 20 },          // replaces the placeholder, moves to the end, keeps
    { op: 'isExpired', p: 20, t: 12000 },       // its join order, the host slot and the NEWER stamp
    { op: 'isExpired', p: 20, t: 12001 },
    { op: 'seen', p: 11, t: 9500 },
    { op: 'rekey', from: 11, to: 10 },          // onto an id that was just freed; nothing to merge
    { op: 'isExpired', p: 10, t: 12500 },
    { op: 'isExpired', p: 10, t: 12501 },
    { op: 'seen', p: 12, t: 9900 }, add(30), { op: 'seen', p: 30, t: 100 },
    { op: 'rekey', from: 12, to: 30 },          // the old stamp is the newer one
    { op: 'isExpired', p: 30, t: 12900 },
    { op: 'isExpired', p: 30, t: 12901 },
    { op: 'rekey', from: 99, to: 100 },
    { op: 'rekey', from: 30, to: 30 },
    { op: 'rekey', from: 20, to: 10 },          // onto a participant: one board is lost, the order doubles
    { op: 'markDisconnected', p: 10 },
    { op: 'expiredPeers', t: 99999 },
    { op: 'clearDisconnected', t: 5000 },
    to('results'), to('lobby'),
  ] },
  { name: 'active-order', ops: [
    add(1), add(2), add(3),
    { op: 'setActiveOrder', order: [3, 2, 77] },   // unknown ids are dropped
    { op: 'markDisconnected', p: 1 },              // no restriction in the lobby
    to('countdown'),                               // replaced by the connected, in join order
    { op: 'markReconnected', p: 1 },               // the first joiner is not in it
    { op: 'setActiveOrder', order: [3, 2] },
    { op: 'markDisconnected', p: 3 }, { op: 'markDisconnected', p: 2 },
    { op: 'setActiveOrder', order: [] },           // no order, no restriction
    { op: 'setActiveOrder', order: [2, 2] },
    { op: 'remove', p: 2 },                        // one of the two goes
    to('playing'), to('results'),
  ] },
  { name: 'platform-master', ops: [
    add(1), add(2), add(3),
    { op: 'setMaster', p: 2 },                     // leads the sticky slot without moving it
    { op: 'isHost', p: 2 }, { op: 'isHost', p: 1 },
    { op: 'setMaster', p: 99 },                    // not in the room
    { op: 'setMaster', p: 3 },
    { op: 'markDisconnected', p: 3 },              // away: the slot decides
    to('countdown'),
    { op: 'markReconnected', p: 3 },               // back, but not in this round
    to('playing'), to('results'), to('lobby'),     // the lobby lifts that
    { op: 'setMaster', p: null },
    { op: 'setMaster', p: 2 },
    { op: 'reset' },
    add(1), add(2),                                // the platform's master outlives a reset
  ] },
];

// ---- seeded sweeps ----------------------------------------------------------

const SWEEP_OPS = ['add', 'add', 'add', 'remove', 'markDisconnected', 'markReconnected', 'transition', 'transition',
  'seen', 'expiredPeers', 'graceTick', 'graceTick', 'rekey', 'setActiveOrder', 'clearDisconnected', 'isExpired',
  'setMaster', 'reset'];
// Weighted towards the round, which is where most rules apply.
const SWEEP_STATES = ['lobby', 'countdown', 'countdown', 'playing', 'playing', 'results'];

function sweep(seed) {
  const random = makeRng(seed);
  const below = (n) => Math.floor(random() * n);
  const peer = () => below(8);
  let t = 0;
  const ops = [];
  for (let i = 0; i < 80; i++) {
    t += below(900);
    let op = SWEEP_OPS[below(SWEEP_OPS.length)];
    if (op === 'reset' && random() < 0.8) op = 'add';
    switch (op) {
      case 'add': { const p = peer(); ops.push({ op, p, fields: fields(below(40)) }); break; }
      case 'transition': ops.push(to(SWEEP_STATES[below(SWEEP_STATES.length)])); break;
      case 'seen': case 'isExpired': ops.push({ op, p: peer(), t }); break;
      case 'expiredPeers': case 'graceTick': case 'clearDisconnected': ops.push({ op, t }); break;
      case 'rekey': ops.push({ op, from: peer(), to: random() < 0.5 ? peer() : 8 + below(4) }); break;
      case 'setActiveOrder': ops.push({ op, order: [peer(), peer(), peer()] }); break;
      case 'setMaster': ops.push({ op, p: random() < 0.5 ? peer() : null }); break;
      case 'reset': ops.push({ op }); break;
      default: ops.push({ op, p: peer() });
    }
  }
  return { name: 'sweep-' + seed, ops };
}
for (let seed = 1; seed <= 24; seed++) scripts.push(sweep(seed));

// Nobody ticks outside the round, where a tick would clear the deadline as well.
scripts.push({ name: 'grace-does-not-outlive-the-round', ops: [
  add(0), to('countdown'), to('playing'), add(1),
  { op: 'markDisconnected', p: 0 },
  { op: 'graceTick', t: 1000 },                 // arms for 6000
  { op: 'markReconnected', p: 0 },
  to('results'), to('countdown'), to('playing'), add(2),
  { op: 'markDisconnected', p: 0 }, { op: 'markDisconnected', p: 1 },
  { op: 'graceTick', t: 99000 },                // a window of its own
  { op: 'graceTick', t: 104000 },
] });

const recorded = [{ liveness: LIVENESS }, ...scripts.map(runScript)].map(canonicalStringify).join('\n') + '\n';
if (!process.argv.includes('--check')) {
  fs.writeFileSync(OUT, recorded);
  console.log(`${OUT}: ${scripts.length} scripts`);
} else if (fs.readFileSync(OUT, 'utf8') !== recorded) {
  console.error(`${OUT} differs from a fresh recording`);
  process.exit(1);
} else {
  console.log(`roomflow corpus matches (${scripts.length} scripts)`);
}
