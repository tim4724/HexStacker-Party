'use strict';

// =====================================================================
// Display Test Harness: window.__TEST__, the only way a spec, the gallery or
// the ad clip looks into the display or stages it.
// Loaded on demand, before the display boots its core.
//
//   ?test=1                the API and nothing else
//   ?scenario=<name>       a frozen screen out of the core's fixtures (hex_fixture),
//                          with players, variant, names, level, host, highscores,
//                          stacked and t, its clock in ms
//   ?scenario=transitions  the whole journey: see tour()
//   ?scenario=bail-*       a toast on the device chooser
//   ?debug=<players>       short for scenario=playing
//   ?adclip=1              offline, without the toolbar, the timer and the fine print
//   ?seed=<int>            the core's random stream and, as a stream of its own,
//                          Math.random start there
// =====================================================================

if (!isNaN(parseInt(urlParams.get('seed'), 10))) {
  const seed = parseInt(urlParams.get('seed'), 10) >>> 0;
  displayEntropy = seed.toString(16).padStart(8, '0') + displayEntropy.slice(8);
  let state = seed;
  Math.random = () => {   // mulberry32
    state = (state + 0x6D2B79F5) | 0;
    let r = Math.imul(state ^ (state >>> 15), state | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

if (displayTestMode) {
  // Every frame the display has written to its relay socket since the last sent().
  const sentFrames = [];
  const socketSend = WebSocket.prototype.send;
  WebSocket.prototype.send = function(frame) {
    sentFrames.push(JSON.parse(frame));
    return socketSend.call(this, frame);
  };

  const requested = urlParams.get('scenario') || (debugCount > 0 ? 'playing' : null);
  // Toasts on the device chooser. The page's own, like the welcome screen.
  const bail = { 'bail-room-not-found': 'room_not_found', 'bail-game-full': 'game_full', 'bail-game-ended': 'game_ended' }[requested];
  const adclip = urlParams.get('adclip') === '1';
  const airconsole = requested === 'airconsole-lobby' || requested === 'airconsole-results';
  const standalone = window.self === window.top;
  const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

  function fixtureOf(scenario) {
    const number = (name, fallback) => {
      const value = parseInt(urlParams.get(name), 10);
      return isNaN(value) ? fallback : value;
    };
    return {
      scenario,
      variant: urlParams.get('variant') || undefined,
      players: debugCount || number('players', 1),   // 0 is an empty lobby
      names: urlParams.get('names') || undefined,
      level: number('level', 1),
      host: number('host', undefined),
      highscores: urlParams.get('highscores') === '1' && !airconsole,
      stacked: urlParams.get('stacked') === '1',
      t: number('t', undefined)
    };
  }

  function showBail() {
    // The gallery's frames are wider than the media query that reveals the chooser.
    deviceChoice.classList.remove('hidden');
    deviceChoice.querySelectorAll('picture source').forEach((src) => src.removeAttribute('media'));
    showBailToast(bail);
  }

  // ---- AirConsole's global boards, which its page gets from the SDK ----------------------

  // `seats` are the ranks of this round's first players.
  function globalBoard(seats, best, lines) {
    const others = ['Nova', 'Pixel', 'Echo', 'Volt', 'Zen', 'Kira', 'Rune', 'Wren', 'Juno'];
    return lines.map((n, i) => {
      const player = coreDoc.players[seats.indexOf(i + 1)];
      return {
        rank: i + 1, name: player ? player.name : others.shift(), lines: n,
        playerId: player ? player.id : null, best: !!player && i + 1 === best
      };
    });
  }

  function showAirConsoleBoards() {
    const boards = {
      all: globalBoard([3, 7], 0, [149, 138, 127, 116, 105, 94, 83, 72, 61, 50]),
      month: globalBoard([1, 6], 6, [79, 68, 57, 41, 33, 27])
    };
    if (requested === 'airconsole-lobby') showLobbyRecords(boards);
    else showGlobalBoards(boards);
  }

  // ---- replays -----------------------------------------------------------------------------

  // The core's time is that of its frames. At a quarter of it the effects run in slow motion.
  const nextFrame = window.requestAnimationFrame;
  function setSpeed(speed) {
    let real = performance.now(), shown = real;
    window.requestAnimationFrame = speed === 1 ? nextFrame : (paint) => nextFrame((now) => {
      shown += Math.max(0, now - real) * speed;
      real = Math.max(real, now);
      paint(shown);
    });
  }

  const isGarbage = requested === 'garbage-attack' || (requested === 'playing' && urlParams.get('variant') === 'garbage');

  // On the page itself, outside the gallery, the attack brings its own buttons.
  function addReplayButtons() {
    const poster = requested === 'playing';
    document.removeEventListener('mousemove', showCursor);
    clearTimeout(cursorTimer);
    muteBtn.classList.add('hidden');
    pauseBtn.classList.add('hidden');
    for (const [label, speed] of [['1×', 1], ['¼×', 0.25]]) {
      const button = document.createElement('button');
      button.className = 'icon-btn';
      button.textContent = label;
      if (poster && speed === 1) {
        button.textContent = '▶ Play';
        button.style.cssText = 'width: auto; padding: 0 16px; border-radius: 999px';
      }
      button.title = (poster ? 'Play at ' : 'Replay at ') + label;
      button.setAttribute('aria-label', button.title);
      button.addEventListener('click', () => replay(speed));
      gameToolbar.appendChild(button);
    }
  }

  // A real one, with its beeps, as long as GO stands. Then the still again.
  let countdownTimers = [];
  function playCountdown() {
    countdownTimers.forEach(clearTimeout);
    initMusic();
    DisplayCore.playFixture(fixtureOf('lobby'));
    DisplayCore.event(HEX_EV.START);
    countdownTimers = [
      setTimeout(() => DisplayCore.playFixture(Object.assign(fixtureOf('countdown'), { t: 3000 })), 3450),
      setTimeout(() => DisplayCore.playFixture(fixtureOf('countdown')), 5000)
    ];
  }

  // The scenario once more, with its effects.
  function replay(speed = 1) {
    if (bail) return showBail();
    if (requested === 'transitions') return startTour();
    if (requested === 'countdown') return playCountdown();
    setSpeed(speed);
    DisplayCore.playFixture(Object.assign(fixtureOf(requested), { replay: true }));
  }

  // ---- the transition tour --------------------------------------------------------------------

  // The real player journey, so that every transition can be reviewed as it ships:
  // welcome, lobby (players trickle in), countdown, play, pause, resume, results with
  // highscores, play again, results, lobby. Each step shows the real button pressed
  // (.press-sim is its :active style) and then does what the button does.
  //   ?tscale=<float>  scales the time BETWEEN steps only
  //   ?ascale=<float>  scales the transitions themselves, above 1 is slow motion
  //   ?autoplay=1      starts at once, also inside the gallery
  // The countdown is gameplay and never scaled.
  function tourScale(name) {
    return Math.min(Math.max(parseFloat(urlParams.get(name)) || 1, 0.1), 10);
  }

  // Every CSS animation as it appears. The CSS keeps the durations that ship.
  function scaleAnimations(scale) {
    const tuned = new WeakSet();
    (function retune() {
      for (const animation of document.getAnimations()) {
        if (tuned.has(animation)) continue;
        tuned.add(animation);
        animation.playbackRate = 1 / scale;
      }
      requestAnimationFrame(retune);
    })();
    // The timer behind an exit fade would cut the slower fade short.
    const fade = fadeHide;
    fadeHide = (el, ms, onHidden) => fade(el, ms * scale, onHidden);
  }

  function tourLobby(players) {
    const { players: all, host } = fixtureOf('lobby');
    // Seated with the others, and on an empty seat only when that is the last one.
    return Object.assign(tourFixture('lobby'), { players, host: host < players || players === all ? host : undefined });
  }

  // One level throughout: the rounds are the bench match, whose players all have it.
  function tourFixture(scenario) {
    const fixture = fixtureOf(scenario);
    return Object.assign(fixture, { players: Math.max(1, fixture.players), level: Math.max(2, fixture.level) });
  }

  async function tour() {
    const tscale = tourScale('tscale'), ascale = tourScale('ascale');
    const dwell = (ms) => wait(ms * tscale);
    const show = DisplayCore.playFixture;
    const { players } = tourFixture('lobby');
    if (ascale !== 1) scaleAnimations(ascale);

    async function press(button) {
      button.classList.add('press-sim');
      await wait(200 * ascale);
      button.classList.remove('press-sim');
    }
    // The last seat of a bench match is empty from its third to its fifth second, which
    // puts the rejoin code on the tour as well.
    async function round() {
      DisplayCore.event(HEX_EV.START);
      do await new Promise(requestAnimationFrame); while (DisplayCore.state().roomState !== 'playing');
      show(tourFixture('bench'));
    }
    const results = () => show(Object.assign(tourFixture('results'), { highscores: true, replay: true }));

    await dwell(3000);
    await press(newGameBtn);
    showScreen(SCREEN.LOBBY);
    for (let n = 1; n <= players; n++) {
      await dwell(700);
      show(tourLobby(n));
    }
    await dwell(2500);

    await press(startBtn);
    await round();
    await dwell(5000);
    showCursor();   // the toolbar hides during play
    await dwell(600);
    await press(pauseBtn);
    DisplayCore.event(HEX_EV.PAUSE);
    await dwell(3000);
    await press(pauseContinueBtn);
    DisplayCore.event(HEX_EV.PAUSE);
    await dwell(3000);
    results();
    await dwell(3000);

    await press(playAgainBtn);
    await round();
    await dwell(3000);
    results();
    await dwell(3000);
    await press(newGameResultsBtn);
    show(tourLobby(players));
  }

  // A second one starts with a fresh page.
  let touring = false;
  function startTour() {
    if (!touring) {
      touring = true;
      tour();
      return;
    }
    const url = new URL(location.href);
    url.searchParams.set('autoplay', '1');
    location.replace(url.href);
  }

  // ---- the ad clip ---------------------------------------------------------------------------------

  // artwork/ad-clip films the page. The clock would give away where a clip was cut.
  function dressForAdclip() {
    for (const id of ['game-toolbar', 'lobby-version-label', 'welcome-version-label', 'lobby-footer']) {
      document.getElementById(id).style.display = 'none';
    }
    const rasterise = DisplayText.rasterise;
    DisplayText.rasterise = (request) => {
      const isTimer = request.parts && request.parts.length === 1 && /^[\d:]$/.test(request.parts[0].lit);
      return rasterise(isTimer ? Object.assign({}, request, { color: 'transparent' }) : request);
    };
  }

  // ---- the API ---------------------------------------------------------------------------------------

  window.__TEST__ = {
    // Read-only and JSON-safe.
    //   snapshot       what the controllers are told; its `paused` is a host's pause
    //   paused         any freeze, the reason in pauseReason
    //   disconnected   peers whose board shows the rejoin QR
    //   room           null until the lobby has one; preCreated while one waits
    //                  behind the welcome screen
    //   order          peers in the round, in seat order
    //   seats          the boards of the running match
    //   layout         per board the plate, the well and the centres of the garbage
    //                  rows (stack), oldest first
    //   ready          everything on screen is drawn in its final fonts
    state() {
      const state = DisplayCore.state();
      return Object.assign(state, {
        preCreated: welcomeUp && !!state.room,
        room: welcomeUp ? null : state.room,
        // The welcome screen shows no board, and loads nothing for one.
        ready: welcomeUp ? !!state.roomState : state.ready
      });
    },
    sent: () => sentFrames.splice(0),
    // A new connection to the pinned room, presenting the same clientId.
    reconnect: () => DisplayCore.event(HEX_EV.RECONNECT),

    fixture(json) {
      if (json.scenario === 'welcome' && !welcomeUp) showScreen(SCREEN.WELCOME);
      else if (json.scenario !== 'welcome' && welcomeUp) showScreen(SCREEN.LOBBY);
      DisplayCore.playFixture(json);
    },
    relay: (frame) => DisplayCore.relay(JSON.stringify(frame)),
    event: (name, arg) => DisplayCore.event(HEX_EV[name], arg),
    replay,

    // Called right before the display boots: the scenario to boot into, or null.
    requestedFixture() {
      if (adclip) dressForAdclip();
      if (!requested) return adclip ? { scenario: 'welcome' } : null;
      // A gallery frame shares its history with the gallery page.
      history.pushState = history.back = () => {};
      if (airconsole) document.body.classList.add('airconsole');
      if (bail) showBail();
      // Behind the welcome screen, as the room of a real display.
      else if (requested === 'transitions') return Object.assign(fixtureOf('lobby'), { players: 0, host: undefined });
      else if (requested !== 'welcome') showScreen(SCREEN.LOBBY);
      return fixtureOf(bail ? 'welcome' : requested);
    },

    // Called once the first document is on the page.
    booted() {
      if (airconsole) showAirConsoleBoards();
      if (isGarbage && standalone) addReplayButtons();
      // These have nothing to show but the effect.
      const isEffect = ['line-clear', 'garbage-add', 'garbage-defend'].includes(requested)
        || (requested === 'garbage-attack' && standalone);
      if (isEffect && !urlParams.has('t')) replay();
      if (requested === 'transitions' && (standalone || urlParams.get('autoplay'))) startTour();
      if (adclip) window.parent.postMessage({ type: 'adclip-ready', role: 'display' }, '*');
    }
  };
}
