'use strict';

// Drive a dedicated HEXPERF room through the real web controllers. Only the
// controller assets are served on loopback. Signaling and input use the same
// relay and WebRTC implementation as a phone opening the QR link.
const { chromium } = require('@playwright/test');
const { server } = require('../../server');
const { setTimeout: sleep } = require('node:timers/promises');
const { once } = require('node:events');
const assert = require('node:assert/strict');

async function profile() {
  const join = new URL(process.env.HEXJOIN);
  const players = Number(process.env.HEXPLAYERS || 2);
  const rounds = Number(process.env.HEXROUNDS || 1);
  const relayOnly = process.env.HEXRELAYONLY === '1';
  const reconnect = process.env.HEXRECONNECT === '1';
  const continuous = process.env.HEXCONTINUOUS === '1';
  assert(/^\/[a-z0-9]+$/i.test(join.pathname), 'Expected the join URL of an empty test room');
  assert(Number.isInteger(players) && players >= 1 && players <= 8);
  assert(Number.isSafeInteger(rounds) && rounds >= 1);
  assert(!reconnect || players >= 2, 'The reconnect test needs a second controller');
  assert(!continuous || players === 8, 'Continuous play is paced for eight boards');

  const browser = await chromium.launch();
  const pages = [];
  const all = fn => Promise.all(pages.map(page => page.evaluate(fn)));
  const waitForAll = fn => Promise.all(pages.map(page => page.waitForFunction(fn)));
  async function report(phase) {
    const status = await all(() => ({
      slot: peerIndex, rtc: fastlaneLive(), acks: fastlane?.getStats(0)?.received || 0,
    }));
    console.log(new Date().toISOString(), phase, JSON.stringify(status));
    assert(status.every(peer => peer.rtc === !relayOnly), 'Unexpected controller transport');
  }

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = new URL(join.pathname, 'http://127.0.0.1:' + server.address().port);
    url.hash = join.hash;
    url.searchParams.set('test', '1');
    if (relayOnly) url.searchParams.set('fastlane', '0');
    // Separate browser contexts keep each controller's stored identity private.
    for (let i = 0; i < players; i++) {
      const page = await browser.newPage({ viewport: { width: 414, height: 896 } });
      pages.push(page);
      page.setDefaultTimeout(15000);
      await page.goto(url.href);
      await page.fill('#name-input', 'Bench ' + (i + 1));
      await page.click('#name-join-btn');
      await page.waitForFunction(() => currentScreen === 'lobby');
      if (!i) assert(await page.evaluate(() => isHost), 'Use a fresh dedicated test room');
    }
    const host = pages[0];
    if (!relayOnly) await waitForAll(() => fastlaneLive());
    await sleep(2000);
    await report('joined');
    for (let round = 1; round <= rounds; round++) {
      await host.evaluate(first => sendToDisplay(first ? MSG.START_GAME : MSG.PLAY_AGAIN), round === 1);
      await waitForAll(() => currentScreen === 'game' && !gameScreen.classList.contains('countdown'));
      await report('playing ' + round);
      await all(() => {
        let i = 0;
        const actions = [INPUT.LEFT, INPUT.ROTATE_CW, INPUT.RIGHT, INPUT.ROTATE_CW];
        window.drive = setInterval(() => {
          sendToDisplay(MSG.INPUT, { action: actions[i++ % actions.length] });
        }, 140);
      });
      if (reconnect && round === Math.min(2, rounds)) {
        const last = pages.at(-1);
        await sleep(1500);
        const slot = await last.evaluate(() => {
          window.previousSocket = party.ws;
          party.ws.close();
          return peerIndex;
        });
        await last.waitForFunction(slot => party.ws !== window.previousSocket &&
          party.ws?.readyState === WebSocket.OPEN && peerIndex === slot && (!fastlane || fastlaneLive()), slot);
        await report('rejoined');
      }
      if (continuous) {
        // A 450 ms lock burst keeps SpriteKit presenting between input events.
        // Spread 32 locks across all boards, then stress simultaneous drops below.
        await report('continuous ' + round);
        for (let i = 0; i < 32; i++) {
          await pages[i % players].evaluate(() => sendToDisplay(MSG.INPUT, { action: INPUT.HARD_DROP }));
          await sleep(300);
        }
      } else {
        await sleep(10000);
      }
      await all(() => clearInterval(window.drive));
      await report('hard drops ' + round);
      // Put all boards under simultaneous load, then let results settle.
      for (let i = 0; i < 24 && !await host.evaluate(() => currentScreen === 'gameover'); i++) {
        await all(() => {
          if (currentScreen === 'game') sendToDisplay(MSG.INPUT, { action: INPUT.HARD_DROP });
        });
        await sleep(180);
      }
      await waitForAll(() => currentScreen === 'gameover');
      await report('results ' + round);
      await sleep(3000);
    }
    await host.evaluate(() => sendToDisplay(MSG.RETURN_TO_LOBBY));
    await waitForAll(() => currentScreen === 'lobby');
    await report('done');
  } finally {
    await browser.close();
    server.close();
  }
}

profile().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
