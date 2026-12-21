'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

// Use the real source hash, but a tiny build recipe. No emsdk or changes to
// the developer's checkout, even when exercising failed and concurrent builds.
function checkout(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hex-wasm-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const file = name => path.join(cwd, name);
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), data);
  };
  for (const name of ['scripts/ensure-wasm.mjs', 'scripts/render-shell.js', 'native/scripts/source-hash.mjs']) {
    write(name, fs.readFileSync(path.resolve(__dirname, '..', name)));
  }
  write('native/sim/game.cc', 'v1');
  write('native/scripts/build-web.sh', `set -eu
echo build >> builds
test ! -e fail
out=public/display/engine
mkdir -p "$out"
cp native/sim/game.cc "$out/hexcore.wasm"
touch "$out/hexcore.js"
if [ -e edit ]; then mv edit native/sim/game.cc; fi
printf '{"sourceHash":"%s"}' "$(node native/scripts/source-hash.mjs)" > "$out/BUILD_STAMP.json"
`);
  const env = { ...process.env };
  delete env.CI;
  const run = (extra = {}) => execFileSync(process.execPath, ['scripts/ensure-wasm.mjs'],
    { cwd, env: { ...env, ...extra }, stdio: 'pipe' });
  const builds = () => fs.existsSync(file('builds')) ? fs.readFileSync(file('builds'), 'utf8').trim().split('\n').length : 0;
  return { cwd, env, file, write, run, builds };
}

test('only changed inputs or missing outputs trigger local builds, never CI', t => {
  const { run, write, file, builds } = checkout(t);
  run({ CI: 'true' });
  assert.equal(builds(), 0);
  run();
  write('native/test/check.cc', 'test only');
  run();
  assert.equal(builds(), 1);
  write('native/sim/game.cc', 'v2');
  run();
  assert.equal(builds(), 2);
  fs.unlinkSync(file('public/display/engine/hexcore.wasm'));
  run();
  assert.equal(builds(), 3);
  write('native/render/atlas.cc', 'TV decoder only');
  write('native/vendor/zstd/LICENSE', 'TV license only');
  run();
  assert.equal(builds(), 3);
  write('native/render/canvas.js', 'updated browser painter');
  run();
  assert.equal(builds(), 4);
  fs.rmSync(file('native'), { recursive: true });
  run(); // the Docker build context
  assert.equal(builds(), 4);
});

test('a failed build releases the lock and an edit during compilation is rebuilt', t => {
  const { run, write, file, builds } = checkout(t);
  write('fail', '');
  assert.throws(() => run());
  assert.ok(!fs.existsSync(file('native/build/wasm.lock')));
  fs.unlinkSync(file('fail'));
  write('edit', 'v2');
  run();
  run();
  assert.equal(fs.readFileSync(file('public/display/engine/hexcore.wasm'), 'utf8'), 'v2');
  assert.equal(builds(), 3);
});

test('watch mode catches atomic saves and shares the build with a simultaneous check', async t => {
  const { cwd, env, file, write, run, builds } = checkout(t);
  const child = spawn(process.execPath, ['scripts/ensure-wasm.mjs', '--watch'], { cwd, env });
  let log = '';
  child.stdout.on('data', data => { log += data; });
  child.stderr.on('data', data => { log += data; });
  const until = async predicate => {
    for (let i = 0; i < 200; i++) {
      if (predicate()) return;
      await delay(50);
    }
    assert.fail('Timed out waiting for the local watcher: ' + log);
  };
  try {
    await until(() => fs.existsSync(file('public/display/engine/BUILD_STAMP.json')));
    write('replacement', 'new');
    fs.renameSync(file('replacement'), file('native/sim/game.cc'));
    await until(() => builds() === 2);
    run();
    assert.equal(builds(), 2);
    assert.equal(fs.readFileSync(file('public/display/engine/hexcore.wasm'), 'utf8'), 'new');
  } finally {
    child.kill();
    await until(() => child.exitCode !== null || child.signalCode !== null);
  }
});
