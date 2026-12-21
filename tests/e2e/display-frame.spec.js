// @ts-check
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { atlasWidths, displayState, fakeRelay, from, openScenario, relayFrames, watchAtlas } = require('./helpers');

// The page around the core's picture: what reaches the core, and what the DOM shares
// the screen with. What a board looks like is held by native/test/scene_check.cc and
// effects_check.cc, where it lies by layout_check.cc.

// The boards are drawn, and the screen has faded in.
const ready = async (page) => {
  await page.waitForFunction(() => window.__TEST__.state().ready);
  await page.evaluate(() => Promise.all(document.getElementById('game-screen').getAnimations().map((a) => a.finished)));
};
// The boards without the chrome that comes and goes over them.
const picture = (page) => page.screenshot({
  style: '#game-toolbar, #relay-status-bar, .game-overlay { display: none !important }'
});
const frames = (page, n = 2) => page.evaluate(async (count) => {
  while (count--) await new Promise(requestAnimationFrame);
}, n);

// The second board's garbage: rows on their way, rows that wait for the next lock.
async function attack(page) {
  const { seats: [sender, receiver] } = await displayState(page);
  return {
    lines: sender.lines,
    incoming: receiver.queue.reduce((sum, batch) => sum + batch.lines, 0),
    ready: receiver.readyLines
  };
}

async function pauseClock(page) {
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
}

test('Play on the garbage card runs one triple from clear to application', { tag: '@smoke' }, async ({ page }) => {
  await pauseClock(page);
  await openScenario(page, 'scenario=playing&variant=garbage&lang=de');
  const { seats: [sender, receiver], layout } = await displayState(page);
  expect(receiver.readyLines).toBe(3);
  expect(receiver.queue).toEqual([{ lines: 1, senderId: sender.id, msLeft: 1500 }]);
  expect(layout[1].stack.length).toBe(4);
  await page.getByRole('button', { name: 'Play at 1×' }).click();
  await page.clock.runFor(600);
  expect(await attack(page)).toEqual({ lines: 3, incoming: 3, ready: 0 });
  await page.clock.runFor(3500);
  expect(await attack(page)).toEqual({ lines: 3, incoming: 0, ready: 3 });
  await page.clock.runFor(900);
  expect(await attack(page)).toEqual({ lines: 3, incoming: 0, ready: 0 });
});

test('garbage preview replays the clear, warning and rise at both speeds', async ({ page }) => {
  await pauseClock(page);
  await openScenario(page, 'scenario=garbage-attack&stacked=1&nosurface=1');
  const elapsed = async () => (await displayState(page)).elapsed;
  await page.clock.runFor(600);
  expect(await attack(page)).toEqual({ lines: 3, incoming: 3, ready: 0 });

  // It ends by itself.
  await page.clock.runFor(5500);
  const end = await elapsed();
  await page.clock.runFor(500);
  expect(await elapsed()).toBe(end);

  // Restart mid-flight. Nothing from the first run should survive.
  await page.getByRole('button', { name: 'Replay at 1×' }).click();
  await page.clock.runFor(600);
  await page.getByRole('button', { name: 'Replay at ¼×' }).click();
  await page.clock.runFor(600);
  expect(await attack(page)).toEqual({ lines: 0, incoming: 0, ready: 0 });
  await page.clock.runFor(1800);
  expect(await attack(page)).toEqual({ lines: 3, incoming: 3, ready: 0 });

  await page.getByRole('button', { name: 'Replay at 1×' }).click();
  await page.clock.runFor(4130);
  expect(await attack(page)).toEqual({ lines: 5, incoming: 1, ready: 3 });
  await page.clock.runFor(210);
  expect(await attack(page)).toEqual({ lines: 5, incoming: 1, ready: 0 });
  await page.clock.runFor(800);
  expect(await attack(page)).toEqual({ lines: 5, incoming: 0, ready: 1 });
  await page.clock.runFor(650);
  expect(await attack(page)).toEqual({ lines: 5, incoming: 0, ready: 0 });
});

