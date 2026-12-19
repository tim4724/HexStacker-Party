// What the hands of the bench match do. The tape plays the same match every time,
// so a second engine without a surface runs it ahead of the filmed one and reads
// every press off the falling pieces. A swipe is known with all its columns
// before its first one.

const TICK_MS = 1000 / 60;        // the tape's
const SWIPE_GAP_MS = 100;         // the columns of one swipe follow each other faster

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
  let seats = null;
  for (let now = 0; now <= ms; now += TICK_MS) {
    core._hex_frame(now);
    const state = JSON.parse(core.UTF8ToString(core._hex_state()));
    state.seats.forEach((seat, player) => {
      const before = seats && seats[player].piece;
      if (!before) return;
      const action = pressOf(seats[player], seat);
      if (!action) return;
      const last = gestures.findLast((g) => g.player === player);
      if (last && action.startsWith('swipe') && last.action === action && state.elapsed - last.end < SWIPE_GAP_MS) {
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
  // Every piece of the tape goes down by a hard drop. A hold leaves the grid alone.
  if (!to || to.type !== from.type || to.anchorRow < from.anchorRow - 2) {
    return after.gridVersion === before.gridVersion ? 'hold' : 'hardDrop';
  }
  if (to.rot !== from.rot) return 'rotateCW';
  if (to.anchorCol !== from.anchorCol) return to.anchorCol < from.anchorCol ? 'swipeLeft' : 'swipeRight';
  return null;
}
