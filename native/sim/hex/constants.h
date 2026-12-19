// The rules' numbers. tests/fixtures/engine/vectors.jsonl pins every one of them, and
// the few the web pages need too (server/constants.js).
#pragma once

namespace hex {

inline constexpr int MAX_SPEED_LEVEL = 15;       // gravity stops speeding up here
inline constexpr int SOFT_DROP_MULTIPLIER = 20;  // when the controller names no speed
inline constexpr int MAX_DROPS_PER_TICK = 5;     // no teleporting after a hitch
inline constexpr double LOCK_DELAY_MS = 500;
inline constexpr int MAX_LOCK_RESETS = 10;
inline constexpr double LINE_CLEAR_DELAY_MS = 400;
inline constexpr double LOGIC_TICK_MS = 1000.0 / 60;

// An attack can be defended from launch. After flight and countdown it rises
// with the target's next lock.
inline constexpr double GARBAGE_FLIGHT_MS = 580;
inline constexpr double GARBAGE_COUNTDOWN_MS = 3000;
inline constexpr double GARBAGE_DELAY_MS = GARBAGE_FLIGHT_MS + GARBAGE_COUNTDOWN_MS;

inline constexpr int MAX_PLAYERS = 8;
inline constexpr int COUNTDOWN_SECONDS = 3;
inline constexpr double COUNTDOWN_STEP_MS = 1000;
inline constexpr double COUNTDOWN_GO_HOLD_MS = 500;

inline constexpr double SOFT_DROP_TIMEOUT_MS = 300;       // ends a soft drop whose release got lost
inline constexpr double HARD_DROP_MIN_INTERVAL_MS = 150;  // queued repeats are swallowed
inline constexpr double MAX_FRAME_DELTA_MS = 50;          // no catch-up after a stall

inline constexpr double LIVENESS_TIMEOUT_MS = 3000;
inline constexpr double LATE_JOINER_GRACE_MS = 5000;
// Without an echo of our own 1 Hz heartbeat the link is dead. Six beats, because with
// fastlanes the socket is nearly idle and one slow spike must not count.
inline constexpr double SELF_HEARTBEAT_DEAD_MS = 6000;

// Flat-top hexes in odd-q offset coordinates: an odd column sits half a hex lower.
// Nine columns take about 2.6 pieces a line, the pace of the classic ten by four.
inline constexpr int COLS = 9;
inline constexpr int BUFFER_ROWS = 4;  // hidden rows above the visible ones
inline constexpr int VISIBLE_ROWS = 15;
inline constexpr int TOTAL_ROWS = BUFFER_ROWS + VISIBLE_ROWS;

// Moves one INPUT message may ask for. The count comes off the wire, and more than
// this only pushes into the wall.
inline constexpr int INPUT_MAX_REPEAT = COLS - 1;

// Grid cells: 0 empty, 1..6 a piece type, 9 garbage.
inline constexpr int PIECE_TYPES = 6;
inline constexpr const char* PIECE_TYPE_NAMES[PIECE_TYPES + 1] = {"", "I3", "V3", "T3", "o", "d", "b"};
inline constexpr int GARBAGE_CELL = 9;

}  // namespace hex
