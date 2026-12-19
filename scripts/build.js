#!/usr/bin/env node
'use strict';

// Build step (esbuild). Emits the portable native core (dist/partycore.js), one
// content-hashed JS bundle per app (controller/display, plus their AirConsole
// variants), optional web harness bundles, one hashed CSS bundle per app, hashed
// copies of the engine's files, and dist/web-manifest.json naming them all.
//
// Run directly (`npm run build`) to write artifacts to disk. The build options
// are also required() by tests so the runtime gate bundles with the exact same
// config the artifact ships with, and can't drift.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const esbuild = require('esbuild');
const {
  ROOT, CONTROLLER_SCRIPTS, DISPLAY_SCRIPTS, AC_CONTROLLER_SCRIPTS, AC_DISPLAY_SCRIPTS,
  CONTROLLER_HARNESS_SCRIPTS, DISPLAY_HARNESS_SCRIPTS, CONTROLLER_STYLES, DISPLAY_STYLES, resolveAsset,
} = require('./asset-manifest.js');
const { ENGINE_ASSETS } = require('./render-shell.js');

// Portable native core: server/core-entry.js -> dist/partycore.js as an iife
// exposing globalThis.HexCore. platform:'neutral' so esbuild assumes neither
// Node nor browser globals (the target is a bare JS engine); target es2017 keeps
// the output within JavaScriptCore (tvOS) / QuickJS (Android TV) support.
function coreOptions(extra) {
  return Object.assign({
    entryPoints: [path.join(ROOT, 'server', 'core-entry.js')],
    bundle: true,
    format: 'iife',
    globalName: 'HexCore',
    platform: 'neutral',
    target: 'es2017',
    legalComments: 'none',
  }, extra || {});
}

async function buildCore() {
  await esbuild.build(coreOptions({
    outfile: path.join(ROOT, 'dist', 'partycore.js'),
    sourcemap: true,
  }));
}

const hashOf = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10);

// Remove the hashed siblings an earlier local build left (`<name>.<hash>.<ext>`
// and its .map). The un-hashed source files lack the hash segment and are
// untouched, as are sibling bundles sharing the dir ('controller-ac.…' has no
// dot after 'controller').
function sweep(dir, name, ext) {
  const stale = new RegExp('^' + name + '\\.[0-9a-f]{10}\\.' + ext);
  for (const f of fs.readdirSync(dir)) {
    if (stale.test(f)) fs.rmSync(path.join(dir, f));
  }
}

// Web app bundle: concatenate the app's scripts in load order, then run the
// result through esbuild.transform. Leave format unset and keep classic script
// scope so identifier minification preserves the top-level names used by the
// separately loaded harnesses. Output is content-hashed so it can be cached
// immutably. `appDir` is the public/ directory the bundle is emitted into —
// same as `name` for the web bundles, the parent app dir for the AC variants
// ('controller-ac' lives in public/controller/).
async function buildApp(appDir, name, scripts) {
  let source = '';
  for (const urlPath of scripts) {
    source += '// ==== ' + urlPath + ' ====\n'
      + fs.readFileSync(resolveAsset(urlPath), 'utf8') + '\n';
  }
  const result = await esbuild.transform(source, {
    minify: true,
    target: 'es2017',
    // 'eof', not 'none': third-party sources whose licence requires the notice
    // to travel with the code (currently /shared/qrcode-generator.js, MIT) mark
    // it with `/*!` + `@license`, and esbuild re-emits those at the end of the
    // bundle. First-party comments carry no such marker and are still stripped.
    legalComments: 'eof',
    sourcemap: 'external',
    sourcefile: name + '.bundle.src.js',
  });
  // Only the first file's directive covers the concatenated script. Losing it
  // would ship sloppy code that dev mode, one tag per file, still runs strict.
  if (!/^"use strict";/.test(result.code)) {
    throw new Error(name + " bundle is not strict: its first script must open with 'use strict' (" + scripts[0] + ')');
  }
  // Hash the code only (NOT the trailing sourceMappingURL, which references the
  // hash — that would be circular). The .map sits beside the bundle so a prod
  // stack trace resolves into source instead of minified output; both are
  // cached immutably (content-hashed names).
  const file = name + '.' + hashOf(result.code) + '.js';
  // Bundles live beside their source dir so the existing /controller/, /display/
  // static routes serve them with no new route.
  const dir = path.join(ROOT, 'public', appDir);
  sweep(dir, name, 'js');
  const js = result.code + '\n//# sourceMappingURL=' + file + '.map\n';
  const jsPath = path.join(dir, file);
  fs.writeFileSync(jsPath, js);
  fs.writeFileSync(jsPath + '.map', result.map);
  return file;
}

