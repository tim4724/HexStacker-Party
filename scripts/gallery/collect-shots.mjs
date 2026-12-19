// Normalize native screenshot output into shots/<platform>/<key>.png so
// gen-gallery.mjs (and the CI artifact) see one canonical name per scenario.
//
//   node collect-shots.mjs android [srcDir]   # Roborazzi PNGs (flat dir)
//   node collect-shots.mjs tvos [srcDir]      # tvos.yml's xcresulttool export (uuid-suffixed)
//   node collect-shots.mjs device <android|tvos> "<device>" [key ...]
//
// Default srcDir is where each toolchain drops its output locally:
//   android -> android/tv/build/outputs/roborazzi
//   tvos    -> appletv/screenshots            (tvos.yml; capture-tvos.sh writes
//                                              canonical names directly instead)
// Missing scenarios are reported but not fatal: the gallery renders the gap.
//
// `device` goes the other way, from shots/<platform> into shots-device/<platform>, which
// is committed: what a capture-*-device.mjs has just photographed, every row or the named
// ones, for the gallery to show where CI cannot draw the boards. The name of the device is
// published. Needs cwebp (brew install webp).
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { sourceHash } from '../../native/scripts/source-hash.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const { scenarios } = JSON.parse(readFileSync(join(here, 'scenarios.json'), 'utf8'));

const DEFAULT_SRC = {
  android: join(root, 'android', 'tv', 'build', 'outputs', 'roborazzi'),
  tvos: join(root, 'appletv', 'screenshots'),
};

const usage = () => {
  console.error('usage: node collect-shots.mjs <android|tvos> [srcDir]\n'
    + '       node collect-shots.mjs device <android|tvos> "<device>" [key ...]');
  process.exit(2);
};

if (process.argv[2] === 'device') {
  keepDeviceShots(...process.argv.slice(3));
  process.exit(0);
}

function keepDeviceShots(platform, device, ...keys) {
  if (!(platform in DEFAULT_SRC) || !device || keys.some((key) => !scenarios.some((s) => s.key === key))) usage();
  const from = join(here, 'shots', platform), to = join(here, 'shots-device', platform);
  mkdirSync(to, { recursive: true });
  const manifest = join(to, 'manifest.json');
  const kept = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {};
  const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim();
  const native = sourceHash(root);
  for (const { key, clip } of scenarios.filter((s) => !keys.length || keys.includes(s.key))) {
    if (clip && platform === 'tvos') continue;   // what lies there is the simulator's: capture-tvos-device takes stills
    const src = join(from, `${key}.${clip ? 'mp4' : 'png'}`);
    if (!existsSync(src)) { console.warn(`  missing ${key} (not in ${from})`); continue; }
    if (clip) copyFileSync(src, join(to, `${key}.mp4`));
    else execFileSync('cwebp', ['-quiet', '-q', '80', '-resize', '1280', '0', src, '-o', join(to, `${key}.webp`)]);
    kept[key] = { sha, device, native };
    console.log('  kept', key);
  }
  // In the order of the rows, so that a new capture makes a readable diff.
  const rows = scenarios.filter(({ key }) => kept[key]).map(({ key }) => [key, kept[key]]);
  writeFileSync(manifest, JSON.stringify(Object.fromEntries(rows), null, 2) + '\n');
}

const platform = process.argv[2];
if (!(platform in DEFAULT_SRC)) usage();
const srcDir = process.argv[3] || DEFAULT_SRC[platform];
if (!existsSync(srcDir)) {
  console.error(`source dir not found: ${srcDir}`);
  process.exit(1);
}

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.png') ? [p] : [];
});
const pngs = walk(srcDir);

// Both name a shot by its row's key, but the tvOS export may suffix it
// (`<key>_<n>_<uuid>.png`); an underscore suffix can't collide across keys
// because key variants use dashes (lobby vs lobby-2p).
const findFor = (s) => pngs.find((p) => basename(p) === `${s.key}.png`)
  ?? pngs.find((p) => basename(p).startsWith(`${s.key}_`));

const outDir = join(here, 'shots', platform);
mkdirSync(outDir, { recursive: true });

// Clips arrive encoded as <key>.mp4 (capture-tvos-clip.sh, encode-android-clip.sh).
const collectClip = (s) => {
  const src = join(srcDir, `${s.key}.mp4`);
  if (!existsSync(src)) return false;
  copyFileSync(src, join(outDir, `${s.key}.mp4`));
  return true;
};

let copied = 0;
for (const s of scenarios) {
  if (s.clip) {
    if (collectClip(s)) copied += 1;
    else console.warn(`  missing ${s.key} (no clip in ${srcDir})`);
    continue;
  }
  const src = findFor(s);
  if (!src) { console.warn(`  missing ${s.key} (no match in ${srcDir})`); continue; }
  copyFileSync(src, join(outDir, `${s.key}.png`));
  copied += 1;
}

// Carry the shot provenance (written into the artifact dir by the gallery
// workflow's lookup: "this commit", "main @ abc1234", …) so gen-gallery.mjs can
// label a reused column. Absent on local runs — the gallery just omits the note.
const provenance = join(srcDir, '.source');
if (existsSync(provenance)) copyFileSync(provenance, join(outDir, '.source'));

console.log(`collected ${copied} ${platform} shot(s) -> ${outDir}`);
