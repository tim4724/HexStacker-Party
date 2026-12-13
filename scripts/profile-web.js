'use strict';

// Offline display benchmark. The harness boots real boards and then uses the
// production frame/tile skips. Frame intervals include browser scheduling.
// Work times cover JS and synchronous Canvas work, not presentation.
async function measureDisplay({ mode, players = 8, frames = 150 }) {
  await document.fonts.ready;
  const ids = Array.from({ length: players }, (_, i) => String(i + 1));
  window.__TEST__.adclip = true;
  window.__TEST__.bootLocalGame({
    seed: 12345, playerInfo: ids.map(id => ({ id, name: 'Bench ' + id })),
  });
  const game = window.displayGame;
  game.update(2600); // settle the opening pieces inside the visible well
  if (mode === 'pulse') {
    for (const board of game.boards.values()) {
      const row = board.grid[board.grid.length - 1];
      row.fill(1);
      row[0] = 0;
      board.gridVersion++;
    }
  }

  const intervals = [], work = [];
  const original = window.renderLoop;
  let previous, paints = 0;
  const draw = window.renderFrame;
  window.renderFrame = function (time) {
    if (previous != null) paints++;
    draw(time);
  };
  window.renderLoop = function (time) {
    const start = performance.now();
    original(time);
    if (previous != null) work.push(performance.now() - start);
  };
  try {
    for (let i = -30; i <= frames; i++) {
      const now = await new Promise(requestAnimationFrame);
      if (game !== window.displayGame) throw Error('Round ended during measurement');
      if (i > 0) intervals.push(now - previous);
      if (i >= 0) previous = now;
      if (mode === 'pulse') continue;
      const count = mode === 'all' ? players : 1;
      for (let j = 0; j < count; j++) {
        const seat = count === 1 ? (i + 30) % players : j;
        const turn = count === 1 ? Math.floor((i + 30) / players) : i;
        window.onInput(ids[seat], { action: (seat + turn) % 2 ? 'left' : 'right' });
      }
      if (mode === 'locks' && i % 18 === 0) {
        window.onInput(ids[Math.abs(i / 18) % players], { action: 'hard_drop' });
      }
    }
  } finally {
    window.stopRenderLoop();
    window.renderLoop = original;
    window.renderFrame = draw;
  }
  if (work.length !== frames || !paints) throw Error('No active display loop');
  function percentile(values, p) {
    values.sort((a, b) => a - b);
    return +values[Math.round((values.length - 1) * p)].toFixed(2);
  }
  return {
    mode, players, frames, paints,
    width: window.canvas.width, height: window.canvas.height,
    workP50: percentile(work, 0.5), workP95: percentile(work, 0.95),
    intervalP95: percentile(intervals, 0.95),
    over25ms: intervals.filter(dt => dt > 25).length,
  };
}

async function main() {
  const { chromium } = require('@playwright/test');
  const { once } = require('node:events');
  const { server } = require('../server');
  const browser = await chromium.launch();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const results = [];
    for (const mode of ['one', 'all', 'pulse', 'locks']) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
      await page.goto('http://127.0.0.1:' + server.address().port + '/?test=1&seed=12345');
      await page.waitForFunction(() => window.__TEST__);
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      results.push(await page.evaluate(measureDisplay, { mode }));
      if (errors.length) throw Error(errors.join('\n'));
      await page.close();
    }
    console.table(results);
  } finally {
    server.close();
    await browser.close();
  }
}

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
module.exports = { measureDisplay };
