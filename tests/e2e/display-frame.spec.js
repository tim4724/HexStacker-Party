// @ts-check
const { test, expect } = require('@playwright/test');

test('Play on the garbage card runs one triple from clear to application', async ({page}) => {
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.goto('/?test=1&scenario=playing&variant=garbage&lang=de');
  await page.clock.runFor(100);
  await page.waitForFunction(() => window.uiRenderers[1]?.garbageStack.centers.length === 4);
  const state = await page.evaluate(() => {
    const [sender, receiver] = window.gameState.players;
    const [batch] = receiver.garbageQueue;
    return [sender.id === batch.senderId, receiver.garbageReady, batch.lines,
      batch.msLeft / window.GameConstants.GARBAGE_COUNTDOWN_MS,
      receiver.grid.at(-1).includes(window.GameConstants.GARBAGE_CELL)];
  });
  expect(state).toEqual([true, 3, 1, .5, true]);
  await page.getByRole('button', { name: 'Play at 1×' }).click();
  await page.clock.runFor(600);
  const attack = () => page.evaluate(() => {
    const [sender, receiver] = window.gameState.players;
    return [sender.lines, receiver.pendingGarbage, receiver.garbageReady,
      receiver.grid.filter(row => row.includes(window.GameConstants.GARBAGE_CELL)).length];
  });
  expect(await attack()).toEqual([3,3,0,0]);
  await page.clock.runFor(3500);
  expect(await attack()).toEqual([3,3,3,0]);
  await page.clock.runFor(900);
  expect(await attack()).toEqual([3,0,0,3]);
});

test('garbage preview replays the clear, warning and rise at both speeds', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.goto('/?scenario=garbage-attack&stacked=1');
  await page.waitForFunction(() => !!window.__TEST__?.replay);
  const state = () => page.evaluate(() => {
    const [sender, receiver] = window.gameState.players;
    return {
      lines: sender.lines,
      attack: !!receiver.garbageQueue?.some(q => q.msLeft > window.GameConstants.GARBAGE_COUNTDOWN_MS),
      pending: receiver.pendingGarbage,
      ready: receiver.garbageReady,
      rising: !!window.boardRenderers[1]._rising,
      rows: receiver.grid.filter(row => row.includes(window.GameConstants.GARBAGE_CELL)).length
    };
  });
  await page.clock.runFor(600);
  expect(await state()).toMatchObject({ lines: 3, attack: true, pending: 3, ready: 0 });

  // On first load the staged match is older than the page. Handing control
  // back to the browser clock must not restart Jake's settled Next tray.
  await page.clock.runFor(5500);
  expect(await page.evaluate(() => ({
    finished: window.displayGame === null,
    moving: window.uiRenderers[1].moving
  }))).toEqual({ finished: true, moving: false });

  // Restart mid-flight. Nothing from the first run should survive.
  await page.getByRole('button', { name: 'Replay at 1×' }).click();
  await page.clock.runFor(600);
  await page.getByRole('button', { name: 'Replay at ¼×' }).click();
  await page.clock.runFor(600);
  expect(await state()).toMatchObject({ lines: 0, attack: false, pending: 0 });
  await page.clock.runFor(1800);
  expect(await state()).toMatchObject({ lines: 3, attack: true, pending: 3, ready: 0 });

  await page.getByRole('button', { name: 'Replay at 1×' }).click();
  await page.clock.runFor(4130);
  expect(await state()).toMatchObject({ lines: 5, pending: 4, ready: 3, rows: 0 });
  await page.clock.runFor(210);
  expect(await state()).toMatchObject({ pending: 1, ready: 0, rising: true, rows: 3 });
  await page.clock.runFor(800);
  expect(await state()).toMatchObject({ pending: 1, ready: 1, rising: false, rows: 3 });
  await page.clock.runFor(650);
  expect(await state()).toMatchObject({ pending: 0, rising: false, rows: 4 });
});

