// Records composite/tapes.json, the matches the clips are cut from: `npm run ad:tape`.
//
// An AI plays each of them on the real rules at the pace of a thumb. Of many seeds the
// stretch is kept that has the most going on in it. The ops are those of
// native/session/hex/bench_tape.inc.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <future>
#include <string>
#include <vector>

#include "hex/game.h"

using namespace hex;

struct Shot {
  const char* name;
  int players, level, softDrop;
  double seconds;       // how long the clip is
  double from, to;      // the part every edit shows
  int topLevel;         // the last one of the style tier
};
// The soft drop falls at 12 to 20 rows a second, whatever the level.
constexpr Shot SHOTS[] = {
    {"duel", 2, 3, 4, 8.2, 2.7, 7.2, 5},
    {"normal4p", 4, 3, 4, 7, 2.5, 6.1, 5},
    {"pillow4p", 4, 8, 2, 6, 1.6, 5.2, 10},
    {"neon4p", 4, 12, 2, 5.5, .9, 4.5, 15},
    {"phones", 4, 3, 4, 3.7, .2, 2.4, 5},   // the phones leave at the end of it
    {"rounded", 4, 8, 2, 4.6, .2, 3.8, 10},
    {"neon", 4, 12, 2, 4.6, .2, 3.8, 15},
};

constexpr int SEEDS = 3000, TICKS = 75 * 60, FIRST = 20 * 60;
constexpr int SOFT = 5, WAIT = 6;

struct Weights { int lines[4], holes, height, bump, well, wellCol, panicHeight; };
constexpr Weights STEADY = {{0, 100, 250, 500}, 30, 5, 3, 0, -1, 99};
// Keeps the right edge open for doubles and triples: the garbage sender.
constexpr Weights STACKER = {{0, 0, 300, 900}, 30, 2, 3, 40, COLS - 1, 11};

int score(const Board& board, const Piece& piece, const Weights& w) {
  Grid grid;
  std::copy_n(&board.grid[0][0], TOTAL_ROWS * COLS, &grid[0][0]);
  int inWell = 0;
  for (const Cell& c : piece.blocks()) {
    if (c.row < 0) return -100000;
    grid[c.row][c.col] = 1;
    inWell += c.col == w.wellCol;
  }
  Clears clears = findClears(grid);
  std::sort(clears.cells.begin(), clears.cells.end(), [](Cell a, Cell b) { return a.row < b.row; });
  for (const Cell& c : clears.cells) {
    for (int r = c.row; r > 0; r--) grid[r][c.col] = grid[r - 1][c.col];
    grid[0][c.col] = 0;
  }
  int holes = 0, highest = 0, bumps = 0, before = 0;
  for (int col = 0; col < COLS; col++) {
    int top = 0;
    while (top < TOTAL_ROWS && !grid[top][col]) top++;
    for (int r = top; r < TOTAL_ROWS; r++) holes += !grid[r][col];
    const int height = TOTAL_ROWS - top;
    highest = std::max(highest, height);
    if (col && col != w.wellCol && col - 1 != w.wellCol) bumps += std::abs(height - before);
    before = height;
  }
  return w.lines[std::min(clears.lines, 3)] - holes * w.holes - highest * w.height - bumps * w.bump -
         (clears.lines < 2 ? inWell * w.well : 0);
}

struct Placement { int score = -1000000, turns = 0, columns = 0; };

Placement best(const Board& board, const Weights& weights) {
  const Weights& w = board.stackHeight() >= weights.panicHeight ? STEADY : weights;
  Placement found;
  Board turned = board;
  for (int turns = 0; turns < rotationCount(board.piece.type); turns++) {
    if (turns) {
      const int rot = turned.piece.rot;
      turned.rotateCW();
      if (turned.piece.rot == rot) break;
    }
    for (const int dir : {-1, 1}) {
      Board moved = turned;
      for (int n = 0; n < COLS; n++) {
        const int col = moved.piece.anchorCol;
        if (n) moved.move(dir);
        if (n && moved.piece.anchorCol == col) break;
        Piece piece = moved.piece;
        dropToFloor(moved.grid, piece);
        const int s = score(moved, piece, w);
        if (s > found.score) found = {s, turns, dir * n};
      }
    }
  }
  return found;
}

