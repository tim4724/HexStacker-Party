'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { server } = require('../../../server');
const output = path.join(__dirname, '../output/raw/trailer/pressure');
const frame = beat => Math.round(beat * 60 * 60 / 132);

// First the four phones, then the unobstructed boards. Each shot starts with
// a different mix of raised rows, incoming attacks and wells for triples.
const shots = [
  { start: 16, end: 24, level: 2, seed: 16, floor: [2,0,1,3], wells: [0,3], delays: [5,49], target: 2 },
  { start: 24, end: 34, level: 6, seed: 31, floor: [0,3,2,1], wells: [3,1], delays: [37,7], target: 0 },
  { start: 34, end: 44, level: 11, seed: 74, floor: [3,0,2,1], wells: [2], delays: [18], target: 3 },
  { start: 44, end: 57, level: 6, seed: 58, floor: [1,3,0,2,2,1,0,3], wells: [1,7,3,4], delays: [3,32,14,54], target: 6 },
];

async function stage({level, seed, floor, wells, delays, target}) {
  const {planNextPlacement, makeRng} = await import('/artwork/ad-clip/ai-player.js');
  const names = ['Emma', 'Jake', 'Sofia', 'Liam', 'Mia', 'Noah', 'Ava', 'Leo'];
  const playerInfo = floor.map((_, slot) => ({
    name: names[slot], slot, id: names[slot], level, startLines: (level-1)*10 + (slot+1)%4,
  }));
  window.__TEST__.bootLocalGame({seed, playerInfo, prefillRows: 5});
  stopRenderLoop();
  let time = 10000;
  performance.now = () => time;
  const events = [], gestures = [];
  const onEvent = displayGame.callbacks.onEvent;
  displayGame.callbacks.onEvent = e => {
    if (e.type === 'garbage_sent') events.push({type: 'send', player: names.indexOf(e.senderId), lines: e.lines});
    onEvent(e);
  };
  const pace = level === 11 ? 175 : level === 6 ? 230 : 290;
  const slots = playerOrder.map((id, i) => {
    const b = displayGame.boards.get(id);
    const rng = makeRng(seed + 13*i);
    b.holdPiece = GameConstants.PIECE_TYPES[(i+seed)%6];
    const index = wells.indexOf(i);
    const plan = [];
    if (index >= 0) {
      const col = index % 2 ? 6 : 2;
      for (const [j, row] of b.grid.slice(-5).entries()) {
        if (j >= 2) {
          for (let c = 0; c < row.length; c++) row[c] ||= 1+Math.floor(rng()*6);
        }
        row[col] = 0;
      }
      b.nextPieces.unshift('I3');
      b.spawnPiece();
      b.gridVersion++;
      plan.push({action:'rotateCW', delayMs:100}, {action:col === 2 ? 'swipeLeft' : 'swipeRight', count:2, delayMs:220},
        {action:'hardDrop', delayMs:280});
    }
    if (floor[i]) window.__TEST__.injectGarbage(i, floor[i]);
    // Start partway through an earlier attack's countdown. All subsequent
    // sends, cancellations and rises follow normal gameplay rules.
    if (i === target) {
      const manager = displayGame.garbageManager;
      manager.processLineClear(playerOrder[wells[0]], 3, other => other === id ? 0 : 10, 0);
      manager.tick(2900);
    }
    const raise = b.applyGarbage.bind(b);
    b.applyGarbage = (lines, gap) => {
      events.push({type:'rise', player:i, lines});
      raise(lines, gap);
    };
    return {rng, plan, next: index >= 0 ? delays[index] : Math.round(rng()*15)};
  });

  window.advance = n => {
    time = 10000 + n*1000/60;
    slots.forEach((slot, player) => {
      if (n < slot.next) return;
      const board = displayGame.boards.get(playerOrder[player]);
      if (!board.currentPiece) return;
      if (!slot.plan.length) {
        slot.plan = planNextPlacement(window, player, slot.rng, {
          tapMin: pace, tapMax: pace+75, dropMin: pace+85, dropMax: pace+165,
        });
        if (!slot.plan) throw Error('Player eliminated');
      }
      const step = slot.plan[0];
      const move = {swipeLeft:'moveLeft', swipeRight:'moveRight'}[step.action] || step.action;
      if (window.__TEST__.applyMove(player, move)) {
        if (!step.gesture) {
          step.gesture = {player, action:step.action, frame:n, ms:time-10000, count:0};
          gestures.push(step.gesture);
        }
        step.gesture.count++;
        step.gesture.endMs = time-10000;
      }
      if (step.count && --step.count > 0) slot.next = n+4;
      else {
        slot.plan.shift();
        slot.next = n + Math.round((slot.plan[0]?.delayMs || pace+70)*.06);
      }
    });
    gameState = stepEngine(1000/60);
    renderFrame(time);
    if (gameState.players.some(p => !p.alive)) throw Error('Unexpected KO on frame '+n);
    return {events:events.splice(0), image: canvas.toDataURL('image/jpeg', .98).split(',')[1]};
  };
  window.moves = gestures;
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
  await page.goto('http://127.0.0.1:' + server.address().port + '/?adclip=1&seed='+shot.seed+'&lang=en');
  await page.waitForFunction(() => window.__TEST__?.bootLocalGame);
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
  await page.close();
  if (!events.some(e => e.type === 'send') || !events.some(e => e.type === 'rise')) {
    throw Error('Each shot should show both an attack and rising garbage');
  }
  fs.writeFileSync(manifest, JSON.stringify({...shot, events, gestures}));
}

async function main() {
  const browser = await chromium.launch();
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    for (const shot of process.argv.includes('--phones-only') ? shots.slice(0, 1) : shots) {
      await capture(browser, shot);
    }
  } finally {
    server.close();
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
