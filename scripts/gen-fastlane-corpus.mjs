// Records tests/fixtures/fastlane-corpus.jsonl, the oracle for the C++ fastlane
// receiver (native/room/hex/fastlane), from partyplug/PartyFastlane.js.
//
// The display only ever receives on a fastlane, so only that half is recorded:
// each line is one DataChannel's life, {"name":..,"steps":[{"packet":<the text
// that arrived>,"applied":[<events>],"reply":<the text sent back, or null>,
// "lastAppliedEs":..}]}. The channel is a fake; everything else is the kit.
//
// Usage:
//   node scripts/gen-fastlane-corpus.mjs           record
//   node scripts/gen-fastlane-corpus.mjs --check   require byte identity

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { canonicalStringify } from './lib/canonical-json.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests/fixtures/fastlane-corpus.jsonl');

globalThis.window = globalThis;
globalThis.RTCPeerConnection = class {};
globalThis.setTimeout = () => 0;   // the watchdog would keep the process alive
const PartyFastlane = createRequire(import.meta.url)('../partyplug/PartyFastlane.js');

const e = (n) => ({ type: 'input', action: 'left', n });
const data = (ps, events, t = 1000 + ps) => JSON.stringify({ ps, t, h: events });

const SCRIPTS = [
  ['applies oldest first', [data(3, [e(3), e(2), e(1)])]],
  ['a resend applies nothing and is acked again', [data(2, [e(2), e(1)]), data(2, [e(2), e(1)], 1050)]],
  ['only the new end of an overlapping window applies', [data(2, [e(2), e(1)]), data(4, [e(4), e(3), e(2)])]],
  ['a gap is skipped, and what was skipped stays so', [
    data(1, [e(1)]), data(5, [e(5), e(4)]), data(3, [e(3), e(2)]), data(6, [e(6), e(5), e(4), e(3)]),
  ]],
  ['a heartbeat is acked', [data(0, []), data(1, [e(1)]), data(1, [], 2000)]],
  // The kit echoes any `t`. The C++ only echoes a number, which is all a phone
  // sends, so that an ack stays a few bytes long.
  ['the clock is echoed', ['{"ps":1,"t":1234.5678,"h":[]}', '{"ps":1,"h":[]}']],
  ['ps has to be a number', [
    '{"ps":"1","t":1,"h":[1]}', '{"t":1,"h":[1]}', '{"ps":null,"t":1,"h":[1]}',
    '{"ps":-2,"t":1,"h":[1]}',             // below everything applied, but a number
    '{"ps":1.5,"t":1,"h":["b","a"]}',
  ]],
  ['h that is no list counts as empty', ['{"ps":4,"t":1,"h":7}', '{"ps":4,"t":1,"h":null}', data(1, [e(1)])]],
  ['events are passed on whatever they are', ['{"ps":5,"t":1,"h":[null,7,"x",[1],{"type":"soft_drop","speed":12}]}']],
  ['an ack is not data, even with events in it', ['{"pa":3,"t":1}', '{"pa":null,"ps":2,"t":1,"h":[1]}', data(1, [e(1)])]],
  ['anything else is dropped', ['', 'nope', '{"ps":1,', 'null', '7', '"text"', '[1]', '{}', '{"ps":1,"t":1}', data(1, [e(1)])]],
];

function runScript([name, packets]) {
  const applied = [];
  const lane = new PartyFastlane({ selfIndex: 0, onInput: (from, ev) => applied.push(ev) });
  const peer = lane._ensurePeer(1);
  const sent = [];
  const channel = { readyState: 'open', send: (text) => sent.push(text) };
  lane._wireChannel(peer, 1, channel);
  const steps = packets.map((packet) => {
    channel.onmessage({ data: packet });
    return { packet, applied: applied.splice(0), reply: sent.splice(0)[0] ?? null, lastAppliedEs: peer.lastAppliedEs };
  });
  return canonicalStringify({ name, steps });
}

const recorded = SCRIPTS.map(runScript).join('\n') + '\n';
if (!process.argv.includes('--check')) {
  fs.writeFileSync(OUT, recorded);
  console.log(`${OUT}: ${SCRIPTS.length} scripts`);
} else if (fs.readFileSync(OUT, 'utf8') !== recorded) {
  console.error(`${OUT} differs from a fresh recording`);
  process.exit(1);
} else {
  console.log(`fastlane corpus matches (${SCRIPTS.length} scripts)`);
}
