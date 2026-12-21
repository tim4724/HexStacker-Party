// What the hands of a recorded match do. The tape plays the same match every time,
// so a second engine without a surface runs it ahead of the filmed one and reads
// every press off the falling pieces. A swipe is known with all its columns
// before its first one.

const TICK_MS = 1000 / 60;        // the tape's
const GAP_MS = 100;               // the columns of one swipe follow each other faster
const SOFT_ROW_MS = 90;           // and the rows of a soft drop. Gravity takes longer for one

// [{ player, action, count, at, end }] for `ms` of `fixture` from its `t` on, in
// the game's own time (state().elapsed).
export async function readGestures(fixture, ms) {
  const core = await window.createHexCore({ locateFile: (name) => '/display/engine/' + name });
  const send = (json, call) => {
    const bytes = new TextEncoder().encode(JSON.stringify(json) + '\0');
    const at = core._malloc(bytes.length);
    core.HEAPU8.set(bytes, at);
    if (!call(at)) throw new Error(core.UTF8ToString(core._hex_error()));
    core._free(at);
  };
  send({ platform: 'web', relayUrl: 'wss://offline', baseUrl: location.origin, entropy: '0'.repeat(64) }, core._hex_boot);
  send({ ...fixture, replay: true }, core._hex_fixture);

  const gestures = [];
  const fell = [];                // when the piece of each seat last sank a row
  let seats = null;
  for (let now = 0; now <= ms; now += TICK_MS) {
    core._hex_frame(now);
    const state = JSON.parse(core.UTF8ToString(core._hex_state()));
    state.seats.forEach((seat, player) => {
      const before = seats && seats[player].piece;
      if (!before) return;
      let action = pressOf(seats[player], seat);
      if (!action && seat.piece.anchorRow > before.anchorRow) {
        if (state.elapsed - fell[player] < SOFT_ROW_MS) action = 'softDrop';
        fell[player] = state.elapsed;
      }
      if (!action) return;
      const last = gestures.findLast((g) => g.player === player);
      const drags = action === 'softDrop' || action.startsWith('swipe');
      if (last && drags && last.action === action && state.elapsed - last.end < GAP_MS) {
        last.count++;
        last.end = state.elapsed;
      } else {
        gestures.push({ player, action, count: 1, at: state.elapsed, end: state.elapsed });
      }
    });
    seats = state.seats;
  }
  return gestures;
}

function pressOf(before, after) {
  const from = before.piece, to = after.piece;
  // Every piece of the tape ends in a hard drop, so only that one touches the grid.
  if (!to || after.gridVersion !== before.gridVersion) return 'hardDrop';
  // A swipe lifts the anchor by a row at most and a turn by two. More is a hold.
  if (to.type !== from.type || to.anchorRow < from.anchorRow - (to.rot === from.rot ? 1 : 2)) return 'hold';
  if (to.rot !== from.rot) return 'rotateCW';
  if (to.anchorCol !== from.anchorCol) return to.anchorCol < from.anchorCol ? 'swipeLeft' : 'swipeRight';
  return null;
}
