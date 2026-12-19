// Controllers that fall silent, leave and come back, on the same phone or another.
export const scenarios = {
  // The host goes quiet and hands the role over until they speak again.
  'silent-host': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.silence(1);
      await s.say(1, 'input', { action: 'left' });
      await s.ping(1);
      await s.run(500);
      await s.silence(2);
      await s.say(2, 'ping', { t: 1 }); // no host moves, nobody is told
      await s.ping(2);
      await s.run(1100);
    },
  },
  // Everybody leaves: frozen without a word, until the first comes back.
  'everyone-leaves': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.quiet(1);
      await s.say(1, 'leave');
      await s.run(300);
      await s.leave(2);
      await s.run(6500); // without a late joiner it stays frozen
      await s.say(5, 'hello', { name: 'Eva' }); // nobody's seat
      await s.run(300);
      await s.say(1, 'hello', { name: 'Ann' });
      await s.ping(1);
      await s.run(500);
    },
  },
  // Everybody is gone and somebody waits: five seconds, then the lobby.
  'all-gone-grace': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.join(3, 'Cem');
      await s.run(1000);
      await s.quiet(1, 2);
      await s.until(() => roomState === 'lobby', 12000);
      await s.run(100);
    },
  },
  // The five seconds start over when a player shows up in between, and end when
  // the waiting one leaves.
  'grace-cancelled': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.play();
      await s.join(3, 'Cem');
      await s.leave(1);
      await s.run(4000);
      await s.say(1, 'ping', { t: 1 });
      await s.run(1500);
      await s.leave(1);
      await s.run(4500);
      await s.leave(3);
      await s.run(2500);
      await s.join(4, 'Dora');
      await s.until(() => roomState === 'lobby', 8000);
      await s.run(100);
    },
  },
  // The five seconds end between two sweeps, and an event gets there first.
  'grace-on-event': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.join(3, 'Cem');
      await s.leave(1);
      await s.phase(140); // the sweeps run at 37
      await s.leave(2);
      await s.run(5004);
      await s.leave(1);
      await s.run(1500);
    },
  },
  // Another phone takes a dropped seat over, engine board included.
  claim: {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann', { colorIndex: 4 });
      await s.join(2, 'Ben');
      await s.say(1, 'set_level', { level: 9 });
      await s.play();
      await s.bots([2], 2000);
      await s.say(1, 'input', { action: 'hard_drop' });
      await s.run(300);
      await s.join(6, 'Zed', { rejoinToken: 1 }); // the seat is taken
      await s.silence(1);
      await s.say(2, 'hello', { name: 'Ben', rejoinToken: 1 }); // plays already
      await s.run(100);
      await s.relay({ type: 'peer_joined', index: 4 });
      await s.say(4, 'hello', { name: '', rejoinToken: '1', colorIndex: 7 });
      await s.ping(4);
      await s.bots([4], 300);
      await s.run(1000);
      await s.say(1, 'ping', { t: 1 }); // the old phone holds nothing any more
      await s.leave(2);
      await s.say(5, 'hello', { name: 'Benno', rejoinId: 2 }); // the older field, without a peer_joined
      await s.ping(5);
      await s.bots([5]);
      await s.until(() => roomState === 'results', 60000);
      await s.run(100);
    },
  },
  // A claim is a player coming back: it lifts the freeze nobody else can, and not
  // the one made by hand.
  'claim-while-paused': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.play();
      await s.leave(1);
      await s.run(200);
      await s.join(2, 'Ann', { rejoinToken: 1 });
      await s.run(400);
      await s.say(2, 'pause_game');
      await s.silence(2);
      await s.join(3, '', { rejoinToken: 2 });
      await s.run(400);
      await s.say(3, 'resume_game');
      await s.run(400);
    },
  },
  // The ranking follows a player who claims their seat on the results.
  'claim-on-results': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.leave(1);
      await s.toResults(2);
      await s.run(200);
      await s.join(3, 'Ann', { rejoinToken: 1, colorIndex: 6 });
      await s.say(3, 'set_color', { colorIndex: 5 });
      await s.run(600);
      await s.say(3, 'play_again');
      await s.run(500);
    },
  },
  // The relay's word decides who keeps a seat for the next round, silence does not.
  'next-round-roster': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.join(3, 'Cem');
      await s.play();
      await s.leave(2);
      await s.toResults(1, 3);
      await s.silence(3);
      await s.say(1, 'play_again');
      await s.run(4500); // the third expires again, from the new round's start
      await s.say(1, 'return_to_lobby');
      await s.run(100);
    },
  },
  // Everybody leaves the results: back to the lobby.
  'results-everyone-leaves': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.join(3, 'Cem');
      await s.toResults(1, 2);
      await s.leave(1);
      await s.run(100);
      await s.leave(2);
      await s.run(200);
    },
  },
  // A seat held for somebody the relay reported gone keeps the results up, and
  // the next round finds nobody.
  'results-only-departed': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.leave(2);
      await s.toResults(1);
      await s.leave(1);
      await s.run(200);
      await s.event('start');
      await s.run(200);
    },
  },
};