struct Hand {
  Mulberry32 rng;
  Weights weights;
  int pace;              // ticks this player is slower than the fastest
  bool planned = false, turning = false, soft = false, held = false;
  Placement plan;
  int wait = 0, softLeft = 0;

  int between(int low, int high) { return low + rng.below(high - low + 1); }

  // The op of this tick, -1 for none.
  int act(const Board& board) {
    if (!board.alive || !board.piece.type) return -1;
    if (!planned) {
      planned = true;
      turning = true;
      plan = {};
      wait = between(14, 24) + pace;
    }
    if (wait-- > 0) return -1;
    if (turning) {   // it has looked at the piece
      turning = false;
      if (!held && !board.holdUsed && rng.below(100) < 6) {
        held = true;
        planned = false;
        return int(Input::HOLD);
      }
      held = false;
      plan = best(board, weights);
      soft = rng.below(100) < 45;
      softLeft = between(20, 40);
    }
    if (plan.turns) {
      plan.turns--;
      wait = between(9, 13);
      return int(Input::ROTATE_CW);
    }
    if (plan.columns) {
      const Input input = plan.columns < 0 ? Input::LEFT : Input::RIGHT;
      plan.columns -= plan.columns < 0 ? -1 : 1;
      wait = plan.columns ? 3 : between(10, 16);
      return int(input);
    }
    // Held until shortly above the floor, then flicked down.
    Piece floor = board.piece;
    dropToFloor(board.grid, floor);
    if (soft && softLeft > 0 && floor.anchorRow - board.piece.anchorRow > 2) {
      wait = 5;
      softLeft -= 6;
      return SOFT;
    }
    planned = false;
    return int(Input::HARD_DROP);
  }
};

struct Tick { std::vector<uint8_t> ops; int drops = 0, clears = 0, lines = 0, sent = 0, risen = 0; bool bad = false; int low = 0, high = 0, level = 0; };

std::vector<Tick> play(const Shot& shot, uint32_t seed) {
  PlayerSpec seats[MAX_PLAYERS];
  for (int i = 0; i < shot.players; i++) seats[i] = {i + 1, shot.level};
  Game game(seats, shot.players, seed);
  game.init();
  std::vector<Hand> hands;
  for (int i = 0; i < shot.players; i++) hands.push_back({{seed * 31 + uint32_t(i)}, i % 2 ? STEADY : STACKER, i * 2});

  std::vector<Tick> ticks;
  while (int(ticks.size()) < TICKS && !game.ended && game.aliveCount == shot.players) {
    Tick tick;
    for (int i = 0; i < shot.players; i++) {
      const int op = hands[i].act(game.seats[i].board);
      if (op < 0) continue;
      tick.ops.push_back(uint8_t(i << 3 | op));
      if (op == SOFT) game.softDropStart(i + 1, shot.softDrop);
      else game.input(i + 1, Input(op));
      tick.drops += op == int(Input::HARD_DROP);
    }
    int pending[MAX_PLAYERS], locks = 0;
    for (int i = 0; i < shot.players; i++) {
      pending[i] = 0;
      for (const GarbageBatch& g : game.seats[i].board.pending) pending[i] += g.lines;
    }
    game.update(LOGIC_TICK_MS);
    for (const SimEvent& e : game.events) {
      locks += e.type == SimEvent::PIECE_LOCK;
      tick.clears += e.type == SimEvent::LINE_CLEAR;
      if (e.type == SimEvent::LINE_CLEAR) tick.lines += e.lines;
      tick.sent += e.type == SimEvent::GARBAGE_SENT;
    }
    game.events.clear();
    // gestures.js takes every lock for a flick.
    tick.bad = locks != tick.drops;
    tick.low = TOTAL_ROWS;
    for (int i = 0; i < shot.players; i++) {
      int after = 0;
      const Board& board = game.seats[i].board;
      for (const GarbageBatch& g : board.pending) after += g.lines;
      tick.risen += after < pending[i];
      tick.low = std::min(tick.low, board.stackHeight());
      tick.high = std::max(tick.high, board.stackHeight());
      tick.level = std::max(tick.level, board.level());
    }
    ticks.push_back(std::move(tick));
  }
  return ticks;
}

