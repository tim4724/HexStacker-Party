// @ts-check
const { test, expect } = require('@playwright/test');

test('each web app loads its font faces from the app stylesheet', async ({ page }) => {
  for (const path of ['/?test=1', '/GALLERY?scenario=lobby-host']) {
    await page.goto(path);
    await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(1);
    // Load both Outfit subsets, including the one outside the preload list.
    const count = await page.evaluate(async () =>
      (await document.fonts.load('700 16px Outfit', 'AĀ')).length);
    expect(count).toBe(2);
  }
});

test('ordinary pages skip the harness and gallery pages use the same app bundle', async ({ page }) => {
  await page.route(/https:\/\/ws\.hexstacker\.com\//, route => route.fulfill({ json: {} }));
  await page.routeWebSocket(/wss:\/\/ws\.hexstacker\.com/, () => {});

  const requested = new Set();
  page.on('request', request => requested.add(new URL(request.url()).pathname));

  for (const [path, scenario] of [
    ['/', 'lobby'],
    ['/GALLERY', 'lobby-host'],
  ]) {
    requested.clear();
    await page.goto(path);
    const entry = page.locator('script[data-test-harness]');
    const bundle = await entry.getAttribute('src');
    const harness = await entry.getAttribute('data-test-harness');
    expect(harness).toMatch(/-harness\.[0-9a-f]{10}\.js$/);
    expect(requested.has(bundle)).toBe(true);
    expect(requested.has(harness)).toBe(false);

    requested.clear();
    await page.goto(`${path}?scenario=${scenario}`);
    await expect(page.locator('#lobby-screen:not(.hidden)')).toBeVisible();
    expect(requested.has(bundle)).toBe(true);
    expect(requested.has(harness)).toBe(true);
  }
});

test('a muted display waits for unmute to load music, even after GO', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('stacker_muted', '1'));
  await page.goto('/?test=1');
  const muted = await page.evaluate(() => {
    const fetch = window.fetch;
    window.trackRequests = 0;
    window.fetch = (...args) => {
      if (String(args[0]).endsWith('.mp3')) window.trackRequests++;
      return fetch(...args);
    };
    window.initMusic();
    window.__TEST__.injectCountdownGo();
    return { playing: window.music.playing, requests: window.trackRequests };
  });
  expect(muted).toEqual({ playing: true, requests: 0 });

  // Toggling again during the download must share the same request.
  await page.evaluate(() => {
    window.setDisplayMuted(false);
    window.setDisplayMuted(true);
    window.setDisplayMuted(false);
  });
  await page.waitForFunction(() => !!window.music.source);
  expect(await page.evaluate(() => window.trackRequests)).toBe(1);
});

test('the welcome and lobby buttons distinguish creating and starting a game', async ({page}) => {
  await page.goto('/?test=1&scenario=welcome&lang=en');
  await expect(page.locator('#new-game-btn')).toHaveText('New game');
  await expect(page.locator('#welcome-screen svg.menu-piece')).toHaveCount(4);
  await page.goto('/?test=1&scenario=lobby&players=4&lang=en');
  await expect(page.locator('#start-btn')).toHaveText('Start game');
  await page.goto('/ABCD?scenario=lobby-host&players=4&lang=en');
  await expect(page.locator('#start-btn')).toHaveText('Start game (4 players)');
  await page.locator('#color-btn').click();
  await expect(page.locator('#color-picker .rose-cell > svg')).toHaveCount(7);
  await expect(page.locator('#color-picker .taken')).toHaveCount(1);
});

