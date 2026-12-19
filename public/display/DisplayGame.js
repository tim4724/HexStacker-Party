'use strict';

// =====================================================================
// Display Game — game lifecycle, event handlers, audio
// Depends on: DisplayState.js (globals), DisplayConnection.js (publishRoomState, showDisconnectQR)
// Called by: display.js (message handlers and UI buttons)
// =====================================================================

// Wake Lock: held for as long as the room is open, lobby included (acquired in
// DisplayConnection.js, released in resetToWelcome), not just during a match.
function acquireWakeLock() {
  if (!navigator.wakeLock) return;
  navigator.wakeLock.request('screen').then(function(lock) {
    wakeLock = lock;
    lock.addEventListener('release', function() { wakeLock = null; });
  }).catch(function() {});
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(function() {});
    wakeLock = null;
  }
}

function startGame() {
  if (roomState !== ROOM_STATE.LOBBY) return;
  if (players.size < 1) return;
  startNewGame();
}

function playAgain() {
  if (roomState !== ROOM_STATE.RESULTS) return;
  if (players.size < 1) return;
  startNewGame();
}

// =====================================================================
// Pause
//
// Six operations, one per (reason, direction). The DECISIONS — which reason wins
// and which trigger may lift which freeze — belong to roomCore.pause/resume, so
// tvOS and Android TV run this same state machine rather than three lookalikes.
// What lives here is only the effects: engine, music, and the chrome refresh
// that shows the new pause (renderPause in DisplayUI.js).
// =====================================================================

// Stop the world. Shared by all three pause reasons; only the overlay differs,
// and that is the caller's business.
function freezeGame() {
  if (roomState === ROOM_STATE.COUNTDOWN) clearCountdownTimers();
  if (displayGame) displayGame.pause();
  if (music) music.pause();
  refreshChrome();
}

// Start it again. During COUNTDOWN the digits own the clock, so the current
// number gets its full second back (a shown GO re-arms its 500ms hold) instead
// of the engine resuming.
function thawGame() {
  pauseOverlayUp = false;
  refreshChrome();
  if (displayGame) displayGame.resume();
  if (music) music.resume();
  if (roomState !== ROOM_STATE.COUNTDOWN || !countdown.callback) return;
  if (countdown.remaining === 0) {
    countdown.goTimeout = setTimeout(function() {
      countdown.goTimeout = null;
      countdown.callback();
    }, GameConstants.COUNTDOWN_GO_HOLD_MS);
  } else {
    startCountdown(countdown.callback, countdown.remaining);
  }
}

// The host pressed Pause (their controller, the display's own button, or a TV
// remote). Refused outside a running game, and while already frozen for any
// other reason: the room core keeps both decisions, so there is no state check
// here to drift from tvOS and Android's.
function pauseGame() {
  var res = roomCore.pause(PAUSE.MANUAL);
  if (!res.changed) return;
  freezeGame();
  showPauseOverlay();
  publishAs(res.publish);
}

// The host pressed Continue. Refused unless the freeze is theirs to lift, and
// while every participant is gone (there would be nobody to play). In that
// second case the overlay deliberately stays up: it carries New Game, which is
// what an operator staring at an emptied room actually wants.
function resumeGame() {
  var res = roomCore.resume(PAUSE.MANUAL);
  if (!res.changed) return;
  thawGame();
  publishAs(res.publish);
}

// Every participant dropped mid-game. Silent: controllers never see this reason,
// so the room core hints 'none' and nothing goes out — there is nobody left to
// tell. Refused if the host had already paused by hand, which is what keeps
// their pause (and its Continue) intact for whoever comes back.
function autoPause() {
  var res = roomCore.pause(PAUSE.AUTO);
  if (!res.changed) return;
  freezeGame();
  publishAs(res.publish);
}

// A participant came back.
function autoResume() {
  var res = roomCore.resume(PAUSE.AUTO);
  if (!res.changed) return;
  thawGame();
  publishAs(res.publish);
}

// Our own relay link dropped: freeze so the sim can't run blind behind the
// reconnect overlay. Publishing is best-effort by definition — the relay is
// exactly what we cannot reach.
function connectionPause() {
  var res = roomCore.pause(PAUSE.CONNECTION);
  if (!res.changed) return;
  freezeGame();
  publishAs(res.publish);
}

