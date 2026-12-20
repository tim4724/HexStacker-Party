'use strict';

// Offline display benchmark: the core's bench match (a recorded one, without
// phones or a relay) with one, four and eight boards. The numbers are hex_perf's.
// Frame intervals include browser scheduling, work times do not cover presentation.
const SECONDS = 20;   // a figure of a column is the median over the seconds

async function main() {
  const { chromium } = require('@playwright/test');
  const { once } = require('node:events');
  const { server } = require('../server');
  const browser = await chromium.launch();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const results = [];
    for (const players of [1, 4, 8]) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      const errors = [], seconds = [];
      page.on('pageerror', err => errors.push(err.message));
      page.on('console', msg => {
        if (msg.type() === 'error') errors.push(msg.text());
        if (msg.text().startsWith('HexPerf ')) seconds.push(JSON.parse(msg.text().slice(8)));
      });
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.goto('http://127.0.0.1:' + server.address().port + '/?scenario=bench&perf=1&players=' + players);
      await page.waitForFunction(() => window.__TEST__?.state().elapsed > 0);
      seconds.length = 0;
      while (seconds.length <= SECONDS && !errors.length) await page.waitForEvent('console');
      if (errors.length) throw Error(errors.join('\n'));
      seconds.shift();   // begun before the match
      const median = (read) => seconds.map(read).sort((a, b) => a - b)[seconds.length >> 1];
      const row = { players, fps: median(s => s.fps), late: median(s => s.late) };
      for (const name of ['frameMs', 'simMs', 'buildMs', 'submitMs']) {
        for (const p of ['p50', 'p95']) row[name + ' ' + p] = median(s => s[name]?.[p] ?? 0);
      }
      results.push(row);
      await page.close();
    }
    console.table(results);
  } finally {
    server.close();
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