test('Scatter frames the welcome controls on wide and portrait displays', async ({page}) => {
  await page.goto('/?test=1&scenario=welcome&lang=fr');
  await page.evaluate(async () => {
    document.documentElement.classList.add('device-choice-dismissed');
    await document.fonts.ready;
    for (const a of document.getAnimations()) {
      if (a.effect.getTiming().iterations === 1) a.finish();
    }
  });
  for (const [width, height] of [[1440,810], [1024,768], [768,1024], [390,844]]) {
    await page.setViewportSize({width, height});
    const layout = await page.evaluate(() => {
      const bounds = selector => document.querySelector(selector).getBoundingClientRect();
      const button = bounds('#new-game-btn');
      const content = ['#welcome-screen h1', '.welcome-hint', '#new-game-btn',
        '#watch-trailer-btn', '#welcome-footer'].map(bounds);
      // SVG view boxes include padding. Check the actual tile outlines.
      const tiles = Array.from(document.querySelectorAll('.welcome-scatter g > path:first-child'),
        path => path.getBoundingClientRect()).filter(r => r.width > 0);
      return {
        buttonY: (button.y + button.height/2) / innerHeight,
        visible: tiles.length,
        overlap: tiles.some(a => content.some(b =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)),
      };
    });
    expect(layout.visible).toBeGreaterThan(0);
    expect(layout.overlap).toBe(false);
    expect(layout.buttonY).toBeGreaterThan(.46);
    expect(layout.buttonY).toBeLessThan(.61);
  }
});

test('a pre-created room waits for the LAN address before painting and copying its QR link', async ({page}) => {
  const base = 'http://192.168.100.123:4100';
  const link = base + '/WXYZ#eu%2F1';
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/api/baseurl', async route => {
    await pending;
    await route.fulfill({ json: {baseUrl: base + '/'} });
  });
  await page.goto('/?test=1&bg=1&scenario=welcome&lang=de');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {
      writeText: async value => { window.copiedLink = value; }
    }});
    window.onRoomCreated('WXYZ', 'eu/1');
  });
  await page.locator('#new-game-btn').click();
  await expect(page.locator('#lobby-screen')).toBeVisible();
  const url = page.locator('#join-url');
  await expect(page.locator('#qr-container')).toBeHidden();
  await expect(url).toBeEmpty();
  await expect(page.locator('#qr-code')).not.toHaveAttribute('data-qr-sig', /.+/);
  release();
  await expect(page.locator('#qr-container')).toBeVisible();
  await expect(url).toHaveText('192.168.100.123:4100/WXYZ');
  await expect(url).toHaveAttribute('data-join-url', link);
  const sameQR = await page.evaluate(expected => {
    const qr = document.querySelector('#qr-code');
    const copy = document.createElement('canvas');
    window.renderQR(copy, window.buildQRMatrix(expected), qr.getBoundingClientRect().width);
    return qr.toDataURL() === copy.toDataURL();
  }, link);
  expect(sameQR).toBe(true);
  await url.click();
  expect(await page.evaluate(() => window.copiedLink)).toBe(link);
  await page.goto('/WXYZ?scenario=lobby-host&lang=de');
  await expect(page.locator('#lobby-join-url')).toHaveText(base + '/WXYZ');
});

test('a mid-game rejoin paints the new QR at full lobby resolution', async ({page}) => {
  await page.setViewportSize({width:1920, height:1080});
  await page.goto('/?test=1&scenario=playing&variant=tiers');
  await page.waitForFunction(() => window.joinBaseUrl && window.currentScreen === window.SCREEN.GAME);
  await expect(page.locator('#qr-code')).toBeHidden();
  await page.evaluate(() => {
    window.party = { resetReconnectCount() {} };
    window.onDisplayRejoined('ABCDEF', [...window.players.keys()]);
    window.stopLivenessCheck();
  });
  await expect(page.locator('#lobby-screen')).toBeHidden();
  const sizes = await page.evaluate(() => {
    // The playing fixture has no preceding lobby history entry.
    window.popstateNavigating = true;
    window.returnToLobby();
    const qr = document.getElementById('qr-code');
    const modules = window.buildQRMatrix(window.joinBaseUrl + '/ABCDEF').size;
    const width = qr.getBoundingClientRect().width;
    return { width, actual:qr.width, expected:Math.floor(width * devicePixelRatio / modules) * modules };
  });
  expect(sizes.width).toBeGreaterThan(180);
  expect(sizes.actual).toBe(sizes.expected);
  await expect(page.locator('#join-url .join-url__code')).toHaveText('ABCDEF');
});

