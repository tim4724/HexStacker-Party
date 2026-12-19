// The room before a round: names, colours, levels, who is in it, and how often
// the phones hear about it.
export const scenarios = {
  'names-and-colours': {
    async run(s) {
      await s.open();
      await s.join(1, '  Ann\u0007 ', { colorIndex: 5 });
      await s.relay({ type: 'peer_joined', index: 1 });
      await s.join(2, '');
      await s.join(3, 'P3');
      await s.join(4, 'HX-12', { autoName: true });
      await s.say(6, 'hello', { name: 'A very long name \u{1F680}\u{1F680}', colorIndex: 5 }); // ahead of its peer_joined
      await s.relay({ type: 'peer_joined', index: 6 });
      await s.join(7, 'fifteen letters\u{1F680}', { colorIndex: '7', autoName: undefined });
      await s.run(600);
      await s.say(4, 'hello', { name: '', autoName: false, colorIndex: 99 });
      await s.say(2, 'hello', { name: 'HX-12', autoName: true });
      await s.say(1, 'set_name', { name: 'Ann' });
      await s.say(1, 'set_name', { name: 'Zoë' });
      await s.say(1, 'set_name', { name: '' });
      await s.say(1, 'set_name', {});
      await s.say(9, 'set_name', { name: 'Nobody' });
      await s.run(600);
      for (const colorIndex of [5, 7, 6, '3', 8, -1, null, 'x']) {
        await s.say(1, 'set_color', { colorIndex });
        await s.run(510);
      }
      for (const level of [1, 15, 16, 0, '7', 2.5, null, 3]) {
        await s.say(3, 'set_level', { level });
        await s.run(510);
      }
    },
  },
  // Eight seats. A ninth phone is told so, and gets the seat the first leaver frees.
  'room-full': {
    async run(s) {
      await s.open();
      for (let peer = 1; peer <= 8; peer++) await s.join(peer, 'Player ' + peer);
      await s.relay({ type: 'peer_joined', index: 9 });
      await s.say(9, 'hello', { name: 'Nina', colorIndex: 3 });
      await s.say(9, 'ping', { t: 'x' });
      await s.say(9, 'set_level', { level: 9 });
      await s.leave(4);
      await s.say(9, 'hello', { name: 'Nina', colorIndex: 3 });
      await s.run(100);
    },
  },
  // Level and colour changes go out at most twice a second, the first at once and
  // the last for sure. Anything else goes out now and takes a waiting one along.
  throttle: {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'set_level', { level: 2 }); // inside the window of the join
      await s.run(700);
      for (let level = 3; level <= 12; level++) {
        await s.say(1, 'set_level', { level });
        await s.run(110);
      }
      await s.run(700);
      await s.say(2, 'set_color', { colorIndex: 4 });
      await s.say(2, 'set_color', { colorIndex: 5 });
      await s.run(200);
      await s.say(2, 'set_name', { name: 'Benno' });
      await s.run(600);
      await s.say(1, 'set_level', { level: 1 });
      await s.run(498); // one step short of the window
      await s.say(1, 'set_level', { level: 2 });
      await s.run(100);
      await s.play();
      await s.say(1, 'set_level', { level: 5 });
      await s.say(1, 'set_color', { colorIndex: 2 });
      await s.say(2, 'set_color', { colorIndex: 1 });
      await s.run(600);
      await s.say(2, 'set_color', { colorIndex: 1 });
      await s.say(1, 'return_to_lobby');
      await s.run(600);
    },
  },
  'lobby-leave': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.join(3, 'Cem');
      await s.leave(9);
      await s.leave(1); // the host
      await s.run(100);
      await s.quiet(2);
      await s.say(2, 'leave');
      await s.leave(2);
      await s.run(3500);
      await s.quiet(3);
      await s.run(4500); // nobody expires in the lobby
      await s.leave(3);
      await s.run(100);
      await s.join(4, 'Dora');
      await s.run(100);
    },
  },
  // Frames that are none, and messages that mean nothing here.
  malformed: {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      for (const text of ['', '{"type":', 'null', '7', '"created"', '[1,2]', '{}', '{"type":"nonsense"}', '{"type":"state"}']) {
        await s.relay(text);
      }
      for (const data of [null, 7, 'ping', [], {}, { type: '' }, { type: 'welcome' }, { type: '_heartbeat' }, { t: 5 }]) {
        await s.relay({ type: 'message', from: 1, data });
      }
      await s.relay({ type: 'message' });
      await s.say(0, 'start_game');
      await s.say(1, 'ping');
      await s.say(1, 'ping', { t: 1.5, extra: true });
      await s.say(1, 'hello');
      await s.say(8, 'leave');
      await s.relay({ type: 'joined', room: 'ABCD', index: 0 }); // without its peers everybody is gone
      await s.run(1200);
    },
  },
};
