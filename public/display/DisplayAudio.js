'use strict';

// =====================================================================
// Display Audio — music initialization, the core's cues and countdown beeps
// Depends on: DisplayState.js (music, chromeDoc globals), Music.js
// =====================================================================

function initMusic() {
  if (!music) music = new Music(chromeDoc.muted);
  music.init();
}

// Without music yet (nobody has clicked here) there is nothing to play on.
function playCue(cue) {
  if (!music) return;
  switch (cue) {
    case 'beep': playCountdownBeep(false); break;
    case 'go': playCountdownBeep(true); break;
    case 'music_start': music.start(); break;
    case 'music_pause': music.pause(); break;
    case 'music_resume': music.resume(); break;
    case 'music_stop': music.stop(); break;
  }
}

function playCountdownBeep(isGo) {
  if (!music.ctx) return;
  var actx = music.ctx;
  if (actx.state === 'suspended') actx.resume().catch(function () {});

  var osc = actx.createOscillator();
  var gain = actx.createGain();
  osc.connect(gain);
  gain.connect(actx.destination);

  osc.onended = function() { gain.disconnect(); };

  if (isGo) {
    osc.type = 'square';
    osc.frequency.setValueAtTime(600, actx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1200, actx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.18, actx.currentTime);
    gain.gain.linearRampToValueAtTime(0, actx.currentTime + 0.3);
    osc.start(actx.currentTime);
    osc.stop(actx.currentTime + 0.3);
  } else {
    osc.type = 'square';
    osc.frequency.value = 440;
    gain.gain.setValueAtTime(0.15, actx.currentTime);
    gain.gain.linearRampToValueAtTime(0, actx.currentTime + 0.12);
    osc.start(actx.currentTime);
    osc.stop(actx.currentTime + 0.12);
  }
}