test('the phone lobby keeps player controls in view on short landscape screens', async ({page}) => {
  await page.setViewportSize({width:568, height:320});
  await page.goto('/ABCD?scenario=lobby-host&lang=fr&players=8');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter(a =>
      a.effect.getTiming().iterations === 1).map(a => a.finished.catch(()=>{})));
  });
  for (const selector of ['#player-identity-card', '#level-plus-btn', '#color-btn', '#start-btn']) {
    await expect(page.locator(selector)).toBeInViewport({ratio:1});
  }
});

test('the four-player lobby centres Start under two rows of two cards with or without a QR', async ({page}) => {
  for (const scenario of ['lobby','airconsole-lobby']) {
    await page.goto('/?test=1&players=4&highscores=1&scenario='+scenario);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a =>
        a.effect.getTiming().iterations === 1).map(a => a.finished.catch(()=>{})));
    });
    const grid = await page.locator('#player-list').boundingBox();
    const cards = await page.locator('.player-slot:visible').evaluateAll(slots =>
      slots.map(s => {const r=s.getBoundingClientRect();return [r.x,r.y];}));
    await expect(page.locator('#lobby-screen .menu-piece')).toHaveCount(0);
    const start = await page.locator('#start-btn').boundingBox();
    const records = await page.locator('#lobby-records').boundingBox();
    expect(records.y).toBeGreaterThan(start.y + start.height);
    const pieces = await page.locator('.player-card:not(.empty) svg.card-piece').evaluateAll(art =>
      art.map(svg => {
        const card = svg.parentElement.getBoundingClientRect();
        const rect = svg.getBoundingClientRect();
        const content = svg.getBBox();
        const view = svg.viewBox.baseVal;
        return rect.right < card.right && rect.bottom < card.bottom &&
          content.x >= view.x && content.y >= view.y &&
          content.x + content.width <= view.x + view.width &&
          content.y + content.height <= view.y + view.height;
      }));
    expect(pieces).toEqual([true, true, true, true]);
    expect(cards.length).toBe(4);
    expect(new Set(cards.map(([x])=>x)).size).toBe(2);
    expect(new Set(cards.map(([,y])=>y)).size).toBe(2);
    expect(Math.abs(start.x+start.width/2-page.viewportSize().width/2)).toBeLessThan(1);
    expect(start.y).toBeGreaterThan(grid.y+grid.height);
    if (scenario==='lobby') {
      const chip = await page.locator('#relay-chip').boundingBox();
      const { width, height } = page.viewportSize();
      expect(chip.x + chip.width).toBeGreaterThan(width * .95);
      expect(chip.y + chip.height).toBeGreaterThan(height * .95);
      const join = await page.locator('#qr-container').boundingBox();
      expect(join.y).toBeCloseTo(grid.y,0);
      expect(join.height).toBeCloseTo(grid.height,0);
      const qr = await page.locator('#qr-code').boundingBox();
      expect(Math.abs(qr.y+qr.height/2-grid.y-grid.height/2)).toBeLessThan(1);
    }
  }
});