// The relay answered created/joined: we are back IN the room, not merely holding
// an open socket. Lifts only a link-drop freeze, so a blip during a manual pause
// leaves that pause standing, and puts back the overlay that made way for the
// reconnect overlay.
function connectionResume() {
  var res = roomCore.resume(PAUSE.CONNECTION);
  if (pauseReason === PAUSE.MANUAL) showPauseOverlay();
  if (!res.changed) return;
  thawGame();
  publishAs(res.publish);
}

// Room-lifecycle clear (new match, return to lobby): the pause ends outright,
// whatever it was, and the state transition alongside it publishes, which
// also refreshes the chrome.
function clearPause() {
  roomCore.resume(null);
  pauseOverlayUp = false;
}

function startNewGame() {
  stopDisplayGame();
  clearPause();
  lastResults = null;
  resultsShown = null;
  roomCore.clearAlive();
  // Drop the players the RELAY reported gone during the previous game, whose
  // rows were held so a reconnect could reclaim the pinned colour slot. A player
  // the relay still holds keeps their seat even while the liveness sweep has them
  // flagged quiet: their rejoin QR is up and clears itself when they speak again.
  roomCore.pruneDeparted();
  // Clear stale disconnected-QR flags from the previous game so they don't
  // suppress host eligibility here. (onGameEnd no longer clears them — we
  // keep the disconnected state through RESULTS so the host role hands off
  // correctly; see getHostPeerIndex().)
  disconnectedQRs.clear();
  roomCore.clearDisconnected(Date.now());
  // The prune emptied the roster — don't launch an empty game.
  // Both callers (startGame, playAgain) check players.size before this prune,
  // so neither catches the everybody-gone case. From RESULTS, returnToLobby()
  // resets the UI; from a LOBBY start it would no-op (already in LOBBY), so
  // refresh the lobby controls directly.
  if (players.size < 1) {
    if (roomState === ROOM_STATE.LOBBY) {
      refreshChrome();
    } else {
      returnToLobby();
    }
    return;
  }
  // Fold in the late joiners who sat out the previous round.
  roomCore.admitWaiting();
  setRoomState(ROOM_STATE.COUNTDOWN);

  startCountdown(function() {
    // The transition publishes; that is what moves controllers off the
    // countdown-dimmed pad and arms their touch input.
    setRoomState(ROOM_STATE.PLAYING);
    runGameLocally();

    // Anyone who dropped during the countdown already has their rejoin QR up
    // (the liveness sweep runs then too); the auto-pause waits for PLAYING.
    checkAllPlayersDisconnected();
  });
}

// The countdown digits are display-only: controllers learn they are counting
// down from snapshot.roomState (which dims their pad) and learn the game is
// live from the COUNTDOWN -> PLAYING transition. Nothing per-second crosses
// the wire.
function startCountdown(onComplete, startFrom) {
  var count = startFrom || GameConstants.COUNTDOWN_SECONDS;
  countdown.callback = onComplete;
  countdown.remaining = count;

  // On resume the current number is already on screen. Only play its
  // beep if the round started while AirConsole had us paused.
  if (!startFrom) {
    onCountdownDisplay(count);
  } else if (countdown.beepPending && !paused) {
    countdown.beepPending = false;
    playCountdownBeep(false);
  }

  // AirConsole can already be showing an ad at the start of this round.
  // Keep the first digit and callback ready for thawGame to start the clock.
  if (paused) return;
  countdown.timer = setInterval(function() {
    count--;
    countdown.remaining = count;
    if (count > 0) {
      onCountdownDisplay(count);
    } else {
      clearInterval(countdown.timer);
      countdown.timer = null;
      countdown.remaining = 0;
      onCountdownDisplay('GO');
      countdown.goTimeout = setTimeout(function() {
        countdown.goTimeout = null;
        onComplete();
      }, GameConstants.COUNTDOWN_GO_HOLD_MS);
    }
  }, GameConstants.COUNTDOWN_STEP_MS);
}

function clearCountdownTimers() {
  if (countdown.timer) { clearInterval(countdown.timer); countdown.timer = null; }
  if (countdown.goTimeout) { clearTimeout(countdown.goTimeout); countdown.goTimeout = null; }
}

