// Everything the scene draws from: one plain struct per frame. abi/hex_core.cc
// fills it from the session, scene_check from a corpus line.
#pragma once

#include <cstddef>
#include <string_view>

#include "hex/constants.h"

namespace hex {

struct Game;
struct SimEvent;

enum class Screen { Lobby, Game, Results };

struct SeatView {
  int id = 0;
  std::string_view name;
  int color = 0;               // slot in PLAYER_COLORS
  int level = 1;               // until the match starts; then the board counts its own
  bool disconnected = false;
  std::string_view claimUrl;   // what the rejoin QR code says; empty while there is no code
};

struct SceneInput {
  // The surface, as hex_surface was told: device pixels, and device pixels per layout unit.
  double widthPx = 0, heightPx = 0, scale = 1, safeL = 0, safeT = 0, safeR = 0, safeB = 0;

  Screen screen = Screen::Lobby;
  // Null before the match: empty wells, no timer. Not read on the results screen,
  // which shows the boards as they were last drawn.
  const Game* game = nullptr;
  int seatCount = 0;
  SeatView seats[MAX_PLAYERS];   // board order; the game has the same seats in the same order

  double fxMs = 0;               // the clock of every effect; stands still while the room is frozen
  bool reducedMotion = false;
  bool hideTimer = false;        // trailer captures
  bool ambient = false;          // falling pieces behind the lobby
  int winnerId = -1;             // on entering results: whose board bursts, -1 for nobody's
  const SimEvent* events = nullptr;   // since the last build
  size_t eventCount = 0;
};

}  // namespace hex
