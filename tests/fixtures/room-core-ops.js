'use strict';

// The canonical RoomCore operation log.
//
// This is the cross-platform contract. The same sequence is replayed against
// the same module three times: in Node (tests/room-core-conformance.test.js),
// inside JavaScriptCore on tvOS (RoomCoreConformanceTests.swift) and inside
// QuickJS on Android TV (RoomCoreConformanceTest.kt), and the snapshot after
// every step must be byte-identical.
//
// Because all three run the SAME JavaScript, these tests are not asking "did
// someone re-implement this wrong" any more. They ask "does the bridge marshal
// correctly" — a far smaller surface, and the same shape as the engine's
// existing FrameGoldenConformance gate.
//
// `INIT` is the constructor options. rngSeed (not rng) because the native
// bridges are JSON-only and cannot pass a function; it makes auto-naming
// deterministic, which matters because auto-naming is one of the behaviours
// that had silently diverged across the three platforms.
//
// Each op is { m: <RoomCore method>, a: [args] }. Steps that read a getter use
// { g: <property> }. The runner records the method's return value AND the full
// snapshot after every step.
//
// The two AirConsole providers (platform master, liveness off) are functions, so
// they cannot be in INIT either: scripts/gen-roomflow-corpus.mjs records them on
// RoomFlow, which is all the room core does with them.

const INIT = { maxPlayers: 8, rngSeed: 20260727, liveness: { timeoutMs: 3000, graceMs: 5000 } };

const BLOCKED_NAMES = [4, 13, 17, 69];
const AUTO_NAMES = Array.from({ length: 99 }, (_, i) => i + 1).filter((n) => !BLOCKED_NAMES.includes(n));