test('countdown ticks and same-size resize events draw no string again', async ({ page }) => {
  await openScenario(page, 'scenario=lobby&players=2');
  await page.evaluate(() => window.__TEST__.event('START'));
  await expect(page.locator('#countdown-number')).toHaveText('3');
  await ready(page);
  await page.evaluate(() => {
    window.canvasBefore = document.getElementById('game-canvas');
    window.drawn = 0;
    const rasterise = DisplayText.rasterise;
    DisplayText.rasterise = (request) => { window.drawn++; return rasterise(request); };
    window.dispatchEvent(new Event('resize'));
  });
  await expect(page.locator('#countdown-number')).toHaveText('1');
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await frames(page, 3);
  expect(await page.evaluate(() => window.drawn)).toBe(0);
  expect(await page.evaluate(() => window.canvasBefore === document.getElementById('game-canvas'))).toBe(true);
  // Another size has other strings.
  await page.setViewportSize({ width: 1000, height: 700 });
  await expect.poll(() => page.evaluate(() => window.drawn)).toBeGreaterThan(0);
});

test('the hidden background catches up on resize when the lobby returns', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openScenario(page, 'bg=1&nosurface=1&scenario=countdown&players=2');
  await expect(page.locator('#countdown-overlay')).toBeVisible();
  expect(await page.evaluate(() => window.welcomeBg.running)).toBe(false);
  const width = await page.evaluate(() => window.welcomeBg.gradientBitmap.width);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => window.innerWidth === 1440);
  await frames(page);
  expect(await page.evaluate(() => window.welcomeBg.gradientBitmap.width)).toBe(width);
  await page.evaluate(() => window.__TEST__.fixture({ scenario: 'lobby', players: 2 }));
  await expect(page.locator('#lobby-screen')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.welcomeBg.gradientBitmap.width)).toBe(1440);
});

test('only the current host can start the next round', async ({ page }) => {
  await openScenario(page, 'nosurface=1&scenario=results&players=2');
  await relayFrames(page, from(2, { type: 'play_again' }));
  expect((await displayState(page)).roomState).toBe('results');
  await relayFrames(page, from(1, { type: 'play_again' }));
  expect((await displayState(page)).roomState).toBe('countdown');
});

test('a fractional pixel ratio and a round trip through another size leave the picture as it was', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1197, height: 773 }, deviceScaleFactor: 1.25 });
  try {
    await openScenario(page, 'scenario=playing&variant=8p');
    await ready(page);
    const canvas = () => page.evaluate(() => {
      const { width, height } = document.getElementById('game-canvas');
      return [width, height];
    });
    expect(await canvas()).toEqual([1496, 966]);
    const before = await picture(page);
    await page.setViewportSize({ width: 900, height: 900 });
    await expect.poll(canvas).toEqual([1125, 1125]);
    await frames(page);
    await ready(page);
    expect((await picture(page)).equals(before)).toBe(false);
    await page.setViewportSize({ width: 1197, height: 773 });
    await expect.poll(canvas).toEqual([1496, 966]);
    await frames(page);
    await ready(page);
    expect((await picture(page)).equals(before)).toBe(true);
  } finally {
    await page.close();
  }
});

// Dragging the window's edge brings another size with every frame.
test('the first frame of another size has all its strings', async ({ page }) => {
  await openScenario(page, 'scenario=playing&variant=8p&names=long');
  await ready(page);
  for (const width of [1230, 1180, 900]) {
    const whole = await page.evaluate(async (size) => {
      const canvas = document.getElementById('game-canvas');
      // Runs after the page's own frame, which was asked for earlier.
      const painted = () => new Promise(requestAnimationFrame);
      await painted();
      window.innerWidth = size;
      window.dispatchEvent(new Event('resize'));
      const first = await new Promise((done) => { requestAnimationFrame(() => done(canvas.toDataURL())); });
      do await painted(); while (!window.__TEST__.state().ready);
      return canvas.width === size && first === canvas.toDataURL();
    }, width);
    expect(whole, `at ${width}`).toBe(true);
  }
});