test('the join card and player grid stay aligned as the lobby fills', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/?test=1&bg=1&scenario=lobby&players=0&lang=de&highscores=1');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('#bg-canvas')).toBeHidden();
  await expect(page.locator('#start-btn')).toBeDisabled();
  for (let count=0;count<=8;count++) {
    if (count) await page.evaluate(i => window.__TEST__.addPlayers([
      {id:'p'+i, name:i===1 ? 'Plucky Toaster' : 'P'+i}
    ]),count);
    for (const [width,height] of [[1280,720],[800,720],[568,320],[390,844]]) {
      await page.setViewportSize({width,height});
      const layout = await page.evaluate(async () => {
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const join = bounds('#qr-container'), roster = bounds('#player-list'), button = bounds('#start-btn');
        const cards = document.querySelectorAll('#player-list .player-card:not(.empty)');
        const overlaps = [...cards].some(card => {
          const a = card.querySelector('.identity-name').getBoundingClientRect();
          const b = card.querySelector('.card-piece').getBoundingClientRect();
          return a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
        });
        return {
          count:cards.length, overlaps,
          centered:Math.abs(button.left+button.width/2-innerWidth/2)<1,
          aligned:innerWidth>innerHeight
            ? Math.abs(join.top-roster.top)<1 && Math.abs(join.bottom-roster.bottom)<1 && join.right<roster.left
            : join.bottom<roster.top,
          fits:join.left>=0 && roster.right<=innerWidth && button.top>roster.bottom &&
            button.bottom<bounds('#lobby-records').top
        };
      });
      expect(layout, count+' players at '+width+'×'+height).toEqual({
        count,overlaps:false,centered:true,aligned:true,fits:true
      });
    }
  }
});

test('all eight lobby colours have unique, unclipped pieces that follow their player', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/?test=1&scenario=lobby&players=8');
  const art = () => page.locator('.player-card:not(.empty) .card-piece').evaluateAll(nodes =>
    nodes.map(svg => {
      const {x,y,width,height} = svg.getBBox();
      const box = svg.viewBox.baseVal;
      if (x < box.x || y < box.y || x+width > box.x+box.width || y+height > box.y+box.height) return null;
      return [...svg.querySelectorAll('g')].map(g => g.getAttribute('transform')).sort().join('|');
    }));
  const original = await art();
  expect(original).not.toContain(null);
  expect(new Set(original).size).toBe(8);
  await page.evaluate(() => window.onPeerLeft('debug0'));
  expect(await art()).toEqual(original.slice(1));
  await page.evaluate(() => window.onSetColor('debug1', {colorIndex:0}));
  expect((await art())[0]).toBe(original[0]);
});

test('winner confetti follows each lobby piece and clears for solo play', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/?test=1&scenario=lobby&players=8');
  const pieces = selector => page.locator(selector).evaluateAll(nodes =>
    nodes.map(svg => [...svg.querySelectorAll('g')].map(g => g.getAttribute('transform'))));
  const lobby = await pieces('.player-card .card-piece');
  await page.evaluate(() => window.__TEST__.injectResults({results:[
    {playerId:'debug0', rank:1}, {playerId:'debug1', rank:2}
  ]}));
  for (let i=0; i<8; i++) {
    await page.evaluate(index => window.renderResults([
      {playerId:'debug'+((index+1)%8), rank:2},
      {playerId:'debug'+index, rank:1}
    ]),i);
    expect(await pieces('.winner-confetti svg')).toEqual(Array(4).fill(lobby[i]));
    const color = await page.locator('#round-winner').evaluate(el => getComputedStyle(el).color);
    await expect(page.locator('.winner-confetti')).toHaveCSS('color',color);
  }
  await page.evaluate(() => window.renderResults([{playerId:'debug0',rank:1}]));
  await expect(page.locator('.winner-confetti')).toBeEmpty();
});

test('both rounds of the transition tour show local highscores beside the standings', async ({page}) => {
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  await page.goto('/?test=1&scenario=transitions&players=4&host=0&lang=en');
  const results = page.locator('#results-screen');
  // Step through the tour without depending on the exact dwell times.
  async function advanceToResults(visible) {
    for (let i = 0; i < 60 && await results.isVisible() !== visible; i++) {
      await page.clock.fastForward(500);
    }
    expect(await results.isVisible()).toBe(visible);
  }
  for (let round = 0; round < 2; round++) {
    await advanceToResults(true);
    await expect(page.locator('#global-board-list .new-best .result-name')).toHaveText('Emma');
    await expect(page.locator('#global-board-list')).toContainText('Nova');
    await advanceToResults(false);
  }
  expect(await page.evaluate(() => localStorage.getItem('stacker_highscores'))).toBeNull();
});

