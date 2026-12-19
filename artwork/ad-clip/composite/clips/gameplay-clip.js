// Gameplay clip module: one stretch of the bench match (native/session/hex/bench_tape.inc)
// in the display iframe, and on each phone the gesture behind every press of it.

import { readGestures } from '../gestures.js';

// Style tiers (public/shared/theme.js): NORMAL ≤5, PILLOW 6-10, NEON_FLAT ≥11.
// Each gameplay beat sits squarely in one tier so the visual style step is
// obvious between cuts. The tape plays the same match at any `level`, the start
// level, and the shown one is that plus a tenth of the lines cleared by `t`.
// `t` picks the moment: built-up boards, a double and garbage on its way. The
// level is as high as the tier allows: the tape drops its pieces soon after they
// appear, so a slow piece is gone before it has left the upper edge.
//
// `speed` slows the tape down. Its players press as fast as no thumb does, which
// suits the eight boards of chaos8p and nobody whose phone is in the picture.
const CLIPS = {
  duel:     { players: 2, host: 4, level: 3, t: 36500, speed: .5 },
  normal4p: { players: 4, level: 3, t: 28750, speed: .5 },
  pillow4p: { players: 4, level: 9, t: 25000, speed: .6 },
  neon4p:   { players: 4, level: 12, t: 52000, speed: .7 },
  chaos8p:  { players: 8, level: 6, t: 55500, speed: 1 },
};

let gestures;

// Stage the scene before recording starts, with the board standing still at `t`.
// Composite calls this before signalling __AD_CLIP_READY__ so the screencast's
// first frame already shows the game.
export async function stage({ display, clip, durationMs }) {
  const fixture = fixtureOf(clip);
  gestures = await readGestures(fixture, durationMs * CLIPS[clip].speed);
  display.__TEST__.fixture(fixture);
  display.document.getElementById('relay-status-bar').style.display = 'none';
  while (!display.__TEST__.state().ready) await new Promise(requestAnimationFrame);
}

export async function run({ display, controllers, clip, durationMs, slowDisplay }) {
  const { speed } = CLIPS[clip];
  slowDisplay(speed);
  display.__TEST__.fixture({ ...fixtureOf(clip), replay: true });

  const log = window.__AD_GESTURES__;
  const start = performance.now();
  for (let next = 0; performance.now() - start < durationMs;) {
    const { elapsed, seats } = display.__TEST__.state();
    for (; next < gestures.length && gestures[next].at <= elapsed; next++) {
      const { player, action, count, at, end } = gestures[next];
      if (log) {
        const ms = performance.now() - start;
        log.push({ player, action, count, ms, endMs: ms + (end - at) / speed });
      } else {
        controllers[seats[player].id - 1].__TEST__.showFeedback(action, { count });
      }
    }
    await new Promise(requestAnimationFrame);
  }
}

function fixtureOf(clip) {
  const { players, host, level, t } = CLIPS[clip];
  return { scenario: 'bench', players, host, level, t };
}
