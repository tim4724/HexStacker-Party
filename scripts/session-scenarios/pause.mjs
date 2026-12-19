// Freezing and thawing: by hand, because nobody is left, and in the countdown.
export const scenarios = {
  // A pause on every digit and on GO. The digit gets its whole second back.
  'countdown-pause': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'start_game');
      for (const shown of [3, 2, 1, 0]) {
        await s.until((digit) => countdownShown === digit, 1200, shown);
        await s.run(shown === 0 ? 300 : 700);
        await (shown % 2 ? s.say(2, 'pause_game') : s.event('pause'));
        await s.run(1300);
        await (shown % 2 ? s.event('pause') : s.say(1, 'resume_game'));
      }
      await s.run(800);
      await s.say(1, 'return_to_lobby');
      await s.run(50);
    },
  },
  'pause-rules': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'pause_game');
      await s.say(1, 'resume_game');
      await s.play();
      await s.run(100);
      await s.say(1, 'resume_game');
      await s.say(2, 'pause_game'); // not the host
      await s.say(1, 'pause_game');
      await s.say(1, 'input', { action: 'hard_drop' });
      await s.say(1, 'soft_drop', { speed: 20 });
      await s.say(1, 'soft_drop_end');
      await s.run(1500);
      await s.say(1, 'resume_game');
      await s.run(300);
      await s.event('pause');
      await s.run(300);
      await s.event('pause');
      await s.run(300);
      await s.say(1, 'pause_game');
      await s.event('lobby');
      await s.run(300);
      await s.play();
      await s.run(300);
      await s.toResults(1, 2);
      await s.say(1, 'pause_game');
      await s.run(100);
    },
  },
  // Boards that only fall, so that every frame and every row counts: a soft drop
  // the pause interrupted ends when another phone takes the seat, and one sent
  // into the pause never starts.
  'soft-drop-across-pause': {
    async run(s) {
      await s.open();
      for (const [peer, name] of [[1, 'Ann'], [2, 'Ben'], [3, 'Cem']]) {
        await s.join(peer, name);
        await s.say(peer, 'set_level', { level: 15 });
      }
      await s.play();
      await s.run(50);
      await s.say(1, 'soft_drop', { speed: 20 });
      await s.say(3, 'pause_game');
      await s.silence(1);
      await s.join(4, '', { rejoinToken: 1 });
      await s.say(2, 'soft_drop', { speed: 20 });
      await s.say(3, 'resume_game');
      await s.until(() => roomState === 'results', 30000);
      await s.run(50);
    },
  },
  // The display's own pause button moves the overlay only, and whoever comes back
  // takes it down.
  'overlay-on-auto-pause': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.play();
      await s.run(500);
      await s.silence(1);
      await s.event('pause');
      await s.run(100);
      await s.event('pause');
      await s.run(100);
      await s.event('pause');
      await s.run(1100);
      await s.say(1, 'ping', { t: 1 });
      await s.run(200);
      await s.silence(1);
      await s.event('pause');
      await s.event('lobby');
      await s.run(1100);
    },
  },
  // A pause by hand outlives everybody. Nobody can lift it until somebody is back.
  'manual-pause-everyone-gone': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.say(1, 'pause_game');
      await s.silence(1, 2);
      await s.event('pause');
      await s.run(1100);
      await s.say(2, 'ping', { t: 2 });
      await s.ping(2);
      await s.run(1100);
      await s.say(2, 'resume_game');
      await s.run(500);
    },
  },
  // Everybody drops in the countdown: it runs out, and the round starts frozen.
  'countdown-everyone-gone': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'start_game');
      await s.run(700);
      await s.leave(1);
      await s.run(500);
      await s.leave(2);
      await s.run(3000);
      await s.relay({ type: 'peer_joined', index: 2 });
      await s.run(40);
      await s.say(2, 'hello', { name: 'Ben' });
      await s.ping(2);
      await s.run(500);
    },
  },
};