// Every participant is gone: return to the lobby if the late-joiner grace has
// elapsed, otherwise auto-pause. Called from the event path and the 1Hz sweep.
function checkAllPlayersDisconnected() {
  // Don't auto-pause during COUNTDOWN: let it finish (startNewGame re-checks at PLAYING).
  if (roomState !== ROOM_STATE.PLAYING) return;
  if (!roomCore.allParticipantsDisconnected()) return;

  // Arm the late-joiner grace deadline immediately on the event path — a
  // manually-paused host who then disconnects strands late joiners the same way
  // an unpaused one does. graceTick both arms and (once the 5s window elapses)
  // fires; the 1Hz liveness loop normally observes the fire, but if an event
  // lands on/after the deadline between polls, honor the fire here instead of
  // discarding it — otherwise return-to-lobby slips a full window. Any active
  // player reconnecting drops allParticipantsDisconnected so graceTick clears
  // the deadline (implicit cancel).
  if (roomCore.graceTick(Date.now())) {
    returnToLobby();
    return;
  }

  // No-op if anything already has us frozen, a host's manual pause included:
  // that pause is theirs to lift, and its Continue works again the moment any
  // participant returns.
  autoPause();
}

// Participant reconnects and AirConsole resumes share this gate. AirConsole
// holds the resume back while either an ad or a platform pause is up.
function checkAutoResume() {
  autoResume();
}

function returnToLobby() {
  if (roomState === ROOM_STATE.LOBBY) return;
  countdown.callback = null;
  countdown.remaining = 0;
  // The LOBBY transition below publishes, so the lifted pause rides that.
  clearPause();

  if (music) music.stop();
  stopDisplayGame(); // also calls clearCountdownTimers()

  // Remove the players the relay reported gone, then fold in the late joiners
  // who were waiting out the round.
  roomCore.pruneDeparted();
  roomCore.admitWaiting();

  lastResults = null;
  roomCore.clearAlive();
  // Publishes: controllers see roomState back at LOBBY and route themselves
  // there, which is what the RETURN_TO_LOBBY broadcast used to do.
  setRoomState(ROOM_STATE.LOBBY);

  returnToLobbyUI();
}

function returnToLobbyUI() {
  var wasInGame = currentScreen === SCREEN.GAME || currentScreen === SCREEN.RESULTS;
  gameState = null;
  prevFrameTime = 0;
  disconnectedQRs.clear();
  roomCore.clearDisconnected(Date.now());
  resultsShown = null;
  // Cleared with the screen, not before: an abandoned countdown fades out
  // with the game screen.
  countdownShown = null;
  showScreen(SCREEN.LOBBY);
  if (wasInGame && !popstateNavigating) {
    suppressPopstate = true;
    history.back();
  }
  popstateNavigating = false;
}

// =====================================================================
// Local Game Engine
// =====================================================================

function stopDisplayGame() {
  if (displayGame) {
    displayGame = null;
  }
  // Drop anything the dead game buffered but never drained, so a stale event can
  // never surface against the NEXT match's snapshot.
  engineEvents.length = 0;
  clearCountdownTimers();
}

function runGameLocally() {
  runGameLocallyWithSeed((displayRng() * 0xFFFFFFFF) >>> 0);
}

function runGameLocallyWithSeed(seed) {
  stopDisplayGame();
  countdownShown = null;
  refreshChrome();

  var Game = window.GameEngine.Game;
  // Sort by join time so the engine's order matches the lobby's board positions
  // (first joiner leftmost; see calculateLayout, same rule), snapshot the array
  // so mid-game layout can't drift, and pin it as the host-eligibility set.
  roomCore.freezeParticipantOrder();
  var gamePlayers = new Map();
  for (var i = 0; i < playerOrder.length; i++) {
    var pInfo = players.get(playerOrder[i]);
    gamePlayers.set(playerOrder[i], { startLevel: (pInfo && pInfo.startLevel) || 1 });
  }

  // Both engine callbacks BUFFER rather than act. What each event means for the
  // room and the controllers is decided by PartyCore.toCommands (see stepEngine),
  // the same mapping tvOS and Android dispatch out of PartyCore.frame() — one
  // implementation for all three displays instead of this shell's own copy.
  displayGame = new Game(gamePlayers, {
    onEvent: function(event) { engineEvents.push(event); },
    onGameEnd: function(results) {
      // Folded into the same ordered buffer, exactly as PartyCore folds the
      // separate onGameEnd callback into its drained events.
      engineEvents.push({
        type: 'game_end',
        elapsed: results && results.elapsed,
        results: results && results.results
      });
    }
  }, seed);

  displayGame.init();
}

