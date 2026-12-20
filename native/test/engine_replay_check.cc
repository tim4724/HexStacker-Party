// Replays every trace in tests/fixtures/engine/ against the simulation, op by op.
// Each line must come out byte for byte. A file is a header {"players","seed",
// "stateEvery",...}, then one line per op:
//
//   {"events":[...],"hash":"8 hex","op":[...],"state":{...}}
//
// `hash` is that of the full state after the op (hex/state_json.h). The state itself is
// on every stateEvery-th line and, in the scripted scenarios, on every line with events.
// Recording keeps it where the line had the key: a new case names the lines itself.
// `frame` lines also carry "commands", what the events since the previous frame op mean
// for the room. The ops (player ids are integers):
//
//   ["init"]                     spawns the first pieces
//   ["update", deltaMs]
//   ["frame", nowMs]             Game::frame: starts the clock, then updates by [0, 50]
//   ["resetClock"]
//   ["input", id, action]        left | right | rotate_cw | hard_drop | hold
//   ["soft", id, speed]          soft drop start; speed null keeps the current one
//   ["softEnd", id]
//   ["pause"] ["resume"]
//   ["rekey", oldId, newId]
//   ["seat", state]              loads a full state; the random streams go on
//   ["garbage", id, lines, gap]  pending on a live board at once
//
// The ai-* files are whole matches, played by a placement AI whose inputs were kept.
// tests/engine-corpus.test.js says what the files have to reach together.
//
// One process plays all files, then all again in reverse order with the match
// moved into a new Game every few ops: nothing may leak from one match into the
// next, and the dumped state has to be complete.
//
// Two things the corpus cannot say are checked on the way: no op allocates, and
// a board's gridVersion moves whenever its grid does (the renderer caches by it).

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <new>
#include <stdexcept>
#include <string>
#include <vector>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex/canonical.h"
#include "hex/game.h"
#include "hex/json_parse.h"
#include "hex/state_json.h"

static size_t allocations = 0;
void* operator new(size_t size) {
  allocations++;
  if (void* p = std::malloc(size ? size : 1)) return p;
  std::abort();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, size_t) noexcept { std::free(p); }

using namespace hex;
using namespace hex::corpus;
namespace fs = std::filesystem;

namespace {

Value cellsValue(const Cells& cells) {
  Value out = Value::Arr();
  for (const Cell& c : cells) {
    Value pair = Value::Arr();
    pair.push(Value::Num(c.col));
    pair.push(Value::Num(c.row));
    out.push(std::move(pair));
  }
  return out;
}

Value resultsValue(const SimEvent& e) {
  Value out = Value::Arr();
  for (const PlayerResult& r : e.results) {
    Value v = Value::Obj();
    v.set("playerId", Value::Num(r.playerId));
    v.set("alive", Value::Bool(r.alive));
    v.set("lines", Value::Num(r.lines));
    v.set("level", Value::Num(r.level));
    v.set("rank", Value::Num(r.rank));
    out.push(std::move(v));
  }
  return out;
}

Value typed(const char* type) {
  Value v = Value::Obj();
  v.set("type", Value::Str(type));
  return v;
}

// The fields an event shares with the command of the same name.
Value eventFields(const SimEvent& e, const char* type) {
  Value v = typed(type);
  switch (e.type) {
    case SimEvent::PIECE_LOCK:
      v.set("blocks", cellsValue(e.cells));
      v.set("typeId", Value::Num(e.pieceType));
      break;
    case SimEvent::LINE_CLEAR:
      v.set("clearCells", cellsValue(e.cells));
      v.set("lines", Value::Num(e.lines));
      break;
    case SimEvent::GARBAGE_CANCELLED:
      v.set("lines", Value::Num(e.lines));
      break;
    case SimEvent::GARBAGE_SENT:
      v.set("senderId", Value::Num(e.playerId));
      v.set("toId", Value::Num(e.toId));
      v.set("lines", Value::Num(e.lines));
      return v;
    case SimEvent::PLAYER_KO: break;
    case SimEvent::GAME_END:
      v.set("elapsed", Value::Num(e.elapsed));
      v.set("results", resultsValue(e));
      return v;
  }
  v.set("playerId", Value::Num(e.playerId));
  return v;
}

Value eventValue(const SimEvent& e) {
  static const char* const NAMES[] = {"piece_lock", "line_clear", "garbage_cancelled",
                                      "garbage_sent", "player_ko", "game_end"};
  Value v = eventFields(e, NAMES[e.type]);
  if (e.type == SimEvent::LINE_CLEAR) v.set("rows", Value::Arr());   // a dead field of the JS event
  return v;
}

Value commandValue(const Command& c, const SimEvent& e) {
  static const char* const NAMES[] = {"pieceLock", "lineClear", "playerState", "playerKO",
                                      "playerEliminated", "garbageCancelled", "garbageSent", "gameEnd"};
  if (c.type != Command::PLAYER_STATE) return eventFields(e, NAMES[c.type]);
  Value v = typed(NAMES[c.type]);
  v.set("playerId", Value::Num(c.playerId));
  if (c.lines) v.set("lines", Value::Num(*c.lines));
  v.set("alive", Value::Bool(c.alive));
  return v;
}

struct Painted { Grid grid; uint32_t version; };

struct Trace {
  std::unique_ptr<Game> game;
  Painted painted[MAX_PLAYERS];     // each board before the op
  std::vector<SimEvent> unframed;   // since the previous frame op

