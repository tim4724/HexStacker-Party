// Record the real display at the same timestamps as the two TV tours.
// Step JavaScript and CSS together. Capture speed cannot shorten the countdown
// or cut the garbage animation short on a slow machine.
import { chromium } from '@playwright/test';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { server } from '../../server/index.js';
import { fps, playWebTour } from './web-tour.mjs';

const here = import.meta.dirname;
const output = resolve(process.argv[2] || join(here, 'shots/web/tour.mp4'));
const temp = output + '.tmp.mp4';
mkdirSync(dirname(output), { recursive: true });
const browser = await chromium.launch();
let writer;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  writer = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps),
    '-vcodec', 'mjpeg', '-i', '-', '-an', '-c:v', 'libx264', '-crf', '20', '-g', '60',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p,'
      + 'setparams=range=tv:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709',
    '-movflags', '+faststart', temp], { stdio: ['pipe', 'ignore', 'inherit'] });
  await once(writer, 'spawn');
  const done = once(writer, 'close');
  writer.stdin.on('error', e => errors.push(e.message));
  await playWebTour(page, `http://127.0.0.1:${server.address().port}`, async () => {
    const frame = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (errors.length || writer.exitCode !== null) throw Error(errors.join('\n') || 'ffmpeg stopped early');
    if (!writer.stdin.write(frame)) await once(writer.stdin, 'drain');
  });
  writer.stdin.end();
  const [code] = await done;
  if (code !== 0) throw Error('ffmpeg exited with ' + code);
  renameSync(temp, output);
  console.log('Recorded', output);
} finally {
  writer?.kill();
  rmSync(temp, { force: true });
  await browser.close();
  server.close();
}
