// The one definition of "which sources produce public/display/engine/hexcore.{js,wasm}",
// and their SHA-256.
//
// The artifact is checked in and nothing about editing C++ forces a rebuild, so
// ctest can be green against sources while the shipped wasm is older.
// build-web.sh writes this hash into BUILD_STAMP.json and
// tests/native-artifact.test.js recomputes it. A byte comparison of a rebuilt
// wasm is not available: emcc output differs between emsdk versions.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Everything under native/ feeds the module, except what only other targets
// read. Of scripts/ only the web build recipe counts.
const SKIP = new Set(['native/build', 'native/test', 'native/art', 'native/scripts',
  'native/abi/hex_jni.cc', 'native/abi/hex_surface_android.cc', 'native/abi/hex_surface_none.cc',
  'native/render/host.cc', 'native/render/atlas.cc', 'native/render/atlas.h',
  'native/vendor/zstd', 'native/notices', 'native/cmake']);
const RECIPE = ['native/scripts/build-web.sh'];
const EXTS = new Set(['.cc', '.h', '.inc', '.txt', '.sh', '.js']);

function walk(abs, rel, out) {
  if (SKIP.has(rel)) return;
  if (fs.statSync(abs).isFile()) {
    if (EXTS.has(path.extname(abs)) || path.basename(abs) === 'LICENSE') out.push(rel);
    return;
  }
  for (const name of fs.readdirSync(abs).sort()) walk(path.join(abs, name), `${rel}/${name}`, out);
}

// Repo-relative paths of every file that feeds the module, sorted.
export function sourceFiles(repoRoot) {
  const out = [...RECIPE];
  walk(path.join(repoRoot, 'native'), 'native', out);
  return out.sort();
}

// SHA-256 over "<path>\n<bytes>" per file, so a rename changes it as an edit does.
export function sourceHash(repoRoot) {
  const h = createHash('sha256');
  for (const rel of sourceFiles(repoRoot)) {
    h.update(rel);
    h.update('\n');
    h.update(fs.readFileSync(path.join(repoRoot, rel)));
  }
  return h.digest('hex');
}

// `node native/scripts/source-hash.mjs [--files]`: build-web.sh reads the bare hash.
if (import.meta.url === `file://${process.argv[1]}`) {
  const repoRoot = path.resolve(import.meta.dirname, '../..');
  if (process.argv.includes('--files')) {
    for (const f of sourceFiles(repoRoot)) console.log(f);
  } else {
    console.log(sourceHash(repoRoot));
  }
}
