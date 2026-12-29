'use strict';

// =====================================================================
// Controller Test Harness — scenario-driven state injection for the
// gallery page. Active only when ?scenario= is present (visual tests use
// ?test=1 alone and rely on the real connect() flow — don't stomp them).
// Loaded on demand after controller.js runs its default init.
// =====================================================================

(function() {
  var params = new URLSearchParams(window.location.search);
  // Only activate when a scenario is explicitly requested. Visual tests run
  // with ?test=1 alone and still depend on the real connect() flow — don't
  // stub it out for them.
  if (!params.get('scenario')) return;

  // Gallery iframe: block outbound network so stray button clicks don't
  // hit the real relay.
  window.connect = function() {};
  // submitName is block-scoped inside controller.js; we can't override it,
  // but its only side-effect that reaches the network is connect() — already
  // stubbed above.

  // ?platform=paperballoon|airconsole renders that host's chrome via its body
  // class; the real bootstraps are inert here (no PaperBalloonHost, and the
  // web bundle has no AirConsole one). AirConsole's status overlay is
  // dismissed by its bootstrap once the SDK is ready, so dismiss it here.
  var platform = params.get('platform');
  if (platform === 'paperballoon' || platform === 'airconsole') document.body.classList.add(platform);
  if (platform === 'airconsole') document.getElementById('ac-status-overlay').classList.add('hidden');

  var scenario = params.get('scenario');
  var colorIdx = Math.max(0, Math.min(parseInt(params.get('color'), 10) || 0, 7));
  var levelParam = parseInt(params.get('level'), 10);
  // Mirrors NAMES and LONG_NAMES in native/session/hex/fixtures.cc — keep the two in sync. The
  // fixtures are part of the display's engine, so the controller carries its own
  // copy of the rosters.
  // ?names=long swaps in the 16-char set, the same toggle the display honours.
  var SHORT_NAMES = ['Emma','Jake','Sofia','Liam','Mia','Noah','Ava','Leo'];
  var LONG_NAMES = ['Fabulous Chicken', 'Grumpy Flamingo', 'Majestic Warthog', 'Sneaky Capybara',
                    'Bouncy Axolotl', 'Mighty Pigeon', 'Wobbly Ostrich', 'Zesty Armadillo'];
  var FAKE_NAMES = params.get('names') === 'long' ? LONG_NAMES : SHORT_NAMES;
  var fakeName = params.get('name') || FAKE_NAMES[colorIdx];
  if (peerIndex == null) peerIndex = roomRecord.clientId;
  // Default non-host scenarios to a host at the next color slot so the
  // player's own name never collides with the host being waited for.
  var defaultHostIdx = (colorIdx + 1) % 8;

  // Apply identity + host info that scenarios depend on.
  function applyIdentity(opts) {
    opts = opts || {};
    playerColorIndex = colorIdx;
    playerColor = PLAYER_COLORS[colorIdx];
    applyPlayerColor(playerColor);
    playerName = fakeName;
    playerCount = opts.playerCount || 4;
    isHost = !!opts.isHost;
    hostName = opts.hostName || (isHost ? playerName : FAKE_NAMES[defaultHostIdx]);
    hostColor = opts.hostColor || (isHost ? playerColor : PLAYER_COLORS[defaultHostIdx]);
    // Seed taken-set so the picker greys out neighbours for gallery screenshots.
    takenColorIndices = [colorIdx, defaultHostIdx];
    if (!isNaN(levelParam)) startLevel = levelParam;
    playerNameEl.textContent = playerName;
    touchArea.setAttribute('data-player-name', playerName);
    if (nameInput) nameInput.value = playerName;
  }

  function buildFakeResults(myRank, count) {
    var ranks = [];
    var names = FAKE_NAMES;
    // Pick opponent slots that skip the player's own color so we don't
    // show two entries sharing the player's identity.
    var opponentSlot = 0;
    for (var i = 0; i < count; i++) {
      var isMe = i === myRank - 1;
      var slot = isMe ? colorIdx : (opponentSlot === colorIdx ? ++opponentSlot : opponentSlot);
      if (!isMe) opponentSlot++;
      ranks.push({
        playerId: isMe ? roomRecord.clientId : 'debug' + i,
        playerName: isMe ? playerName : names[slot % names.length],
        colorIndex: isMe ? colorIdx : (slot % PLAYER_COLORS.length),
        rank: i + 1,
        lines: 30 - i * 3,
        level: Math.max(1, 5 - i)
      });
    }
    return ranks;
  }

  function showPlaying() {
    gameScreen.classList.remove('dead');
    gameScreen.classList.remove('paused');
    gameScreen.classList.remove('countdown');
    gameScreen.style.setProperty('--player-color', playerColor);
    pauseOverlay.classList.add('hidden');
    reconnectOverlay.classList.add('hidden');
    pauseBtn.classList.remove('hidden');
    pauseBtn.disabled = false;
    showScreen('game');
    initTouchInput();
    // Fake a latency display so layout isn't blank.
    updateLatencyDisplay(42);
  }

  // Restart a CSS animation on an element without reloading the iframe.
  // The removal + reflow dance is the canonical trick — simply re-setting
  // the class name doesn't retrigger an already-running animation.
  function restartAnimation(el) {
    if (!el) return;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }

  // Gallery exposes a ▶ button that calls window.__TEST__.replay(); each
  // animated scenario overrides this below to re-run its own visual.
  window.__TEST__ = window.__TEST__ || {};

  // --- Dispatch by scenario ---
  switch (scenario) {
    case 'name':
    case 'app-offer':
      // Gallery iframes share localStorage; if a prior scenario stored a
      // clientId_<roomCode>, controller.js init takes the "reconnect"
      // branch and leaves the JOIN button disabled with "CONNECTING…".
      // Reset the name screen to its pristine first-visit state.
      nameInput.value = '';
      nameInput.disabled = false;
      nameJoinBtn.disabled = false;
      nameJoinBtn.textContent = t('join');
      // The sheet looks the same on both platforms; only its link differs.
      if (scenario === 'app-offer') showAppOffer('ios');
      break;

    case 'name-connecting':
      nameInput.value = fakeName;
      nameJoinBtn.disabled = true;
      nameJoinBtn.textContent = t('connecting');
      nameInput.disabled = true;
      break;

    case 'lobby-host':
      applyIdentity({ isHost: true, playerCount: Math.max(1, parseInt(params.get('players'), 10) || 1) });
      showLobbyUI();
      break;

    case 'lobby-waiting':
      applyIdentity({ isHost: false, playerCount: Math.max(2, parseInt(params.get('players'), 10) || 2) });
      showLobbyUI();
      break;

    case 'lobby-latejoiner':
      applyIdentity({ isHost: false, playerCount: Math.max(2, parseInt(params.get('players'), 10) || 2) });
      waitingForNextGame = true;
      showLobbyUI();
      startBtn.classList.add('hidden');
      startBtn.disabled = true;
      setWaitingActionMessage(t('game_in_progress'));
      break;

    case 'lobby-color-picker-open':
      applyIdentity({ isHost: true, playerCount: Math.max(1, parseInt(params.get('players'), 10) || 1) });
      showLobbyUI();
      // Open the rose overlay so the gallery captures its layout per
      // viewing slot (alternatives + spectrum-order assignment depend
      // on which color the player currently is).
      if (typeof openColorPicker === 'function') openColorPicker();
      break;

    case 'countdown':
      applyIdentity({ isHost: false });
      gameScreen.classList.add('countdown');
      gameScreen.style.setProperty('--player-color', playerColor);
      pauseBtn.classList.remove('hidden');
      pauseBtn.disabled = false;
      showScreen('game');
      break;

    case 'playing':
      applyIdentity({ isHost: false });
      showPlaying();
      break;

    case 'playing-settings':
      applyIdentity({ isHost: !!params.get('host') });
      showPlaying();
      // Settings is only reachable from the pause overlay in real play —
      // mirror that so the gallery state isn't misleading.
      onGamePaused();
      updateHostVisibility();
      // openSettings() itself calls updateSettingsHostUI, which hides/shows
      // the Music (display-mute) row based on isHost.
      window.openSettings();
      break;

    case 'paused':
      applyIdentity({ isHost: !!params.get('host') });
      showPlaying();
      onGamePaused();
      updateHostVisibility();
      window.__TEST__.replay = function() { restartAnimation(pauseButtons); };
      break;

    case 'ko':
      applyIdentity({ isHost: false });
      showPlaying();
      gameScreen.classList.add('dead');
      showKoOverlay();
      break;

    case 'reconnecting':
      applyIdentity({ isHost: false });
      showPlaying();
      reconnectOverlay.classList.remove('hidden');
      reconnectHeading.textContent = t('reconnecting');
      reconnectStatus.textContent = t('attempt_n_of_m', { attempt: 2, max: 5 });
      break;

    case 'disconnected':
      applyIdentity({ isHost: false });
      showPlaying();
      reconnectOverlay.classList.remove('hidden');
      reconnectHeading.textContent = t('disconnected');
      reconnectStatus.textContent = '';
      reconnectRejoinBtn.classList.remove('hidden');
      break;

    case 'results-winner': {
      // 1 is the solo result (the lone player is always the host).
      var countW = Math.max(1, parseInt(params.get('players'), 10) || 3);
      applyIdentity({ isHost: true, playerCount: countW });
      var resultsW = buildFakeResults(1, countW);
      enterResultsScreen(resultsW);
      // The winner's own highscores. AirConsole (highscores=1): this round's
      // lines a new monthly best. Elsewhere (highscores=local): a new best on
      // this phone. Entering measured the room for them in fallback fonts, so
      // measure again in the real ones before they land.
      var hs = params.get('highscores') === '1'
        ? { all: { lines: 127, rank: 23, best: false }, month: { lines: resultsW[0].lines, rank: 4, best: true } }
        : params.get('highscores') === 'local' ? { all: { lines: resultsW[0].lines, best: true } } : null;
      if (hs) {
        document.fonts.ready.then(function() {
          fitHighscoreRoom(hs);
          onHighscore(hs);
        });
      }
      window.__TEST__.replay = function() { restartAnimation(gameoverButtons); };
      break;
    }

    case 'results-loser': {
      var countL = Math.max(2, parseInt(params.get('players'), 10) || 3);
      applyIdentity({ isHost: false, playerCount: countL });
      // Rotate non-winner ranks (2..countL) across the 8 cards for variety.
      var defaultRank = 2 + (colorIdx % Math.max(1, countL - 1));
      var rank = Math.min(countL, Math.max(2, parseInt(params.get('rank'), 10) || defaultRank));
      enterResultsScreen(buildFakeResults(rank, countL));
      break;
    }

    default:
      console.warn('[ControllerTestHarness] unknown scenario:', scenario);
  }
})();
