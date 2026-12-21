// The recorder and the browser test run the same timeline on one display.
// Reloading between shots would miss overlays left behind by a previous scene.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { scenarios, tour } = JSON.parse(readFileSync(new URL('./scenarios.json', import.meta.url)));
const rows = new Map(scenarios.map(row => [row.key, row.fixture]));
// The TV About stack has no web counterpart. Keep the welcome page with
// its legal links on screen throughout that interval.
const steps = tour.steps
  .filter(({ shot }) => shot !== 'licenses' && shot !== 'license-text')
  .map(({ at, shot, fixture }) => ({
    at, shot, fixture: shot === 'about' ? { scenario: 'welcome' } : fixture ?? rows.get(shot)
  }));

export const fps = 30;
const ms = k => Math.round(k * 1000 / fps);

// Inspect the rendered page before the next cut, after its entrance animation.
async function checkScene(page, { at, shot, fixture }) {
  const { scenario, players } = fixture;
  const label = `${at}ms ${shot ?? scenario}`;
  const retrying = scenario === 'reconnecting' || scenario === 'create-error-retry';
  const disconnected = scenario === 'disconnected' || scenario === 'create-error';
  const results = scenario === 'results' || scenario === 'results-transition';
  const lobby = scenario === 'lobby' || scenario.startsWith('create-error');
  const visible = async (selector, expected) => {
    assert.equal(await page.locator(selector).isVisible(), expected,
      `${label}: ${selector} should be ${expected ? 'visible' : 'hidden'}`);
  };
  await visible('#welcome-screen', scenario === 'welcome');
  await visible('#lobby-screen', lobby);
  await visible('#game-screen', !lobby && scenario !== 'welcome');
  await visible('#results-screen', results);
  await visible('#pause-overlay', scenario === 'pause');
  await visible('#reconnect-overlay', retrying || disconnected);
  await visible('#reconnect-btn', disconnected);
  if (scenario === 'lobby') {
    await visible('#qr-code[data-qr-sig]', true);
    assert.equal(await page.locator('#player-list .player-card:not(.empty)').count(), players, label);
    assert.equal(await page.locator('#start-btn').isDisabled(), players === 0, label);
  }
  if (results) {
    assert.equal(await page.locator('#results-list .result-row').count(), players, label);
    await visible('#global-board', scenario === 'results-transition' || !!fixture.highscores);
  }
}

export async function playWebTour(page, baseURL, captureFrame = null) {
  await page.clock.install();
  await page.goto(`${baseURL}/?test=1&bg=1&seed=1&lang=en&scenario=lobby&players=0`);
  await page.waitForFunction(() => window.__TEST__?.state().ready && document.fonts.status === 'loaded');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1500));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });

  let k = 0;
  for (const [i, step] of steps.entries()) {
    const end = steps[i + 1]?.at ?? tour.durationMs;
    if (captureFrame) console.log(step.at, step.shot ?? step.fixture.scenario);
    await page.evaluate(f => window.__TEST__.fixture(f), step.fixture);
    for (; ms(k) < end; k++) {
      const delta = ms(k + 1) - ms(k);
      await page.clock.runFor(delta);
      await page.evaluate(dt => {
        for (const a of document.getAnimations()) a.currentTime += dt;
      }, delta);
      if (captureFrame) await captureFrame();
    }
    await checkScene(page, step);
  }
}