test('reduced motion shows incoming rows without their flight, at boot and when it changes', async ({ page, context }) => {
  const inFlight = 'scenario=garbage-add&players=2&t=700';
  const still = await context.newPage();
  await still.emulateMedia({ reducedMotion: 'reduce' });
  await openScenario(still, inFlight);
  await ready(still);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openScenario(page, inFlight);
  await ready(page);
  expect((await displayState(page)).seats[0].queue[0].lines).toBe(3);
  const expected = await picture(still);
  expect((await picture(page)).equals(expected)).toBe(false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(async () => (await picture(page)).equals(expected)).toBe(true);
});

test('another language and late fonts reach the strings on the boards', async ({ page, context }) => {
  const german = await context.newPage();
  await openScenario(german, 'scenario=playing&variant=2p&lang=de');
  await ready(german);
  await openScenario(page, 'scenario=playing&variant=2p&lang=en');
  await ready(page);
  const expected = await picture(german);
  expect((await picture(page)).equals(expected)).toBe(false);
  await page.evaluate(() => {
    setLocale('de');
    document.fonts.dispatchEvent(new Event('loadingdone'));
  });
  await frames(page);
  await ready(page);
  expect((await picture(page)).equals(expected)).toBe(true);
});

test('every text key is drawn as its own string, a popup inside its outline', async ({ page }) => {
  await openScenario(page, 'nosurface=1&scenario=lobby&lang=de');
  const drawn = (parts, outline = 0) => page.evaluate((request) => {
    const strokes = [];
    const { fillText, strokeText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text) { strokes.push(['fill', text, this.fillStyle]); };
    CanvasRenderingContext2D.prototype.strokeText = function (text) {
      strokes.push(['stroke', text, this.strokeStyle, this.lineWidth]);
    };
    DisplayText.rasterise(request);
    Object.assign(CanvasRenderingContext2D.prototype, { fillText, strokeText });
    return strokes;
  }, { id: 1, parts, px: 40, weight: 900, color: '#ff8000', spacing: 0, outline });

  for (const [part, text] of [
    [{ key: 'hud_hold' }, 'Halten'],
    [{ key: 'hud_next' }, 'Vorschau'],
    [{ key: 'hud_empty' }, 'Leer'],
    [{ key: 'hud_level', n: 3 }, 'Lv 3'],
    [{ key: 'n_lines', n: 1 }, '1 Zeile'],
    [{ key: 'n_lines', n: 24 }, '24 Zeilen'],
    [{ key: 'ko' }, 'K.O.'],
    [{ key: 'disconnected' }, 'Getrennt'],
    [{ key: 'scan_to_rejoin' }, 'Scannen'],
    [{ lit: 'Emma' }, 'Emma']
  ]) expect(await drawn([part]), JSON.stringify(part)).toEqual([['fill', text, '#ff8000']]);
  // In theme::BG_BOARD, half of it under the letters.
  for (const [key, text] of [['double', 'DOUBLE'], ['triple', 'TRIPLE!']]) {
    expect(await drawn([{ key }], 4)).toEqual([['stroke', text, '#090f20', 8], ['fill', text, '#ff8000']]);
  }
});

test('a pause stops the match and its effects where they are', async ({ page }) => {
  await openScenario(page, 'scenario=bench&players=2&level=11&t=10600');
  await page.evaluate(() => window.__TEST__.replay());
  const elapsed = async () => (await displayState(page)).elapsed;
  await expect.poll(elapsed).toBeGreaterThan(10700);
  await page.evaluate(() => window.__TEST__.event('PAUSE'));
  await expect(page.locator('#pause-overlay')).toBeVisible();
  await ready(page);
  const at = await elapsed();
  const before = await picture(page);
  await page.waitForTimeout(400);
  expect(await elapsed()).toBe(at);
  expect((await picture(page)).equals(before)).toBe(true);
  await page.locator('#pause-continue-btn').click();
  await expect.poll(elapsed).toBeGreaterThan(at);
});

// The crash of a GPU process clears every canvas, also those the painter keeps.
test('the picture comes back when its canvases were lost', async ({ page }) => {
  await watchAtlas(page);
  await page.addInitScript(() => {
    const { putImageData } = CanvasRenderingContext2D.prototype;
    window.sheets = new Set();
    CanvasRenderingContext2D.prototype.putImageData = function(...args) {
      window.sheets.add(this.canvas);
      putImageData.apply(this, args);
    };
  });
  await openScenario(page, 'scenario=playing&variant=4p');
  await ready(page);
  const before = await picture(page);
  await page.evaluate(() => {
    const board = document.getElementById('game-canvas');
    for (const canvas of [board, ...window.atlasCanvases, ...window.sheets]) canvas.width = canvas.width;   // clears it
    board.dispatchEvent(new Event('contextrestored'));
  });
  await frames(page);
  await ready(page);
  expect((await picture(page)).equals(before)).toBe(true);
  expect((await displayState(page)).seats.length).toBe(4);
  expect(await atlasWidths(page)).toEqual([1536, 1536]);
});

test('the display recovers when just the sprite sheet loses its context', async ({ page }) => {
  await watchAtlas(page);
  await openScenario(page, 'scenario=playing&variant=4p');
  await ready(page);
  const before = await picture(page);
  await page.evaluate(() => {
    const [sheet] = window.atlasCanvases;
    sheet.width = sheet.width;
    sheet.dispatchEvent(new Event('contextrestored'));
  });
  await expect.poll(() => atlasWidths(page)).toEqual([1536, 1536]);
  await ready(page);
  expect((await picture(page)).equals(before)).toBe(true);
});

test('a failed canvas allocation is retried once across resizes', { tag: '@smoke' }, async ({ page }) => {
  await watchAtlas(page, 1);
  await openScenario(page, 'scenario=playing&variant=4p');
  await expect.poll(() => atlasWidths(page)).toEqual([1536]);
  for (const width of [1200, 1240, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await frames(page);
  }
  expect(await atlasWidths(page)).toEqual([1536]);
  await ready(page);
  expect(await atlasWidths(page)).toEqual([1536, 1536]);
});

// The crash of a GPU process clears 2D canvases as well, the one the strings are drawn on
// among them.
test('the strings come back when their canvas was lost', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, options) {
      if (type === '2d' && options?.willReadFrequently) window.pen ??= this;   // the painter's bitmaps come later
      return getContext.call(this, type, options);
    };
  });
  await openScenario(page, 'scenario=playing&variant=4p');
  await ready(page);
  const drawn = await page.evaluate(() => {
    const ctx = window.pen.getContext('2d'), fillText = ctx.fillText;
    window.strings = [];
    ctx.fillText = function(text, ...at) { window.strings.push(text); fillText.call(this, text, ...at); };
    window.pen.dispatchEvent(new Event('contextrestored'));
  }).then(() => page.waitForFunction(() => window.strings.length >= 19 && window.strings));
  expect(await drawn.jsonValue()).toEqual(expect.arrayContaining(['Emma', 'Hold', 'Next', ':', '7']));
});

