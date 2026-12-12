// @ts-check
const { test, expect } = require('@playwright/test');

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