// Import in cascade order so esbuild resolves url() against each source file.
// Keep font paths relative to the app directory for both the site and AC ZIP.
// The fonts already live at those paths, so only write the CSS output.
async function buildStyles(name, styles) {
  const root = path.join(ROOT, 'public');
  const dir = path.join(root, name);
  const result = await esbuild.build({
    stdin: {
      contents: styles.map(url => '@import ".' + url + '";').join('\n'),
      resolveDir: root,
      loader: 'css',
    },
    bundle: true,
    write: false,
    outdir: dir,
    outbase: root,
    loader: { '.woff2': 'file' },
    assetNames: '../[dir]/[name]',
    minify: true,
    legalComments: 'none',
  });
  const css = result.outputFiles.find(file => file.path.endsWith('.css')).contents;
  const file = name + '.' + hashOf(css) + '.css';
  sweep(dir, name, 'css');
  fs.writeFileSync(path.join(dir, file), css);
  return file;
}

// The engine's wasm and atlas pages under content-hashed names beside the display
// bundles. The glue (hexcore.js) is a script of the bundle, not a file of its own.
function buildEngine() {
  const dir = path.join(ROOT, 'public', 'display');
  return ENGINE_ASSETS.map((asset) => {
    const { name, ext } = path.parse(asset);
    const bytes = fs.readFileSync(path.join(dir, 'engine', asset));
    const file = name + '.' + hashOf(bytes) + ext;
    sweep(dir, name, ext.slice(1));
    fs.writeFileSync(path.join(dir, file), bytes);
    return file;
  });
}

async function main() {
  fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });

  await buildCore();
  console.log('build: dist/partycore.js');

  // `--core` (npm run build:core): the native ports need only the portable core
  // bundle. Stop here so the tvOS pre-build phase / swift tests don't also
  // sweep and rewrite the git-ignored public/ hashed web bundles.
  if (process.argv.includes('--core')) return;

  // The AirConsole variants share the web stylesheets.
  const [controller, display, controllerAc, displayAc, controllerHarness, displayHarness, controllerCss, displayCss] = await Promise.all([
    buildApp('controller', 'controller', CONTROLLER_SCRIPTS),
    buildApp('display', 'display', DISPLAY_SCRIPTS),
    buildApp('controller', 'controller-ac', AC_CONTROLLER_SCRIPTS),
    buildApp('display', 'display-ac', AC_DISPLAY_SCRIPTS),
    buildApp('controller', 'controller-harness', CONTROLLER_HARNESS_SCRIPTS),
    buildApp('display', 'display-harness', DISPLAY_HARNESS_SCRIPTS),
    buildStyles('controller', CONTROLLER_STYLES),
    buildStyles('display', DISPLAY_STYLES),
  ]);
  const manifest = {
    controller: { js: controller, css: controllerCss, harness: controllerHarness },
    display: { js: display, css: displayCss, harness: displayHarness },
    'controller-ac': { js: controllerAc },
    'display-ac': { js: displayAc },
    engine: buildEngine(),
  };
  fs.writeFileSync(path.join(ROOT, 'dist', 'web-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log('build: public/controller/' + manifest.controller.js + ' + ' + manifest.controller.css);
  console.log('build: public/display/' + manifest.display.js + ' + ' + manifest.display.css);
  console.log('build: public/controller/' + manifest['controller-ac'].js + ' + public/display/' + manifest['display-ac'].js + ' (AirConsole)');
  console.log('build: public/display/{' + manifest.engine.join(',') + '}');
  // The deployed pages are rendered by scripts/build-site.js, which bakes in
  // the per-deployment version label.
}

if (require.main === module) {
  main().catch(function (err) { console.error(err); process.exit(1); });
}

// Only coreOptions is part of the surface (tests/core-bundle-runtime.test.js
// bundles the core with the exact shipped config). The build steps run via the
// CLI entry above.
module.exports = { coreOptions: coreOptions };