test('Enter on Continue resumes, and a second one while the overlay fades does nothing', async ({ page }) => {
  await openScenario(page, 'scenario=bench&players=2&lang=en');
  await page.locator('#pause-btn').dispatchEvent('click');
  await expect(page.locator('#pause-overlay')).toBeVisible();
  await page.locator('#pause-continue-btn').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !window.__TEST__.state().paused);
  await frames(page);
  await page.keyboard.press('Enter');
  await frames(page);
  expect((await displayState(page)).paused).toBe(false);
});

test('a cross-device claim during manual pause keeps both ready and incoming rows', async ({ page }) => {
  await openScenario(page, 'scenario=playing&variant=garbage');
  const before = (await displayState(page)).seats[1];
  await relayFrames(page,
    from(1, { type: 'pause_game' }),
    { type: 'peer_left', index: 2 },
    { type: 'peer_joined', index: 3 },
    from(3, { type: 'hello', rejoinToken: '2' }));
  const state = await displayState(page);
  expect(state.paused).toBe(true);
  expect(state.disconnected).toEqual([]);
  expect(state.order).toEqual([1, 3]);
  expect(state.snapshot.players[3].name).toBe('Jake');
  expect(state.seats[1]).toEqual({ ...before, id: 3 });
  expect([before.readyLines, before.queue.length]).toEqual([3, 1]);
  expect(state.layout[1].stack.length).toBe(4);
});

