// AirConsole: its own transport, master controller and interruptions. No relay
// link, no heartbeat, no liveness, nothing stored.
async function pair(s) {
  await s.run(14);
  await s.relay({ type: 'created', room: 'airconsole', index: 0 });
  await s.event('master', 3);
  await s.relay({ type: 'peer_joined', index: 3 });
  await s.say(3, 'hello', { name: 'Ann', colorIndex: 2 });
  await s.relay({ type: 'peer_joined', index: 7 });
  await s.say(7, 'hello', { name: 'Ben' });
}

export const scenarios = {
  // The master is the host, also when it changes in the round, and not when it
  // has no seat. Silence means nothing here, and cleared lines reach no board of
  // the display's own.
  'airconsole-master': {
    platform: 'airconsole',
    stored: { highscores: '[{"name":"Zoe","lines":7}]', muted: true },
    async run(s) {
      await pair(s);
      await s.event('master', 7);
      await s.say(3, 'start_game');
      await s.say(7, 'set_display_mute', { muted: true });
      await s.say(7, 'set_display_mute', { muted: false });
      await s.say(7, 'start_game');
      await s.run(7600);
      await s.event('master', 9); // in the room since just now
      await s.relay({ type: 'peer_joined', index: 9 });
      await s.say(9, 'hello', { name: 'Cem' });
      await s.event('master', 3);
      await s.relay({ type: 'peer_left', index: 3 });
      await s.event('master', -1);
      await s.run(200);
      await s.bots([7], 400);
      await s.until(() => roomState === 'results', 60000);
      await s.run(300);
      await s.event('master', 9);
      await s.say(9, 'return_to_lobby');
      await s.say(7, 'return_to_lobby');
      await s.run(300);
      await s.event('start');
      await s.run(1200);
    },
  },
  // An ad or a platform pause holds the round. Neither Continue nor a returning
  // player gets past it, and a round that starts under it waits on its first digit.
  'airconsole-hold': {
    platform: 'airconsole',
    async run(s) {
      await pair(s);
      await s.say(3, 'start_game');
      await s.run(3600);
      await s.event('hold', 1);
      await s.say(3, 'resume_game');
      await s.say(3, 'input', { action: 'hard_drop' });
      await s.run(500);
      await s.event('hold', 0);
      await s.run(300);
      await s.say(3, 'pause_game');
      await s.event('hold', 1);
      await s.say(3, 'resume_game');
      await s.run(300);
      await s.event('hold', 0);
      await s.say(3, 'resume_game');
      await s.run(300);
      await s.event('hold', 1);
      await s.relay({ type: 'peer_left', index: 3 });
      await s.relay({ type: 'peer_left', index: 7 });
      await s.event('hold', 0); // nobody to play
      await s.run(300);
      await s.event('hold', 1);
      await s.say(7, 'hello', { name: 'Ben' });
      await s.run(300);
      await s.event('hold', 0);
      await s.run(300);
      await s.toResults(3, 7);
      await s.event('hold', 1);
      await s.run(300);
      await s.event('start');
      await s.run(1500);
      await s.event('hold', 0);
      await s.run(1500);
      await s.event('hold', 1);
      await s.run(500);
      await s.event('lobby');
      await s.event('hold', 0);
      await s.run(300);
    },
  },
};
