'use strict';

// =====================================================================
// Chrome Model: everything the display's 2D chrome shows (lobby, countdown,
// pause, link overlay, results) as one replace-whole document.
//
// chromeModel() is pure: no DOM, no clock, no globals, the argument is all it
// reads. chromeInputs() (DisplayState.js) gathers that argument and
// renderChrome() (DisplayUI.js) applies the result. The document is the schema
// both TV apps decode and the native core's chrome output is checked against,
// so a field means the same on every platform:
//
//   epoch      session resets so far (the web returns to its welcome screen)
//   screen     'lobby' | 'game' | 'results'
//   room       { code, joinHost, joinUrl }, null until the join URL is known;
//              joinUrl is what the QR encodes
//   relay      { region, rtt }, either null while unknown
//   link       { state, attempt, max }; state is 'connecting' | 'ok' |
//              'reconnecting' | 'gave_up' | 'replaced'
//   players    [{ id, name, color, level }] in join order; color is the colour
//              slot, which also picks the player's piece
//   host       the effective host's id, or null
//   canStart   the lobby's Start is live
//   record     { name, lines }, the top of this display's highscore board
//   countdown  3 | 2 | 1 | 0 (GO), or null
//   pause      { reason, overlay }, or null; reason is 'manual' | 'auto' |
//              'connection', overlay is the pause overlay
//   muted
//   results    { solo, winner: { name, color }, rows, highscores }, or null
//              rows: [{ rank, id, name, color, lines, level, joining }], a late
//                joiner has joining true and no rank, lines or level
//              highscores: [{ rank, name, lines, best, color }], color set on
//                the rows this round's players hold
// =====================================================================

function chromeModel(s) {
  var players = s.players.slice().sort(function (a, b) {
    return (a.joinedAt ?? Infinity) - (b.joinedAt ?? Infinity);
  }).map(function (p) {
    return { id: p.id, name: p.name, color: p.color, level: p.level || 1 };
  });
  var top = s.highscores && s.highscores[0];
  return {
    epoch: s.epoch,
    screen: s.screen,
    room: s.joinUrl ? { code: s.roomCode, joinHost: chromeJoinHost(s.joinUrl), joinUrl: s.joinUrl } : null,
    relay: { region: s.relayRegion, rtt: s.relayRtt >= 0 ? s.relayRtt : null },
    link: { state: s.link.state, attempt: s.link.attempt, max: s.link.max },
    players: players,
    host: s.host,
    canStart: players.length > 0,
    record: top ? { name: top.name, lines: top.lines } : null,
    countdown: s.countdown,
    pause: s.pauseReason ? { reason: s.pauseReason, overlay: s.pauseOverlay } : null,
    muted: s.muted,
    results: s.results ? chromeResultsDoc(s.results, s.highscores || []) : null
  };
}

// "https://hexstacker.com/ABCD#eu1" -> "hexstacker.com"
function chromeJoinHost(joinUrl) {
  return joinUrl.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0];
}

function chromeResultsDoc(ranking, highscores) {
  // A late joiner sat the round out: no rank, listed last.
  var rows = ranking.slice().sort(function (a, b) {
    return (a.rank || 999) - (b.rank || 999);
  }).map(function (r) {
    var joining = !!r.newPlayer;
    return {
      rank: joining ? null : r.rank,
      id: r.playerId,
      name: r.playerName || '',
      color: r.colorIndex ?? null,
      lines: joining ? null : r.lines || 0,
      level: joining ? null : r.level || 1,
      joining: joining
    };
  });
  return {
    // A late joiner counts toward the row total, so a one-player game with one
    // waiting joiner is not solo: the rank column appears.
    solo: rows.length === 1,
    winner: rows.length ? { name: rows[0].name, color: rows[0].color } : null,
    rows: rows,
    highscores: highscores.map(function (e) {
      var mine = e.playerId != null && rows.find(function (r) { return r.id === e.playerId; });
      return { rank: e.rank, name: e.name, lines: e.lines, best: e.best, color: mine ? mine.color : null };
    })
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { chromeModel: chromeModel };
}