// Compare the QR actually displayed on the board, module by module at its middle.
async function wrongModules(page, code, url) {
  const shot = (await picture(page)).toString('base64');
  return page.evaluate(async ([png, { x, y, w }, expected]) => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const { size, modules } = buildQRMatrix(expected);
    return modules.filter((dark, i) => {
      const at = (k) => (k + .5) * w / size;
      const [red] = ctx.getImageData(x + at(i % size), y + at(Math.floor(i / size)), 1, 1).data;
      return dark !== Number(red < 128);
    }).length;
  }, [shot, code, url]);
}

test('the board of a dropped player shows the code that claims it, as large as its card', async ({ page }) => {
  for (const [width, height, players] of [[1280, 720, 4], [390, 844, 8]]) {
    await page.setViewportSize({ width, height });
    await openScenario(page, 'scenario=disconnected-controller&players=' + players);
    await ready(page);
    const { code } = recordedLayouts(width, height).find(({ n }) => n === players).boards[1].qr;
    const wrong = await wrongModules(page, code, 'https://hexstacker.com?claim=2');
    // Where a module is under two pixels, rounding may move its middle to the next one.
    expect(wrong, `${players} players at ${width}x${height}`).toBeLessThan(40);
  }
});

test('a disconnected board repaints its claim QR when rejoining changes the room code', { tag: '@smoke' }, async ({ page }) => {
  const relay = await fakeRelay(page, { room: 'ABCD', instance: 'eu/1' });
  await page.route('**/api/baseurl', route => route.fulfill({ json: { baseUrl: 'https://hexstacker.com' } }));
  await page.goto('/?test=1');
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#join-url')).toContainText('ABCD');
  relay.join(1, { name: 'Emma' });
  relay.join(7, { name: 'Jake' });
  await expect(page.locator('#player-list')).toContainText('Jake');
  await page.locator('#start-btn').click();
  await page.waitForFunction(() => window.__TEST__.state().roomState === 'playing');
  relay.leave(7);
  await page.waitForFunction(() => window.__TEST__.state().disconnected.includes(7));
  const { code } = recordedLayouts(1280, 720).find(({ n }) => n === 2).boards[1].qr;
  await ready(page);
  expect(await wrongModules(page, code, 'https://hexstacker.com/ABCD?claim=7#eu%2F1')).toBe(0);

  relay.room = 'WXYZ';
  await relay.socket.close({ code: 1001 });
  await page.waitForFunction(() => window.__TEST__.state().room === 'WXYZ');
  await expect(page.locator('#reconnect-overlay')).toBeHidden();
  await ready(page);
  expect(await wrongModules(page, code, 'https://hexstacker.com/WXYZ?claim=7#eu%2F1')).toBe(0);
});

test('static gallery attacks reach the ready state after a layout change', async ({ page }) => {
  await openScenario(page, 'scenario=garbage-add&players=2');
  const target = async () => (await displayState(page)).seats[0];
  await expect.poll(async () => (await target()).queue.length).toBe(1);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(async () => (await target()).readyLines, { timeout: 6000 }).toBe(3);
});

test('the three-player layout stays fixed when the pointer hides or garbage arrives', async ({ page }) => {
  await openScenario(page, 'bg=1&lang=en&scenario=playing&players=3&level=1&variant=tiers');
  const bar = page.locator('#relay-status-bar');
  const plates = async () => (await displayState(page)).layout.map((board) => board.plate);
  await page.mouse.move(240, 150);
  await expect(bar).toHaveCSS('opacity', '1');
  const visible = await plates();
  const chip = await page.locator('#relay-chip').boundingBox();
  expect(1280 - chip.x - chip.width).toBeLessThan(8);
  expect(720 - chip.y - chip.height).toBeLessThan(6);
  const [corpus] = recordedLayouts(1280, 720).filter(({ n }) => n === 3);
  for (const plate of visible) expect(720 - plate.y - plate.h).toBeLessThan(corpus.d + 2);
  await expect(bar).toHaveCSS('opacity', '0');
  expect(await plates()).toEqual(visible);
  await page.mouse.move(170, 170);
  await expect(bar).toHaveCSS('opacity', '1');
  await page.evaluate(() => window.__TEST__.fixture({ scenario: 'garbage-add', players: 3, replay: true }));
  await expect.poll(async () => (await displayState(page)).layout[0].stack.length).toBe(3);
  await expect(page.locator('#relay-chip')).toBeVisible();
  expect(await plates()).toEqual(visible);
});

