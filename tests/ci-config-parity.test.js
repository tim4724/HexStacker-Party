'use strict';

// CI config drift guards: things under .github/ where a copy that differs is
// silently wrong rather than loudly broken.
//
//   1. The Node version. Declared in .nvmrc, read by the setup-node steps and
//      the Dockerfile's builder. A workflow pinning its own major would test
//      the app on a different runtime than the image that ships it.
//
//   2. The branch -> preview name mapping. Declared in
//      .github/actions/branch-slug, used by the workflows that create, deploy
//      into, advertise and delete a preview namespace. It lived inline in four
//      places and had already drifted into two behaviours: the copies that
//      skipped the 50-char truncation made Preview Cleanup delete a namespace
//      that never existed, leaking the real one forever (silently, courtesy of
//      --ignore-not-found).
//
//   3. The pattern of a content-hashed file name. build-site.js picks what ships
//      by it, .htaccess caches it for good, the Hetzner upload sends it first.
//
//   4. The Filament caches. An entry restored under another key or path than it
//      was saved under is never found, and the job builds Filament every time.
//      The tvOS key names the Xcode major, so the Xcode choice counts too.
//
//   5. What a workflow names in the repo. A path filter for a deleted file never
//      matches again, and release.yml finds a missing script only on a tag.
//
// setup-node reads .nvmrc natively; the Dockerfile cannot, so this is the link.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const NVMRC = read('.nvmrc').trim();
const WORKFLOW_DIR = path.join(ROOT, '.github', 'workflows');
const FILAMENT_ACTIONS = ['filament-android-sdk', 'filament-tvos-sdk'];
const workflows = fs
  .readdirSync(WORKFLOW_DIR)
  .filter((f) => f.endsWith('.yml'))
  .map((f) => ({ name: f, yaml: fs.readFileSync(path.join(WORKFLOW_DIR, f), 'utf8') }));

test('.nvmrc pins a bare major version', () => {
  assert.match(NVMRC, /^\d+$/, '.nvmrc should hold just the major, e.g. "24"');
});

test('every Dockerfile stage builds on the .nvmrc major', () => {
  const froms = [...read('Dockerfile').matchAll(/^FROM node:(\S+)/gm)].map((m) => m[1]);
  assert.ok(froms.length > 0, 'no "FROM node:" line found in the Dockerfile');
  for (const tag of froms) {
    assert.equal(
      tag.split('-')[0],
      NVMRC,
      `Dockerfile builds on node:${tag} but .nvmrc says ${NVMRC}`
    );
  }
});

test('no workflow pins its own Node version instead of reading .nvmrc', () => {
  for (const { name, yaml } of workflows) {
    assert.equal(
      /^\s*node-version:/m.test(yaml),
      false,
      `${name} pins node-version directly; use "node-version-file: .nvmrc"`
    );
  }
});

test('the branch -> preview slug pipeline exists in exactly one place', () => {
  // The distinctive part of the mapping: everything that slugs a branch name
  // runs this substitution, so a second copy of it is a second implementation.
  const NEEDLE = 's#[^a-z0-9-]#-#g';
  const owner = path.join('.github', 'actions', 'branch-slug', 'action.yml');
  assert.ok(read(owner).includes(NEEDLE), `${owner} no longer slugs branch names`);

  const copies = workflows.filter((w) => w.yaml.includes(NEEDLE)).map((w) => w.name);
  assert.deepEqual(
    copies,
    [],
    `these workflows inline the slug instead of using ./.github/actions/branch-slug: ${copies.join(', ')}`
  );
});

test('the content-hashed file pattern is the same in its three homes', () => {
  const [, hashed] = read('scripts/build-site.js').match(/^const HASHED = \/(.+)\/;$/m) || [];
  assert.ok(hashed, 'no HASHED in scripts/build-site.js');
  for (const ext of ['wasm', 'wasm.br', 'js.br', 'css.br']) {
    assert.match('asset.0123456789.' + ext, new RegExp(hashed));
  }
  assert.ok(read('public/.htaccess').includes(
    `<FilesMatch "${hashed}">\n  Header set Cache-Control "public, max-age=31536000, immutable"`),
  'the immutable FilesMatch in public/.htaccess differs');
  assert.ok(read('.github/actions/hetzner-upload/action.yml').includes(`HASHED='${hashed}'\n`),
    'HASHED in the hetzner-upload action differs');
});

test('both CSP policies let the engine compile', () => {
  const policies = read('public/.htaccess').match(/Content-Security-Policy ".+"/g);
  assert.equal(policies.length, 2);
  for (const policy of policies) assert.match(policy, /script-src 'self' 'wasm-unsafe-eval'/);
});