test('winner art frames one list or spans the screen around two lists', async ({page}) => {
  // Portuguese has wide buttons and the Russian AirConsole tabs wrap on 4:3.
  for (const [players,highscores,lang,scenario = 'results'] of [
    [2,0,'de'], [3,0,'de'], [8,1,'de'], [8,1,'pt'], [8,0,'ru','airconsole-results']
  ]) {
    await page.goto('/?test=1&scenario='+scenario+'&lang='+lang+'&players='+players+'&highscores='+highscores);
    await page.evaluate(() => document.fonts.ready);
    for (const [width,height] of [[1280,720],[1024,768],[800,380],[640,360],[390,844],[768,1024],[1080,1920]]) {
      await page.setViewportSize({width,height});
      const clear = await page.evaluate(() => {
        const wide = innerWidth > innerHeight && document.querySelector('#results-screen.has-global');
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const buttons = bounds('#results-buttons');
        if (buttons.left < 0 || buttons.right > innerWidth) return false;
        const title = bounds('#round-winner');
        const scores = bounds(wide ? '#global-board-list' : '#results-body');
        const art = [...document.querySelectorAll('.winner-confetti svg,.winner-confetti i')];
        if (wide) {
          const left = bounds('#round-board'), right = bounds('#global-board');
          if (left.width < Math.min(innerWidth * .41, innerHeight * .74)) return false;
          const scraps = art.filter(item => item.matches('i')).map(item => item.getBoundingClientRect());
          const behind = list => scraps.some(b => b.width && b.left > list.left && b.right < list.right &&
            b.top > list.top && b.bottom < list.bottom);
          if (!behind(bounds('#results-list')) || !behind(scores)) return false;
          if (!scraps.some(b => b.width && b.left > left.right && b.right < right.left)) return false;
        }
        return art.every(item => {
          const b = item.getBoundingClientRect();
          const misses = p => !b.width || !p.width || b.right <= p.left ||
            b.left >= p.right || b.bottom <= p.top || b.top >= p.bottom;
          // Only the small scraps pass behind the two lists.
          return misses(buttons) && ((wide && item.matches('i')) || (misses(scores) && misses(title)));
        });
      });
      expect(clear, scenario+' '+lang+' '+players+' players at '+width+'×'+height).toBe(true);
    }
  }
});

test('all eight accents match the picker on the display and controller', async ({page,context}) => {
  const display = await context.newPage();
  await display.goto('/?test=1&scenario=lobby&players=1');
  await page.goto('/ABCD?scenario=lobby-host&color=5');
  await page.locator('#color-btn').click();
  const swatches = await page.evaluate(() => {
    const colors = [];
    for (let color=0; color<8; color++) {
      window.renderColorPicker();
      const swatch = document.querySelector('.rose-cell[data-idx="'+color+'"]');
      const expected = getComputedStyle(swatch).color;
      colors.push(expected);
      window.applyOwnIdentity({color});
      for (const selector of ['#player-identity-card','.color-btn__swatch','#start-btn']) {
        if (getComputedStyle(document.querySelector(selector)).backgroundColor !== expected) {
          throw new Error('Controller accent mismatch for '+selector+' at slot '+color);
        }
      }
    }
    return colors;
  });
  expect(new Set(swatches).size).toBe(8);
  for (const [colorIndex,expected] of swatches.entries()) {
    await display.evaluate(index=>window.onSetColor('debug0',{colorIndex:index}),colorIndex);
    await expect(display.locator('#player-list .player-card:not(.empty)')).toHaveCSS('background-color',expected);
    await expect(display.locator('#start-btn')).toHaveCSS('background-color',expected);
  }
});

