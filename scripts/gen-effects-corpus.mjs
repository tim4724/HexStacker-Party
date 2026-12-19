// Records tests/fixtures/effects-corpus.jsonl: every effect of the web display
// from its first to its last frame, in short steps. The format, the page code and
// the command line are those of scripts/gen-scene-corpus.mjs.
import { HD, main, surface } from './gen-scene-corpus.mjs';

const alone = (level) => ({ players: 1, levels: [level] });
const pair = { players: 2, levels: [1, 8] };
const every = (ms, total) => Array(Math.ceil(total / ms)).fill(ms);

await main('effects-corpus.jsonl', [
  // Squash, deeper squash, echo. On a 4K surface as well: widths and arcs scale, the margin
  // of a tile's bitmap does not.
  ...[['normal', 1], ['pillow', 8], ['neon', 12]].flatMap(([tier, level]) => [['', HD], ['-4k', surface(3840, 2160, 2)]].map(([suffix, s]) =>
    ['lock-' + tier + suffix, s, alone(level), (t, steps) => t.frame().input(0, 'hard_drop').still(0, ...steps), every(5, 160)])),

  // Flash, fall, popup and confetti, on the clocks they run on: the engine's for the
  // tiles, the frame's for the rest.
  ...[1, 2, 3].flatMap((lines) => [7, 1234].map((seed) =>
    [`clear-${lines}-seed-${seed}`, HD, { ...alone(lines * 5 - 4), seed }, (t, [lines, steps]) =>
      t.nearClear(0, lines).frame().input(0, 'hard_drop').frame(0).steps(...steps), [lines, every(seed === 7 ? 16 : 45, 680)]])),

  // The launch of each of four hexes, their arc and their landing, both ways.
  ['flight', HD, pair, (t, steps) => {
    t.queue(0, [], [1, 4, 3580]).queue(1, [], [0, 1, 3580]).frame();
    for (const left of steps) t.msLeft(0, left).msLeft(1, left).frame();
  }, every(20, 600).map((ms, i) => 3580 - ms * (i + 1))],
  ['countdown', HD, pair, (t, steps) => {
    for (const left of steps) t.queue(0, [], [1, 1, left]).frame();
  }, every(100, 3100).map((ms, i) => Math.max(1, 3100 - ms * i))],
  ['rise', HD, pair, (t, steps) => {
    t.grid(0, (c, r) => r > 12 && c !== 4 && 3).queue(0, [4], [1, 2, 1500]).frame();
    t.input(0, 'hard_drop').still(0, ...steps);
  }, every(10, 220)],
  ['defence', HD, pair, (t, steps) => {
    t.nearClear(0, 1).queue(0, [1], [1, 3, 1500]).frame().input(0, 'hard_drop').still(0, ...steps);
  }, every(15, 310)],

  ['trays-side', HD, pair, (t, steps) => t.frame().input(0, 'hold').input(1, 'hard_drop').still(0, ...steps), every(10, 190)],
  ['trays-top', HD, { players: 4, levels: [1, 8, 12, 1] }, (t, steps) => t.frame().input(0, 'hold').input(1, 'hard_drop').still(0, ...steps), every(10, 190)],

  ['pulse', HD, alone(1), (t, steps) => t.nearClear(0, 1).still(...steps), every(25, 600)],
  ['burst', HD, pair, (t, steps) => t.frame().end(1).still(0, ...steps), every(20, 840)],
]);