test('Apache serves the precompressed web assets with the right media type and encoding', () => {
  const htaccess = read('public/.htaccess');
  assert.match(htaccess, /^AddType application\/wasm \.wasm$/m);
  assert.match(htaccess, /^AddEncoding br \.br$/m);
  assert.ok(htaccess.includes('<FilesMatch "\\.svg(\\.br)?$">\n  ForceType image/svg+xml\n</FilesMatch>'));
});

test('the Filament actions restore what they save', () => {
  for (const action of FILAMENT_ACTIONS) {
    const yaml = read(`.github/actions/${action}/action.yml`);
    const entries = [...yaml.matchAll(/uses: actions\/cache\/(restore|save)@.*\n\s+with:\n((?: {8}.*\n?)+)/g)];
    assert.deepEqual(entries.map((m) => m[1]), ['restore', 'save'], `${action}: one restore, one save`);
    assert.equal(entries[0][2], entries[1][2], `${action}: key or paths differ between restore and save`);
    // Another commit's SDK would link without a word.
    assert.match(entries[0][2], /key: filament-.*\$\{\{ steps\.pin\.outputs\.commit \}\}/, action);
    assert.doesNotMatch(yaml, /^\s+restore-keys:/m, action);
  }
});

test('the Android SDK excludes Vulkan for both architectures and uses a separate cache', () => {
  const action = read('.github/actions/filament-android-sdk/action.yml');
  assert.match(action, /key: filament-android-gles-/);
  for (const abi of ['armeabi-v7a', 'arm64-v8a']) {
    const command = action.split('\n').find(line => line.includes('./build.sh ') && line.includes(abi));
    assert.ok(command?.includes(' -v '), abi);
  }
});

test('Xcode is chosen in exactly one place', () => {
  const copies = workflows.filter((w) => w.yaml.includes('xcode-select')).map((w) => w.name);
  assert.deepEqual(copies, [], 'use ./.github/actions/select-xcode');
});

test('the wasm leg runs the emsdk the shipped engine is built with', () => {
  const [, version] = read('native/scripts/build-web.sh').match(/^EMSDK_VERSION="(\S+)"/m);
  assert.match(read('.github/workflows/native.yml'), new RegExp(`^ +VERSION: ${version}\\s`, 'm'));
});

test('every file, action and npm script a workflow names exists', () => {
  const { scripts } = JSON.parse(read('package.json'));
  for (const { name, yaml } of workflows) {
    const code = yaml.replace(/^\s*#.*$/gm, '');
    for (const [, script] of code.matchAll(/npm run ([\w:-]+)/g)) assert.ok(scripts[script], `${name}: npm run ${script}`);
    const paths = [
      ...code.matchAll(/^\s*- '!?([\w./-]+\/[\w./-]*)\**/gm),                      // path filters
      ...code.matchAll(/uses: \.\/(\S+)/g),
      ...code.matchAll(/(?:^|[\s"'])((?:native|appletv|android|scripts)\/[\w./-]+\.(?:sh|mjs|js))/gm),
    ].map((m) => m[1]);
    for (const p of paths) assert.ok(fs.existsSync(path.join(ROOT, p)) || isPrefix(p), `${name}: ${p}`);
  }
});

// '.github/actions/ccache*/**' names every action whose name starts so.
function isPrefix(p) {
  const dir = path.join(ROOT, path.dirname(p));
  return fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.startsWith(path.basename(p)));
}

test('all publishers check the numeric tag against both manifests', () => {
  const { spawnSync } = require('node:child_process');
  for (const name of ['release', 'airconsole-build', 'hetzner-deploy']) {
    assert.ok(read('.github/workflows/' + name + '.yml').includes('node scripts/check-release-version.js "$GITHUB_REF_NAME"'));
  }
  const check = tag => spawnSync(process.execPath, ['scripts/check-release-version.js', tag], {cwd: ROOT});
  assert.equal(check(JSON.parse(read('package.json')).version).status, 0);
  assert.equal(check(JSON.parse(read('package.json')).version + '-web').status, 0);
  assert.equal(check('wrong-tag').status, 1);
});

test('a -web tag publishes the web app and the AirConsole ZIP, never the TV apps', () => {
  const takesWebTag = name => read('.github/workflows/' + name + '.yml').includes("'[0-9]+.[0-9]+.[0-9]+-web'");
  assert.ok(takesWebTag('hetzner-deploy'));
  assert.ok(takesWebTag('airconsole-build'));
  assert.ok(!takesWebTag('release'));
});
