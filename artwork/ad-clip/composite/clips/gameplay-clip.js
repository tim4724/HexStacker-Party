// Gameplay clip module: one stretch of a recorded match in the display iframe, and a
// log of the gesture behind every press of it.

import { readGestures } from '../gestures.js';

// Style tiers (public/shared/theme.js): NORMAL ≤5, PILLOW 6-10, NEON_FLAT ≥11.
// Each gameplay beat sits squarely in one tier so the visual style step is
// obvious between cuts. The matches with phones in the picture are played at the
// pace of a thumb: ../../tape.cc records them and picks the moment. The eight
// boards of chaos8p have no hands to match, so they play the faster bench match.
const CLIPS = {
  ...await (await fetch(new URL('../tapes.json', import.meta.url))).json(),
  chaos8p: { players: 8, level: 6, t: 55500 },
};
CLIPS.duel.host = 4;

let gestures;

// Stage the scene before recording starts, with the board standing still at `t`.
// Composite calls this before signalling __AD_CLIP_READY__ so the screencast's
// first frame already shows the game.
export async function stage({ display, clip, durationMs }) {
  const fixture = fixtureOf(clip);
  gestures = await readGestures(fixture, durationMs);
  display.__TEST__.fixture(fixture);
  display.document.getElementById('relay-status-bar').style.display = 'none';
  while (!display.__TEST__.state().ready) await new Promise(requestAnimationFrame);
}

export async function run({ display, clip, durationMs }) {
  display.__TEST__.fixture({ ...fixtureOf(clip), replay: true });

  const log = window.__AD_GESTURES__;
  const start = performance.now();
  for (let next = 0; performance.now() - start < durationMs;) {
    const { elapsed } = display.__TEST__.state();
    for (; next < gestures.length && gestures[next].at <= elapsed; next++) {
      const { player, action, count, at, end } = gestures[next];
      const ms = performance.now() - start;
      log.push({ player, action, count, ms, endMs: ms + end - at });
    }
    await new Promise(requestAnimationFrame);
  }
}

function fixtureOf(clip) {
  return { scenario: 'bench', ...CLIPS[clip] };
}