const OPS = [
  // --- an empty room ------------------------------------------------------
  { g: 'state' },
  { g: 'host' },
  { m: 'pause', a: ['manual'] },                // REFUSED: the lobby is not a running game

  // --- peer_joined arrives BEFORE hello (the helloSeen placeholder window) --
  { m: 'peerJoined', a: [1, 1000] },
  { m: 'peerJoined', a: [1, 1000] },            // duplicate: must be refused
  { m: 'peerJoined', a: [2, 1000] },
  { g: 'host' },
  { m: 'hello', a: [1, { name: 'Ann', colorIndex: 5 }, 1100] },
  // Preferred colour collides with Ann's: silently ignored, snapshot is truth.
  { m: 'hello', a: [2, { name: 'Bo', colorIndex: 5 }, 1100] },

  // --- name sanitizing: control chars, ZWJ, overlong, whitespace-only ------
  // Escaped rather than literal: raw control bytes make git treat this file
  // as binary, which hides the whole fixture from review.
  { m: 'setName', a: [1, 'A\u0000n\u001Fn\u007F'] },   // control chars are stripped
  { m: 'setName', a: [2, 'Bo\u200Db'] },                 // a zero-width joiner is KEPT
  { m: 'setName', a: [1, 'ThisNameIsFarTooLongToFit'] },
  // The cap counts UTF-16 units and never halves a character.
  { m: 'setName', a: [1, 'fifteen units..\u{1F600}'] },  // straddles unit 16: dropped
  { m: 'setName', a: [1, 'fourteen units\u{1F600}!'] },  // ends on unit 16: kept
  { m: 'setName', a: [1, '\u00A0\uFEFF\u2028Ann\u2028\uFEFF\u00A0'] },  // all of it is whitespace to trim()
  { m: 'setName', a: [2, '   '] },              // whitespace-only -> auto name
  { m: 'setName', a: [1, 'P3'] },               // legacy slot name -> auto name
  { m: 'setName', a: [1, 'Ann'] },

  // --- a HELLO that asks for an auto name, plus a blocklisted preference ----
  { m: 'peerJoined', a: [3, 1200] },
  { m: 'hello', a: [3, { name: 'HX-4', autoName: true }, 1200] },
  { m: 'hello', a: [3, { name: 'HX-7', autoName: true }, 1200] },

  // --- levels and colours, including every rejection path -----------------
  { m: 'setLevel', a: [1, 9] },
  { m: 'setLevel', a: [1, 0] },                 // below range
  { m: 'setLevel', a: [1, 16] },                // above range
  { m: 'setLevel', a: [1, 'nope'] },            // unparseable
  { m: 'setLevel', a: [99, 5] },                // unknown peer
  { m: 'setColor', a: [2, 3] },
  { m: 'setColor', a: [2, 3] },                 // no-op, same slot
  { m: 'setColor', a: [1, 3] },                 // taken by peer 2
  { m: 'setColor', a: [1, 99] },                // out of range
  { g: 'participants' },

  // --- sparse peer indices (AirConsole device_ids are not slots) -----------
  { m: 'peerJoined', a: [4711, 1300] },
  { m: 'hello', a: [4711, { name: 'Sparse' }, 1300] },

  // --- start a round ------------------------------------------------------
  { m: 'transitionTo', a: ['countdown'] },
  { m: 'freezeParticipantOrder', a: [] },
  { m: 'transitionTo', a: ['playing'] },
  { m: 'setAlive', a: [2, false] },
  { g: 'participants' },

  // --- a late joiner mid-game waits out the round -------------------------
  { m: 'peerJoined', a: [5, 2000] },
  { m: 'hello', a: [5, { name: 'Late' }, 2000] },

  // --- the pause state machine -------------------------------------------
  // Three rules: a freeze takes only while the room is RUNNING; it is refused
  // while we are already frozen for a different reason (FIRST FREEZE WINS); and
  // a resume takes only if it names the current reason, with 'auto' additionally
  // needing somebody left to play, because "everyone came back" IS its trigger.
  // Every step's {changed, reason, publish} is the assertion — publish is 'now'
  // exactly when snapshot.paused flips, i.e. only for the manual pause.
  { m: 'pause', a: ['manual'] },                // -> snapshot.paused true
  { m: 'pause', a: ['connection'] },            // REFUSED: already frozen, manual stands
  { m: 'resume', a: ['connection'] },           // REFUSED: not why we are frozen
  { g: 'pauseReason' },                         // ...so a link blip leaves the host's pause
  { m: 'pause', a: ['auto'] },                  // REFUSED as well: no reason absorbs another
  { g: 'paused' },
  { m: 'resume', a: ['auto'] },                 // REFUSED: an auto-resume can't lift a host pause
  { m: 'resume', a: ['manual'] },               // Continue lifts what Continue set
  { m: 'resume', a: ['manual'] },               // idempotent: no second publish
  { m: 'pause', a: ['bogus'] },                 // unknown reasons are refused, not stored
  { g: 'pauseReason' },
  { m: 'pause', a: ['connection'] },            // running -> link drop takes
  { m: 'resume', a: [null] },                   // lifecycle clear: ends it, whatever it was
  { m: 'setMuted', a: [true] },

  // --- suspend and rejoin: the path a stale native cache would break -------
  { m: 'markDisconnected', a: [1] },
  { m: 'isDisconnected', a: [1] },
  { g: 'host' },                                // falls back to a present player
  { m: 'allParticipantsDisconnected', a: [] },
  { m: 'markReconnected', a: [1] },
  { g: 'host' },                                // the role comes back with them
  { m: 'markDisconnected', a: [1] },
  // A different device claims the dropped seat under a FRESH peer index.
  { m: 'peerJoined', a: [6, 2500] },
  { m: 'hello', a: [6, { name: 'Ann', rejoinToken: '1' }, 2500] },
  { g: 'participants' },
  { g: 'host' },                                // the returning host reclaims it
  // A claim that must be REFUSED: peer 2 is an active participant already.
  { m: 'hello', a: [2, { name: 'Bo', rejoinToken: '6' }, 2600] },

  // --- liveness: batched tick, expiry, late-joiner grace -------------------
  { m: 'tick', a: [2700, [2, 6]] },
  { m: 'tick', a: [9000, []] },                 // everyone else expires
  // Every participant, not just the two that were claimed/rejoined: expiry alone
  // does not set the flag, so without 3 and 4711 the grace window below never
  // arms and the whole section asserts nothing.
  { m: 'markDisconnected', a: [2] },
  { m: 'markDisconnected', a: [6] },
  { m: 'markDisconnected', a: [3] },
  { m: 'markDisconnected', a: [4711] },
  { m: 'allParticipantsDisconnected', a: [] },
  // THE regression this section exists for: a host pause standing when the room
  // empties has to SURVIVE. Convert it to 'auto' and the auto-resume lifts it the
  // moment anyone reconnects, silently restarting a match nobody continued.
  { m: 'pause', a: ['manual'] },
  { m: 'pause', a: ['auto'] },                  // REFUSED: the host's pause stands
  { m: 'resume', a: ['auto'] },                 // REFUSED: not why we are frozen...
  { g: 'pauseReason' },                         // ...so a reconnect cannot end this freeze
  { m: 'resume', a: ['manual'] },               // REFUSED too: no participant is back yet
  { g: 'paused' },                              // the host's freeze is intact and still visible
  { m: 'resume', a: [null] },                   // the lifecycle clear is exempt
  { m: 'graceTick', a: [10000] },               // arms the deadline
  { m: 'graceTick', a: [10001] },               // still inside the window
  { m: 'graceTick', a: [16000] },               // fires

  // --- results ------------------------------------------------------------
  // Sit-outs are appended flagged newPlayer, but only the ones still CONNECTED:
  // peers 3 and 4711 are disconnected above and must not be listed as joining the
  // next round, while the late joiner 5 (never flagged) must be.
  { m: 'transitionTo', a: ['results'] },
  { m: 'enrichResults', a: [[{ playerId: 6, rank: 1, lines: 20 }, { playerId: 2, rank: 2, lines: 10 }]] },
  { m: 'setResults', a: [[{ playerId: 6, rank: 1, lines: 20 }, { playerId: 2, rank: 2, lines: 10 }]] },
  // A rename and a colour pick ON the results screen. Both are allowed there, and
  // the ranking duplicates the roster's name/colour, so each must re-label the
  // stored ranking rather than leave the results rows showing the old label beside
  // a roster showing the new one. Every setName/setColor op above runs in the
  // lobby, where _results is null, so this is the only step that covers it.
  { m: 'setName', a: [6, 'Zoe'] },
  { m: 'setColor', a: [6, 7] },
  { m: 'peerLeft', a: [3] },
  // Local highscores. The stored board arrives as JSON from each platform's
  // storage, so a corrupt one must come out clean: the bad entries drop, and the
  // round's rows (not the sit-out, not the 0-line row) land by lines, a tie
  // behind the older entry, the 11th entry falling off.
  { m: 'addHighscores', a: [
    [{ name: 'Old', lines: 25 }, { name: 'Tie', lines: 10 }, null, { name: 7, lines: 3 }, { name: 'Zero', lines: 0 },
      { name: 'Str', lines: '40' }, { name: 'Frac', lines: 40.5 }, { name: 'Bool', lines: true },
      { name: 'A', lines: 9 }, { name: 'B', lines: 8 }, { name: 'C', lines: 7 }, { name: 'D', lines: 6 }, { name: 'E', lines: 5 },
      { name: 'F', lines: 4 }],
    [{ playerId: 6, playerName: 'Zoe', rank: 1, lines: 20 }, { playerId: 2, playerName: 'Bo', rank: 2, lines: 10 },
      { playerId: 9, playerName: 'Nil', rank: 3, lines: 0 }, { playerId: 5, playerName: 'New', newPlayer: true }],
  ] },
  { m: 'addHighscores', a: ['not a board', [{ playerId: 6, playerName: 'Zoe', rank: 1, lines: 4 }]] },
  // One row per name, matched ignoring ASCII case: a stored duplicate folds into its
  // best, a lower round leaves the row alone, a higher one moves it, a tie
  // keeps the older row ahead, unnamed rows are dropped. Case beyond ASCII
  // makes two names.
  { m: 'addHighscores', a: [
    [{ name: 'Ann', lines: 12 }, { name: 'ANN', lines: 15 }, { name: 'Bo', lines: 9 }, { name: 'Cy', lines: 9 },
      { name: null, lines: 4 }, { lines: 4 }, { name: '__proto__', lines: 2 }, { name: '\u00C9mile', lines: 8 }],
    [{ playerId: 1, playerName: 'ann', rank: 1, lines: 14 }, { playerId: 2, playerName: 'bo', rank: 2, lines: 11 },
      { playerId: 3, playerName: 'Di', rank: 3, lines: 9 }, { playerId: 4, playerName: '__proto__', rank: 4, lines: 3 },
      { playerId: 5, playerName: '\u00E9mile', rank: 5, lines: 10 }],
  ] },

  // --- back to the lobby, pruning and admitting ---------------------------
  { m: 'transitionTo', a: ['lobby'] },
  { m: 'pruneDeparted', a: [] },
  { m: 'admitWaiting', a: [] },
  { m: 'clearAlive', a: [] },
  { m: 'setResults', a: [null] },
  { g: 'participants' },
  { g: 'connectedCount' },

  // --- departures in each state -------------------------------------------
  { m: 'peerLeft', a: [5] },
  { m: 'peerLeft', a: [5] },                    // already gone
  { m: 'peerLeft', a: [4711] },

  // --- a full room, then one too many -------------------------------------
  { m: 'peerJoined', a: [10, 30000] },
  { m: 'peerJoined', a: [11, 30000] },
  { m: 'peerJoined', a: [12, 30000] },
  { m: 'peerJoined', a: [13, 30000] },
  { m: 'peerJoined', a: [14, 30000] },
  { m: 'peerJoined', a: [15, 30000] },
  { m: 'peerJoined', a: [16, 30000] },          // room is now full
  { m: 'hello', a: [17, { name: 'Nope' }, 30000] },
  { g: 'connectedCount' },

  // --- reset --------------------------------------------------------------
  { m: 'reset', a: [] },
  { g: 'state' },
  { g: 'host' },

  // --- membership is the relay's call, never a local liveness verdict ------
  // A phone whose screen locks stops sending its 1 Hz PING, so the sweep expires
  // it and the display raises a rejoin QR — but its socket is still open, so the
  // relay still holds it and it is still a player. Only a peer_left may remove
  // one. RoomCore#pruneDeparted has the failure mode this replaced.
  { m: 'peerJoined', a: [20, 40000] },
  { m: 'hello', a: [20, { name: 'Quiet' }, 40000] },
  { m: 'peerJoined', a: [21, 40000] },
  { m: 'hello', a: [21, { name: 'Dropped' }, 40000] },
  { m: 'freezeParticipantOrder', a: [] },
  { m: 'transitionTo', a: ['countdown'] },
  { m: 'transitionTo', a: ['playing'] },
  { m: 'tick', a: [50000, []] },                // neither has pinged: both expire
  { m: 'markDisconnected', a: [20] },           // what raising the rejoin QR does
  { m: 'peerLeft', a: [21] },                   // the relay's word, and only its word
  { m: 'isExpired', a: [20, 50000] },           // expired AND flagged...
  { m: 'transitionTo', a: ['results'] },
  { m: 'transitionTo', a: ['lobby'] },
  { m: 'pruneDeparted', a: [] },
  { m: 'has', a: [20] },                        // ...yet still a player
  { m: 'has', a: [21] },                        // gone, because the relay said so
  // And their seat comes back the moment they speak, QR flag and all.
  { m: 'onSeen', a: [20, 51000] },
  { m: 'isExpired', a: [20, 51000] },

  // --- the colour slots and the fixture path --------------------------------
  { m: 'reset', a: [] },
  { m: 'nextAvailableColorSlot', a: [] },
  { m: 'addPlayer', a: [1, { playerName: 'Ann', playerIndex: 0, startLevel: 1, helloSeen: true }] },
  { m: 'addPlayer', a: [3, { playerName: 'Cy', playerIndex: 2, startLevel: 15, helloSeen: true }] },
  { m: 'nextAvailableColorSlot', a: [] },       // the gap
  { m: 'addPlayer', a: [1, { playerName: 'Ann', playerIndex: 1, startLevel: 2, helloSeen: true }] },  // again: refreshed, joinedAt kept
  { m: 'nextAvailableColorSlot', a: [] },       // below both
  { g: 'participants' },                        // the fixture path seats nobody
  { m: 'addParticipant', a: [3] },
  { m: 'addParticipant', a: [3] },              // twice is once
  { m: 'addParticipant', a: [1] },
  { g: 'size' },
  { g: 'stickyHost' },
  { m: 'get', a: [3] },
  { m: 'get', a: [9] },
  { m: 'isHost', a: [1] },
  { m: 'isHost', a: [3] },
  { m: 'preferredColor', a: [3, 1] },           // Ann's
  { m: 'preferredColor', a: [3, 2] },           // their own
  { m: 'preferredColor', a: [3, 7] },
  { m: 'preferredColor', a: [3, 8] },
  { m: 'preferredColor', a: [3, -1] },
  { m: 'preferredColor', a: [3, null] },
  { m: 'preferredColor', a: [3] },

  // --- numbers off the wire go through parseInt ------------------------------
  { m: 'setLevel', a: [1, '7'] },
  { m: 'setLevel', a: [1, 9.7] },               // cut, not rounded
  { m: 'setLevel', a: [1, ' +3x'] },            // sign and leading space are fine, the rest is cut
  { m: 'setLevel', a: [1, '\u00A0\uFEFF4'] },   // so is the whitespace only Unicode calls that
  { m: 'setLevel', a: [1, '0x5'] },             // decimal: 0, below range
  { m: 'setLevel', a: [1, '-5'] },
  { m: 'setLevel', a: [1, '1e1'] },             // 1
  { m: 'setLevel', a: [1, 1e21] },              // prints as 1e+21: 1 as well
  { m: 'setLevel', a: [1, 15.9] },
  { m: 'setLevel', a: [1, '99999999999999999999'] },
  { m: 'setLevel', a: [1, ''] },
  { m: 'setLevel', a: [1, null] },
  { m: 'setLevel', a: [1, true] },
  { m: 'setLevel', a: [1, { level: 5 }] },
  { m: 'setLevel', a: [1, ['6', 7]] },          // an array prints as its items: 6
  { m: 'setLevel', a: [1, []] },
  { m: 'setLevel', a: [1, 1] },
  { m: 'setColor', a: [1, '4'] },
  { m: 'setColor', a: [1, -0.5] },              // 0, the bottom slot
  { m: 'setColor', a: [1, -1] },
  { m: 'setColor', a: [1, 8] },
  { m: 'setColor', a: [1, 'red'] },
  { m: 'setColor', a: [1] },
  { m: 'setColor', a: [99, 5] },

  // --- names: the cut, the trim, what counts as an auto name ------------------
  { m: 'setName', a: [1, '\u65E5\u672C\u8A9E\u306E\u540D\u524D\u306F\u5341\u516D\u6587\u5B57\u3067\u3059\u3088\u306D\u3048\u3048'] },  // 18 characters, 16 fit
  { m: 'setName', a: [1, '\u{1F600}\u{1F601}\u{1F602}\u{1F603}\u{1F604}\u{1F605}\u{1F606}\u{1F607}\u{1F608}'] },  // two units each: 8 fit
  { m: 'setName', a: [1, '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}\u200D\u{1F9D2}\u200D\u{1F9D1}'] },  // cut inside a joined family
  { m: 'setName', a: [1, 'e\u0301'.repeat(9)] },         // a combining mark is a unit of its own
  { m: 'setName', a: [1, 'fifteen letters  and more'] }, // trimmed before the cut, so a space can end it
  { m: 'setName', a: [1, '\u1680\u2000\u2003\u200A\u202F\u205F\u3000\u2029Bea\u3000'] },
  { m: 'setName', a: [1, '\u180E\u200B\u0085Bea\u2060'] },  // look like spaces, are not whitespace to trim()
  { m: 'setName', a: [1, '\t Bea \n'] },
  { m: 'setName', a: [1, 42] },                          // not a string: as if empty
  { m: 'setName', a: [1, 'p8'] },
  { m: 'setName', a: [1, 'P9'] },                        // no slot name
  { m: 'setName', a: [1, 'P12'] },
  { m: 'setName', a: [3, 'hx-8'] },                      // typed, so it stays as spelled...
  { m: 'setName', a: [1, 'HX-08'] },
  { m: 'setName', a: [3, 'hx-8'] },                      // unchanged: nothing to publish
  { m: 'setName', a: [99, 'Nobody'] },
  { m: 'generateAutoName', a: [1, 'HX-8'] },             // ...and holds the number
  { m: 'generateAutoName', a: [3, 'HX-8'] },             // but not against its own row
  { m: 'generateAutoName', a: [null, 'HX-69'] },         // blocklisted
  { m: 'generateAutoName', a: [null, 'hx-99'] },
  { m: 'generateAutoName', a: [null, 'HX-100'] },
  { m: 'generateAutoName', a: [null] },
  { m: 'resolveName', a: ['Dee', 1, true] },             // a requested auto name drops the custom one
  { m: 'resolveName', a: ['Dee', 1, false] },
  { m: 'resolveName', a: ['', 1, false] },

  // --- transitions: every one hints now, taken or not -------------------------
  { m: 'transitionTo', a: ['lobby'] },                   // the same state counts as taken
  { m: 'transitionTo', a: ['playing'] },                 // refused
  { m: 'transitionTo', a: ['results'] },
  { m: 'transitionTo', a: ['countdown'] },
  { m: 'transitionTo', a: ['results'] },
  { m: 'transitionTo', a: ['lobby'] },                   // an aborted countdown
  { m: 'hasLateJoiners', a: [] },                        // nobody is in a round, so everybody waits
  { m: 'allParticipantsDisconnected', a: [] },           // and nobody is missing

  // --- HELLO before peer_joined, outside the lobby ----------------------------
  { m: 'transitionTo', a: ['countdown'] },
  { m: 'freezeParticipantOrder', a: [] },
  { m: 'hello', a: [5, { name: 'Early', colorIndex: '2' }, 60000] },  // taken: falls to the lowest free
  { m: 'peerJoined', a: [5, 60000] },                    // refused, the HELLO registered them
  { m: 'setColor', a: [5, 5] },                          // colours move in every state
  { m: 'setLevel', a: [5, 3] },                          // recorded, but nobody needs to hear
  { m: 'transitionTo', a: ['playing'] },
  { m: 'hello', a: [6, { autoName: true, colorIndex: '6' }, 60100] },
  { m: 'hello', a: [6, { autoName: true }, 60200] },     // keeps the auto name it has
  { m: 'hello', a: [6, { name: 'Six', autoName: 1 }, 60200] },  // only true asks for one
  { m: 'hello', a: [6, {}, 60300] },                     // nothing said, nothing changed
  { m: 'hello', a: [6, null, 60300] },
  { m: 'setColor', a: [6, 5] },                          // collisions too
  { m: 'setColor', a: [3, 4] },
  { m: 'setAlive', a: [3, false] },
  { m: 'setAlive', a: [3, true] },
  { m: 'setAlive', a: [3, true] },                       // hints now every time
  { m: 'hasLateJoiners', a: [] },
  { m: 'peerLeft', a: [6] },                             // a late joiner goes at once

  // --- liveness stamps and the return to everyone-present ---------------------
  { m: 'onSeen', a: [1, 61000] },
  { m: 'onSeen', a: [3, 61000] },
  { m: 'onSeen', a: [77, 61000] },                       // unknown: no stamp
  { m: 'isExpired', a: [77, 99000] },
  { m: 'isExpired', a: [1, 64000] },                     // exactly the timeout still counts as here
  { m: 'isExpired', a: [1, 64001] },
  { m: 'expiredPeers', a: [64001] },
  { m: 'markDisconnected', a: [1] },
  { m: 'markDisconnected', a: [77] },
  { m: 'expiredPeers', a: [64001] },                     // a flagged one is not reported again
  { g: 'stickyHost' },                                   // the slot stays with them...
  { m: 'isHost', a: [1] },                               // ...the role does not
  { m: 'isHost', a: [3] },
  { m: 'list', a: [] },
  { m: 'clearDisconnected', a: [64001] },
  { m: 'isDisconnected', a: [1] },
  { m: 'expiredPeers', a: [67001] },
  { m: 'expiredPeers', a: [67002] },
  { m: 'markDisconnected', a: [1] },
  { m: 'markDisconnected', a: [3] },
  { m: 'graceTick', a: [70000] },                        // arms: 5 is waiting
  { m: 'markReconnected', a: [3] },
  { m: 'markReconnected', a: [77] },
  { m: 'tick', a: [75001, [3]] },                        // one is back: disarmed
  { m: 'markDisconnected', a: [3] },
  { m: 'tick', a: [75001, []] },                         // armed afresh
  { m: 'tick', a: [80000, []] },
  { m: 'tick', a: [80001, []] },                         // fires on the deadline
  { m: 'tick', a: [80002, []] },                         // once, then it arms again

  // --- what a claim takes ------------------------------------------------------
  // 1 and 3 are dropped participants, 5 waits.
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 1 }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '1' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: ' 1\u00A0' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '+1.0' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '10e-1' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '0x1' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 1.5 }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '1.5' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '1x' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '-1' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: -1 }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '1e999' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 4294967297 }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: '  ' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 'nan' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: true }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: ['1'] }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: null, rejoinId: '3' }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 'gone', rejoinId: 3 }] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 1, rejoinId: 3 }] },  // the token leads
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 4294967297, rejoinId: 3 }] },  // even to nobody
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 5 }] },   // themselves
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 77 }] },  // nobody
  { m: 'claimablePeerIndex', a: [3, { rejoinToken: 1 }] },   // a participant has a board already
  { m: 'claimablePeerIndex', a: [5, {}] },
  { m: 'claimablePeerIndex', a: [5, null] },
  { m: 'markReconnected', a: [3] },
  { m: 'claimablePeerIndex', a: [5, { rejoinToken: 3 }] },   // present again

  // --- a claim moves the record to the end of the roster, not its join order ----
  { m: 'setAlive', a: [1, false] },
  { m: 'peerLeft', a: [1] },                             // the relay's word...
  { m: 'get', a: [1] },
  { m: 'hello', a: [5, { autoName: true, rejoinId: 1 }, 81000] },  // ...taken back by the legacy id; their name stays
  { m: 'get', a: [5] },
  { g: 'stickyHost' },
  { m: 'list', a: [] },
  { m: 'peerJoined', a: [2, 81000] },
  { m: 'expiredPeers', a: [90000] },                     // roster order
  { m: 'setParticipants', a: [[]] },
  { m: 'admitWaiting', a: [] },                          // roster order
  { m: 'setParticipants', a: [[88, 2, 3, 87, 5]] },      // ids the roster does not know sink
  { m: 'freezeParticipantOrder', a: [] },                // join order
  { m: 'setParticipants', a: [[2]] },
  { m: 'setActiveOrder', a: [] },
  { g: 'host' },                                         // only a participant can host a round
  { m: 'setParticipants', a: [[5, 3]] },
  { m: 'setActiveOrder', a: [] },

  // --- results: a claim, leaving one by one, the empty board goes home ----------
  { m: 'setResults', a: [[{ playerId: 5, rank: 1, lines: 9 }, { playerId: 3, rank: 2, lines: 4 }]] },  // not on the wire yet
  { m: 'transitionTo', a: ['results'] },
  { m: 'enrichResults', a: [[{ playerId: 5, rank: 1, lines: 9 }, { playerId: 70, rank: 2, lines: 4 }]] },  // a stranger gets no label
  { m: 'markDisconnected', a: [5] },
  { m: 'peerJoined', a: [8, 91000] },
  { m: 'hello', a: [8, { name: 'Ann', rejoinToken: '5' }, 91000] },    // the ranking follows the claim
  { m: 'setColor', a: [8, 7] },
  { g: 'results' },
  { m: 'markDisconnected', a: [3] },
  { m: 'hello', a: [4, { name: 'Cy', rejoinToken: 3 }, 91000] },       // claims before its peer_joined
  { m: 'peerJoined', a: [9, 91000] },
  { m: 'hello', a: [9, { name: 'Nan' }, 91100] },        // joined on results: no row until a relabel
  { m: 'setName', a: [9, 'Nancy'] },
  { m: 'peerLeft', a: [2] },                             // a late joiner
  { m: 'peerLeft', a: [8] },
  { g: 'host' },
  { m: 'peerLeft', a: [4] },                             // the last participant: back to the lobby, 9 still waits
  { g: 'results' },
  { g: 'stickyHost' },
  { m: 'admitWaiting', a: [] },
  { m: 'setResults', a: [[]] },
  { m: 'transitionTo', a: ['countdown'] },
  { m: 'transitionTo', a: ['playing'] },
  { m: 'transitionTo', a: ['results'] },                 // an empty ranking is a ranking
  { m: 'peerLeft', a: [9] },                             // the room is empty
  { g: 'host' },

  // --- a pause ends with the room, mute does not ---------------------------------
  { g: 'muted' },
  { m: 'peerJoined', a: [1, 95000] },
  { m: 'transitionTo', a: ['countdown'] },
  { m: 'pause', a: ['auto'] },
  { m: 'resume', a: ['auto'] },                          // somebody is here, so it lifts
  { m: 'pause', a: ['connection'] },
  { m: 'resume', a: ['connection'] },
  { m: 'pause', a: ['manual'] },
  { m: 'resume', a: [null] },                            // visible, so this one publishes
  { m: 'pause', a: ['manual'] },
  { m: 'reset', a: [] },
  { g: 'pauseReason' },
  { g: 'muted' },
  { m: 'setMuted', a: [false] },
  { m: 'setMuted', a: [false] },

  // --- a HELLO into a full room ----------------------------------------------------
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((slot) => (
    { m: 'addPlayer', a: [slot + 1, { playerName: 'P' + slot, playerIndex: slot, startLevel: 1, helloSeen: true }] })),
  { m: 'nextAvailableColorSlot', a: [] },
  { m: 'hello', a: [9, { name: 'Ninth', colorIndex: 3 }, 96000] },
  { m: 'peerLeft', a: [4] },
  { m: 'hello', a: [9, { name: 'Ninth', colorIndex: 0 }, 96000] },

  // --- ASCII-only folding of highscore names ------------------------------------------
  { m: 'addHighscores', a: [
    [{ name: 'stra\u00DFe', lines: 5 }, { name: '\u0130ris', lines: 4 }, { name: '\u212Aim', lines: 3 },
      { name: '[A]', lines: 2 }, { name: '{a}', lines: 1 }, 'x', 7, [], { name: '', lines: 9 }],
    [{ playerId: 2, playerName: 'STRASSE', rank: 2, lines: 4 }, { playerId: 1, playerName: 'STRA\u00DFE', rank: 1, lines: 6 },
      { playerId: 3, playerName: 'iris', rank: 3, lines: 4 }, { playerId: 4, playerName: 'kim', rank: 4, lines: 3 },
      { playerId: 5, playerName: '[a]', rank: 5, lines: 3 }],
  ] },
  // Matching one's own row changes nothing, and two new rows on a tie go by rank.
  { m: 'addHighscores', a: [
    [{ name: 'Ann', lines: 10 }, { name: 'Bo', lines: 10 }],
    [{ playerId: 3, playerName: 'Di', rank: 3, lines: 8 }, { playerId: 2, playerName: 'Cy', rank: 2, lines: 8 },
      { playerId: 1, playerName: 'ann', rank: 1, lines: 10 }],
  ] },
  { m: 'addHighscores', a: [null, []] },

  // --- every auto name taken -----------------------------------------------------------
  // Only the fixture path seats this many. First the blocklist gives way, then HX-1 repeats.
  { m: 'reset', a: [] },
  ...AUTO_NAMES.map((n) => (
    { m: 'addPlayer', a: [n, { playerName: 'HX-' + n, playerIndex: 0, startLevel: 1, helloSeen: true }] })),
  { m: 'generateAutoName', a: [null] },
  { m: 'generateAutoName', a: [50] },
  ...BLOCKED_NAMES.map((n) => (
    { m: 'addPlayer', a: [n, { playerName: 'HX-' + n, playerIndex: 0, startLevel: 1, helloSeen: true }] })),
  { m: 'generateAutoName', a: [null, 'HX-5'] },

  // --- more highscore names than rows ------------------------------------------------------
  // Three tie for the tenth: the oldest stays.
  { m: 'reset', a: [] },
  { m: 'addHighscores', a: [
    [{ name: 'Kai', lines: 5 }, { name: 'Liv', lines: 5 },
      ...['Ada', 'Bea', 'Cem', 'Dee', 'Eva', 'Fay', 'Gil', 'Hal', 'Ida'].map((name, i) => ({ name, lines: 20 - i }))],
    [{ playerId: 1, playerName: 'Max', rank: 1, lines: 5 }],
  ] },

  // --- the seat of somebody who only waited ---------------------------------------------------
  ...[1, 2].map((peer) => ({ m: 'peerJoined', a: [peer, 97000] })),
  { m: 'transitionTo', a: ['countdown'] },
  { m: 'transitionTo', a: ['playing'] },
  ...[3, 4].map((peer) => ({ m: 'peerJoined', a: [peer, 97000] })),
  { m: 'markDisconnected', a: [3] },
  { m: 'claimablePeerIndex', a: [4, { rejoinToken: 3 }] },   // no board: nothing to claim

  // --- a departure on the results follows the participants as they are now --------------------
  { m: 'transitionTo', a: ['results'] },
  { m: 'markDisconnected', a: [2] },
  { m: 'addParticipant', a: [4] },
  { g: 'host' },                                         // 1 still
  { m: 'peerLeft', a: [1] },
  { g: 'host' },                                         // 4, who can host since

  // --- a rejoin token is what Number() reads, and it reads no hex float nor a signed 0x ---------
  ...['0x2', '0X02', '0x1p1', '0x1.0p1', '0x.8p2', '0x1P+1', '0x2.', '+0x2', '0x'].map((rejoinToken) => (
    { m: 'claimablePeerIndex', a: [3, { rejoinToken }] })),
];

module.exports = { INIT, OPS };
