// Replays tests/fixtures/engine/vectors.jsonl, the tables and pure functions of
// the simulation, one case per line (scripts/gen-engine-corpus.mjs, vectors()).
// Every kind of case must occur, and a kind without a handler fails.

#include <cmath>
#include <cstdio>
#include <fstream>
#include <functional>
#include <map>
#include <stdexcept>
#include <string>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex/board.h"
#include "hex/canonical.h"
#include "hex/constants.h"
#include "hex/garbage.h"
#include "hex/piece.h"
#include "hex/randomizer.h"

using namespace hex;
using namespace hex::corpus;

namespace {

const char FILE_NAME[] = "/engine/vectors.jsonl";

int intOf(const Value& v, const char* k) { return int(v.find(k)->num); }

int typeOf(const Value& name) {
  for (int t = 1; t <= PIECE_TYPES; t++) {
    if (name.str == PIECE_TYPE_NAMES[t]) return t;
  }
  throw std::runtime_error("unknown piece type " + name.str);
}

Value pair(int a, int b) {
  Value v = Value::Arr();
  v.push(Value::Num(a));
  v.push(Value::Num(b));
  return v;
}

template <int N>
Value cellsValue(const List<Cell, N>& cells) {
  Value out = Value::Arr();
  for (const Cell& c : cells) out.push(pair(c.col, c.row));
  return out;
}

// `n` numbers from `next`.
Value numbers(int n, const std::function<double()>& next) {
  Value out = Value::Arr();
  for (int i = 0; i < n; i++) out.push(Value::Num(next()));
  return out;
}

void readGrid(const Value& text, Grid& grid) {
  for (int i = 0; i < TOTAL_ROWS * COLS; i++) grid[i / COLS][i % COLS] = uint8_t(text.str.at(size_t(i)) - '0');
}

Value gridValue(const Grid& grid) {
  std::string text;
  for (const auto& row : grid) {
    for (const uint8_t cell : row) text += char('0' + cell);
  }
  return Value::Str(text);
}

// `v` carries type, rot, anchorCol, anchorRow.
Piece readPiece(const Value& v) {
  Piece p;
  p.type = typeOf(*v.find("type"));
  p.rot = intOf(v, "rot");
  p.anchorCol = intOf(v, "anchorCol");
  p.anchorRow = intOf(v, "anchorRow");
  return p;
}

Value constantsValue() {
  Value v = Value::Obj();
  const auto num = [&](const char* name, double x) { v.set(name, Value::Num(x)); };
  num("MAX_SPEED_LEVEL", MAX_SPEED_LEVEL);
  num("SOFT_DROP_MULTIPLIER", SOFT_DROP_MULTIPLIER);
  num("LOCK_DELAY_MS", LOCK_DELAY_MS);
  num("MAX_LOCK_RESETS", MAX_LOCK_RESETS);
  num("LINE_CLEAR_DELAY_MS", LINE_CLEAR_DELAY_MS);
  num("MAX_DROPS_PER_TICK", MAX_DROPS_PER_TICK);
  num("LOGIC_TICK_MS", LOGIC_TICK_MS);
  num("GARBAGE_FLIGHT_MS", GARBAGE_FLIGHT_MS);
  num("GARBAGE_COUNTDOWN_MS", GARBAGE_COUNTDOWN_MS);
  num("GARBAGE_DELAY_MS", GARBAGE_DELAY_MS);
  num("MAX_PLAYERS", MAX_PLAYERS);
  num("COUNTDOWN_SECONDS", COUNTDOWN_SECONDS);
  num("COUNTDOWN_STEP_MS", COUNTDOWN_STEP_MS);
  num("COUNTDOWN_GO_HOLD_MS", COUNTDOWN_GO_HOLD_MS);
  num("SOFT_DROP_TIMEOUT_MS", SOFT_DROP_TIMEOUT_MS);
  num("HARD_DROP_MIN_INTERVAL_MS", HARD_DROP_MIN_INTERVAL_MS);
  num("MAX_FRAME_DELTA_MS", MAX_FRAME_DELTA_MS);
  num("LIVENESS_TIMEOUT_MS", LIVENESS_TIMEOUT_MS);
  num("LATE_JOINER_GRACE_MS", LATE_JOINER_GRACE_MS);
  num("SELF_HEARTBEAT_DEAD_MS", SELF_HEARTBEAT_DEAD_MS);
  num("COLS", COLS);
  num("TOTAL_ROWS", TOTAL_ROWS);
  num("BUFFER_ROWS", BUFFER_ROWS);
  num("VISIBLE_ROWS", VISIBLE_ROWS);
  num("INPUT_MAX_REPEAT", INPUT_MAX_REPEAT);
  num("GARBAGE_CELL", GARBAGE_CELL);
  Value table = Value::Obj(), names = Value::Arr(), ids = Value::Obj();
  for (int lines = 1; lines <= 3; lines++) table.set(std::to_string(lines), Value::Num(attackOf(lines)));
  for (int t = 1; t <= PIECE_TYPES; t++) {
    names.push(Value::Str(PIECE_TYPE_NAMES[t]));
    ids.set(PIECE_TYPE_NAMES[t], Value::Num(t));
  }
  v.set("GARBAGE_TABLE", std::move(table));
  v.set("PIECE_TYPES", std::move(names));
  v.set("PIECE_TYPE_TO_ID", std::move(ids));
  return v;
}

Value placement(const Piece& p) {
  Value v = Value::Obj();
  v.set("anchorCol", Value::Num(p.anchorCol));
  v.set("anchorRow", Value::Num(p.anchorRow));
  v.set("anchorY", Value::Num(p.anchorY));
  v.set("blocks", cellsValue(p.blocks()));
  return v;
}

// Updates of one logic frame until the piece moves down a row.
int framesPerRow(int level, int speed) {
  Board board(0, level);
  board.spawnPiece();
  const int row = board.piece.anchorRow;
  int frames = 0;
  while (board.piece.anchorRow == row && frames < 100) {
    if (speed) board.softDropStart(speed);
    Lock lock;
    board.tick(LOGIC_TICK_MS, lock);
    frames++;
  }
  return frames;
}

// Each handler fills in what its function answers for the inputs in `in`.
using Handler = std::function<void(const Value& in, Value& out)>;
const std::map<std::string, Handler> HANDLERS = {
    {"constants", [](const Value&, Value& out) { out.set("values", constantsValue()); }},
    {"rng", [](const Value& in, Value& out) {
      Mulberry32 rng{uint32_t(in.find("seed")->num)};
      out.set("u32", numbers(32, [&] { return rng.next(); }));
    }},
    {"bag", [](const Value& in, Value& out) {
      Randomizer bag;
      bag.rng.state = uint32_t(in.find("seed")->num);
      Value pieces = Value::Arr();
      for (int i = 0; i < 36; i++) pieces.push(Value::Str(PIECE_TYPE_NAMES[bag.next()]));
      out.set("pieces", std::move(pieces));
    }},
    {"gaps", [](const Value& in, Value& out) {
      Mulberry32 rng{uint32_t(in.find("seed")->num) ^ 0x47617262u};
      out.set("gaps", numbers(32, [&] { return rng.below(COLS); }));
    }},
    {"rotations", [](const Value& in, Value& out) {
      const int type = typeOf(*in.find("type"));
      Value cycle = Value::Arr();
      for (int rot = 0; rot < rotationCount(type); rot++) {
        const Shape& shape = shapeOf(type, rot);
        Value cells = Value::Arr();
        for (int i = 0; i < shape.count; i++) cells.push(pair(shape.cells[i].q, shape.cells[i].r));
        cycle.push(std::move(cells));
      }
      out.set("typeId", Value::Num(type));
      out.set("cells", std::move(cycle));
    }},
    {"kicks", [](const Value&, Value& out) {
      Value kicks = Value::Arr();
      for (const Cell& k : KICKS) kicks.push(pair(k.col, k.row));
      out.set("kicks", std::move(kicks));
    }},
    {"spawn", [](const Value& in, Value& out) {
      const int type = typeOf(*in.find("type"));
      Board board(0, 1);
      board.next[0] = uint8_t(type);
      board.spawnPiece();
      out.set("constructed", placement(Piece::spawn(type)));
      out.set("spawned", placement(board.piece));
    }},
    {"blocks", [](const Value& in, Value& out) { out.set("blocks", cellsValue(readPiece(in).blocks())); }},
    {"gravity", [](const Value& in, Value& out) {
      const int speed = in.find("speed")->type == Value::NUL ? 0 : intOf(in, "speed");
      int level = 0;
      out.set("frames", numbers(20, [&] { return framesPerRow(++level, speed); }));
    }},
    {"zigzag", [](const Value& in, Value& out) {
      Grid grid;
      readGrid(*in.find("grid"), grid);
      const Clears clears = findClears(grid);
      out.set("lines", Value::Num(clears.lines));
      out.set("cells", cellsValue(clears.cells));
      out.set("near", cellsValue(findNearClears(grid)));
    }},
    {"preview", [](const Value& in, Value& out) {
      Grid grid;
      readGrid(*in.find("grid"), grid);
      const Blocks ghost = readPiece(*in.find("piece")).blocks();
      const Clears clears = findClears(grid, &ghost);
      out.set("lines", Value::Num(clears.lines));
      out.set("cells", cellsValue(clears.cells));
    }},
    {"dropToFloor", [](const Value& in, Value& out) {
      Grid grid;
      readGrid(*in.find("grid"), grid);
      Piece piece = readPiece(*in.find("piece"));
      dropToFloor(grid, piece);
      out.set("anchorRow", Value::Num(piece.anchorRow));
    }},
    {"garbageGap", [](const Value& in, Value& out) {
      Board board;
      readGrid(*in.find("grid"), board.grid);
      board.applyGarbage(intOf(in, "lines"), intOf(in, "gap"));
      out.set("after", gridValue(board.grid));
    }},
};

Value recompute(const Value& in) {
  Value out = in;
  HANDLERS.at(in.find("kind")->str)(in, out);
  return out;
}

int replay(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) { std::fprintf(stderr, "cannot open %s\n", path.c_str()); return 2; }

