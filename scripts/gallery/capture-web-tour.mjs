// Record the real display at the same timestamps as the two TV tours.
// Step JavaScript and CSS together. Capture speed cannot shorten the countdown
// or cut the garbage animation short on a slow machine.
import { chromium } from '@playwright/test';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { server } from '../../server/index.js';

const here = import.meta.dirname;
const { scenarios, tour } = JSON.parse(readFileSync(join(here, 'scenarios.json')));
const rows = new Map(scenarios.map(row => [row.key, row.fixture]));
// The TV About stack has no web counterpart. Keep the welcome page with
// its legal links on screen throughout that interval.
const steps = tour.steps
  .filter(({ shot }) => shot !== 'licenses' && shot !== 'license-text')
  .map(({ at, shot, fixture }) => ({
    at, fixture: shot === 'about' ? { scenario: 'welcome' } : fixture ?? rows.get(shot)
  }));

const output = resolve(process.argv[2] || join(here, 'shots/web/tour.mp4'));
const temp = output + '.tmp.mp4';
mkdirSync(dirname(output), { recursive: true });
const fps = 30;
const browser = await chromium.launch();
let writer;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.clock.install();
  await page.goto(`http://127.0.0.1:${server.address().port}/?test=1&bg=1&seed=1&lang=en&scenario=lobby&players=0`);
  await page.waitForFunction(() => window.__TEST__?.state().ready && document.fonts.status === 'loaded');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1500));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });

  writer = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps),
    '-vcodec', 'mjpeg', '-i', '-', '-an', '-c:v', 'libx264', '-crf', '20', '-g', '60',
    '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p', '-color_range', 'tv',
    '-movflags', '+faststart', temp], { stdio: ['pipe', 'ignore', 'inherit'] });
  await once(writer, 'spawn');
  const done = once(writer, 'close');
  writer.stdin.on('error', e => errors.push(e.message));
  const ms = k => Math.round(k * 1000 / fps);
  for (let k = 0; ms(k) < tour.durationMs; k++) {
    while (steps.length && steps[0].at <= ms(k)) {
      const { at, fixture } = steps.shift();
      console.log(at, fixture.scenario);
      await page.evaluate(f => window.__TEST__.fixture(f), fixture);
    }
    const delta = ms(k + 1) - ms(k);
    await page.clock.runFor(delta);
    await page.evaluate(dt => {
      for (const a of document.getAnimations()) a.currentTime += dt;
    }, delta);
    const frame = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (errors.length || writer.exitCode !== null) throw Error(errors.join('\n') || 'ffmpeg stopped early');
    if (!writer.stdin.write(frame)) await once(writer.stdin, 'drain');
  }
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
