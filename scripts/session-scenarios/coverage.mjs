// What the recorded corpus has to contain, with the number of times it has to
// occur. A scenario that stops doing what it is named for shows up here.
import { createRequire } from 'node:module';

const { MSG } = createRequire(import.meta.url)('../../public/shared/protocol.js');

// What the display sends. Every other MSG comes from a controller, so a new
// message type has to find its way into a scenario. `highscore` is AirConsole's
// and stays in the shim.
const FROM_DISPLAY = ['pong', 'player_state', 'error', 'highscore'];
const FROM_CONTROLLERS = Object.values(MSG).filter((type) => !FROM_DISPLAY.includes(type));

const EXPECTED = {
  // in
  ...Object.fromEntries(FROM_CONTROLLERS.map((type) => ['message ' + type, 5])),
  'message leave': 3,
  ...Object.fromEntries(['input', 'ping', 'set_color', 'pause_game', 'resume_game'].map((type) => ['lane message ' + type, 1])),
  ...Object.fromEntries(['created', 'joined', 'peer_joined', 'peer_left', 'message', 'error'].map((type) => ['relay ' + type, 5])),
  'relay state': 1, 'relay __rtc': 5, 'lane packet': 40, 'frame': 10000, 'tick': 20, 'jump': 3,
  'event socket_open 0': 50, 'event socket_closed 1006': 20, 'event socket_closed 0': 1,
  'event socket_closed 4000': 1, 'event socket_closed 4001': 3,
  'event lane_reset': 5, 'event lane_closed': 1,
  'event start': 5, 'event lobby': 5, 'event pause': 10, 'event mute 0': 1, 'event mute 1': 3,
  'event reconnect': 2, 'event reset': 1, 'event quit': 1, 'event hold 1': 5, 'event hold 0': 5, 'event master': 5,
  // out
  'link open': 50, 'link close': 8,
  'send create': 50, 'send join': 10, 'send set_state': 400, 'send close_room': 1,
  'send _heartbeat': 100, 'send pong': 100, 'send player_state': 10, 'send error': 1,
  'rtc signal': 5, 'rtc close': 5, 'reply': 30,
  'audio beep': 50, 'audio go': 20, 'audio music_start': 20, 'audio music_pause': 20, 'audio music_resume': 15, 'audio music_stop': 20,
  'store highscores': 10, 'store muted': 5,
  // the chrome document
  'screen lobby': 100, 'screen game': 100, 'screen results': 20,
  'room null': 50, 'room with instance': 50, 'room without instance': 1, 'region null': 50, 'region known': 50,
  'link connecting': 50, 'link ok': 100, 'link reconnecting': 20, 'link reconnecting 0': 2, 'link reconnecting 5': 1, 'link gave_up': 1, 'link replaced': 1,
  'players 0': 50, 'players 8': 1, 'host null': 10, 'canStart false': 50, 'canStart true': 100, 'record null': 100, 'record': 10,
  'countdown 3': 30, 'countdown 2': 30, 'countdown 1': 30, 'countdown 0': 30,
  'pause manual overlay': 10, 'pause manual': 1, 'pause auto': 10, 'pause auto overlay': 4, 'pause connection': 10,
  'muted true': 10, 'epoch 1': 3, 'epoch 2': 2,
  'results solo': 2, 'results of several': 10, 'results row joining': 3, 'results highscore best': 2, 'results highscore color': 4, 'results highscore of old': 2,
  'airconsole results with lines, without highscores': 1,
};

export function checkCoverage(transcripts) {
  const seen = {};
  const problems = [];
  const count = (what) => { seen[what] = (seen[what] || 0) + 1; };
  const message = (where, data) => { if (data && data.type) count(where + data.type); };

  for (const [{ platform }, ...lines] of transcripts) {
    for (const { in: input, out } of lines) {
      const [[kind, value]] = Object.entries(input);
      if (kind === 'relay') {
        let frame = null;
        try { frame = JSON.parse(value); } catch { /* a malformed one */ }
        if (frame && frame.type) count('relay ' + frame.type);
        if (frame && frame.type === 'message' && frame.data) {
          if (frame.data.__rtc) count('relay __rtc');
          else message('message ', frame.data);
        }
      } else if (kind === 'lane') {
        count('lane packet');
        let packet = null;
        try { packet = JSON.parse(value[1]); } catch { /* a malformed one */ }
        for (const data of packet && Array.isArray(packet.h) ? packet.h : []) message('lane message ', data);
      } else if (kind === 'event') {
        count('event ' + value[0]);
        count('event ' + value.join(' '));
      } else {
        count(kind);
      }

      for (const { op } of out.link || []) count('link ' + op);
      for (const frame of out.send || []) {
        if (frame.type !== 'send') { count('send ' + frame.type); continue; }
        count('send ' + frame.data.type);
        if (!['_heartbeat', 'pong', 'player_state', 'error'].includes(frame.data.type)) problems.push('the display sent a ' + frame.data.type);
      }
      for (const { close } of out.rtc || []) count(close ? 'rtc close' : 'rtc signal');
      for (const cue of out.audio || []) count('audio ' + cue);
      for (const key of Object.keys(out.store || {})) count('store ' + key);
      if (out.reply) count('reply');
      if (out.chrome) chrome(out.chrome, platform);
    }
  }

  function chrome(doc, platform) {
    count('screen ' + doc.screen);
    count(doc.room ? 'room with' + (doc.room.joinUrl.includes('#') ? '' : 'out') + ' instance' : 'room null');
    count(doc.relay.region ? 'region known' : 'region null');
    count('link ' + doc.link.state);
    if (doc.link.state === 'reconnecting') count('link reconnecting ' + doc.link.attempt);
    count('players ' + doc.players.length);
    if (doc.host === null) count('host null');
    count('canStart ' + doc.canStart);
    count(doc.record ? 'record' : 'record null');
    if (doc.countdown !== null) count('countdown ' + doc.countdown);
    if (doc.pause) count('pause ' + doc.pause.reason + (doc.pause.overlay ? ' overlay' : ''));
    count('muted ' + doc.muted);
    count('epoch ' + doc.epoch);
    if (!doc.results) return;
    count(doc.results.solo ? 'results solo' : 'results of several');
    if (doc.results.rows.some((row) => row.joining)) count('results row joining');
    if (platform === 'airconsole' && !doc.results.highscores.length && doc.results.rows.some((row) => row.lines > 0)) {
      count('airconsole results with lines, without highscores');
    }
    for (const row of doc.results.highscores) {
      if (row.best) count('results highscore best');
      count(row.color === null ? 'results highscore of old' : 'results highscore color');
    }
  }

  for (const [what, atLeast] of Object.entries(EXPECTED)) {
    if (!(seen[what] >= atLeast)) problems.push('coverage: ' + what + ' occurs ' + (seen[what] || 0) + ' times, wanted ' + atLeast);
  }
  return problems;
}
