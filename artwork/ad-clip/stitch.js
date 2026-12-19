// Stitch the per-clip JPEG frame sequences into the Apple TV App Store
// preview, exports/hexstacker-party-apple-tv-app-store.mp4. Each clip dir was written by
// capture.js with frame-%04d.jpg + meta.json. We feed each as an ffmpeg
// image-sequence input, chain xfades between them, and encode straight from
// the frames, so the preview costs one generation of loss.
// The platform trailers are built separately by `npm run ad:trailer`.
//
// Usage: node artwork/ad-clip/stitch.js
// Requires: ffmpeg + ffprobe on PATH. Soft-fails if ffmpeg is missing.

'use strict';

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { describeVariants, getVariants } = require('./variants');

const RAW_DIR = path.resolve(__dirname, 'output', 'raw');
const OUT_PATH = path.resolve(__dirname, 'exports', 'hexstacker-party-apple-tv-app-store.mp4');
const FRAME_EXT = 'jpg';
const MUSIC_PATH = path.resolve(__dirname, '..', '..', 'public', 'shared', 'music', 'lunar-joyride.mp3');

// Music level — drop to ~50% so the upbeat loop sits behind the visual.
// 0 disables audio entirely.
const MUSIC_VOLUME = parseFloat(process.env.AD_MUSIC_VOLUME);
const MUSIC_LEVEL = isNaN(MUSIC_VOLUME) ? 0.5 : MUSIC_VOLUME;
const MUSIC_OFFSET_SEC = parseFloat(process.env.AD_MUSIC_OFFSET_SEC) || 0;

const ASPECTS = ['16x9'];

// 400ms dissolve between every cut.
const XFADE_MS = 400;
const FPS = 60;

// Every value below is pinned by Apple's spec, not by taste. See:
// https://developer.apple.com/help/app-store-connect/reference/app-preview-specifications/
//   - Apple TV previews are accepted at 1920×1080 ONLY. There is no 4K tier,
//     so the 4K capture's job here is to be a supersampled source.
//   - Max 30 fps (we capture 60, so this halves cleanly to 30).
//   - H.264 up to High Profile Level 4.0.
//   - Target bit rate 10-12 Mbps, hence VBR rather than CRF.
//   - Audio must be stereo 256kbps AAC at 44.1 or 48 kHz.
//   - Length must be 15-30s inclusive. The clean variant lands at ~30.4s (each
//     clip carries capture.js's 120ms TAIL_MS past its declared duration),
//     so the deliverable is trimmed to APPSTORE_MAX_SEC with the music
//     fade-out retimed to match — a plain -t would cut the fade mid-way.
// ProRes 422 HQ is the other accepted codec and is nominally higher quality,
// but 1080p30 HQ runs ~176 Mbps → ~660MB for 30s, over Apple's 500MB cap.
const APPSTORE_WIDTH = 1920;
const APPSTORE_HEIGHT = 1080;
const APPSTORE_FPS = 30;
const APPSTORE_BITRATE = '11M';
const APPSTORE_MAXRATE = '12M';
const APPSTORE_BUFSIZE = '24M';
const APPSTORE_AUDIO_BITRATE = '256k';
const APPSTORE_AUDIO_RATE = 48000;
const APPSTORE_MAX_SEC = 29.9;
const APPSTORE_MAX_BYTES = 500 * 1024 * 1024;

function main() {
  const variants = getVariants();
  console.log(describeVariants(variants));

  if (!hasBin('ffmpeg')) {
    console.warn('ffmpeg not on PATH — skipping stitch.');
    process.exit(0);
  }
  if (!fs.existsSync(RAW_DIR)) {
    console.error(`Raw dir missing: ${RAW_DIR}. Run \`npm run ad:capture\` first.`);
    process.exit(1);
  }

  for (const variant of variants) {
    if (variants.length > 1) {
      console.log(`Variant: ${variant.name} — ${variant.description}`);
    }
    for (const aspect of ASPECTS) {
      stitchAspect(variant, aspect);
    }
  }
}

