// Capture the gallery's screens from the installed Android TV app, boards included, on a
// box or an emulator. Writes shots/android/<key>.png at the size of the display, and
// <key>.mp4 for the clips (needs ffmpeg).
//
//   node capture-android-device.mjs --serial <adb serial> [key ...]   (default: every row)
//
// Install the release build first: adb -s <serial> install -r <tv-release.apk>. A 4K
// emulator compares best at the web's size: adb shell wm size 1920x1080; wm density 320.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const PACKAGE = 'com.couchgames.stacker';
const ADB = join(process.env.ANDROID_HOME || join(homedir(), 'Library/Android/sdk'), 'platform-tools/adb');
const CLIP_SECONDS = 5;

const args = process.argv.slice(2);
const serial = args[0] === '--serial' ? args.splice(0, 2)[1] : null;
if (!serial) { console.error('usage: capture-android-device.mjs --serial <adb serial> [key ...]'); process.exit(2); }

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'shots', 'android');
mkdirSync(out, { recursive: true });
const { scenarios } = JSON.parse(readFileSync(join(here, 'scenarios.json'), 'utf8'));
const unknown = args.filter((key) => !scenarios.some((s) => s.key === key));
if (unknown.length) { console.error(`no such row: ${unknown.join(', ')}`); process.exit(2); }

// What the remote has to do after the fixture stands: a page of the lobby, a focus.
const PRESSES = {
  about: ['DPAD_UP', 'DPAD_CENTER'],
  licenses: ['DPAD_UP', 'DPAD_CENTER', 'DPAD_CENTER'],
  'pause-music': ['DPAD_UP'],
};

const adb = (...a) => execFileSync(ADB, ['-s', serial, ...a], { maxBuffer: 1 << 28 });

// The app's line about this row, in seconds of the device's clock.
async function logged(word, key) {
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(200)) {
    const line = adb('logcat', '-d', '-v', 'epoch', '-s', 'HexShot:I').toString()
      .split('\n').find((l) => l.trimEnd().endsWith(`: ${word} ${key}`));
    if (line) return parseFloat(line);
  }
  console.error(adb('logcat', '-d', '-s', 'HexHost:V', 'AndroidRuntime:E', 'libc:F', 'DEBUG:F').toString());
  throw new Error(`${key}: no "${word}" within 60 s`);
}

async function film(key) {
  const raw = `/sdcard/${key}.mp4`;
  const recorder = spawn(ADB, ['-s', serial, 'shell', `date +%s.%N; exec screenrecord --size 1920x1080 --bit-rate 20000000 --time-limit 14 ${raw}`]);
  const started = parseFloat(await new Promise((resolve) => recorder.stdout.once('data', resolve)));
  const replayed = await logged('replay', key);
  await new Promise((resolve) => recorder.once('close', resolve));
  const local = join(out, `${key}.raw.mp4`);
  adb('pull', raw, local);
  adb('shell', 'rm', raw);
  // The recorder writes no frame while nothing moves, so the last one is held to the end.
  const cut = `fps=30,tpad=stop_mode=clone:stop=-1,trim=start=${replayed - started}:duration=${CLIP_SECONDS},setpts=PTS-STARTPTS,format=yuv420p`;
  const { status } = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', local, '-vf', cut, '-c:v', 'libx264', '-crf', '23', '-movflags', '+faststart', join(out, `${key}.mp4`)], { stdio: 'inherit' });
  if (status !== 0) throw new Error(`${key}: ffmpeg failed`);
}

adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');   // a sleeping box has no surface
for (const { key, clip, fixture } of scenarios.filter((s) => !args.length || args.includes(s.key))) {
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-S', '-n', `${PACKAGE}/com.hexstacker.tv.MainActivity`, '--es', 'hexShot', key);
  await logged('ready', key);
  console.log(`  ready ${key}`);
  if (clip) {
    await film(key);
    continue;
  }
  await sleep(fixture.scenario === 'results' ? 5000 : 2500);   // the entrances of the chrome
  for (const press of PRESSES[key] ?? []) {
    adb('shell', 'input', 'keyevent', `KEYCODE_${press}`);
    await sleep(1500);
  }
  writeFileSync(join(out, `${key}.png`), adb('exec-out', 'screencap', '-p'));
}
adb('shell', 'am', 'force-stop', PACKAGE);
console.log('done ->', out);