  explicit Trace(const Value& header) {
    std::vector<PlayerSpec> players;
    for (const Value& p : header.find("players")->arr) {
      players.push_back({int(p.find("id")->num), int(p.find("startLevel")->num)});
    }
    game = std::make_unique<Game>(players.data(), int(players.size()), uint32_t(header.find("seed")->num));
  }

  // Throws on an op this check does not know.
  void run(const std::vector<Value>& op) {
    const std::string& name = op[0].str;
    const auto num = [&](size_t i) { return op.at(i).num; };
    const auto id = [&](size_t i) { return int(op.at(i).num); };
    if (name == "init") return game->init();
    if (name == "update") return game->update(num(1));
    if (name == "frame") return game->frame(num(1));
    if (name == "resetClock") return game->resetFrameClock();
    if (name == "soft") return game->softDropStart(id(1), op.at(2).type == Value::NUL ? 0 : id(2));
    if (name == "softEnd") return game->softDropEnd(id(1));
    if (name == "pause") return game->pause();
    if (name == "resume") return game->resume();
    if (name == "rekey") return void(game->rekey(id(1), id(2)));
    if (name == "input") {
      static const char* const ACTIONS[] = {"left", "right", "rotate_cw", "hard_drop", "hold"};
      for (int i = 0; i < 5; i++) {
        if (op.at(2).str == ACTIONS[i]) return game->input(id(1), Input(i));
      }
    }
    if (name == "seat") {
      if (loadState(op.at(1), *game)) return;
      throw std::runtime_error("the state does not load");
    }
    if (name == "garbage") {
      Seat* seat = const_cast<Seat*>(game->find(id(1)));
      if (seat && seat->board.alive) seat->board.pending.push({id(2), id(3), 0, 0});
      return;
    }
    throw std::runtime_error("unknown op " + canonical_stringify(op[0]));
  }

  // The line as this build writes it.
  Value apply(const Value& line) {
    const std::vector<Value>& op = line.find("op")->arr;
    for (int i = 0; i < game->seatCount; i++) {
      const Board& b = game->seats[i].board;
      std::memcpy(painted[i].grid, b.grid, sizeof b.grid);
      painted[i].version = b.gridVersion;
    }
    const size_t before = allocations;
    run(op);
    if (allocations != before && op[0].str != "seat") throw std::runtime_error("the op allocated");
    for (int i = 0; i < game->seatCount; i++) {
      const Board& b = game->seats[i].board;
      if (b.gridVersion == painted[i].version && std::memcmp(painted[i].grid, b.grid, sizeof b.grid) != 0) {
        throw std::runtime_error("the grid changed under the same gridVersion");
      }
    }

    Value out = Value::Obj();
    Value events = Value::Arr();
    for (const SimEvent& e : game->events) {
      events.push(eventValue(e));
      unframed.push_back(e);
    }
    game->events.clear();
    if (op[0].str == "frame") {
      Value commands = Value::Arr();
      for (const SimEvent& e : unframed) {
        for (const Command& c : toCommands(*game, e)) commands.push(commandValue(c, e));
      }
      out.set("commands", std::move(commands));
      unframed.clear();
    }
    out.set("events", std::move(events));
    std::string state;
    dumpState(*game, state);
    out.set("hash", Value::Str(fnv1a_hex(state)));
    out.set("op", *line.find("op"));
    if (line.has("state")) out.set("state", json::parse(state.c_str()));
    return out;
  }

