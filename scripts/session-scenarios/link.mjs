// The relay link: making a room, losing it, finding it again, giving up.
async function pair(s) {
  await s.open();
  await s.join(1, 'Ann');
  await s.join(2, 'Ben');
}

export const scenarios = {
  // A blip in the round: frozen, reconnected, reconciled, on it goes.
  'link-drop-rejoin': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.run(400);
      await s.quiet();
      await s.event('socket_closed', 1006);
      await s.run(1500);
      await s.rejoin([1, 2, 5]); // 5 came while the display was out: unknown until it says hello
      await s.relay({ type: 'state', data: { roomState: 'playing' } });
      await s.ping(1, 2);
      await s.run(1500);
    },
  },
  // Nobody is flagged while the display is out of the room, however long the
  // relay takes to let it back in.
  'slow-rejoin': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.join(3, 'Cem');
      await s.quiet();
      await s.event('socket_closed', 1006);
      await s.until(() => party.ws.readyState === 0, 1100);
      await s.event('socket_open');
      await s.run(3600);
      await s.relay({ type: 'joined', room: 'ABCD', index: 0, peers: [1, 2, 3] });
      await s.run(2700); // the survivors were stamped just now
      await s.ping(1, 3);
      await s.run(1000);
    },
  },
  // Several are missing after the blip: one snapshot tells it all.
  'rejoin-missing-peers': {
    async run(s) {
      await pair(s);
      await s.join(3, 'Cem');
      await s.play();
      await s.join(4, 'Dora');
      await s.run(200);
      await s.quiet(1, 3, 4);
      await s.event('socket_closed', 0);
      await s.run(1100);
      await s.rejoin([2]);
      await s.run(500);
      await s.say(2, 'return_to_lobby');
      await s.run(300);
      await s.join(5, 'Eva');
      await s.quiet();
      await s.event('socket_closed', 1006); // in the lobby now
      await s.run(1100);
      await s.rejoin([5]);
      await s.ping(5);
      await s.run(300);
    },
  },
  // The same on the results: the last player missing ends them.
  'rejoin-on-results': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.toResults(1, 2);
      await s.quiet();
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.rejoin([1]);
      await s.run(700);
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.rejoin([]);
      await s.run(300);
    },
  },
  // The overlay raised over an auto-pause makes way for the blip and is back after it.
  'overlay-survives-blip': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.silence(1, 2);
      await s.event('pause');
      await s.run(300);
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.rejoin([1, 2]);
      await s.run(700);
      await s.say(1, 'ping', { t: 1 });
      await s.ping(1);
      await s.run(300);
    },
  },
  // A pause by hand outlives the blip, overlay included.
  'manual-pause-survives-blip': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.say(1, 'pause_game');
      await s.quiet();
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.rejoin([1, 2]);
      await s.ping(1, 2);
      await s.run(300);
      await s.say(2, 'resume_game');
      await s.run(300);
    },
  },
  // Every player left during the drop: the round freezes again at once, and a
  // late joiner's five seconds run.
  'everyone-gone-during-drop': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.quiet();
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.rejoin([]);
      await s.run(900);
      await s.relay({ type: 'peer_joined', index: 1 });
      await s.say(1, 'hello', { name: 'Ann' });
      await s.join(3, 'Cem');
      await s.run(400);
      await s.quiet();
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.rejoin([3]);
      await s.ping(3);
      await s.until(() => roomState === 'lobby', 7000);
      await s.run(100);
    },
  },
  // The countdown stops with the link and counts its digit again.
  'countdown-drop': {
    async run(s) {
      await pair(s);
      await s.say(1, 'start_game');
      await s.run(1600);
      await s.event('socket_closed', 1006);
      await s.quiet();
      await s.run(1100);
      await s.rejoin([1, 2]);
      await s.ping(1, 2);
      await s.run(2300);
      await s.event('socket_closed', 1006); // on GO
      await s.quiet();
      await s.run(1100);
      await s.rejoin([1, 2]);
      await s.run(800);
    },
  },
  // Five attempts, each a little later, then a button. It starts over, and after
  // a success the count does too.
  backoff: {
    async run(s) {
      await pair(s);
      await s.play();
      await s.quiet();
      await s.event('socket_closed', 1006);
      for (const wait of [1000, 1500, 2250, 3375, 5000]) {
        await s.run(wait + 20);
        await s.event('socket_closed', 1006);
      }
      await s.run(6000);
      await s.event('reconnect');
      await s.run(300);
      await s.event('socket_closed', 1006);
      await s.run(1020);
      await s.rejoin([1, 2]);
      await s.ping(1, 2);
      await s.run(300);
      await s.event('socket_closed', 1006);
      await s.quiet();
      await s.run(1020);
      await s.rejoin([1, 2]);
      await s.run(100);
    },
  },
  // The last attempt opens, and the relay is slow to answer: no dead check cuts
  // it off, since there is no next one.
  'last-attempt-slow': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.quiet();
      await s.event('socket_closed', 1006);
      for (const wait of [1000, 1500, 2250, 3375]) {
        await s.run(wait + 20);
        await s.event('socket_closed', 1006);
      }
      await s.run(5020);
      await s.event('socket_open');
      await s.run(1500);
      await s.relay({ type: 'joined', room: 'ABCD', index: 0, peers: [1, 2] });
      await s.ping(1, 2);
      await s.run(1200);
    },
  },
  // Gave up under a pause by hand: its overlay stays away until the room is back.
  'gave-up-while-paused': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.say(1, 'pause_game');
      await s.quiet();
      for (const wait of [1000, 1500, 2250, 3375, 5000, 1000]) {
        await s.event('socket_closed', 1006);
        await s.run(wait + 20);
      }
      await s.event('reconnect');
      await s.run(300);
      await s.rejoin([1, 2]);
      await s.run(100);
    },
  },
  // The button pressed while the last attempt's grace second runs.
  'reconnect-in-time': {
    async run(s) {
      await s.run(20);
      for (const wait of [1000, 1500, 2250, 3375, 5000, 400]) {
        await s.event('socket_closed', 1006);
        await s.run(wait + 20);
      }
      await s.event('reconnect');
      await s.run(1500);
      await s.open('WXYZ', 'us2');
      await s.run(100);
    },
  },
  // The relay takes the socket and never answers: eight seconds, then the next one.
  'create-watchdog': {
    async run(s) {
      await s.run(14);
      await s.event('socket_open');
      await s.run(8100);
      await s.run(1000);
      await s.event('socket_open');
      await s.run(7000);
      await s.created('ABCD', 'eu1'); // just in time
      await s.run(1200);
    },
  },
  // The relay refuses the room, whatever it says. An instance is optional.
  'create-refused': {
    async run(s) {
      await s.run(14);
      await s.event('socket_open');
      await s.relay({ type: 'error', message: 'Room not found' });
      await s.run(1100);
      await s.event('socket_open');
      await s.relay({ type: 'error', message: 'invalid url' });
      await s.run(1600);
      await s.event('socket_open');
      await s.created('QRST');
      await s.join(1, 'Ann');
      await s.run(300);
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.event('socket_open');
      await s.run(300);
    },
  },
  // Refused until the attempts are used up. No refusal leaves its create watchdog
  // behind to fail a later attempt.
  'create-refused-to-the-end': {
    async run(s) {
      await s.run(14);
      for (const wait of [1000, 1500, 2250, 3375, 5000, 9000]) {
        await s.event('socket_open');
        await s.relay({ type: 'error', message: 'invalid url' });
        await s.run(wait + 20);
      }
    },
  },
  // The room went away while the display was out of it.
  'join-refused': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.relay({ type: 'error', message: 'Rate limited' });
      await s.quiet();
      for (const [message, room] of [['Room not found', 'EFGH'], ['Room is full', 'IJKL']]) {
        await s.event('socket_closed', 1006);
        await s.run(1100);
        await s.event('socket_open');
        await s.relay({ type: 'error', message });
        await s.run(200);
        await s.open(room, 'eu2');
        await s.run(200);
      }
      await s.join(1, 'Ann');
      await s.run(100);
    },
  },
  // The relay closes the room: everything starts over but the mute switch.
  'room-closed': {
    async run(s) {
      await pair(s);
      await s.event('mute', 1);
      await s.play();
      await s.say(1, 'pause_game');
      await s.quiet();
      await s.event('socket_closed', 4001);
      await s.run(100);
      await s.open('EFGH', 'eu2');
      await s.join(1, 'Ann');
      await s.run(1200);
      await s.play();
      await s.toResults(1);
      await s.quiet();
      await s.event('socket_closed', 4001);
      await s.run(1100);
      await s.open('IJKL', 'eu1');
      await s.run(1100);
    },
  },
  // The new socket waits for its room longer than a dead check would: the sweep,
  // heartbeats included, rests until `created`.
  'room-closed-slow-create': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.quiet();
      await s.event('socket_closed', 4001);
      await s.run(50);
      await s.event('socket_open');
      await s.run(7000);
      await s.created('EFGH', 'eu2');
      await s.run(1200);
    },
  },
  // Another display took the seat: the end, without a way back.
  replaced: {
    async run(s) {
      await pair(s);
      await s.play();
      await s.quiet();
      await s.event('socket_closed', 4000);
      await s.run(8500);
    },
  },
  // `created` while a round runs: a new room on the same socket empties the old one.
  'replacement-room': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.quiet();
      await s.run(200);
      await s.created('MNOP', 'eu3');
      await s.run(1200);
      await s.join(1, 'Ann');
      await s.run(200);
    },
  },
  // The same while a digit is up: the countdown goes with the old room.
  'replacement-room-in-countdown': {
    async run(s) {
      await pair(s);
      await s.say(1, 'start_game');
      await s.run(1600);
      await s.quiet();
      await s.created('MNOP', 'eu3');
      await s.run(2500);
      await s.join(1, 'Ann');
      await s.run(200);
      await s.say(1, 'start_game');
      await s.run(1200);
    },
  },
  // The socket stays open and goes deaf. Six seconds without an echo end it, and
  // a join that stays unanswered is cut off at the next beat.
  'heartbeat-dead': {
    async run(s) {
      await pair(s);
      await s.play();
      await s.set('echo', false);
      await s.until(() => linkState.state === 'reconnecting', 8000);
      await s.run(300);
      await s.event('socket_open');
      await s.run(2000);
      await s.event('socket_open');
      await s.run(40);
      await s.relay({ type: 'joined', room: 'ABCD', index: 0, peers: [1, 2] });
      await s.set('echo', true);
      await s.run(1500);
    },
  },
  // Deaf since the lobby, found out in the countdown, which stops.
  'heartbeat-dead-in-countdown': {
    async run(s) {
      await pair(s);
      await s.set('echo', false);
      await s.run(4500);
      await s.say(1, 'start_game');
      await s.run(3400);
    },
  },
  // The host walks out of the lobby: a fresh room, and the old socket just closes.
  reset: {
    async run(s) {
      await pair(s);
      await s.say(1, 'set_level', { level: 6 });
      await s.say(1, 'set_level', { level: 7 });
      await s.quiet();
      await s.event('reset');
      await s.run(700); // the old room's throttled snapshot comes due
      await s.open('EFGH', 'eu2');
      await s.join(1, 'Ben');
      await s.run(100);
    },
  },
  // The same while the last attempt's grace second runs: it does not give up the
  // fresh connection.
  'reset-in-grace': {
    async run(s) {
      await pair(s);
      await s.quiet();
      for (const wait of [1000, 1500, 2250, 3375, 5000, 400]) {
        await s.event('socket_closed', 1006);
        await s.run(wait + 20);
      }
      await s.event('reset');
      await s.run(1500);
      await s.open('EFGH', 'eu2');
      await s.run(100);
    },
  },
  // The page goes away in the round: the room is closed first.
  quit: {
    endsHere: true,
    async run(s) {
      await pair(s);
      await s.play();
      await s.event('quit');
    },
  },
};
