// Rounds: from the lobby through the countdown to the results and back.
export const scenarios = {
  // Two players, a whole round to the results with a new highscore, and back.
  'join-to-results': {
    stored: { highscores: '[{"name":"Zoe","lines":1}]' },
    async run(s) {
      await s.open();
      await s.join(1, 'Ann', { colorIndex: 5 });
      await s.join(2, 'Ben');
      await s.run(200);
      await s.play();
      await s.bots([1], 500);
      await s.bots([2], 300);
      await s.until(() => roomState === 'results', 60000);
      await s.run(700);
      await s.say(1, 'return_to_lobby');
      await s.run(300);
    },
  },
  // One player twice, from the display's own buttons, over a board that does not
  // parse. Somebody waiting makes the second result one of two.
  'solo-play-again': {
    stored: { highscores: '[{"name":"Zoe"' },
    async run(s) {
      await s.open();
      await s.event('start'); // nobody there
      await s.join(1, 'Ann');
      await s.say(1, 'set_level', { level: 15 });
      await s.run(600);
      await s.event('start');
      await s.run(3600);
      await s.bots([1], 400);
      await s.until(() => roomState === 'results', 60000);
      await s.run(500);
      await s.event('start');
      await s.run(3600);
      await s.join(2, 'Ben');
      await s.bots([1], 250);
      await s.until(() => roomState === 'results', 60000);
      await s.run(100);
      await s.event('lobby');
      await s.run(300);
    },
  },
  // A controller that arrives during the round sits it out, is listed beside the
  // results and plays the next one.
  'late-joiner': {
    stored: { highscores: '[{"name":"ann","lines":40},{"name":"Old","lines":2},{"name":"Bad","lines":-1}]' },
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'start_game');
      await s.join(4, 'Dora'); // during the countdown
      await s.run(3600);
      await s.join(3, 'Cem', { colorIndex: 1 });
      await s.leave(4);
      await s.say(3, 'return_to_lobby');
      await s.say(3, 'set_level', { level: 4 });
      await s.say(3, 'input', { action: 'hard_drop' });
      await s.bots([1], 300);
      await s.bots([2]);
      await s.until(() => roomState === 'results', 60000);
      await s.run(200);
      await s.say(3, 'set_color', { colorIndex: 7 });
      await s.say(2, 'set_name', { name: 'Benno' });
      await s.say(1, 'set_color', { colorIndex: 6 });
      await s.run(700);
      await s.join(5, 'Eva');
      await s.say(3, 'play_again');
      await s.say(1, 'play_again');
      await s.run(1200);
      await s.event('lobby');
      await s.run(300);
      await s.play();
      await s.say(1, 'return_to_lobby');
      await s.run(100);
    },
  },
  // Two boards fed the same drops top out in one engine step: one snapshot. Who is
  // out stays out, back on the same phone or on another.
  'double-ko': {
    async run(s) {
      await s.open();
      for (const peer of [1, 2, 3, 4]) await s.join(peer, 'P' + peer + 'x');
      await s.play();
      await s.bots([1, 2]);
      await s.until(() => roomCore.snapshot().players[1].alive === false, 20000);
      await s.run(100);
      await s.say(1, 'input', { action: 'hard_drop' });
      await s.leave(1, 2);
      await s.say(1, 'hello', { name: 'P1x' });
      await s.join(7, '', { rejoinToken: 2 });
      await s.toResults(3, 4);
      await s.run(50);
    },
  },
  // Only the host starts, replays, goes back and mutes; anybody may pause.
  'host-only': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(2, 'start_game');
      await s.say(1, 'play_again');
      await s.say(1, 'return_to_lobby');
      await s.say(2, 'set_display_mute', { muted: true });
      await s.run(100);
      await s.say(1, 'start_game');
      await s.run(500);
      await s.say(1, 'start_game');
      await s.say(2, 'return_to_lobby');
      await s.run(3100);
      await s.say(1, 'play_again');
      await s.say(2, 'return_to_lobby');
      await s.toResults(1, 2);
      await s.run(100);
      await s.say(1, 'start_game');
      await s.say(2, 'play_again');
      await s.say(2, 'return_to_lobby');
      await s.say(1, 'play_again');
      await s.run(200);
      await s.say(1, 'return_to_lobby'); // out of the countdown
      await s.run(1200);
    },
  },
  // What an input message has to look like. The moves show in when the board tops out.
  'input-rules': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'input', { action: 'hard_drop' });
      await s.say(1, 'start_game');
      await s.run(400);
      await s.say(1, 'input', { action: 'hard_drop' });
      await s.say(1, 'soft_drop', { speed: 20 });
      await s.run(3200);
      const moves = [
        { action: 'rotate_cw', n: 9 }, { action: 'rotate_cw', n: 99 }, { action: 'rotate_cw', n: 9 }, { action: 'rotate_cw', n: 99 },
        { action: 'left', n: 99 }, { action: 'right', n: 2 }, { action: 'left', n: 3 }, { action: 'right', n: 99 },
        { action: 'left', n: '2' }, { action: 'right', n: 2.9 }, { action: 'left', n: -5 }, { action: 'right', n: 0 },
        { action: 'left', n: null }, { action: 'rotate_cw', n: 2 }, { action: 'hold' },
        { action: 'up' }, { action: 'toString' }, {},
      ];
      for (let i = 0; !(await s.page.evaluate(() => roomCore.snapshot().players[1].alive === false)); i++) {
        await s.say(1, 'input', moves[i % moves.length]);
        await s.say(1, 'input', { action: 'hard_drop', n: i % 3 });
        await s.run(150);
      }
      await s.run(100);
    },
  },
  // Soft drops: the speeds that count, the ones that keep the current speed, the
  // end, and an end that never comes.
  'soft-drop': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      const speeds = [3, 99, 7.9, 0, -4, 2, '9', null, undefined, 20];
      for (let i = 0; !(await s.page.evaluate(() => roomState === 'results')); i++) {
        await s.say(1, 'soft_drop', { speed: speeds[i % speeds.length] });
        await s.run(i % 4 === 3 ? 420 : 90);
        if (i % 3 === 0) {
          await s.say(1, 'soft_drop_end');
          await s.run(200);
        }
      }
      await s.run(50);
    },
  },
  // Who leaves in the middle of a soft drop lets go of it. Nobody plays on; with the
  // drop still held the round would end sooner.
  'soft-drop-leave': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'set_level', { level: 15 });
      await s.say(2, 'set_level', { level: 15 });
      await s.play();
      await s.say(1, 'soft_drop', { speed: 20 });
      await s.run(20);
      await s.leave(1);
      await s.until(() => roomState === 'results', 60000);
    },
  },
  // Muting is the host's and the display's, is stored, and silences the beeps but
  // not the music cues.
  mute: {
    stored: { muted: true, highscores: '[{"name":"Zoe","lines":7}]' },
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'start_game');
      await s.run(1500);
      await s.say(1, 'set_display_mute', { muted: false });
      await s.say(1, 'set_display_mute', { muted: false });
      await s.run(1000);
      await s.event('mute', 1);
      await s.run(1500);
      await s.say(2, 'set_display_mute', { muted: false });
      await s.event('pause');
      await s.run(100);
      await s.event('mute', 0);
      await s.event('pause');
      await s.run(100);
      await s.say(1, 'set_display_mute', { muted: 'yes' });
      await s.say(1, 'set_display_mute', { muted: true });
      await s.say(1, 'set_display_mute', {});
      await s.run(100);
      await s.say(1, 'return_to_lobby');
      await s.event('mute', 1);
      await s.run(100);
    },
  },
};