  // Into a new Game through the dumped state, plus what the state leaves out.
  void transplant() {
    std::string text;
    dumpState(*game, text);
    auto moved = std::make_unique<Game>(nullptr, 0, 0);
    if (!loadState(json::parse(text.c_str()), *moved)) throw std::runtime_error("its own state does not load");
    for (int i = 0; i < game->seatCount; i++) {
      moved->seats[i].board.randomizer.rng = game->seats[i].board.randomizer.rng;
    }
    moved->gapRng = game->gapRng;
    moved->prevFrameMs = game->prevFrameMs;
    game = std::move(moved);
  }
};

// False at the first difference.
bool replay(const fs::path& path, bool transplanting) {
  const std::string name = path.filename().string();
  std::ifstream in(path, std::ios::binary);
  std::string text, err;
  std::unique_ptr<Trace> trace;
  int n = 0;
  for (; std::getline(in, text); n++) {
    const auto fail = [&](const std::string& what) {
      std::fprintf(stderr, "FAIL %s:%d (op %d%s): %s\n", name.c_str(), n + 1, n - 1,
                   transplanting ? ", reverse pass" : "", what.c_str());
      return false;
    };
    Value line;
    if (!read_line(text, line, &err)) return fail(err);
    if (n == 0) {
      trace = std::make_unique<Trace>(line);
      continue;
    }
    try {
      const Value got = trace->apply(line);
      if (canonical_stringify(got) != text) {
        const Diff d = diff_val(line, got, "");
        std::string state;
        dumpState(*trace->game, state);
        return fail(canonical_stringify(*line.find("op")) + "\n  at       " + d.path + "\n  recorded " + d.expected +
                    "\n  replayed " + d.actual + "\n  state    " + state);
      }
      if (transplanting && n % 7 == 0) trace->transplant();
    } catch (const std::exception& e) {
      return fail(e.what());
    }
  }
  if (n < 2) {
    std::fprintf(stderr, "FAIL %s holds no trace\n", name.c_str());
    return false;
  }
  return true;
}

int recordFile(const fs::path& from, const fs::path& to) {
  std::unique_ptr<Trace> trace;
  return record(from.string(), to.string(), [&](const Value& line) {
    if (trace) return trace->apply(line);
    trace = std::make_unique<Trace>(line);
    return Value();
  });
}

}  // namespace

int main(int argc, char** argv) {
  std::string fixtures, outDir;
  const bool recording = wants_record(argc, argv, &fixtures, &outDir);
  if (!recording) {
    if (argc != 2) {
      std::fprintf(stderr, "usage: engine_replay_check <fixtures> | --record <fixtures> --out=<dir>\n");
      return 2;
    }
    fixtures = argv[1];
  }

  std::vector<fs::path> files;
  std::error_code err;
  for (const auto& entry : fs::directory_iterator(fs::path(fixtures) / "engine", err)) {
    const fs::path& path = entry.path();
    if (path.extension() == ".jsonl" && path.filename() != "vectors.jsonl") files.push_back(path);
  }
  if (files.empty()) {
    std::fprintf(stderr, "FAIL no traces in %s/engine\n", fixtures.c_str());
    return 1;
  }
  std::sort(files.begin(), files.end());

  int bad = 0;
  if (recording) {
    for (const fs::path& path : files) bad += recordFile(path, fs::path(outDir) / "engine" / path.filename()) != 0;
    return bad ? 1 : 0;
  }
  for (const fs::path& path : files) bad += !replay(path, false);
  std::reverse(files.begin(), files.end());
  for (const fs::path& path : files) bad += !replay(path, true);
  std::printf("engine traces: %zu files, twice, %d bad\n", files.size(), bad);
  return bad ? 1 : 0;
}