// Engine events emitted since the last drain. The engine fires them
// synchronously from update() (and the test harness injects some between
// frames), so they accumulate here and surface at the next step — the same
// between-frame buffering PartyCore.drainEvents gives the native ports.
var engineEvents = [];

// One engine step plus this frame's effects. Called from the rAF loop inside
// publishBatch, so everything a single tick moves publishes once.
//
// The split is the native one: raw `events` drive the board ANIMATIONS, and the
// normalized commands drive everything with a consequence outside this screen
// (controller sends, the KO record, the match-end transition). The snapshot is
// sampled once after update() returns and handed back to the renderer.
function stepEngine(deltaMs) {
  displayGame.update(deltaMs);
  var snapshot = displayGame.getSnapshot();
  if (!engineEvents.length) return snapshot;
  var events = engineEvents.splice(0, engineEvents.length);
  var commands = window.GameEngine.PartyCore.toCommands(events, snapshot);
  for (var i = 0; i < events.length; i++) renderEngineEvent(events[i]);
  dispatchCommands(commands);
  return snapshot;
}

function renderEngineEvent(event) {
  if (event.type === 'piece_lock') onPieceLock(event);
  else if (event.type === 'line_clear') onLineClear(event);
  else if (event.type === 'garbage_cancelled') onGarbageCancelled(event);
}

// Map PartyCore's normalized host-effect commands to controller sends and the
// match-end transition. Mirrors DisplayCoordinator.dispatchCommands on both TVs,
// which is the point: the vocabulary is shared, so only the effects are local.
function dispatchCommands(commands) {
  for (var i = 0; i < commands.length; i++) {
    var c = commands[i];
    if (c.type === 'playerState') {
      // Liveness is the SNAPSHOT's job, and only the snapshot's. setAlive returns
      // the 'now' hint and stepEngine runs inside publishBatch, so the room state
      // carrying alive:false ships from the same frame's fold. That is what a
      // reconnecting eliminated phone reads and what raises the KO overlay
      // (ControllerGame.enterGameScreen, the same two lines the message used to run).
      if (c.alive === false) publishAs(roomCore.setAlive(c.playerId, false).publish);
      // Pure telemetry: `lines` is the one figure the snapshot does not carry, so a
      // `player_ko` form sends nothing (PlayerStateCommand in PartyCore.d.ts has why).
      if (c.lines != null) {
        party.sendTo(c.playerId, { type: MSG.PLAYER_STATE, lines: c.lines });
      }
    } else if (c.type === 'gameEnd') {
      endMatch(c);
    }
    // pieceLock / lineClear / playerKO / playerEliminated / garbageCancelled /
    // garbageSent are rendered from `events` or fully covered by the snapshot.
  }
}

function endMatch(c) {
  // Label the ranking with roster names/colours and append the players who sat
  // this round out, flagged newPlayer so every screen renders them rather than
  // omitting them.
  if (c.results) roomCore.enrichResults(c.results);
  // Stash the ranking BEFORE the transition: setRoomState publishes, and the
  // RESULTS snapshot is what carries the results to controllers.
  lastResults = c.results;
  setRoomState(ROOM_STATE.RESULTS);
  onGameEnd({ elapsed: c.elapsed, results: c.results });
}

// =====================================================================
// Display-side Event Handlers (rendering)
// =====================================================================

function onCountdownDisplay(value) {
  gameState = null;
  var enteringCountdown = currentScreen !== SCREEN.GAME;
  countdownShown = value === 'GO' ? 0 : value;
  if (enteringCountdown) {
    history.pushState({ screen: 'game' }, '');
    // Only the overlay changes on later ticks. Keep the board tiles and
    // layout computed on entry (resize and rejoin handle their own changes).
    showScreen(SCREEN.GAME);
  } else {
    refreshChrome();
  }
  // Only force-hide on the first tick into countdown, and only if the user
  // isn't actively interacting — otherwise we'd fight showCursor() every
  // second and the mute/pause buttons become unclickable.
  if (enteringCountdown && cursorTimer === null) {
    document.body.classList.add('cursor-hidden');
    gameToolbar.classList.add('toolbar-autohide');
  }
  countdown.beepPending = paused;
  if (!paused) playCountdownBeep(value === 'GO');
  if (value === 'GO') {
    if (music && !music.playing) music.start();
  }
}

