#include "hex/state_json.h"


#include "hex/jsonnum.h"

namespace hex {

// ---- dump: keys are written in sorted order ----------------------------------

namespace {

struct Writer {
  std::string& out;

  // Opens the next member: `{"key":` first in an object, `,"key":` after that.
  void key(const char* name) {
    out += out.back() == '{' ? "\"" : ",\"";
    out += name;
    out += "\":";
  }
  void num(const char* name, double v) { key(name); js_number_into(v, out); }
  void boolean(const char* name, bool v) { key(name); out += v ? "true" : "false"; }
  void type(int t) { out += '"'; out += PIECE_TYPE_NAMES[t]; out += '"'; }

  template <class T, int N, class F>
  void list(const char* name, const List<T, N>& items, F write) {
    key(name);
    out += '[';
    for (int i = 0; i < items.count; i++) {
      if (i) out += ',';
      write(items[i]);
    }
    out += ']';
  }
};

void dumpSeat(const Game& game, const Seat& seat, std::string& out) {
  const Board& b = seat.board;
  const bool clearing = b.clearingCells.count > 0;
  Writer w{out};
  const auto type = [&](uint8_t t) { w.type(t); };
  out += '{';
  w.boolean("alive", b.alive);
  w.list("bag", b.randomizer.bag, type);
  if (clearing) {
    w.list("clearingCells", b.clearingCells, [&](const Cell& c) {
      out += '[';
      js_number_into(c.col, out);
      out += ',';
      js_number_into(c.row, out);
      out += ']';
    });
    w.num("clearingTimer", b.clearingTimer);
  } else {
    w.key("clearingCells");
    out += "null";
    w.key("clearingTimer");
    out += "null";
  }
  w.num("cooldown", seat.hardDropCooldownMs);
  w.num("gravityCounter", b.gravityCounter);
  w.key("grid");
  out += '"';
  for (const auto& row : b.grid) {
    for (const uint8_t cell : row) out += char('0' + cell);
  }
  out += '"';
  w.key("hold");
  if (b.hold) w.type(b.hold); else out += "null";
  w.boolean("holdUsed", b.holdUsed);
  w.num("id", seat.id);
  w.boolean("koEmitted", seat.koEmitted);
  w.num("level", b.level());
  w.num("lines", b.lines);
  w.num("lockResets", b.lockResets);
  if (b.lockTimer) {
    w.num("lockTimer", *b.lockTimer);
  } else {
    w.key("lockTimer");
    out += "null";
  }
  w.list("next", b.next, type);
  w.list("pending", b.pending, [&](const GarbageBatch& g) {
    out += '{';
    w.num("gap", g.gap);
    w.num("lines", g.lines);
    out += '}';
  });
  w.key("piece");
  if (b.piece.type) {
    out += '{';
    w.num("anchorCol", b.piece.anchorCol);
    w.num("anchorRow", b.piece.anchorRow);
    w.num("anchorY", b.piece.anchorY);
    w.num("rot", b.piece.rot);
    w.key("type");
    w.type(b.piece.type);
    out += '}';
  } else {
    out += "null";
  }
  w.list("queue", seat.queue, [&](const GarbageBatch& g) {
    out += '{';
    w.num("gap", g.gap);
    w.num("lines", g.lines);
    w.num("msLeft", g.msLeft);
    w.num("senderId", game.seats[g.sender].id);
    out += '}';
  });
  w.boolean("rotatedSinceLastDrop", b.rotatedSinceLastDrop);
  w.num("softDropDeadlineMs", b.softDropDeadlineMs);
  w.num("softDropSpeed", b.softDropSpeed);
  w.boolean("softDropping", b.softDropping);
  w.num("startLevel", b.startLevel);
  out += '}';
}

}  // namespace

void dumpState(const Game& game, std::string& out) {
  out = "{";
  Writer w{out};
  w.num("aliveCount", game.aliveCount);
  w.key("boards");
  out += '[';
  for (int i = 0; i < game.seatCount; i++) {
    if (i) out += ',';
    dumpSeat(game, game.seats[i], out);
  }
  out += ']';
  w.num("elapsed", game.elapsed);
  w.boolean("ended", game.ended);
  w.boolean("paused", game.paused);
  out += '}';
}

// ---- load --------------------------------------------------------------------

namespace {

// Reads fields until one is missing, mistyped or out of range; `ok` then stays
// false.
struct Reader {
  bool ok = true;