test('the German results title and names leave room for descenders', async ({browser}) => {
  const page = await browser.newPage({viewport:{width:1728,height:908},deviceScaleFactor:2});
  try {
    await page.goto('/?test=1&scenario=results&lang=de&players=3&highscores=1');
    await page.evaluate(async () => {
      await document.fonts.ready;
      document.querySelector('#results-list .result-name').textContent = 'Ziggy';
      for (const a of document.getAnimations()) if (a.effect.getTiming().iterations === 1) a.finish();
    });
    await expect(page.locator('#round-winner')).toContainText('gewinnt!');
    // A short label should paint exactly as it would without the overflow
    // rule used for long labels. Include pixels just below the line box.
    for (const selector of ['#round-winner','#results-list .result-name']) {
      const el = page.locator(selector).first();
      const bounds = await el.boundingBox();
      const clip = {...bounds, height:bounds.height+12};
      const rendered = await page.screenshot({clip});
      await el.evaluate(node => node.style.overflow = 'visible');
      expect(rendered.equals(await page.screenshot({clip})), selector).toBe(true);
    }
  } finally {
    await page.close();
  }
});

test('display actions follow the host through recolouring and handoff, independently of the winner', async ({page}) => {
  await page.goto('/?test=1&lang=en');
  const coral = 'rgb(255, 118, 102)';
  const teal = 'rgb(78, 205, 196)';
  const violet = 'rgb(167, 139, 250)';
  const neutral = 'rgb(52, 70, 103)';
  await expect(page.locator('#new-game-btn')).toHaveCSS('background-color', coral);
  await page.evaluate(() => {
    window.__TEST__.addPlayers([{id:'a', name:'Emma', slot:4}, {id:'b', name:'Jake', slot:6}]);
    window.showScreen(window.SCREEN.LOBBY);
  });
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', teal);
  await page.evaluate(() => window.onSetColor('a', {colorIndex: 2}));
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', 'rgb(255, 224, 102)');
  await page.evaluate(() => window.__TEST__.injectResults({results:[
    {playerId:'b', rank:1, lines:10, level:2},
    {playerId:'a', rank:2, lines:4, level:1},
  ]}));
  await expect(page.locator('#round-winner')).toHaveCSS('color', violet);
  await expect(page.locator('#play-again-btn')).toHaveCSS('background-color', 'rgb(255, 224, 102)');
  await page.evaluate(() => window.onPeerLeft('a'));
  await expect(page.locator('#play-again-btn')).toHaveCSS('background-color', violet);
  await expect(page.locator('#new-game-results-btn')).toHaveCSS('background-color', neutral);
  await page.evaluate(() => {
    window.resetRoomData();
    window.showScreen(window.SCREEN.WELCOME);
  });
  await expect(page.locator('#new-game-btn')).toHaveCSS('background-color', coral);
});

test('phone actions use coral before assignment and the local player colour even as a guest', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('stacker_color_index', '5'));
  await page.goto('/ABCD?scenario=name');
  await expect(page.locator('#name-join-btn')).toHaveCSS('background-color', 'rgb(255, 118, 102)');
  await page.goto('/ABCD?scenario=lobby-host&color=4');
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', 'rgb(78, 205, 196)');
  await page.evaluate(() => window.applyOwnIdentity({color: 6}));
  await expect(page.locator('#start-btn')).toHaveCSS('background-color', 'rgb(167, 139, 250)');
  await page.evaluate(() => window.performDisconnect());
  await expect(page.locator('#name-join-btn')).toHaveCSS('background-color', 'rgb(255, 118, 102)');
  await page.goto('/ABCD?scenario=paused&color=5');
  await expect(page.locator('#pause-continue-btn')).toBeVisible();
  await expect(page.locator('#pause-continue-btn')).toHaveCSS('background-color', 'rgb(91, 127, 255)');
  await expect(page.locator('#pause-settings-btn')).toHaveCSS('background-color', 'rgb(52, 70, 103)');
});