  std::map<std::string, int> seen;
  int cases = 0, bad = 0;
  std::string text, err;
  while (std::getline(in, text)) {
    cases++;
    Value line;
    if (!read_line(text, line, &err)) {
      std::fprintf(stderr, "FAIL line %d: %s\n", cases, err.c_str());
      return 1;
    }
    const std::string& kind = line.find("kind")->str;
    seen[kind]++;
    if (!HANDLERS.count(kind)) {
      std::fprintf(stderr, "FAIL line %d: unknown kind %s\n", cases, kind.c_str());
      return 1;
    }
    const Value got = recompute(line);
    if (canonical_stringify(got) == text) continue;
    const Diff d = diff_val(line, got, "");
    if (++bad <= 10) {
      std::fprintf(stderr, "FAIL line %d (%s) at %s\n  recorded %s\n  computed %s\n", cases, kind.c_str(),
                   d.path.c_str(), d.expected.c_str(), d.actual.c_str());
    }
  }
  for (const auto& handler : HANDLERS) {
    if (seen[handler.first] > 0) continue;
    std::fprintf(stderr, "FAIL no %s case in the corpus\n", handler.first.c_str());
    bad++;
  }
  std::printf("engine vectors: %d cases, %d bad\n", cases, bad);
  return bad == 0 ? 0 : 1;
}

}  // namespace

int main(int argc, char** argv) {
  std::string fixtures, outDir;
  if (wants_record(argc, argv, &fixtures, &outDir))
    return record(fixtures + FILE_NAME, outDir + FILE_NAME, recompute);
  if (argc != 2) {
    std::fprintf(stderr, "usage: engine_vectors_check <fixtures> | --record <fixtures> --out=<dir>\n");
    return 2;
  }
  return replay(std::string(argv[1]) + FILE_NAME);
}
