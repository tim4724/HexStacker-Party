// Capture the gallery's screens from the tvOS app on a real Apple TV, boards included.
// Writes shots/tvos/<key>.png, where capture-tvos.sh puts the simulator's. The clips come
// from the simulator only.
//
//   node capture-tvos-device.mjs --device <name|udid> [key ...]   (default: every still)
//
// Needs Xcode 27 or newer, and a television that is on: nothing here can wake one. Install
// the app first (appletv/README.md, "Profiling on real hardware").
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const BUNDLE = 'com.hexstacker.tv';

const args = process.argv.slice(2);
const device = args[0] === '--device' ? args.splice(0, 2)[1] : null;
if (!device) { console.error('usage: capture-tvos-device.mjs --device <name|udid> [key ...]'); process.exit(2); }

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'shots', 'tvos');
mkdirSync(out, { recursive: true });
const stills = JSON.parse(readFileSync(join(here, 'scenarios.json'), 'utf8')).scenarios.filter((s) => !s.clip).map((s) => s.key);
const unknown = args.filter((key) => !stills.includes(key));
if (unknown.length) { console.error(`no such still: ${unknown.join(', ')}`); process.exit(2); }

const devicectl = (...a) => execFileSync('xcrun', ['devicectl', 'device', ...a], { encoding: 'utf8' });

if (/backlight is off/.test(devicectl('info', 'displays', '--device', device))) {
  console.error('the television is off: every shot would be black');
  process.exit(1);
}

for (const key of args.length ? args : stills) {
  const app = spawn('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', device, '--console',
    '--terminate-existing', '--environment-variables', JSON.stringify({ HEXSHOT: key, HEXSILENT: '1' }),
    BUNDLE, '--', '-AppleLanguages', '(en)', '-AppleLocale', 'en_US']);
  let log = '';
  for (const pipe of [app.stdout, app.stderr]) pipe.setEncoding('utf8').on('data', (text) => { log += text; });
  // Printed once the boards are on the screen, every string included.
  for (const end = Date.now() + 60_000; !log.includes(`HexShot: ready ${key}`); await sleep(100)) {
    if (Date.now() > end) throw new Error(`${key} was never ready:\n${log}`);
  }
  await sleep(500);   // the SwiftUI layer gives no such sign
  devicectl('capture', 'screenshot', '--device', device, '--destination', join(out, `${key}.png`));
  app.kill();
  console.log('  captured', key);
}
console.log('done ->', out);