function stitchAspect(variant, aspect) {
  const clipNames = variant.clips.map((c) => c.name);
  const clipDirs = clipNames.map((name) => path.join(RAW_DIR, `clip-${name}-${aspect}`));
  const missing = clipDirs.filter((d) => !fs.existsSync(path.join(d, 'meta.json')));
  if (missing.length > 0) {
    console.warn(`Skipping ${aspect} — missing inputs:\n  ${missing.join('\n  ')}`);
    return;
  }

  const metas = clipDirs.map((d) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(d, 'meta.json'), 'utf-8'));
    } catch (err) {
      console.error(`Bad meta.json in ${d}: ${err.message}`);
      process.exit(1);
    }
  });
  const durations = metas.map((m) => m.frameCount / m.fps);

  const ref = metas[0];
  const totalSecFull = durations.reduce((a, b) => a + b, 0) - (clipDirs.length - 1) * (XFADE_MS / 1000);
  const xfadeNote = clipDirs.length > 1 ? `xfade ${XFADE_MS}ms, ` : '';
  console.log(`Encoding App Store preview → ${path.relative(process.cwd(), OUT_PATH)} ` +
    `(${APPSTORE_WIDTH}×${APPSTORE_HEIGHT}, ${xfadeNote}${APPSTORE_FPS}fps, ${APPSTORE_BITRATE} VBR)`);

  // Each clip is an image-sequence input. ffmpeg requires `-framerate` to
  // come BEFORE its `-i`, so we build the input args explicitly per clip.
  const inputArgs = [];
  for (const dir of clipDirs) {
    inputArgs.push('-framerate', String(FPS), '-i', path.join(dir, `frame-%04d.${FRAME_EXT}`));
  }

  // --- Filter graph: optional uniform pre-scale, then xfade chain ---
  // Scaling happens per-input, BEFORE the xfade chain, so the blends run at
  // 1080p instead of 4K, at no quality cost (scale-then-blend and
  // blend-then-scale are equivalent here).
  const xfadeSec = XFADE_MS / 1000;
  const targetW = APPSTORE_WIDTH;
  const targetH = APPSTORE_HEIGHT;
  const needsScale = targetW !== ref.captureWidth || targetH !== ref.captureHeight;
  if (needsScale) {
    console.log(`  scale: ${ref.captureWidth}×${ref.captureHeight} → ${targetW}×${targetH} (lanczos)`);
  }

  const filterParts = [];
  for (let i = 0; i < clipDirs.length; i++) {
    if (needsScale) {
      filterParts.push(`[${i}:v]scale=${targetW}:${targetH}:flags=lanczos[i${i}]`);
    }
  }
  const baseLabel = (i) => needsScale ? `i${i}` : `${i}:v`;
  if (clipDirs.length === 1) {
    // Single-clip variant — no xfade chain to build. The `null` filter is a
    // pass-through that just relabels the stream so `-map [vraw]` works.
    filterParts.push(`[${baseLabel(0)}]null[vraw]`);
  } else {
    let runningOffset = durations[0] - xfadeSec;
    let lastLabel = baseLabel(0);
    for (let i = 1; i < clipDirs.length; i++) {
      const outLabel = i === clipDirs.length - 1 ? 'vraw' : `v${i}`;
      filterParts.push(`[${lastLabel}][${baseLabel(i)}]xfade=transition=fade:duration=${xfadeSec}:offset=${runningOffset.toFixed(3)}[${outLabel}]`);
      runningOffset += durations[i] - xfadeSec;
      lastLabel = outLabel;
    }
  }
  // Convert full-range JPEG input to TV-range yuv420p with bt709 tags. The
  // pixel data is actually remapped (scale=in_range=full:out_range=tv) —
  // not just relabeled — so colors render the same after players apply
  // TV-range expansion. Avoids the yuvj420p tag that some upload pipelines
  // reject (e.g. AirConsole's trailer uploader).
  filterParts.push('[vraw]scale=in_range=full:out_range=tv,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709[vout]');

  // Duration the encode actually emits, capped by Apple's 30s ceiling.
  const totalSec = Math.min(totalSecFull, APPSTORE_MAX_SEC);
  if (totalSec < totalSecFull) {
    console.log(`  trim: ${totalSecFull.toFixed(2)}s → ${totalSec.toFixed(2)}s`);
  }

  // --- Audio: optional music bed mixed in the same pass ---
  const useMusic = MUSIC_LEVEL > 0 && fs.existsSync(MUSIC_PATH);
  const audioInputs = [];
  if (useMusic) {
    // -t caps music duration to the video length so a high MUSIC_OFFSET_SEC
    // near end-of-track can't make audio the shorter stream and let -shortest
    // truncate the video. The fade-out is timed off the trimmed duration,
    // so the output still ends on a complete fade.
    audioInputs.push('-ss', String(MUSIC_OFFSET_SEC), '-t', totalSec.toFixed(3), '-i', MUSIC_PATH);
    const fadeOutStart = Math.max(0, totalSec - 0.7);
    // The track is mono. Copied to both sides, as ffmpeg's own upmix takes 3 dB off.
    filterParts.push(
      `[${clipDirs.length}:a]pan=stereo|c0=c0|c1=c0,volume=${MUSIC_LEVEL},` +
      `afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.7[aout]`,
    );
  }

  const args = [
    '-y', '-loglevel', 'error', '-stats',
    ...inputArgs,
    ...audioInputs,
    '-filter_complex', filterParts.join(';'),
    '-map', '[vout]',
  ];
  if (useMusic) {
    args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', APPSTORE_AUDIO_BITRATE, '-ac', '2',
      '-ar', String(APPSTORE_AUDIO_RATE), '-shortest');
    console.log(`  music: ${path.basename(MUSIC_PATH)} @ ${MUSIC_LEVEL}× from ${MUSIC_OFFSET_SEC}s`);
  }
  args.push(
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-preset', 'slow',
    '-b:v', APPSTORE_BITRATE, '-maxrate', APPSTORE_MAXRATE, '-bufsize', APPSTORE_BUFSIZE,
    '-r', String(APPSTORE_FPS),
    '-t', totalSec.toFixed(3),
    '-profile:v', 'high', '-level', '4.0',
    '-color_range', 'tv', '-colorspace', 'bt709',
    '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart',
    OUT_PATH,
  );

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  try {
    execFileSync('ffmpeg', args, { stdio: 'inherit' });
  } catch (err) {
    console.error(`ffmpeg failed for the App Store preview (${aspect}): ${err.message}`);
    console.error(`  command: ffmpeg ${args.map(quoteArg).join(' ')}`);
    process.exit(1);
  }

  // Sanity-check the encoded output: catches the silent failure mode where
  // ffmpeg returns 0 but produces a 0-frame or wrong-duration mp4 (e.g. a
  // bad filter graph that drops video but keeps audio).
  const expectedSec = totalSec;
  if (hasBin('ffprobe')) {
    const actual = parseFloat(execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'format=duration',
      '-of', 'default=nw=1:nk=1', OUT_PATH,
    ], { encoding: 'utf-8' }).trim());
    const drift = Math.abs(actual - expectedSec);
    if (!isFinite(actual) || drift > 0.5) {
      console.error(`encoded duration ${actual}s drifts ${drift.toFixed(2)}s from expected ${expectedSec.toFixed(2)}s`);
      process.exit(1);
    }
    console.log(`  verified: ${actual.toFixed(2)}s (expected ${expectedSec.toFixed(2)}s)`);
    verifyAppStoreSpec(OUT_PATH, actual);
  }
}