function onLineClear(msg) {
  if (!animations || !boardRenderers.length) return;
  var idx = playerOrder.indexOf(msg.playerId);
  if (idx < 0 || !boardRenderers[idx]) return;
  var br = boardRenderers[idx];
  animations.addHexCellClear(br, msg.clearCells || [], msg.lines);
}

function onGarbageCancelled(msg) {
  const ui = uiRenderers[playerOrder.indexOf(msg.playerId)];
  if (ui && animations) animations.addDefence(ui.garbageStack, msg.lines);
}

function onPieceLock(msg) {
  if (!animations || !boardRenderers.length) return;
  var idx = playerOrder.indexOf(msg.playerId);
  if (idx < 0 || !boardRenderers[idx]) return;
  var br = boardRenderers[idx];
  var pieceColor = TILE_COLORS[msg.typeId] || '#ffffff';
  animations.addHexLockFlash(br, msg.blocks, pieceColor);
}

function onGameEnd(msg) {
  const winner = msg.results?.find(row => row.rank === 1);
  if (winner && msg.results.length > 1 && currentScreen === SCREEN.GAME) {
    const index = playerOrder.indexOf(winner.playerId);
    celebrateWinner(boardRenderers[index], gameState?.players?.[index]?.grid);
  }
  if (music) music.stop();
  stopDisplayGame();
  prevFrameTime = 0;
  // Intentionally do NOT clear disconnectedQRs here: the set is what keeps
  // gone players out of getHostPeerIndex() while we sit on RESULTS. A
  // prematurely-cleared set would re-promote the left-mid-game host and
  // freeze Play Again / New Game behind a "Waiting for {gone name}" banner.
  // Cleared instead in startNewGame() and returnToLobbyUI().
  if (highscoresOn()) recordHighscores(msg.results);
  renderResults(msg.results);
  showScreen(SCREEN.RESULTS);
}

// The ranking the results show, from here until the round is left. The roster
// labels each row as of now; a ranking that skipped roomCore.enrichResults
// (the harness) is named by it too.
function renderResults(results) {
  resultsShown = (results || []).map(function(r) {
    var pInfo = players.get(r.playerId);
    return Object.assign({}, r, {
      playerName: r.playerName || (pInfo && pInfo.playerName),
      colorIndex: pInfo ? pInfo.playerIndex : null
    });
  });
  refreshChrome();
}

// --- Local highscores ---
// This display's own top 10, kept in localStorage (AirConsole's boards are
// global: display-airconsole.js). The ranking is RoomCore.addHighscores, as on
// the TVs. Off for the harness's scenarios and ad clips, which must neither
// show nor write a real board.
var HIGHSCORES_KEY = 'stacker_highscores';

function highscoresOn() {
  return !window.airconsole && !urlParams.get('scenario') && !(debugCount > 0) && urlParams.get('adclip') !== '1';
}

// The board lives here for the session; storage is its copy for the next
// visit, so a storage that fails (sandboxed iframe) costs only that.
var highscoreBoard = null;

function showStoredHighscores() {
  try { highscoreBoard = JSON.parse(localStorage.getItem(HIGHSCORES_KEY)); } catch (e) { /* iframe sandbox, corrupt */ }
  highscoreEntries = roomCore.addHighscores(highscoreBoard, []).entries;
  refreshChrome();
}

// The round's scores join the board. onGameEnd renders it with the results
// (beside them, and as the lobby's record line).
function recordHighscores(results) {
  var out = roomCore.addHighscores(highscoreBoard, results);
  highscoreBoard = out.board;
  try { localStorage.setItem(HIGHSCORES_KEY, JSON.stringify(out.board)); } catch (e) { /* iframe sandbox */ }
  highscoreEntries = out.entries;
}

// Pure view toggles. They move the overlay and nothing else, so the display's own
// toolbar can raise it during an auto-pause — that overlay is how an operator with
// only a mouse reaches New Game while every controller is gone. The TVs reach the
// same action from a dedicated remote button, so they never need this.
function showPauseOverlay() {
  pauseOverlayUp = true;
  refreshChrome();
}

// Take the pause overlay down without touching the pause itself: the display's
// own Continue while auto-paused. There the overlay is pure chrome the operator
// raised, so dismissing it must not try to resume a freeze only a returning
// participant can lift.
function hidePauseOverlay() {
  pauseOverlayUp = false;
  refreshChrome();
}

// Music & Audio — see DisplayAudio.js
