// The gallery ships reviewed recordings. Hosted runners verify the media
// without bringing up GPU-backed TVs or recording 2,400 web frames per push.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from '../../native/scripts/source-hash.mjs';
import { DISPLAY_SCRIPTS, DISPLAY_HARNESS_SCRIPTS, DISPLAY_STYLES, resolveAsset } from '../asset-manifest.js';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const platforms = ['web', 'tvos', 'android'];
const manifest = readFileSync(join(here, 'scenarios.json'));
const { tour } = JSON.parse(manifest);
const directory = platform => join(here, 'shots-device', platform);

// Include UI changes as well as engine and timeline changes. Ignore builds,
// test code and the videos themselves. Works in a shallow checkout.
function fingerprint(platform) {
  const hash = createHash('sha256').update(sourceHash(root)).update(manifest);
  if (platform === 'web') {
    for (const asset of ['/display/index.html', ...DISPLAY_SCRIPTS, ...DISPLAY_HARNESS_SCRIPTS, ...DISPLAY_STYLES]) {
      hash.update(asset).update(readFileSync(resolveAsset(asset)));
    }
    return hash.update(readFileSync(join(here, 'web-tour.mjs')))
      .update(readFileSync(join(here, 'capture-web-tour.mjs'))).digest('hex');
  }
  const dirs = platform === 'tvos' ? ['appletv/Sources'] : [
    'android/tv/src/main', 'android/core/src/commonMain', 'android/core/src/jvmAndroidMain'
  ];
  for (const dir of dirs) {
    const files = readdirSync(join(root, dir), { recursive: true }).sort();
    for (const file of files) {
      if (/\.(kt|swift|xcstrings|xml|ttf)$/.test(file)) hash.update(file).update(readFileSync(join(root, dir, file)));
    }
  }
  return hash.update(readFileSync(join(here, 'capture-tour.sh'))).digest('hex');
}

export function readTour(platform) {
  const info = JSON.parse(readFileSync(join(directory(platform), 'tour.json')));
  return { ...info, stale: info.source !== fingerprint(platform) };
}

function check(video, durationMs, steps) {
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', video]));
  const [stream] = probe.streams;
  assert.equal(probe.streams.length, 1, 'expect a silent video');
  assert.deepEqual([stream.codec_name, stream.pix_fmt, stream.width, stream.height, stream.avg_frame_rate],
    ['h264', 'yuv420p', 1920, 1080, '30/1']);
  const count = durationMs * 30 / 1000;
  assert.equal(Number(stream.nb_frames), count, 'incomplete tour');
  // Inspect every frame. Sampling once a second can miss a blank cut, or
  // reject a good recording just because the sample fell in a short fade.
  const size = 96 * 54;
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', video,
    '-vf', 'scale=96:54,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: count * size + size });
  assert.equal(pixels.length, count * size);
  const samples = new Set();
  let dark = 0;
  for (let i = 0; i < count; i++) {
    const frame = pixels.subarray(i * size, (i + 1) * size);
    dark = frame.some(value => value > 100) ? 0 : dark + 1;
    assert(dark <= 3, `blank for over 100 ms at ${(i / 30).toFixed(2)}s in ${video}`);
    if (i % 30 === 15) samples.add(frame.toString('base64'));
  }
  assert(samples.size > count / 60, 'frozen tour');

  // A returning scene should resemble its earlier appearance more than the
  // screen it replaced. Compare within this recording, after the entrances.
  // This catches a reconnect overlay covering the returning empty lobby.
  const distance = (a, b) => a.reduce((sum, pixel, i) => sum + Math.abs(pixel - b[i]), 0);
  const seen = new Map();
  let previous;
  for (const [i, { at, shot }] of steps.entries()) {
    const end = steps[i + 1]?.at ?? durationMs;
    const offset = Math.floor((at + (end - at) * .75) * 30 / 1000) * size;
    const frame = pixels.subarray(offset, offset + size);
    if (shot && seen.has(shot) && steps[i - 1].shot !== shot) {
      assert(distance(frame, seen.get(shot)) < distance(frame, previous),
        `${video} did not return to ${shot} at ${at}ms`);
    }
    if (shot) seen.set(shot, frame);
    previous = frame;
  }
}

function keep(platform, video) {
  assert(platforms.includes(platform) && video, 'use --keep <web|tvos|android> <video.mp4>');
  check(video, tour.durationMs, tour.steps);
  const dir = directory(platform);
  mkdirSync(dir, { recursive: true });
  const sha = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim();
  const chapters = tour.steps.filter(step => step.chapter).map(({ at, chapter }) => [at / 1000, chapter]);
  // Keep the chapter times of this cut even if the next timeline changes.
  const info = { sha, source: fingerprint(platform), durationMs: tour.durationMs, chapters };
  const attack = tour.steps.find(step => step.fixture?.scenario === 'garbage-attack' && step.fixture.replay);
  const posterTime = attack.at / 1000 + .7; // TRIPLE and the tiles in flight
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(posterTime), '-i', video, '-frames:v', '1',
    '-vf', 'scale=960:540', '-q:v', '2', join(dir, 'tour.jpg')]);
  copyFileSync(video, join(dir, 'tour.mp4'));
  writeFileSync(join(dir, 'tour.json'), JSON.stringify(info, null, 2) + '\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--keep') keep(...process.argv.slice(3));
  else if (process.argv[2] === '--check') {
    for (const platform of platforms) {
      const { sha, stale, durationMs } = readTour(platform);
      // Older cuts can have entirely different scenes at these timestamps.
      check(join(directory(platform), 'tour.mp4'), durationMs, stale ? [] : tour.steps);
      console.log(platform, sha, stale ? 'sources changed since capture' : 'current');
    }
  } else throw Error('use --check or --keep <web|tvos|android> <video.mp4>');
}