// Apple rejects an out-of-spec preview at upload, long after this script has
// exited, so the spec is asserted here rather than trusted. Checks what the
// encoder could plausibly get wrong; codec/profile/level are pinned above.
function verifyAppStoreSpec(outPath, durationSec) {
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,r_frame_rate,profile,level',
    '-of', 'json', outPath,
  ], { encoding: 'utf-8' })).streams[0];

  const [num, den] = probe.r_frame_rate.split('/').map(Number);
  const fps = num / den;
  const bytes = fs.statSync(outPath).size;
  const problems = [];

  if (durationSec < 15 || durationSec > 30) problems.push(`duration ${durationSec.toFixed(2)}s outside Apple's 15-30s range`);
  if (probe.width !== APPSTORE_WIDTH || probe.height !== APPSTORE_HEIGHT) problems.push(`resolution ${probe.width}×${probe.height} — Apple TV previews must be ${APPSTORE_WIDTH}×${APPSTORE_HEIGHT}`);
  if (fps > 30.01) problems.push(`${fps.toFixed(2)}fps exceeds Apple's 30fps max`);
  // ffprobe reports level as an integer: 40 == Level 4.0.
  if (Number(probe.level) > 40) problems.push(`H.264 Level ${(Number(probe.level) / 10).toFixed(1)} exceeds Apple's High Profile Level 4.0`);
  if (bytes > APPSTORE_MAX_BYTES) problems.push(`${(bytes / 1024 / 1024).toFixed(0)}MB exceeds Apple's 500MB max`);

  if (problems.length) {
    console.error(`App Store preview is out of spec:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(`  App Store spec OK: ${probe.width}×${probe.height}, ${fps.toFixed(0)}fps, ` +
    `${probe.profile} L${(Number(probe.level) / 10).toFixed(1)}, ${(bytes / 1024 / 1024).toFixed(1)}MB`);
}

function quoteArg(a) {
  return /[\s'"\\]/.test(a) ? `'${a.replace(/'/g, "'\\''")}'` : a;
}

function hasBin(name) {
  try {
    execFileSync(name, ['-version'], { stdio: 'ignore' });
    return true;
  } catch (_) {
    return false;
  }
}

main();
