'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { server } = require('../../../server');
const tapes = require('../composite/tapes.json');
const output = path.join(__dirname, '../output/raw/trailer/pressure');
const frame = beat => Math.round(beat * 60 * 60 / 132);

// First the four phones, then the unobstructed boards. Each shot is a moment of a
// recorded match, as in CLIPS (../composite/clips/gameplay-clip.js), with an
// attack on its way and garbage that rises.
const shots = [
  { start: 16, end: 24, ...tapes.phones },
  { start: 24, end: 34, ...tapes.rounded },
  { start: 34, end: 44, ...tapes.neon },
  { start: 44, end: 57, players: 8, level: 6, t: 57500 },
];

async function stage({start, end, ...match}) {
  const {readGestures} = await import('/artwork/ad-clip/gestures.js');
  const fixture = {scenario: 'bench', ...match};
  const moves = await readGestures(fixture, (end-start) * 60000/132);
  const {__TEST__} = window;
  __TEST__.fixture(fixture);
  while (!__TEST__.state().ready) await new Promise(requestAnimationFrame);

  // From here on advance() is the display's clock.
  const begin = performance.now();
  let time = begin, frames = [];
  performance.now = () => time;
  await new Promise(resolve => {
    requestAnimationFrame(resolve);
    window.requestAnimationFrame = callback => frames.push(callback);
  });
  __TEST__.fixture({...fixture, replay: true});

  const gestures = window.moves = [];
  // The time a batch lands tells it from those that were on their way before.
  const landings = (state, seat) => seat.queue.map(batch => state.elapsed + batch.msLeft);
  let before = __TEST__.state();
  window.advance = n => {
    const ms = n*1000/60;
    time = begin + ms;
    frames.splice(0).forEach(callback => callback(time));
    const image = document.getElementById('game-canvas').toDataURL('image/jpeg', .98).split(',')[1];

    const state = __TEST__.state(), events = [];
    state.seats.forEach((seat, player) => {
      if (!seat.alive) throw Error('Unexpected KO on frame '+n);
      const was = before.seats[player];
      const last = Math.max(0, ...landings(before, was));
      landings(state, seat).forEach((at, i) => {
        const {senderId, lines} = seat.queue[i];
        if (at > last+1) events.push({type: 'send', player: state.seats.findIndex(s => s.id === senderId), lines});
      });
      // A clear of one's own cancels garbage instead.
      if (seat.readyLines < was.readyLines && seat.lines === was.lines) {
        events.push({type: 'rise', player, lines: was.readyLines-seat.readyLines});
      }
    });
    before = state;
    while (moves.length && moves[0].at <= state.elapsed) {
      const {player, action, count, at, end} = moves.shift();
      gestures.push({player, action, count, frame: n, ms, endMs: ms+end-at});
    }
    return {events, image};
  };
}

async function capture(browser, shot) {
  const dir = path.join(output, String(shot.start));
  fs.mkdirSync(dir, {recursive:true});
  // Only a complete shot has a manifest. A failed rerun must never pair
  // new frames with the previous capture's timing and event log.
  const manifest = path.join(dir, 'meta.json');
  fs.rmSync(manifest, {force:true});
  const page = await browser.newPage({viewport: {width:1920, height:shot.start === 16 ? 870 : 1080},
    deviceScaleFactor:1.5, locale:'en-US'});
  await page.goto('http://127.0.0.1:' + server.address().port + '/?adclip=1&lang=en');
  await page.waitForFunction(() => window.__TEST__?.state().roomState);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(stage, shot);
  const events = [];
  for (let n = 0; n < frame(shot.end)-frame(shot.start); n++) {
    const data = await page.evaluate(n => window.advance(n), n);
    fs.writeFileSync(path.join(dir, n+'.jpg'), Buffer.from(data.image, 'base64'));
    for (const e of data.events) events.push({...e, frame:n});
  }
  console.log(shot.start, events);
  const gestures = await page.evaluate(() => window.moves);
  const plates = await page.evaluate(() => window.__TEST__.state().layout.map(b => b.plate));
  await page.close();
  if (!events.some(e => e.type === 'send') || !events.some(e => e.type === 'rise')) {
    throw Error('Each shot should show both an attack and rising garbage');
  }
  fs.writeFileSync(manifest, JSON.stringify({start: shot.start, end: shot.end, events, gestures, plates}));
}

async function main() {
  const browser = await chromium.launch();
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const chosen = process.argv.includes('--phones-only') ? shots.slice(0, 1) : shots;
    await Promise.all(chosen.map(shot => capture(browser, shot)));
  } finally {
    server.close();
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
