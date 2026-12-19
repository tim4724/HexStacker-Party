#include "hex/game.h"

#include <algorithm>

namespace hex {

Game::Game(const PlayerSpec* players, int count, uint32_t seed) : seatCount(count), aliveCount(count) {
  for (int i = 0; i < count; i++) {
    seats[i].id = players[i].id;
    seats[i].board = Board(seed, players[i].startLevel);   // one seed: everybody gets the same pieces
  }
  gapRng.state = seed ^ 0x47617262u;
}

void Game::init() {
  elapsed = 0;
  for (int i = 0; i < seatCount; i++) seats[i].board.spawnPiece();
}

void Game::pause() { if (!ended) paused = true; }
void Game::resume() { if (!ended) paused = false; }

const Seat* Game::find(int playerId) const {
  for (int i = 0; i < seatCount; i++) {
    if (seats[i].id == playerId) return &seats[i];
  }
  return nullptr;
}

Seat* Game::playing(int playerId) {
  Seat* seat = const_cast<Seat*>(find(playerId));
  return seat && seat->board.alive && !ended ? seat : nullptr;
}

bool Game::rekey(int oldId, int newId) {
  if (!find(oldId) || find(newId)) return false;
  const_cast<Seat*>(find(oldId))->id = newId;
  return true;
}

SimEvent& Game::emit(SimEvent::Type type, int playerId) {
  events.push(SimEvent());
  SimEvent& e = events[events.count - 1];
  e.type = type;
  e.playerId = playerId;
  return e;
}

// ---- inputs ------------------------------------------------------------------

void Game::input(int playerId, Input action) {
  Seat* seat = playing(playerId);
  if (!seat) return;
  Board& board = seat->board;
  switch (action) {
    case Input::LEFT: board.move(-1); break;
    case Input::RIGHT: board.move(1); break;
    case Input::ROTATE_CW: board.rotateCW(); break;
    case Input::HOLD: board.holdPiece(); break;
    case Input::HARD_DROP: {
      if (seat->hardDropCooldownMs > 0) break;
      seat->hardDropCooldownMs = HARD_DROP_MIN_INTERVAL_MS;
      Lock lock;
      if (board.hardDrop(lock)) locked(*seat, lock);
      break;
    }
  }
}

void Game::softDropStart(int playerId, int speed) {
  if (Seat* seat = playing(playerId)) seat->board.softDropStart(speed);
}

void Game::softDropEnd(int playerId) {
  if (Seat* seat = playing(playerId)) seat->board.softDropEnd();
}

// ---- time --------------------------------------------------------------------

void Game::frame(double nowMs) {
  const double deltaMs = prevFrameMs ? std::clamp(nowMs - *prevFrameMs, 0.0, MAX_FRAME_DELTA_MS) : 0;
  prevFrameMs = nowMs;
  if (deltaMs > 0) update(deltaMs);
}

void Game::update(double deltaMs) {
  if (ended || paused) return;
  elapsed += deltaMs;
  for (int i = 0; i < seatCount; i++) {
    seats[i].hardDropCooldownMs = std::max(0.0, seats[i].hardDropCooldownMs - deltaMs);
  }
  for (int i = 0; i < seatCount; i++) {
    Seat& seat = seats[i];
    if (seat.board.alive) {
      Lock lock;
      if (seat.board.tick(deltaMs, lock)) locked(seat, lock);
    }
    if (!seat.board.alive && !seat.koEmitted) knockOut(seat);
  }
  moveGarbage(deltaMs);
  checkEnd();
}

void Game::locked(Seat& seat, const Lock& lock) {
  SimEvent& e = emit(SimEvent::PIECE_LOCK, seat.id);
  e.pieceType = lock.type;
  for (const Cell& c : lock.blocks) e.cells.push(c);
  if (lock.lines > 0) cleared(seat, lock);
}

void Game::knockOut(Seat& seat) {
  seat.koEmitted = true;
  aliveCount--;
  emit(SimEvent::PLAYER_KO, seat.id);
}

// ---- garbage -----------------------------------------------------------------

// Every cleared line first cancels one of the player's own incoming lines: those
// pending on the board, then those in flight. Only the latter weaken the attack.
void Game::cleared(Seat& seat, const Lock& lock) {
  SimEvent& clear = emit(SimEvent::LINE_CLEAR, seat.id);
  clear.lines = lock.lines;
  clear.cells = lock.clearCells;

  int defence = lock.lines;
  const int onBoard = cancelGarbage(seat.board.pending, defence);
  const int inFlight = cancelGarbage(seat.queue, defence);
  if (onBoard + inFlight > 0) emit(SimEvent::GARBAGE_CANCELLED, seat.id).lines = onBoard + inFlight;

  const int attack = attackOf(lock.lines) - inFlight;
  if (attack <= 0) return;

  // The lowest stack is the target, the earlier seat on a tie.
  Seat* target = nullptr;
  int lowest = TOTAL_ROWS + 1;
  for (int i = 0; i < seatCount; i++) {
    if (&seats[i] == &seat || !seats[i].board.alive) continue;
    const int height = seats[i].board.stackHeight();
    if (height < lowest) {
      lowest = height;
      target = &seats[i];
    }
  }
  if (!target) return;
  target->queue.push({attack, gapRng.below(COLS), int(&seat - seats), GARBAGE_DELAY_MS});

  SimEvent& sent = emit(SimEvent::GARBAGE_SENT, seat.id);
  sent.toId = target->id;
  sent.lines = attack;
}

void Game::moveGarbage(double deltaMs) {
  for (int i = 0; i < seatCount; i++) {
    Seat& seat = seats[i];
    int kept = 0;
    for (GarbageBatch& g : seat.queue) {
      g.msLeft -= deltaMs;
      if (g.msLeft > 0) {
        seat.queue[kept++] = g;
      } else if (seat.board.alive) {
        seat.board.pending.push(g);
      }
    }
    seat.queue.count = kept;
  }
}

// ---- the end -----------------------------------------------------------------

// The last one standing wins; alone, the match lasts as long as the board.
void Game::checkEnd() {
  if (seatCount == 0 || aliveCount > (seatCount == 1 ? 0 : 1)) return;
  ended = true;

  SimEvent& end = emit(SimEvent::GAME_END, 0);
  end.elapsed = elapsed;
  // Alive first, then by lines, then in roster order. Insertion sort: it is
  // stable, and std::stable_sort may allocate.
  const auto better = [](const PlayerResult& a, const PlayerResult& b) {
    return a.alive != b.alive ? a.alive : a.lines > b.lines;
  };
  for (int i = 0; i < seatCount; i++) {
    const Board& b = seats[i].board;
    end.results.push({seats[i].id, b.alive, b.lines, b.level(), 0});
    for (int j = i; j > 0 && better(end.results[j], end.results[j - 1]); j--) {
      std::swap(end.results[j], end.results[j - 1]);
    }
  }
  for (int i = 0; i < seatCount; i++) end.results[i].rank = i + 1;
}

Commands toCommands(const Game& game, const SimEvent& event) {
  Commands out;
  switch (event.type) {
    case SimEvent::PIECE_LOCK: out.push({Command::PIECE_LOCK}); break;
    case SimEvent::LINE_CLEAR:
      out.push({Command::LINE_CLEAR});
      if (const Seat* seat = game.find(event.playerId)) {
        out.push({Command::PLAYER_STATE, seat->id, seat->board.lines, seat->board.alive});
      }
      break;
    case SimEvent::PLAYER_KO:
      out.push({Command::PLAYER_KO});
      out.push({Command::PLAYER_STATE, event.playerId, std::nullopt, false});
      out.push({Command::PLAYER_ELIMINATED});
      break;
    case SimEvent::GARBAGE_CANCELLED: out.push({Command::GARBAGE_CANCELLED}); break;
    case SimEvent::GARBAGE_SENT: out.push({Command::GARBAGE_SENT}); break;
    case SimEvent::GAME_END: out.push({Command::GAME_END}); break;
  }
  return out;
}

}  // namespace hex