test('countdown ticks and same-size resize events reuse the initial layout', async ({ page }) => {
  await page.goto('/?test=1');
  const layouts = await page.evaluate(() => {
    window.__TEST__.addPlayers([{ id: 'alice', name: 'Alice' }]);
    let count = 0;
    const layout = window.calculateLayout;
    window.calculateLayout = () => { count++; layout(); };
    for (const tick of [3, 2, 1, 'GO']) window.onCountdownDisplay(tick);
    window.dispatchEvent(new Event('resize')); // unchanged dimensions
    return count;
  });
  expect(layouts).toBe(1);
});

test('the hidden background catches up on resize when the lobby returns', async ({ page }) => {
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/?test=1&bg=1');
  await page.evaluate(() => window.__TEST__.injectCountdownGo());
  await page.waitForFunction(() => !window.welcomeBg.running);
  const width = await page.evaluate(() => window.welcomeBg.gradientBitmap.width);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => window.cachedW === 1440);
  expect(await page.evaluate(() => window.welcomeBg.gradientBitmap.width)).toBe(width);
  await page.evaluate(() => window.showScreen(window.SCREEN.LOBBY));
  expect(await page.evaluate(() => window.welcomeBg.gradientBitmap.width)).toBe(1440);
});

test('the display shares one snapshot between frame commands and rendering', async ({ page }) => {
  await page.goto('/?test=1');
  const result = await page.evaluate(() => {
    window.__TEST__.bootLocalGame({
      seed: 1,
      playerInfo: [{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }],
    });
    const game = window.displayGame;
    const readSnapshot = game.getSnapshot.bind(game);
    let reads = 0;
    game.getSnapshot = () => {
      reads++;
      return readSnapshot();
    };

    const core = window.GameEngine.PartyCore;
    const toCommands = core.toCommands;
    let commandSnapshot;
    core.toCommands = (events, snapshot) => {
      commandSnapshot = snapshot;
      return toCommands(events, snapshot);
    };

    game.processInput('alice', 'hard_drop');
    window.prevFrameTime = 100;
    window.renderLoop(116);
    window.stopRenderLoop();
    return { reads, shared: !!commandSnapshot && commandSnapshot === window.gameState };
  });
  expect(result).toEqual({ reads: 1, shared: true });
});

test('only the current host can start the next round', async ({ page }) => {
  await page.goto('/?test=1');
  const states = await page.evaluate(() => {
    window.__TEST__.addPlayers([{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }]);
    window.__TEST__.injectResults({ results: [
      { playerId: 'alice', rank: 1, lines: 2, level: 1 },
      { playerId: 'bob', rank: 2, lines: 0, level: 1 },
    ] });
    window.handleControllerMessage('bob', { type: window.MSG.PLAY_AGAIN });
    const afterGuest = window.roomState;
    window.handleControllerMessage('alice', { type: window.MSG.PLAY_AGAIN });
    return [afterGuest, window.roomState];
  });
  expect(states).toEqual(['results', 'countdown']);
});

test('moving one piece leaves the other seven boards and the HUD intact', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1197, height: 773 }, deviceScaleFactor: 1.25 });
  try {
    await page.goto('/?test=1&seed=7');
    const result = await page.evaluate(async () => {
      await document.fonts.ready;
      window.__TEST__.adclip = true; // production frame and tile caches
      window.__TEST__.bootLocalGame({
        seed: 7,
        playerInfo: Array.from({ length: 8 }, (_, i) => ({ id: String(i), name: 'Seat ' + i })),
      });
      window.stopRenderLoop();
      const game = window.displayGame;
      game.update(2600);
      const paint = () => {
        window.gameState = game.getSnapshot();
        window.renderFrame(2800);
      };
      const pixels = () => window.ctx.getImageData(0, 0, window.canvas.width, window.canvas.height).data;
      paint();
      const initial = pixels();
      const boards = [], hud = [];
      for (const [i, br] of window.boardRenderers.entries()) {
        const pieces = br.renderPieces.bind(br);
        br.renderPieces = (...args) => { boards.push(i); pieces(...args); };
        const ui = window.uiRenderers[i];
        const base = ui.renderBase.bind(ui);
        ui.renderBase = (...args) => { hud.push(i); base(...args); };
      }
      // Move a board that straddles the timer at a fractional tile boundary.
      game.processInput('2', 'left');
      paint();
      const moved = pixels();
      const changed = moved.some((value, i) => value !== initial[i]);
      const firstPass = { boards: boards.slice(), hud: hud.slice() };
      game.processInput('1', 'hold');
      paint();
      const rebuilt = hud.slice();
      const partial = pixels();
      window.__TEST__.adclip = false;
      paint(); // same snapshot through a full redraw
      const reference = pixels();
      // A clipped glyph edge can round differently. A stale board, meter
      // or timer changes pixels by much more than eight channel levels.
      const drift = partial.some((v, i) => Math.abs(v - reference[i]) > 8);
      return { changed, firstPass, rebuilt, drift };
    });
    expect(result).toEqual({ changed: true, firstPass: { boards: [2], hud: [] }, rebuilt: [1], drift: false });
  } finally {
    await page.close();
  }
});

