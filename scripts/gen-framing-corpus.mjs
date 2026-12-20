// Records tests/fixtures/framing-corpus.jsonl, the oracle for the C++ relay
// framing (native/room/hex/relay_frame), by driving partyplug/PartyConnection.js
// with a fake WebSocket and a fake timer. One op per line:
//
//   {"op":"encode","kind":..,<inputs>,"expect":<the frame sent>}
//   {"op":"classify","text":<what the socket delivered>,"expect":{"route":..,..}}
//   {"op":"close","code":..,"attemptBefore":..,"expect":{..}}
//   {"op":"pin","base":..,"room":..,"instance":..,"expect":<URL>}
//
// Usage:
//   node scripts/gen-framing-corpus.mjs           record
//   node scripts/gen-framing-corpus.mjs --check   require byte identity

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { canonicalStringify } from './lib/canonical-json.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests/fixtures/framing-corpus.jsonl');

let socket = null;
globalThis.WebSocket = class {
  constructor() { this.readyState = 1; this.sent = []; socket = this; }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() {}
};
let delay = null;   // of the last timer set
globalThis.setTimeout = (fn, ms) => { delay = ms; return 0; };
const PartyConnection = createRequire(import.meta.url)('../partyplug/PartyConnection.js');

const BASE = 'wss://relay.example.com';
const lines = [];
const record = (op, inputs, expect) => lines.push(canonicalStringify({ op, ...inputs, expect }));

function connect() {
  const party = new PartyConnection(BASE, { clientId: 'display-1' });
  party.connect();
  return party;
}

// ---- what goes out -----------------------------------------------------------
function encode(inputs, send) {
  send(connect());
  record('encode', inputs, socket.sent[0]);
}
encode({ kind: 'create', clientId: 'display-1', maxClients: 9 }, (p) => p.create(9));
encode({ kind: 'create', clientId: 'display-1', maxClients: 9, url: 'https://x.example.com/{room}#{instance}' },
  (p) => p.create(9, 'https://x.example.com/{room}#{instance}'));
encode({ kind: 'join', clientId: 'display-1', room: 'ROOM7' }, (p) => p.join('ROOM7'));
for (const [to, data] of [
  [2, { type: 'player_state', lines: 12 }],
  [4711, { type: 'error', message: 'Room is full "Zoë"\n' }],
  [0, { type: '_heartbeat' }],
]) encode({ kind: 'sendTo', to, data }, (p) => p.sendTo(to, data));
const snapshot = { roomState: 'lobby', hostPeerIndex: null, players: { 10: { name: 'Zoë 🏎️', color: 0 }, 2: { name: 'b', color: 1 } } };
encode({ kind: 'setState', data: snapshot }, (p) => p.setState(snapshot));
encode({ kind: 'closeRoom' }, (p) => p.closeRoom());

// ---- what comes in -----------------------------------------------------------
for (const frame of [
  { type: 'message', from: 3, data: { type: 'input', action: 'left', n: 2 } },
  { type: 'message', from: 0, data: { type: '_heartbeat' } },
  { type: 'message', from: 2, data: 'text' },
  { type: 'message', from: 2 },
  { type: 'message', data: null },
  { type: 'state', data: { roomState: 'playing', hostPeerIndex: 0 } },
  { type: 'state' },
  { type: 'created', room: 'AB12', index: 0, instance: 'shard-3' },
  { type: 'joined', room: 'AB12', index: 0, peers: [1, 4] },
  { type: 'peer_joined', index: 3 },
  { type: 'peer_left', index: 1 },
  { type: 'error', message: 'Room not found' },
  { type: 'something_new', foo: 1 },
  { type: 'Message', from: 1 },
  { type: 7 },
  { type: null },
  { noType: true },
  {},
]) classify(JSON.stringify(frame));
for (const text of ['', 'not json', '{"type":"message"', '[1,2]', '[{"type":"message"}]', '"message"', 'null', 'true', '7']) {
  classify(text);
}

function classify(text) {
  const party = connect();
  let got = { route: 'none' };
  // An absent key and an undefined one are the same thing to every handler.
  party.onMessage = (from, data) => { got = { route: 'message', from: from ?? null, data: data ?? null }; };
  party.onState = (data) => { got = { route: 'state', data: data ?? null }; };
  party.onProtocol = (type, msg) => { got = { route: 'protocol', type: type ?? null, msg }; };
  socket.onmessage({ data: text });
  record('classify', { text }, got);
}

// ---- what a close decides ------------------------------------------------------
function close(code, attemptBefore) {
  const party = connect();
  party.reconnectAttempt = attemptBefore;
  let told = null;
  party.onClose = (attempt, max, meta) => { told = { attempt, max, meta: meta || {} }; };
  delay = null;
  socket.onclose(code === null ? {} : { code });
  record('close', { code, attemptBefore }, {
    replaced: !!told.meta.replaced, roomClosed: !!told.meta.roomClosed,
    attempt: told.attempt, maxAttempts: told.max, reconnectInMs: delay,
  });
}
close(4000, 0);                  // another client took our slot
close(4000, 3);
close(4001, 0);                  // the room is gone
close(4001, 5);
for (let n = 0; n <= 6; n++) close(1006, n);   // the budget is 5
close(1000, 2);                  // a clean close is retried too
close(null, 1);                  // the host had no code

// ---- the URL a reconnect goes to -------------------------------------------------
for (const [room, instance] of [
  ['MY-ROOM', 'inst-1'],
  ['a b/c', 'i?d=1'],
  ['r#m&x=1', 's/2?a=b&c=d'],
  ["-_.!~*'()", "-_.!~*'()"],    // the characters that stay
  ['Zoë', '日本🏎'],
  ['A+B%C', 'x y+z'],
  ['', 'only-instance'],
  ['X', ''],                     // no instance: the bare URL
]) {
  const party = connect();
  party.pinInstance(BASE, room, instance);
  record('pin', { base: BASE, room, instance }, party.relayUrl);
}

const recorded = lines.join('\n') + '\n';
if (!process.argv.includes('--check')) {
  fs.writeFileSync(OUT, recorded);
  console.log(`${OUT}: ${lines.length} cases`);
} else if (fs.readFileSync(OUT, 'utf8') !== recorded) {
  console.error(`${OUT} differs from a fresh recording`);
  process.exit(1);
} else {
  console.log(`framing corpus matches (${lines.length} cases)`);
}
