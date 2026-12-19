'use strict';

// =====================================================================
// Display Test Harness: window.__TEST__, the only way a spec or the gallery
// looks into the display or stages it.
// Loaded on demand, before the display boots its core.
//
//   ?test=1                the API and nothing else
//   ?scenario=<name>       a frozen screen out of the core's fixtures (hex_fixture),
//                          with players, variant, names, level, host, highscores,
//                          stacked and t, its clock in ms
//   ?debug=<players>       short for scenario=playing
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
      highscores: urlParams.get('highscores') === '1',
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
      return Object.assign(state, { preCreated: welcomeUp && !!state.room, room: welcomeUp ? null : state.room });
    },
    sent: () => sentFrames.splice(0),
    // A new connection to the pinned room, presenting the same clientId.
    reconnect: () => DisplayCore.event(HEX_EV.RECONNECT),

    fixture: DisplayCore.playFixture,
    relay: (frame) => DisplayCore.relay(JSON.stringify(frame)),
    event: (name, arg) => DisplayCore.event(HEX_EV[name], arg),
    // The scenario once more, with its effects.
    replay() {
      if (bail) showBail();
      else DisplayCore.playFixture(Object.assign(fixtureOf(requested), { replay: true }));
    },

    // Called right before the display boots: the scenario to boot into, or null.
    requestedFixture() {
      if (!requested) return null;
      // A gallery frame shares its history with the gallery page.
      history.pushState = history.back = () => {};
      if (bail) showBail();
      else if (requested !== 'welcome') showScreen(SCREEN.LOBBY);
      return fixtureOf(bail ? 'welcome' : requested);
    }
  };
}
