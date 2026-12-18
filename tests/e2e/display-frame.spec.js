// @ts-check
const { test, expect } = require('@playwright/test');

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

test('pulses and garbage flashes animate without rebuilding the well or leaving a stale overlay', async ({ page }) => {
  await page.goto('/?test=1&seed=7');
  const facts = await page.evaluate(async () => {
    await document.fonts.ready;
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({ seed: 7, playerInfo: [{ id: 'a', name: 'A' }] });
    window.stopRenderLoop();
    const board = window.displayGame.boards.get('a');
    board.grid.at(-1).fill(1);
    board.grid.at(-1)[2] = 0;
    board.gridVersion++;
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
    window.garbageIndicatorEffects.set('a', [{
      startTime: 800, duration: 1000, rowStart: 12, lines: 3, color: '#ff0044',
    }]);
    const flash = pixels(1200);
    const clean = pixels(2400); // same pulse phase as 600, effect expired
    return {
      wells,
      pulseChanges: pulse.some((v, i) => v !== a[i]),
      flashChanges: flash.some((v, i) => v !== a[i]),
      clean: clean.every((v, i) => v === a[i]),
    };
  });
  expect(facts).toEqual({ wells: 1, pulseChanges: true, flashChanges: true, clean: true });
});

test('incoming rows follow the simulation clock, defence and piece lock', async ({page}) => {
  await page.goto('/?test=1&seed=7');
  const states = await page.evaluate(() => {
    window.__TEST__.adclip = true;
    window.__TEST__.bootLocalGame({seed: 7, playerInfo: [
      {id: 'a', name: 'Emma'}, {id: 'b', name: 'Jake'}
    ]});
    window.stopRenderLoop();
    const game = window.displayGame;
    const receiver = window.boardRenderers[1];
    let time = performance.now();
    const frames = [];
    function step(ms) {
      time += ms;
      window.gameState = window.stepEngine(ms);
      window.renderFrame(time);
      const p = window.gameState.players[1];
      frames.push([p.pendingGarbage, p.garbageDelay, p.garbageReady, !!receiver._rising]);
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
    step(250);
    game.pause();
    step(800);
    game.resume();
    clear('b', 1);
    step(250);
    step(1500);
    game.processInput('b', 'hard_drop');
    step(16);
    step(220);
    return frames;
  });
  expect(states).toEqual([
    [3, 1750, 0, false], [3, 1750, 0, false],
    [2, 1500, 0, false], [2, 0, 2, false],
    [0, 0, 0, true], [0, 0, 0, false],
  ]);
});

test('a second delivery refreshes the on-lock count even when the total stays the same', async ({page}) => {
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
    const ui = window.uiRenderers[1];
    const paints = [];
    const render = ui.renderEffects.bind(ui);
    ui.renderEffects = (p, now) => {
      paints.push([p.garbageBatch, p.pendingGarbage]);
      render(p, now);
    };
    for (const ms of [0, 16]) {
      window.gameState = window.stepEngine(ms);
      window.renderFrame(1000 + ms);
    }
    return paints;
  });
  expect(counts).toEqual([[1, 4], [4, 4]]);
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

test('the three-player layout keeps only the warning lane below the boards when the pointer hides', async ({page}) => {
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
  await expect(page.locator('#relay-chip')).toBeHidden();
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
          let bottom = ui.bottom;
          if (count > 1) {
            const fill = ctx.fillText;
            ctx.fillText = (text,x,y) => {
              bottom = Math.max(bottom, y + ctx.measureText(text).actualBoundingBoxDescent);
            };
            ui.renderEffects({pendingGarbage:3,garbageBatch:3},100);
            ctx.fillText = fill;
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
