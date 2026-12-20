// The gallery ships reviewed native recordings. Hosted runners verify the media
// without having to bring up two GPU-backed TV devices.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from '../../native/scripts/source-hash.mjs';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const platforms = ['tvos', 'android'];
const manifest = readFileSync(join(here, 'scenarios.json'));
const { tour } = JSON.parse(manifest);
const directory = platform => join(here, 'shots-device', platform);

// Include UI changes as well as engine and timeline changes. Ignore builds,
// test code and the videos themselves. Works in a shallow checkout.
function fingerprint(platform) {
  const hash = createHash('sha256').update(sourceHash(root)).update(manifest);
  const dirs = platform === 'tvos' ? ['appletv/Sources'] : [
    'android/tv/src/main', 'android/core/src/commonMain', 'android/core/src/jvmAndroidMain'
  ];
  for (const dir of dirs) {
    const files = readdirSync(join(root, dir), { recursive: true }).sort();
    for (const file of files) {
      if (/\.(kt|swift|xcstrings|xml|ttf)$/.test(file)) hash.update(file).update(readFileSync(join(root, dir, file)));
    }
  }
  return hash.digest('hex');
}

export function readTour(platform) {
  const info = JSON.parse(readFileSync(join(directory(platform), 'tour.json')));
  return { ...info, stale: info.source !== fingerprint(platform) };
}

function check(video, durationMs) {
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', video]));
  const [stream] = probe.streams;
  assert.equal(probe.streams.length, 1, 'expect a silent video');
  assert.deepEqual([stream.codec_name, stream.pix_fmt, stream.width, stream.height, stream.avg_frame_rate],
    ['h264', 'yuv420p', 1920, 1080, '30/1']);
  assert.equal(Number(stream.nb_frames), durationMs * 30 / 1000, 'incomplete tour');
  // Decode the entire file. A successful screenrecord exit alone can leave a
  // truncated or frozen recording.
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', video,
    '-vf', 'fps=1,scale=96:54,format=gray', '-f', 'rawvideo', '-']);
  const size = 96 * 54;
  assert.equal(pixels.length, durationMs / 1000 * size);
  const frames = Array.from({ length: pixels.length / size }, (_, i) => pixels.subarray(i * size, (i + 1) * size));
  assert(frames.every(frame => frame.some(value => value > 100)), 'blank frame in tour');
  assert(new Set(frames.map(frame => frame.toString('base64'))).size > frames.length / 2, 'frozen tour');
}

function keep(platform, video) {
  assert(platforms.includes(platform) && video, 'use --keep <tvos|android> <video.mp4>');
  check(video, tour.durationMs);
  const dir = directory(platform);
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
      check(join(directory(platform), 'tour.mp4'), durationMs);
      console.log(platform, sha, stale ? 'sources changed since capture' : 'current');
    }
  } else throw Error('use --check or --keep <tvos|android> <video.mp4>');
}