// The shared scene layout, held by native/test/layout_check.cc.
const CORPUS = fs.readFileSync(path.join(__dirname, '../fixtures/layout-corpus.jsonl'), 'utf8')
  .trim().split('\n').map((line) => JSON.parse(line));
const recordedLayouts = (width, height) =>
  CORPUS.filter(({ w, h, scale, safe }) => w === width && h === height && scale === 1 && !safe.l && !safe.t);

test('the clock appears beside the names without moving the boards after countdown', async ({ page }) => {
  await openScenario(page, 'bg=1&lang=de&scenario=countdown&players=4&level=1');
  for (const n of [4, 3]) {
    const { timerPlate } = recordedLayouts(1280, 720).find(layout => layout.n === n);
    const show = async (scenario) => {
      await page.evaluate(fixture => window.__TEST__.fixture(fixture), { scenario, players: n, names: 'long' });
      await ready(page);
      return page.evaluate(({ x, y, w, h }) => {
        const ctx = document.getElementById('game-canvas').getContext('2d');
        const pixels = ctx.getImageData(x + 2, y + 2, w - 4, h - 4).data;
        const plates = window.__TEST__.state().layout.map(b => b.plate);
        const painted = pixels.filter((v, i) => i % 4 === 0 && v > 200).length;
        return { plates, painted };
      }, timerPlate);
    };
    const countdown = await show('countdown');
    const playing = await show('playing');
    expect(countdown.painted).toBe(0);
    expect(playing.painted).toBeGreaterThan(100);
    expect(playing.plates).toEqual(countdown.plates);
    const first = playing.plates[0], last = playing.plates.at(-1);
    expect(first.x).toBeCloseTo(1280 - last.x - last.w, 6);
    if (n === 4) {
      expect(first.x).toBeGreaterThan(32);   // room for the garbage beside it
      expect(timerPlate.x + timerPlate.w / 2).toBeCloseTo(640, 6);
    } else {
      expect(timerPlate.x).toBeCloseTo(32, 6);
      expect(timerPlate.x + timerPlate.w).toBeLessThan(first.x);
    }
  }
});

test('the relay chip and the report button leave the boards of 1 to 8 players free', async ({ page }) => {
  await openScenario(page, 'lang=de&scenario=playing&players=1');
  await page.evaluate(() => {
    document.getElementById('relay-chip-region').textContent = 'Frankfurt 🇩🇪';
    document.getElementById('relay-report-btn').classList.remove('hidden');
  });
  for (const [width, height] of [[1600, 900], [1440, 900], [768, 1024], [2560, 1080]]) {
    await page.setViewportSize({ width, height });
    const layouts = recordedLayouts(width, height);
    expect(layouts.map(({ n }) => n).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const { n, timerPlate, boards } of layouts) {
      await page.evaluate((players) => {
        window.__TEST__.fixture({ scenario: 'playing', players });
        window.dispatchEvent(new Event('resize'));
      }, n);
      const { plates, relay, report } = await page.evaluate(() => ({
        plates: window.__TEST__.state().layout.map(({ plate }) => plate),
        relay: document.getElementById('relay-chip').getBoundingClientRect().toJSON(),
        report: document.getElementById('relay-report-btn').getBoundingClientRect().toJSON()
      }));
      const where = `${n} players at ${width}x${height}`;
      expect(plates.length, where).toBe(n);
      plates.forEach((plate, i) => {
        for (const key of ['x', 'y', 'w', 'h']) expect(plate[key], where).toBeCloseTo(boards[i].plate[key], 6);
        const covered = relay.width && plate.x + plate.w > relay.left && plate.y + plate.h > relay.top;
        expect(covered, where + ': the chip lies on board ' + i).toBeFalsy();
      });
      expect(report.height).toBeGreaterThan(0);
      expect(report.left, where).toBeGreaterThanOrEqual(timerPlate.x + timerPlate.w);
      expect(report.bottom, where).toBeLessThanOrEqual(plates[0].y);
    }
  }
  await page.evaluate(() => window.__TEST__.fixture({ scenario: 'lobby', players: 2 }));
  await expect(page.locator('#relay-status-bar #relay-report-btn')).toHaveCount(1);
});