test('the board background changes only when entering or leaving Neon', async ({ page }) => {
  await page.goto('/?test=1&seed=7');
  const states = await page.evaluate(async () => {
    await document.fonts.ready;
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({ seed: 7, playerInfo: [{ id: 'a', name: 'A' }] });
    window.stopRenderLoop();
    window.gameState = window.displayGame.getSnapshot();
    const br = window.boardRenderers[0];
    let previous;
    return [1, 10, 11, 12, 1].map(level => {
      window.gameState.players[0].level = level;
      window.renderFrame(600);
      const bg = br._boardBgCache;
      const center = br._hexCenterLocal(2, 4);
      const x = Math.floor((center.x + bg.pad) * br._bgDpr);
      const y = Math.floor((center.y + bg.pad) * br._bgDpr);
      const ctx = bg.getContext('2d');
      const blue = offset => ctx.getImageData(x, y + offset, 1, 1).data[2];
      const honeycomb = blue(0) === 0 && blue(Math.round(br.hexH * br._bgDpr / 2)) > 0;
      const reused = bg === previous;
      previous = bg;
      return [honeycomb, reused];
    });
  });
  expect(states).toEqual([[false, false], [false, true], [true, false], [true, true], [false, false]]);
});

test('pulses and defence flashes animate without rebuilding the well or leaving a stale overlay', async ({ page }) => {
  await page.goto('/?test=1&seed=7');
  const facts = await page.evaluate(async () => {
    await document.fonts.ready;
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({ seed: 7, playerInfo: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
    window.stopRenderLoop();
    const board = window.displayGame.boards.get('a');
    board.grid.at(-1).fill(1);
    board.grid.at(-1)[2] = 0;
    board.gridVersion++;
    // Compress the stack and cross a batch boundary in the first three rows.
    board.addPendingGarbage(1, 0);
    for (let i = 0; i < 6; i++) window.displayGame.garbageManager.processLineClear('b', 3);
    window.displayGame.garbageManager.tick(1000);
    window.gameState = window.displayGame.getSnapshot();
    const br = window.boardRenderers[0];
    let wells = 0;
    const base = br.renderBase.bind(br);
    br.renderBase = state => { wells++; base(state); };
    const pixels = t => {
      window.renderFrame(t);
      return window.ctx.getImageData(0, 0, window.canvas.width, window.canvas.height).data;
    };
    const a = pixels(600);
    const pulse = pixels(750);
    const stack = window.uiRenderers[0].garbageStack;
    const centers = stack.centers.slice(0, 3);
    window.onGarbageCancelled({playerId: 'a', lines: 3});
    window.animations.active.at(-1).startTime = 1100;
    const outlines = [];
    const path = window.hexPathRounded;
    window.hexPathRounded = (ctx, x, y) => outlines.push(y);
    window.animations.active.at(-1).render(window.ctx, 1);
    window.hexPathRounded = path;
    const flash = pixels(1200);
    const clean = pixels(2400); // same pulse phase as 600, effect expired
    return {
      wells,
      aligned: centers.length === 3 && outlines.length === 3 && centers.every((y,i) => y === outlines[i]),
      pulseChanges: pulse.some((v, i) => v !== a[i]),
      flashChanges: flash.some((v, i) => v !== a[i]),
      clean: clean.every((v, i) => v === a[i]),
    };
  });
  expect(facts).toEqual({ wells: 1, aligned: true, pulseChanges: true, flashChanges: true, clean: true });
});

test('incoming rows follow the simulation clock, defence and piece lock', async ({page}) => {
  await page.goto('/?test=1&seed=7&lang=en');
  const states = await page.evaluate(() => {
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({seed: 7, playerInfo: [
      {id: 'a', name: 'Emma'}, {id: 'b', name: 'Jake'}
    ]});
    window.stopRenderLoop();
    const game = window.displayGame;
    const receiver = window.boardRenderers[1];
    const stack = window.uiRenderers[1].garbageStack;
    const draw = stack.drawCountdown.bind(stack);
    const flight = stack.drawFlight.bind(stack);
    let markers;
    stack.drawCountdown = (...args) => { markers.push(+args.at(-1).toFixed(4)); draw(...args); };
    stack.drawFlight = (...args) => { markers.push('flight'); flight(...args); };
    let time = performance.now();
    const frames = [];
    function step(ms) {
      time += ms;
      window.gameState = window.stepEngine(ms);
      markers = [];
      window.renderFrame(time);
      const p = window.gameState.players[1];
      frames.push([p.pendingGarbage, markers, p.garbageReady, !!receiver._rising]);
    }
    // Stand an I3 upright over a gap in one or three complete rows.
    function clear(id, rows) {
      const board = game.boards.get(id);
      for (let r = 1; r <= rows; r++) {
        const row = board.grid.at(-r);
        row.fill(2);
        row[4] = 0;
      }
      board.gridVersion++;
      board.nextPieces.unshift('I3');
      board.spawnPiece();
      game.processInput(id, 'rotate_cw');
      game.processInput(id, 'hard_drop');
    }
    clear('a', 3);
    step(579);
    game.pause();
    step(800);
    game.resume();
    step(1);
    clear('b', 1);
    step(1500);
    step(1499);
    step(1);
    game.processInput('b', 'hard_drop');
    step(16);
    step(220);
    return frames;
  });
  expect(states).toEqual([
    [3, ['flight','flight','flight'], 0, false], [3, ['flight','flight','flight'], 0, false],
    [3, [0,0,0], 0, false], [2, [.5,.5], 0, false],
    [2, [.9997,.9997], 0, false], [2, [], 2, false],
    [0, [], 0, true], [0, [], 0, false],
  ]);
});

test('stack colors and chevrons follow each sender even above ready rows', async ({page}) => {
  await page.goto('/?test=1&seed=7');
  const result = await page.evaluate(() => {
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({seed: 7, playerInfo: [
      {id: 'a', name: 'Emma', slot: 4}, {id: 'b', name: 'Jake'}, {id: 'c', name: 'Ana', slot: 6}
    ]});
    const game = window.displayGame;
    const gm = game.garbageManager;
    const stack = window.uiRenderers[1].garbageStack;
    const sample = (row, fraction) => {
      const y = stack.bottom - stack.pitch * (row + .5 + fraction);
      return [...window.ctx.getImageData(stack.x, y, 1, 1).data].slice(0, 3);
    };
    const paint = ms => {
      gm.tick(ms).forEach(g => game.boards.get(g.playerId).addPendingGarbage(g.lines, g.gapColumn));
      window.gameState = game.getSnapshot();
      window.renderFrame(1000);
    };
    const target = id => id === 'b' ? 0 : -1;
    gm.processLineClear('a', 3, target);
    paint(1000);
    gm.processLineClear('c', 2, target);
    paint(1580);
    // Two thirds gray below, one third gray above. All three of Emma's
    // hexes fill together. The edge pixels are antialiased, sample inside.
    const lower = [0,1,2].map(i => [sample(i,.27),sample(i,-.18)]);
    const upper = [sample(3.17,.18),sample(3.17,-.27)];
    paint(1000);
    const y = stack.bottom - stack.pitch * .5;
    const patch = window.ctx.getImageData(stack.x-6, y-7, 12, 14).data;
    const chevrons = patch.some((v,i) => i%4===0 && v>215 && patch[i+1]<100);
    const before = sample(3.17,.27);
    paint(800);
    const after = sample(3.17,.27);
    window.stopRenderLoop();
    return { lower, upper, chevrons, before, after };
  });
  const teal = [78,205,196], violet = [167,139,250], gray = [137,149,174];
  expect(result).toEqual({ lower: Array(3).fill([teal,gray]), upper: [violet,gray],
    chevrons: true, before: violet, after: gray });
});

test('a second delivery refreshes the ready markers even when the total stays the same', async ({page}) => {
  await page.goto('/?test=1&seed=7&lang=en');
  const counts = await page.evaluate(async () => {
    await document.fonts.ready;
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({seed: 7, playerInfo: [
      {id: 'a', name: 'Emma'}, {id: 'b', name: 'Jake'}
    ]});
    window.stopRenderLoop();
    const game = window.displayGame;
    game.boards.get('b').addPendingGarbage(1, 0);
    game.garbageManager.processLineClear('a', 3);
    game.garbageManager.tick(window.GameConstants.GARBAGE_DELAY_MS - 16);
    const stack = window.uiRenderers[1].garbageStack;
    const paints = [];
    const drawReady = stack.drawReady.bind(stack);
    let markers;
    stack.drawReady = (...args) => { markers++; drawReady(...args); };
    for (const ms of [0, 16]) {
      window.gameState = window.stepEngine(ms);
      markers = 0;
      window.renderFrame(1000 + ms);
      paints.push([markers, window.gameState.players[1].pendingGarbage]);
    }
    return paints;
  });
  expect(counts).toEqual([[1, 4], [4, 4]]);
});

test('reduced motion shows incoming rows immediately and respects cancellation during flight', async ({page}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?test=1');
  const frames = await page.evaluate(() => {
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({seed: 7, playerInfo: [{id:'a', name:'Emma'}, {id:'b', name:'Jake'}]});
    window.stopRenderLoop();
    const game = window.displayGame;
    const stack = window.uiRenderers[1].garbageStack;
    const counts = [];
    let rows = 0;
    stack.drawFlight = () => { throw new Error('unexpected flight'); };
    stack.drawCountdown = () => { rows++; };
    function paint() {
      rows = 0;
      window.gameState = game.getSnapshot();
      window.renderFrame(100);
      counts.push(rows);
    }
    game.garbageManager.processLineClear('a', 3);
    paint();
    game.garbageManager.processLineClear('b', 1);
    paint();
    game.garbageManager.processLineClear('b', 2);
    paint();
    return counts;
  });
  expect(frames).toEqual([3, 2, 0]);
});

test('a cross-device claim during manual pause keeps both ready and incoming rows', async ({page}) => {
  await page.goto('/?test=1');
  const result = await page.evaluate(() => {
    window.__TEST__.bootLocalGame({seed: 7, playerInfo: [{id:1, name:'Emma'}, {id:2, name:'Jake'}]});
    window.stopRenderLoop();
    const game = window.displayGame;
    game.boards.get(2).addPendingGarbage(2, 0);
    game.garbageManager.processLineClear(1, 3);
    window.gameState = window.stepEngine(1000);
    window.renderFrame(1000);
    window.pauseGame();
    window.roomCore.peerLeft(2);
    window.roomCore.markDisconnected(2);
    const claim = window.roomCore.claimReconnect(3, {rejoinToken: '2'}, Date.now());
    if (!claim.claimed) throw new Error('expected to reclaim seat 2');
    window.applyReconnectClaim(claim.oldPeerIndex, 3);
    window.renderFrame(1500);
    const p = window.gameState.players[1];
    return [window.paused, p.id, p.playerName, p.garbageReady, p.garbageQueue[0].msLeft,
      window.uiRenderers[1].garbageStack.centers.length];
  });
  expect(result).toEqual([true, 3, 'Jake', 2, 2580, 5]);
});

test('static gallery attacks reach the ready state after a layout change', async ({page}) => {
  await page.goto('/?scenario=garbage-add&players=2');
  await page.waitForFunction(() => window.gameState?.players[0].garbageQueue?.length);
  await page.setViewportSize({width: 1024, height: 768});
  await page.waitForFunction(() => window.gameState.players[0].garbageReady === 3, null, {timeout: 6000});
});

test('long HUD names keep their natural proportions beside the level and line count', async ({page}) => {
  await page.goto('/?test=1&lang=en');
  const failures = await page.evaluate(async () => {
    await document.fonts.ready;
    const errors = [];
    for (const count of [2,3,4,8]) {
      window.__TEST__.bootLocalGame({seed: 7, playerInfo: Array.from({length:count}, (_,i) =>
        ({id:String(i), name:'Plucky Toaster'}))});
      window.stopRenderLoop();
      const ui = window.uiRenderers[0], ctx = ui.ctx;
      const fill = ctx.fillText;
      const draws = [];
      ctx.fillText = function(value,x,y,maxWidth) {
        draws.push({value,x,y,maxWidth,width:this.measureText(value).width});
      };
      ui.renderBase({playerName:'Plucky Toaster',level:12,lines:112,alive:false});
      ctx.fillText = fill;
      const [name,stats] = draws;
      const gap = ui.compact ? ui.width - name.width : stats.x - stats.width - name.x - name.width;
      if (name.value !== 'Plucky Toaster' || name.maxWidth !== undefined || gap < -.5) {
        errors.push({count,name,stats,gap});
      }
    }
    return errors;
  });
  expect(failures).toEqual([]);
});

test('the clear flash finishes halfway through the delay and stack motion pauses with the game', async ({page}) => {
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto('/?test=1&seed=7');
  const frames = await page.evaluate(() => {
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({seed:7,playerInfo:[{id:'a',name:'Emma'}]});
    window.stopRenderLoop();
    const game = window.displayGame, board = game.boards.get('a');
    const br = window.boardRenderers[0];
    // Alternate row indices so the filled zigzag is not a horizontal grid row.
    for (let c=0;c<window.GameConstants.COLS;c++) {
      if (c!==4) board.grid.at(-1-(c&1))[c]=2;
    }
    board.grid.at(-3)[1]=3;
    board.gridVersion++;
    board.nextPieces.unshift('I3');
    board.spawnPiece();
    game.processInput('a','rotate_cw');
    game.processInput('a','hard_drop');
    const out = [];
    let time = performance.now();
    const ctx = window.ctx, draw = ctx.drawImage;
    let flashes, offset;
    ctx.drawImage = function(stamp,x,y,...rest) {
      if (stamp === br._clearFlash) flashes++;
      const moving = br._clearTiles?.find(t => !t.removed && t.x < br.x+br.boardWidth/3);
      if (moving && stamp === moving.stamp) {
        offset = (y + stamp.cssH/2 - moving.y) / br.hexH;
      }
      return draw.call(this,stamp,x,y,...rest);
    };
    function step(ms) {
      window.gameState = window.stepEngine(ms);
      flashes = 0;
      offset = null;
      window.renderFrame(time+=ms);
      out.push({flashes,offset,clearing:!!board.clearingCells});
    }
    step(0);
    step(200);
    step(80);
    game.pause();
    step(800);
    game.resume();
    step(100);
    step(20);
    ctx.drawImage=draw;
    return out;
  });
  expect(frames[0].flashes).toBeGreaterThan(0);
  expect(frames[1].flashes).toBe(0);
  expect(frames[2].offset).toBeCloseTo(.5);
  expect(frames[3]).toEqual(frames[2]);
  expect(frames[4].offset).toBeCloseTo(1);
  expect(frames[4].clearing).toBe(true);
  expect(frames[5].clearing).toBe(false);
});

test('the three-player layout stays fixed when the pointer hides or garbage arrives', async ({page}) => {
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/?test=1&bg=1&lang=en&scenario=playing&players=3&level=1&variant=tiers');
  const bar = page.locator('#relay-status-bar');
  const bounds = () => page.evaluate(() => window.uiRenderers.map(ui=>[ui.top,ui.bottom,ui.d]));
  await page.mouse.move(240,150);
  await expect(bar).toHaveCSS('opacity','1');
  const visible = await bounds();
  const chip = await page.locator('#relay-chip').boundingBox();
  expect(1280-chip.x-chip.width).toBeLessThan(8);
  expect(720-chip.y-chip.height).toBeLessThan(6);
  for (const [,bottom,d] of visible) expect(720-bottom).toBeLessThan(d+2);
  await expect(bar).toHaveCSS('opacity','0');
  expect(await bounds()).toEqual(visible);
  await page.mouse.move(170,170);
  await expect(bar).toHaveCSS('opacity','1');
  await page.evaluate(() => {window.gameState.players[2].pendingGarbage=2;});
  await expect(page.locator('#relay-chip')).toBeVisible();
  expect(await bounds()).toEqual(visible);
  await page.evaluate(() => {window.gameState.players[2].pendingGarbage=0;});
  await expect(page.locator('#relay-chip')).toBeVisible();
});

test('each HUD fits its tile and distinguishes Hold from Next for 1–8 players', async ({page}) => {
  await page.goto('/?test=1&lang=de');
  for (const [width, height] of [[1600, 900], [1440, 900], [768, 1024], [2560, 1080]]) {
    await page.setViewportSize({width, height});
    const failures = await page.evaluate(async () => {
      // Let the canvas resize handler catch up before forcing a render.
      await new Promise(resolve => requestAnimationFrame(resolve));
      await document.fonts.ready;
      const errors = [];
      for (let count = 1; count <= 8; count++) {
        window.__TEST__.bootLocalGame({seed: 44, playerInfo: Array.from({length: count}, (_, i) =>
          ({id: String(i), name: 'Fabulous Chicken'}))});
        window.stopRenderLoop();
        window.gameState = window.displayGame.getSnapshot();
        if (count > 1) window.gameState.players[count-1].pendingGarbage=3;
        document.getElementById('relay-chip-region').textContent = 'Frankfurt 🇩🇪';
        document.getElementById('relay-chip').classList.remove('hidden');
        document.getElementById('relay-report-btn').classList.remove('hidden');
        window.renderFrame(100);
        const relay = document.getElementById('relay-chip').getBoundingClientRect();
        const report = document.getElementById('relay-report-btn').getBoundingClientRect();
        for (const [i, ui] of window.uiRenderers.entries()) {
          const tile = window.boardRenderers[i].tileRect;
          const trays = [];
          const ctx = ui.ctx;
          const draw = ctx.roundRect.bind(ctx);
          ctx.roundRect = (x,y,w,h,r) => { trays.push({x,y,w,h}); draw(x,y,w,h,r); };
          ui.renderBase(window.gameState.players[i]);
          ctx.roundRect = draw;
          const [hold,next] = trays;
          const bottom = ui.bottom;
          if (count > 1) {
            const stack = ui.garbageStack;
            const radius = stack.pitch * .5;
            if (stack.x - radius < tile.x || stack.x + radius > ui.left ||
                stack.bottom > bottom || stack.bottom - stack.height < hold.y + hold.h - .01) {
              errors.push({count,i,tile,stack,hold});
            }
          }
          if (hold.x + hold.w >= next.x || hold.y !== next.y ||
              hold.x < tile.x || next.x + next.w > tile.right ||
              hold.y < tile.y || bottom > tile.bottom ||
              report.bottom > tile.y ||
              (relay.width && ui.left+ui.width > relay.left && bottom > relay.top) ||
              (ui.side ? hold.x + hold.w >= ui.left || next.x <= ui.left + ui.width
                       : hold.y + hold.h >= ui.top)) errors.push({count,i,tile,trays,bottom,relay,report});
        }
      }
      return errors;
    });
    expect(failures).toEqual([]);
  }
});