  const Value& field(const Value& o, const char* k, Value::Type type) {
    static const Value none;
    const Value* v = o.find(k);
    if (v && v->type == type) return *v;
    ok = false;
    return none;
  }
  bool null(const Value& o, const char* k) {
    const Value* v = o.find(k);
    return v && v->type == Value::NUL;
  }
  double num(const Value& o, const char* k) { return field(o, k, Value::NUM).num; }
  bool boolean(const Value& o, const char* k) { return field(o, k, Value::BOOL).b; }
  int integer(const Value& o, const char* k, int min, int max) {
    const double v = num(o, k);
    if (v >= min && v <= max && v == int(v)) return int(v);
    ok = false;
    return min;
  }
  int type(const Value& v) {
    for (int t = 1; t <= PIECE_TYPES; t++) {
      if (v.type == Value::STR && v.str == PIECE_TYPE_NAMES[t]) return t;
    }
    ok = false;
    return 1;
  }
  // The items of an array that has to fit the list it is read into.
  const std::vector<Value>& items(const Value& o, const char* k, int capacity) {
    static const std::vector<Value> none;
    const Value& v = field(o, k, Value::ARR);
    if (v.arr.size() <= size_t(capacity)) return v.arr;
    ok = false;
    return none;
  }
};

constexpr int ANY = 1000000000;

void loadSeat(Reader& r, const Value& s, Game& game, Seat& seat) {
  Board& b = seat.board;
  b.alive = r.boolean(s, "alive");
  b.randomizer.bag.clear();
  for (const Value& v : r.items(s, "bag", PIECE_TYPES)) b.randomizer.bag.push(uint8_t(r.type(v)));
  b.clearingCells.clear();
  b.clearingTimer = 0;
  if (!r.null(s, "clearingCells")) {
    for (const Value& v : r.items(s, "clearingCells", TOTAL_ROWS * COLS)) {
      const bool cell = v.arr.size() == 2 && v.arr[0].num >= 0 && v.arr[0].num < COLS &&
                        v.arr[1].num >= 0 && v.arr[1].num < TOTAL_ROWS;
      if (cell) b.clearingCells.push({int8_t(v.arr[0].num), int8_t(v.arr[1].num)}); else r.ok = false;
    }
    b.clearingTimer = r.num(s, "clearingTimer");
  }
  seat.hardDropCooldownMs = r.num(s, "cooldown");
  b.gravityCounter = r.num(s, "gravityCounter");
  const std::string& grid = r.field(s, "grid", Value::STR).str;
  if (grid.size() == size_t(TOTAL_ROWS * COLS) && grid.find_first_not_of("01234569") == std::string::npos) {
    for (int i = 0; i < TOTAL_ROWS * COLS; i++) b.grid[i / COLS][i % COLS] = uint8_t(grid[size_t(i)] - '0');
  } else {
    r.ok = false;
  }
  b.gridVersion++;
  b.hold = r.null(s, "hold") ? 0 : r.type(r.field(s, "hold", Value::STR));
  b.holdUsed = r.boolean(s, "holdUsed");
  seat.koEmitted = r.boolean(s, "koEmitted");
  b.lines = r.integer(s, "lines", 0, ANY);
  b.lockResets = r.integer(s, "lockResets", 0, MAX_LOCK_RESETS);
  if (r.null(s, "lockTimer")) b.lockTimer.reset(); else b.lockTimer = r.num(s, "lockTimer");
  b.next.clear();
  for (const Value& v : r.items(s, "next", 5)) b.next.push(uint8_t(r.type(v)));
  b.pending.clear();
  for (const Value& v : r.items(s, "pending", 64)) {
    GarbageBatch g;
    g.lines = r.integer(v, "lines", 1, ANY);
    g.gap = r.integer(v, "gap", 0, COLS - 1);
    b.pending.push(g);
  }
  b.piece = Piece();
  if (!r.null(s, "piece")) {
    const Value& p = r.field(s, "piece", Value::OBJ);
    b.piece.type = r.type(r.field(p, "type", Value::STR));
    b.piece.rot = r.integer(p, "rot", 0, rotationCount(b.piece.type) - 1);
    b.piece.anchorCol = r.integer(p, "anchorCol", 0, COLS - 1);
    b.piece.anchorRow = r.integer(p, "anchorRow", -1, TOTAL_ROWS - 1);
    b.piece.anchorY = r.integer(p, "anchorY", -ANY, ANY);
  }
  seat.queue.clear();
  for (const Value& v : r.items(s, "queue", 64)) {
    GarbageBatch g;
    g.lines = r.integer(v, "lines", 1, ANY);
    g.gap = r.integer(v, "gap", 0, COLS - 1);
    g.msLeft = r.num(v, "msLeft");
    const Seat* sender = game.find(r.integer(v, "senderId", -ANY, ANY));
    if (sender) g.sender = int(sender - game.seats); else r.ok = false;
    seat.queue.push(g);
  }
  b.rotatedSinceLastDrop = r.boolean(s, "rotatedSinceLastDrop");
  b.softDropDeadlineMs = r.num(s, "softDropDeadlineMs");
  b.softDropSpeed = r.integer(s, "softDropSpeed", 1, ANY);
  b.softDropping = r.boolean(s, "softDropping");
  b.startLevel = r.integer(s, "startLevel", 1, ANY);
}

}  // namespace

bool loadState(const Value& state, Game& game) {
  Reader r;
  const std::vector<Value>& boards = r.items(state, "boards", MAX_PLAYERS);
  game.seatCount = int(boards.size());
  // The ids first: a batch names its sender, which can sit further back.
  for (int i = 0; i < game.seatCount; i++) game.seats[i].id = r.integer(boards[size_t(i)], "id", -ANY, ANY);
  for (int i = 0; i < game.seatCount; i++) loadSeat(r, boards[size_t(i)], game, game.seats[i]);
  game.aliveCount = r.integer(state, "aliveCount", 0, game.seatCount);
  game.elapsed = r.num(state, "elapsed");
  game.ended = r.boolean(state, "ended");
  game.paused = r.boolean(state, "paused");
  return r.ok;
}

}  // namespace hex
