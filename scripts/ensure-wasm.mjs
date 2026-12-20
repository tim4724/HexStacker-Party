// Local entry points share the same freshness check as the committed artifact
// test. A current checkout needs no SDK. CI tests the files as committed, and
// the web image has no native sources at all.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, watchFile, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ENGINE_ASSETS } from './render-shell.js';

const root = resolve(import.meta.dirname, '..');

function current(dir, expected) {
  try {
    const stamp = JSON.parse(readFileSync(join(dir, 'BUILD_STAMP.json'), 'utf8'));
    return stamp?.sourceHash === expected && ['hexcore.js', ...ENGINE_ASSETS]
      .every(name => existsSync(join(dir, name)));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return false;
    throw error;
  }
}

// A test run and the dev watcher can notice the same save. Only one may
// write the CMake build directory and the checked-in outputs at a time.
async function lockBuild(lock) {
  mkdirSync(dirname(lock), { recursive: true });
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    try {
      const owner = Number(readFileSync(lock, 'utf8'));
      if (owner > 0) process.kill(owner, 0);
      else throw Error('Invalid WebAssembly build lock: ' + lock);
    } catch (error) {
      if (error.code === 'ESRCH') rmSync(lock, { force: true });
      else if (error.code !== 'ENOENT') throw error;
    }
    await delay(150);
  }
  throw Error('Timed out waiting for the WebAssembly build: ' + lock);
}

export async function ensureWasm() {
  if (process.env.CI || !existsSync(join(root, 'native'))) return;
  const { sourceHash } = await import('../native/scripts/source-hash.mjs');
  const dir = join(root, 'public/display/engine');
  const lock = join(root, 'native/build/wasm.lock');
  if (!existsSync(lock) && current(dir, sourceHash(root))) return;
  await lockBuild(lock);
  try {
    let before = sourceHash(root);
    if (current(dir, before)) return;
    for (;;) {
      console.log('[wasm] Rebuilding the browser engine…');
      execFileSync('bash', ['native/scripts/build-web.sh'], { cwd: root, stdio: 'inherit' });
      const after = sourceHash(root);
      if (before === after) {
        if (!current(dir, after)) throw Error('The WebAssembly build did not produce a current engine');
        return;
      }
      // Another edit landed during compilation. Never certify the first
      // output as belonging to sources the compiler may not have read.
      rmSync(join(dir, 'BUILD_STAMP.json'), { force: true });
      before = after;
    }
  } finally {
    rmSync(lock, { force: true });
  }
}

async function watchWasm(standalone) {
  if (process.env.CI || !existsSync(join(root, 'native'))) return;
  const { sourceFiles } = await import('../native/scripts/source-hash.mjs');
  const watching = new Set();
  let timer;
  // Stat watches work with atomic editor saves, mounted folders and sandboxes
  // that drop filesystem events. Only read and hash file contents on changes.
  function subscribe() {
    const files = sourceFiles(root);
    for (const path of [...files, ...files.map(dirname)]) {
      if (watching.has(path)) continue;
      watching.add(path);
      watchFile(join(root, path), { persistent: standalone, interval: 750 }, changed);
    }
  }
  function changed() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        subscribe();
        await ensureWasm();
      } catch (error) {
        console.error('[wasm]', error.message, 'Waiting for the next edit.');
      }
    }, 200);
  }
  subscribe();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const watching = args.includes('--watch');
  if (watching) await watchWasm(args.length === 1);
  await ensureWasm();
  if (watching && args.length > 1) {
    const child = spawn(process.execPath, args, { stdio: 'inherit' });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
    child.on('exit', code => { process.exitCode = code ?? 1; });
  }
}
