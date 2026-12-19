#!/usr/bin/env node
// The native conformance suite: configure, build and ctest in one go, so a run
// can never test binaries older than the sources.
//
//   npm run test:native                      macOS / Linux host
//   npm run test:native:wasm                 emscripten, the checks run under Node
//   HEX_DEVICE=<adb serial> npm run test:native:device
//                                            armeabi-v7a, the checks run on that box
//   npm run test:native -- -R engine         everything after -- goes to ctest
//   npm run test:native -- --record <name>   re-record <name>_check's corpora in
//                                            tests/fixtures; read the diff
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NDK_VERSION = '30.0.16248370';   // android/tv/build.gradle.kts ndkVersion

function fail(message) {
  console.error(`test-native: ${message}`);
  process.exit(1);
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
  if (res.error) fail(`cannot run ${cmd}: ${res.error.message}`);
  if (res.status !== 0) process.exit(res.status ?? 1);
}

const args = process.argv.slice(2);
const leg = args[0] === '--wasm' || args[0] === '--device' ? args.shift().slice(2) : 'host';
const jobs = String(os.availableParallelism());

let build = 'native/build';
let configure = ['cmake'];
let ctestJobs = jobs;
if (leg === 'wasm') {
  build = 'native/build/wasm';
  const emsdk = process.env.EMSDK || path.join(os.homedir(), 'emsdk');
  const emcmake = path.join(emsdk, 'upstream/emscripten/emcmake');
  if (!fs.existsSync(emcmake)) fail(`no emscripten at ${emsdk} (set EMSDK to an activated emsdk)`);
  configure = [emcmake, 'cmake', `-DCMAKE_CROSSCOMPILING_EMULATOR=${process.execPath}`];
} else if (leg === 'device') {
  build = 'native/build/android-armv7';
  const serial = process.env.HEX_DEVICE;
  if (!serial) fail('set HEX_DEVICE to the adb serial of the box to run on');
  const sdk = process.env.ANDROID_HOME || path.join(os.homedir(), 'Library/Android/sdk');
  const toolchain = path.join(sdk, 'ndk', NDK_VERSION, 'build/cmake/android.toolchain.cmake');
  if (!fs.existsSync(toolchain)) fail(`no NDK ${NDK_VERSION} under ${sdk} (set ANDROID_HOME)`);
  configure.push(
    `-DCMAKE_TOOLCHAIN_FILE=${toolchain}`, '-DANDROID_ABI=armeabi-v7a',
    '-DANDROID_PLATFORM=android-25', '-DANDROID_STL=c++_static',
    `-DCMAKE_CROSSCOMPILING_EMULATOR=${path.join(ROOT, 'native/scripts/android-device-spawn.sh')};${serial}`);
  ctestJobs = '1';   // one adb connection
}

// Ninja where it is installed. A configured directory keeps its generator.
const fresh = !fs.existsSync(path.join(ROOT, build, 'CMakeCache.txt'));
const generator = fresh && spawnSync('ninja', ['--version']).status === 0 ? ['-G', 'Ninja'] : [];
run(configure[0], [...configure.slice(1), '-S', 'native', '-B', build, ...generator, '-DCMAKE_BUILD_TYPE=Release']);
run('cmake', ['--build', build, '--parallel', jobs]);

if (args[0] === '--record') {
  const name = args[1];
  if (leg !== 'host' || !name || args.length !== 2) fail('usage: npm run test:native -- --record <name>');
  const check = path.join(ROOT, build, `${name}_check`);
  if (!fs.existsSync(check)) fail(`no check named ${name} (native/test/${name}_check.cc)`);
  const fixtures = path.join(ROOT, 'tests/fixtures');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hex-record-'));
  run(check, ['--record', fixtures, `--out=${out}`]);
  const recorded = fs.readdirSync(out, { recursive: true }).filter((f) => fs.statSync(path.join(out, f)).isFile());
  if (recorded.length === 0) fail(`${name}_check recorded nothing`);
  fs.cpSync(out, fixtures, { recursive: true });
  fs.rmSync(out, { recursive: true });
  for (const f of recorded) console.log(`recorded tests/fixtures/${f}`);
} else {
  run('ctest', ['--test-dir', build, '-j', ctestJobs, '--output-on-failure', ...args]);
}
