// The colours of the game screen, 0xRRGGBB. The source of truth is
// public/shared/theme.js: tests/palette-consistency.test.js holds every
// constant here to it and fails on one it does not know.
#pragma once

#include <cstdint>

#include "hex/quads.h"

namespace hex {
namespace theme {

// By cell id: 1 to 6 are the pieces, 9 is garbage.
constexpr uint32_t TILE_COLORS[10] = {
    0x000000, 0xFF7666, 0x40DFC7, 0xFFCF55, 0xAC95FF, 0xA2E66C, 0xFF91C9, 0, 0, 0x8995AE};
// The lit tubes of the neon tier, by cell id. Garbage keeps its gray.
constexpr uint32_t NEON_COLORS[10] = {
    0x000000, 0xFF2441, 0x00FFE1, 0xFFCD00, 0x9853FF, 0x83FF00, 0xFF129A, 0, 0, 0x8995AE};
// By the player's colour slot.
constexpr uint32_t PLAYER_COLORS[8] = {
    0xFF6B6B, 0xFF8C42, 0xFFE066, 0x7BED6F, 0x4ECDC4, 0x5B7FFF, 0xA78BFA, 0xF178D8};

constexpr uint32_t BG_PRIMARY = 0x141C33;      // page, and the dim over a board
constexpr uint32_t BG_BOARD = 0x090F20;        // plate
constexpr uint32_t BG_NEON_BOARD = 0x000000;   // plate of the neon tier
constexpr uint32_t BG_NEON_GRID = 0x1E2739;    // its cell outlines
constexpr uint32_t BG_CARD = 0x233050;         // sockets, trays
constexpr uint32_t TEXT_PRIMARY = 0xFFF5DF;
constexpr uint32_t TEXT_SECONDARY = 0xB7C4DF;
constexpr uint32_t TEXT_WHITE = 0xFFFFFF;
constexpr uint32_t ACCENT_SECONDARY = 0xFF8C42;
constexpr uint32_t KO_TEXT = 0xFF4444;
constexpr uint32_t NEAR_CLEAR = 0xFFF5DF;
constexpr uint32_t TRIPLE = 0xFFE066;

constexpr double OVERLAY_OPACITY = 0.75;       // the dim over a board
constexpr double BLOCK_GAP = 0.03;             // half the gap between tiles, of a cell

// A board's tile style, by its player's level.
constexpr int PILLOW_LEVEL = 6, NEON_LEVEL = 11;
enum class Tier { Normal, Pillow, Neon };
constexpr Tier styleTier(int level) {
  return level >= NEON_LEVEL ? Tier::Neon : level >= PILLOW_LEVEL ? Tier::Pillow : Tier::Normal;
}
static_assert(styleTier(PILLOW_LEVEL) == Tier::Pillow && styleTier(NEON_LEVEL) == Tier::Neon);

inline Color color(uint32_t rgb, float opacity = 1) {
  return Color::rgb(uint8_t(rgb >> 16), uint8_t(rgb >> 8), uint8_t(rgb), opacity);
}

}  // namespace theme
}  // namespace hex