double rate(const Shot& shot, const std::vector<Tick>& ticks, int start) {
  const int length = int(shot.seconds * 60), from = start + int(shot.from * 60), to = start + int(shot.to * 60);
  double points = 0;
  int sent = 0, risen = 0, clears = 0;
  for (int i = start; i < start + length; i++) {
    const Tick& t = ticks[size_t(i)];
    if (t.bad || t.level > shot.topLevel || t.high > 13 || t.low < 3) return -1;
    const bool shown = i >= from && i < to;
    points += (t.drops + 3 * t.lines + 2 * std::min(t.sent, 1) + 3 * t.risen) * (shown ? 2 : 1);
    if (shown) sent += t.sent, risen += t.risen, clears += t.clears;
  }
  if (!sent || !risen || clears < 2) return -1;
  const Tick& first = ticks[size_t(start)];
  return points + 1.5 * (first.low + first.high);   // rather built-up boards
}

struct Take { double points = -1; uint32_t seed = 0; int start = 0; };

Take search(const Shot& shot) {
  Take top;
  for (uint32_t seed = 1; seed <= SEEDS; seed++) {
    const auto ticks = play(shot, seed);
    for (int i = FIRST; i + int(shot.seconds * 60) < int(ticks.size()); i += 6) {
      const double points = rate(shot, ticks, i);
      if (points > top.points) top = {points, seed, i};
    }
  }
  return top;
}

int main() {
  std::vector<std::future<Take>> takes;
  for (const Shot& shot : SHOTS) takes.push_back(std::async(std::launch::async, search, std::cref(shot)));
  std::string out = "{\n";
  for (size_t k = 0; k < takes.size(); k++) {
    const Shot& shot = SHOTS[k];
    const auto [points, seed, start] = takes[k].get();
    if (points < 0) return std::fprintf(stderr, "%s: nothing happens in any match\n", shot.name), 1;

    const auto ticks = play(shot, seed);
    const int end = std::min(int(ticks.size()), start + int((shot.seconds + 1) * 60));
    int drops = 0, clears = 0, lines = 0, sent = 0, risen = 0;
    for (int i = start; i < start + int(shot.seconds * 60); i++) {
      const Tick& t = ticks[size_t(i)];
      drops += t.drops, clears += t.clears, lines += t.lines, sent += t.sent, risen += t.risen;
    }
    std::fprintf(stderr, "%-9s seed %u at %.1f s: %d pieces, %d clears of %d lines, %d attacks, %d rises, stacks %d-%d, level %d\n",
                 shot.name, seed, start / 60., drops, clears, lines, sent, risen, ticks[size_t(start)].low, ticks[size_t(start)].high,
                 ticks[size_t(start)].level);

    std::string ops;
    int wait = 0;
    const auto flush = [&] {
      for (; wait > 0; wait -= 32) ops += std::to_string((std::min(wait, 32) - 1) << 3 | WAIT) + ",";
      wait = 0;
    };
    for (int i = 0; i < end; i++, wait++) {
      for (const uint8_t op : ticks[size_t(i)].ops) flush(), ops += std::to_string(op) + ",";
    }
    ops.pop_back();
    out += "  \"" + std::string(shot.name) + "\": {\"players\": " + std::to_string(shot.players) + ", \"level\": " + std::to_string(shot.level) +
           ", \"t\": " + std::to_string(start * 1000 / 60) + ", \"seed\": " + std::to_string(seed) + ", \"softDrop\": " +
           std::to_string(shot.softDrop) + ",\n    \"tape\": [" + ops + "]},\n";
  }
  out.erase(out.size() - 2, 1);
  std::fputs((out + "}\n").c_str(), stdout);
}
