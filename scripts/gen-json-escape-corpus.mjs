// Records tests/fixtures/json-escape-corpus.jsonl, the JSON.stringify oracle for
// the C++ string layer (native/json): json_quote has to write the same bytes and
// the parser has to read them back. Player names are free text from a phone, so
// every arm of the escape ladder is reachable.
//
// Usage:
//   node scripts/gen-json-escape-corpus.mjs           record
//   node scripts/gen-json-escape-corpus.mjs --check   require byte identity

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests/fixtures/json-escape-corpus.jsonl');

const CASES = [
  '',
  'plain',
  'a"b',                       // quote
  'a\\b',                      // backslash
  'back\\\\slash',
  '"',
  '\\',
  '"\\"',
  'tab\there',
  'nl\nhere',
  'cr\rhere',
  'bs\bhere',
  'ff\fhere',
  'all\b\t\n\f\r"\\done',
  '\x00',                    // NUL
  '\x01\x1f',              // the \u00XX arm's ends
  '\x1e\x1f ',             // 0x1f escaped, 0x20 verbatim
  'ctrl\x07bell',
  'ë',                         // 2-byte UTF-8, passthrough
  '日本',                      // 3-byte UTF-8
  '𝄞',                         // 4-byte UTF-8 (surrogate pair in UTF-16)
  '🏎️💨',                       // emoji + ZWJ/variation selector - a real player name
  'Ünïcödé Räcër',
  'mixed ë "quoted" \n 日本 \\ 🏎️',
  ' leading and trailing ',
  '/slash/not/escaped',        // JSON.stringify does NOT escape '/'
  'a'.repeat(64),
];

const lines = CASES.map((s) => JSON.stringify({
  // `raw` carries the string itself (escaped by JSON.stringify as the corpus's
  // own transport); `want` is the oracle: what stringifying it must produce.
  raw: s,
  want: JSON.stringify(s),
}));

const recorded = lines.join('\n') + '\n';
if (!process.argv.includes('--check')) {
  fs.writeFileSync(OUT, recorded);
  console.log(`${OUT}: ${CASES.length} cases`);
} else if (fs.readFileSync(OUT, 'utf8') !== recorded) {
  console.error(`${OUT} differs from a fresh recording`);
  process.exit(1);
} else {
  console.log(`json escape corpus matches (${CASES.length} cases)`);
}
