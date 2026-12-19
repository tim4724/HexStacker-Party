// A match: up to eight boards on one piece sequence, the garbage between them,
// the frame clock, and the events all of it produces.
#pragma once

#include <cstdint>
#include <optional>

#include "hex/board.h"
#include "hex/constants.h"
#include "hex/garbage.h"
#include "hex/list.h"
#include "hex/randomizer.h"

namespace hex {

struct PlayerSpec { int id; int startLevel; };

struct PlayerResult { int playerId; bool alive; int lines; int level; int rank; };

struct SimEvent {
  enum Type { PIECE_LOCK, LINE_CLEAR, GARBAGE_CANCELLED, GARBAGE_SENT, PLAYER_KO, GAME_END };
  Type type = PIECE_LOCK;
  int playerId = 0;                          // the sender of GARBAGE_SENT; unused by GAME_END
  int toId = 0;                              // GARBAGE_SENT
  int lines = 0;                             // LINE_CLEAR and both garbage events
  int pieceType = 0;                         // PIECE_LOCK
  Cells cells;                               // PIECE_LOCK, LINE_CLEAR: visible rows
  double elapsed = 0;                        // GAME_END
  List<PlayerResult, MAX_PLAYERS> results;   // GAME_END, best first
};

enum class Input { LEFT, RIGHT, ROTATE_CW, HARD_DROP, HOLD };

struct Seat {
  int id = 0;
  Board board;
  GarbageBatches queue;            // in flight or counting down towards this seat
  double hardDropCooldownMs = 0;
  bool koEmitted = false;          // a board that died from an input owes its KO until the next update
};

struct Game {
  Seat seats[MAX_PLAYERS];         // roster order
  int seatCount = 0;
  int aliveCount = 0;
  bool ended = false, paused = false;
  double elapsed = 0;
  Mulberry32 gapRng;
  std::optional<double> prevFrameMs;

  // In the order they happened; the reader clears them. One frame and the inputs
  // before it make nine per seat and a GAME_END at most.
  List<SimEvent, 9 * MAX_PLAYERS + 1> events;

  Game(const PlayerSpec* players, int count, uint32_t seed);

  // Spawns the first pieces.
  void init();
  void pause();
  void resume();

  // Inputs for an unknown id, a dead board or an ended match do nothing. They are
  // taken while paused: whoever calls decides that.
  void input(int playerId, Input action);
  void softDropStart(int playerId, int speed);   // speed 0 keeps the current one
  void softDropEnd(int playerId);

  void update(double deltaMs);

  // update() by the time since the previous call, MAX_FRAME_DELTA_MS at most. The
  // first call, and the first after a reset, only starts the clock.
  void frame(double nowMs);
  void resetFrameClock() { prevFrameMs.reset(); }

  // A returning player takes their seat over under a new id. False when nothing
  // changed: the old id is unknown, or the new one already has a seat.
  bool rekey(int oldId, int newId);

  const Seat* find(int playerId) const;

 private:
  Seat* playing(int playerId);
  SimEvent& emit(SimEvent::Type type, int playerId);
  void locked(Seat& seat, const Lock& lock);
  void cleared(Seat& seat, const Lock& lock);
  void knockOut(Seat& seat);
  void moveGarbage(double deltaMs);
  void checkEnd();
};

// What an event means for the room and the controllers.
struct Command {
  enum Type {
    PIECE_LOCK, LINE_CLEAR, PLAYER_STATE, PLAYER_KO, PLAYER_ELIMINATED,
    GARBAGE_CANCELLED, GARBAGE_SENT, GAME_END
  };
  Type type;
  // PLAYER_STATE; every other command carries its event's own fields.
  int playerId = 0;
  std::optional<int> lines = {};
  bool alive = false;
};
using Commands = List<Command, 3>;

// Read after the frame's update: a PLAYER_STATE reports the seat as it is now.
Commands toCommands(const Game& game, const SimEvent& event);

}  // namespace hex
