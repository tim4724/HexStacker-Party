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
