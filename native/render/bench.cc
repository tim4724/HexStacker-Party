// Temporary, until hex_fixture plays the bench scenario through the session: the
// recorded match of scripts/gen-bench-tape.mjs through the simulation into the
// picture, for public/engine-smoke.html and the Android bench.
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "hex.h"
#include "hex/canonical.h"
#include "hex/game.h"
#include "picture.h"

#include "../session/hex/bench_tape.inc"

using namespace hex;

namespace {

constexpr double TICK_MS = 1000. / 60;
// The last of several players is gone for a while, for the rejoin card.
constexpr int GONE_FROM = 120, GONE_TO = 300;
const char* const NAMES[MAX_PLAYERS] = {"Emma", "Jake", "Sofia", "Liam", "Mia", "Noah", "Ava", "Leo"};

struct Match {
  int players, level;
  const BenchTape& tape;
  Game game;
  size_t at = 0;
  int tick = 0, wait = 0;   // wait: ticks until the op at `at`

  static Game start(int players, int level, uint32_t seed) {
    PlayerSpec specs[MAX_PLAYERS];
    for (int i = 0; i < players; i++) specs[i] = {i + 1, level};
    return Game(specs, players, seed);
  }
  Match(int players, int level)
      : players(players), level(level), tape(BENCH_TAPES[players - 1]), game(start(players, level, tape.seed)) { game.init(); }

  bool over() const { return at == tape.count && !wait; }
  void step() {
    while (!wait && at < tape.count) {
      const int op = tape.ops[at++], seat = (op >> 3) + 1;
      if ((op & 7) == 6) wait = seat;
      else if ((op & 7) == 5) game.softDropStart(seat, 0);
      else game.input(seat, Input(op & 7));
    }
    wait--;
    game.update(TICK_MS);
    tick++;
  }
};

std::unique_ptr<Match> match;
double startedAt = 0;
const char* asset = nullptr;         // asked for, not drained yet
std::vector<TextRequest> texts;
std::string scratch;

}  // namespace

extern "C" {

// One display frame. Returns the flags of hex_frame. freezeTick >= 0 shows the
// match as it stands after that many ticks, otherwise it runs, over and over.
HEX_ABI uint32_t hex_bench(double nowMs, int32_t players, int32_t level, int32_t freezeTick) {
  const bool frozen = freezeTick >= 0;
  players = std::clamp(players, 1, MAX_PLAYERS);
  const bool another = !match || match->players != players || match->level != level;
  if (another || (frozen ? match->tick > freezeTick : match->over())) {
    match = std::make_unique<Match>(players, level);
    startedAt = nowMs;
    picture::frame(nowMs, 0, {});   // by way of the lobby, so the scene takes it for a new match
  }
  Match& m = *match;
  // At most three ticks a frame: a stall does not come back as a hitch.
  startedAt = std::max(startedAt, nowMs - (m.tick + 3) * TICK_MS);
  const int until = frozen ? freezeTick : int((nowMs - startedAt) / TICK_MS) + 1;
  const auto start = std::chrono::steady_clock::now();
  while (m.tick < until && !m.over()) {
    if (frozen) m.game.events.clear();
    m.step();
  }
  const double simMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();

  SceneInput in;
  in.screen = Screen::Game;
  in.game = &m.game;
  in.seatCount = players;
  static std::string claim;
  claim = "https://hexstacker.com/ABCD?claim=" + std::to_string(players) + "#eu1";
  for (int i = 0; i < players; i++) {
    const bool gone = i && i == players - 1 && m.tick >= GONE_FROM && m.tick < GONE_TO;
    in.seats[i] = {i + 1, NAMES[i], i, level, gone, gone ? claim : std::string_view()};
  }
  in.fxMs = frozen ? m.tick * TICK_MS : nowMs - startedAt;
  in.events = m.game.events.items;
  in.eventCount = frozen ? 0 : size_t(m.game.events.count);
  const bool presented = picture::frame(nowMs, simMs, in);
  m.game.events.clear();
  if (const char* page = picture::takeAsset()) asset = page;
  for (TextRequest& r : picture::takeText()) texts.push_back(std::move(r));
  return (presented ? HEX_PRESENTED : 0) | (asset || !texts.empty() ? HEX_OUT : 0);
}

// {"asset":[...],"text":[...]} in the words of hex_drain.
HEX_ABI const char* hex_bench_drain() {
  Value out = Value::Obj(), assets = Value::Arr(), strings = Value::Arr();
  if (asset) assets.push(Value::Str(asset));
  for (const TextRequest& r : texts) {
    Value text = Value::Obj();
    text.set("id", Value::Num(r.id));
    text.set("px", Value::Num(r.px));
    if (!r.qr.empty()) {
      text.set("qr", Value::Str(r.qr));
      strings.push(std::move(text));
      continue;
    }
    Value parts = Value::Arr();
    for (const TextPart& p : r.parts) {
      Value part = Value::Obj();
      if (p.key) part.set("key", Value::Str(p.key));
      else part.set("lit", Value::Str(p.literal));
      if (p.n >= 0) part.set("n", Value::Num(p.n));
      parts.push(std::move(part));
    }
    char color[8];
    std::snprintf(color, sizeof color, "#%06X", unsigned(r.color));
    text.set("parts", std::move(parts));
    text.set("weight", Value::Num(r.weight));
    text.set("color", Value::Str(color));
    text.set("spacing", Value::Num(r.spacing));
    text.set("outline", Value::Num(r.outline));
    strings.push(std::move(text));
  }
  out.set("asset", std::move(assets));
  out.set("text", std::move(strings));
  asset = nullptr;
  texts.clear();
  scratch = canonical_stringify(out);
  return scratch.c_str();
}

HEX_ABI int32_t hex_bench_asset(const uint8_t* png, uint32_t length) { return picture::loadAtlas(png, length); }

HEX_ABI void hex_bench_text(int32_t id, uint32_t width, uint32_t height, int32_t baseline, const uint8_t* rgba) {
  picture::placeText(id, width, height, baseline, rgba);
}

HEX_ABI int32_t hex_bench_ready() { return picture::ready(); }

HEX_ABI const char* hex_bench_perf() {
  scratch = picture::perf();
  return scratch.c_str();
}

}
