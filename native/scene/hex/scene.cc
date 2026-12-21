#include "hex/scene.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <utility>

#include "hex/scene_state.h"

namespace hex {

namespace {

constexpr double RISE_MS = 210, TRAY_MS = 180, AMBIENT_MS = 33;
constexpr double FADE_MS = 500;   // of the results: public/display/display.css, #results-screen
constexpr double NEVER = -std::numeric_limits<double>::infinity();

// The `ease` of CSS, cubic-bezier(.25, .1, .25, 1): its x(s) = t solved by halving.
double ease(double t) {
  const auto bezier = [](double s, double a, double b) {
    return 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  };
  double low = 0, high = 1;
  for (int i = 0; i < 24; i++) {
    const double s = (low + high) / 2;
    (bezier(s, .25, .25) < t ? low : high) = s;
  }
  return bezier(low, .1, 1);
}

uint32_t trays(const SeatPicture& p) { return uint32_t(p.hold << 12 | p.next[0] << 8 | p.next[1] << 4 | p.next[2]); }

// What a board looked like when it was last drawn, and what is under way on it.
struct SeatTrack {
  bool seen = false;                        // the rest is of an earlier frame of this match
  std::array<uint32_t, 9> settled = {};     // what its static batch was built from
  std::array<uint32_t, 10> inputs = {};     // what else its picture depends on, clocks and strings aside
  int ready = 0, hold = 0, next[3] = {};
  uint32_t gridVersion = 0;
  int riseRows = 0;
  double riseEnd = NEVER, holdEnd = NEVER, queueEnd = NEVER;
  StackView stack;
};

}  // namespace

struct Scene::State {
  Quads batches[BATCHES];
  uint32_t changed = 0;

  double surface[7] = {};
  double scale = 1;
  Layout layout;
  int seatCount = 0;                       // 0: no boards on screen
  const AtlasPage* page = nullptr;
  const AtlasPage* wanted = &ATLAS_PAGES[0];

  Screen screen = Screen::Lobby;
  SeatPicture pictures[MAX_PLAYERS];
  SeatTrack tracks[MAX_PLAYERS];
  int colors[MAX_PLAYERS] = {};
  bool disconnected[MAX_PLAYERS] = {};
  int seconds = -1, drawnSeconds = -1;     // on the timer; -1: none

  TextSlots text;
  Effects effects;
  Burst burst;
  Ambient ambient;
  Mulberry32 ambientRng;

  bool animating = false;                  // the last build drew something a clock moves
  bool redraw = true;
  bool textLost = true;
  uint32_t textRevision = 0;
  double fxMs = NEVER, elapsed = NEVER, enteredAt = NEVER, ambientAt = NEVER;

  template <size_t... I>
  explicit State(std::index_sequence<I...>) : batches{Quads(1, 1, 1, 1, BATCH_QUADS[I])...} {
    for (int i = 0; i < BATCHES; i++) batches[i].v.reserve(BATCH_QUADS[i] * 4);
  }

  bool relay(const SceneInput& in);
  bool readMatch(const SceneInput& in, bool fresh);
  void drawBoards(const SceneInput& in, bool all);
  void drawLobby(const SceneInput& in, double width, double height);

  // Refills a batch. One that was and stays empty has not changed.
  template <class F>
  void fill(int i, F draw) {
    Quads& q = batches[i];
    const size_t before = q.count();
    q.clear();
    draw(q);
    if (before || q.count()) changed |= 1u << i;
  }
};

Scene::Scene(uint32_t seed) : s(new State(std::make_index_sequence<BATCHES>())) {
  s->effects.rng.state = seed;
  s->ambientRng.state = seed;
}
Scene::~Scene() = default;

const Quads& Scene::batch(int i) const { return s->batches[i]; }
uint32_t Scene::changed() const { return s->changed; }
const AtlasPage* Scene::wantedAtlas() const { return s->wanted; }
TextSlots& Scene::text() { return s->text; }
void Scene::resetText() { s->textLost = true; }
void Scene::redraw() { s->redraw = true; }
void Scene::setAtlas(const AtlasPage* page) {
  if (page == s->page) return;
  s->page = page;
  s->redraw = true;
}

// A new surface or number of boards: everything gets a new place. True then.
bool Scene::State::relay(const SceneInput& in) {
  const double now[7] = {in.widthPx, in.heightPx, in.scale, in.safeL, in.safeT, in.safeR, in.safeB};
  const bool resized = !std::equal(now, now + 7, surface);
  const int seats = in.screen == Screen::Game ? in.seatCount : seatCount;
  if (!resized && seats == seatCount) return false;
  const Surface box = {in.widthPx, in.heightPx, in.scale, in.safeL, in.safeT, in.safeR, in.safeB};
  if (resized) {
    std::copy(now, now + 7, surface);
    scale = in.scale;
    // A lone player's tiles are the largest, so the page does not depend on who joins.
    wanted = &ATLAS_PAGES[computeLayout(box, 1).tileH * scale > ATLAS_PAGES[0].rungs[ATLAS_PAGES[0].rungCount - 1].tile];
    for (Quads& q : batches) {
      q.surfaceW = float(in.widthPx);
      q.surfaceH = float(in.heightPx);
    }
  }
  seatCount = seats;
  if (seats) layout = computeLayout(box, seats);
  textLost = true;
  return true;
}

// Takes the match over into pictures and starts what follows from the difference.
// True when a board looks different, the clocks aside.
bool Scene::State::readMatch(const SceneInput& in, bool fresh) {
  bool moved = fresh;
  if (fresh) {
    effects.clear();
    for (int i = 0; i < MAX_PLAYERS; i++) {
      pictures[i] = SeatPicture();
      tracks[i] = SeatTrack();
    }
  }
  for (int i = 0; i < seatCount; i++) {
    const SeatView& seat = in.seats[i];
    SeatPicture& p = pictures[i];
    if (in.game) readSeat(*in.game, i, p); else p.level = seat.level;
    colors[i] = seat.color;
    disconnected[i] = seat.disconnected;
    text.setName(i, seat.name, theme::PLAYER_COLORS[seat.color]);
    text.setStats(i, p.level, p.lines);
    text.setQr(i, seat.disconnected ? seat.claimUrl : std::string_view());
  }
  // After the pictures, before the stacks move: a defence rings where its rows were.
  for (size_t e = 0; e < in.eventCount && !in.reducedMotion; e++) {
    Happening h;
    if (!readEvent(in, e, h)) continue;
    effects.add(h, layout, pictures[h.seat], tracks[h.seat].stack, in.fxMs);
    moved = true;
  }

  for (int i = 0; i < seatCount; i++) {
    const SeatPicture& p = pictures[i];
    SeatTrack& t = tracks[i];
    const std::array<uint32_t, 10> inputs = {p.pieceKey, p.gridVersion, uint32_t(p.clearing.count), trays(p), uint32_t(p.ready),
                                             uint32_t(p.incoming.count), uint32_t(p.tier()), uint32_t(colors[i]), p.alive, disconnected[i]};
    moved |= inputs != t.inputs;
    t.inputs = inputs;
    if (!in.game) continue;

    const bool animates = t.seen && p.alive && !in.reducedMotion;

    // Delivered rows also disappear through a defence. Only new garbage at the floor is a rise.
    if (in.fxMs >= t.riseEnd || p.gridVersion != t.gridVersion) t.riseEnd = NEVER;
    const int risen = t.ready - p.ready;
    const uint8_t* bottom = p.grid[VISIBLE_ROWS - 1];
    if (animates && risen > 0 && !p.clearing.count && p.gridVersion != t.gridVersion &&
        std::find(bottom, bottom + COLS, GARBAGE_CELL) != bottom + COLS) {
      t.riseRows = risen;
      t.riseEnd = in.fxMs + RISE_MS;
    }
    if (animates && p.hold != t.hold) t.holdEnd = in.fxMs + TRAY_MS;
    if (animates && !std::equal(p.next, p.next + 3, t.next)) t.queueEnd = in.fxMs + TRAY_MS;
    t.seen = true;
    t.ready = p.ready;
    t.gridVersion = p.gridVersion;
    t.hold = p.hold;
    std::copy(p.next, p.next + 3, t.next);
  }

  const int second = in.game ? int(elapsed / 1000) : -1;
  moved |= second != seconds;
  seconds = second;
  return moved;
}

void Scene::State::drawBoards(const SceneInput& in, bool all) {
  const bool results = screen == Screen::Results;
  // The background covers the boards for the results, and uncovers them for a countdown.
  // Slowly at first: the host's dim over them reaches the screen some frames later.
  const double now = in.fxMs, since = (now - enteredAt) / FADE_MS;
  const double cover = since >= 1 ? results : results ? ease(since) : 1 - since * since * since;
  const int shown = cover < 1 ? seatCount : 0;
  const double k = scale;
  bool rising[MAX_PLAYERS] = {};
  if (!shown) effects.clear();
  animating = effects.live() || (results ? shown > 0 : cover > 0);
  bool words = all || text.revision != textRevision || seconds != drawnSeconds;
  textRevision = text.revision;
  drawnSeconds = seconds;

  for (int i = 0; i < MAX_PLAYERS; i++) {
    const SeatPicture& p = pictures[i];
    SeatTrack& t = tracks[i];
    rising[i] = now < t.riseEnd;
    const bool clears = p.clearing.count && !in.reducedMotion, hold = p.alive && now < t.holdEnd, queue = p.alive && now < t.queueEnd;
    const std::array<uint32_t, 9> look = {
        i < shown, p.gridVersion, uint32_t(p.tier()), p.alive, trays(p), uint32_t(colors[i]), clears, rising[i], uint32_t(hold) << 1 | queue};
    if (look == t.settled && !all) continue;
    t.settled = look;
    words = true;
    fill(i, [&](Quads& q) {
      if (i >= shown || !page) return;
      Canvas c{q, *page, k};
      drawSettled(c, layout, layout.boards[i], p, theme::PLAYER_COLORS[colors[i]], clears, rising[i], hold, queue);
    });
  }

  // A small layer of its own keeps the corner clock out of the (sometimes
  // distant) first board's cached canvas. The digits alone change each second.
  const bool showTimer = shown && seconds >= 0 && !in.hideTimer;
  const bool showPlate = showTimer && page;
  if (all || showPlate != (batches[TIMER_PLATE].count() != 0)) {
    fill(TIMER_PLATE, [&](Quads& q) {
      if (showPlate) Canvas{q, *page, k}.rect(layout.timerPlate, theme::color(theme::BG_BOARD));
    });
  }

  fill(DYNAMIC, [&](Quads& q) {
    if (!page) return;
    Canvas c{q, *page, k};
    BoardMotion motion[MAX_PLAYERS];
    for (int i = 0; i < shown; i++) {
      const SeatPicture& p = pictures[i];
      const SeatTrack& t = tracks[i];
      const auto left = [&](double end, double ms) { return now < end ? (end - now) / ms * ((end - now) / ms) : 0; };
      const double d = 2 * layout.hexSize;
      motion[i] = {t.riseRows * left(t.riseEnd, RISE_MS), d * .13 * left(t.holdEnd, TRAY_MS), std::max(0., (t.queueEnd - now) / TRAY_MS)};
      drawOverBoard(c, layout, layout.boards[i], p, motion[i], now, in.reducedMotion);
      // Knocked out and gone as well: two dims, drawn as one.
      constexpr double SEEN = 1 - theme::OVERLAY_OPACITY;
      if (!p.alive || disconnected[i]) drawDim(c, layout, layout.boards[i], 1 - (!p.alive && disconnected[i] ? SEEN * SEEN : SEEN));
      if (disconnected[i] && text.ready(TextSlots::of(i, TextSlots::QR))) drawQrCard(c, layout.boards[i]);
      animating |= rising[i] || now < t.holdEnd || now < t.queueEnd || p.clearing.count || (p.alive && (p.nearClear.count || p.incoming.count));
    }
    for (int i = 0; i < shown; i++)
      drawStack(c, layout, i, pictures[i], motion[i].riseRows, colors, in.reducedMotion, tracks[i].stack);
    if (shown) effects.draw(c, layout, pictures, rising, now);
    if (cover > 0 && cover < 1) {
      const double w = in.widthPx / k, h = in.heightPx / k;
      c.rect({0, 0, w, h}, theme::color(theme::BG_PRIMARY, float(cover)));
    }
    if (burst.tiles.count) burst.draw(c, layout, now);
    animating |= burst.tiles.count > 0;
  });

  for (Quads* q : {&batches[STATIC_TEXT], &batches[OVERLAY_TEXT]}) {
    q->textureW = float(text.width);
    q->textureH = float(text.height);
  }
  if (words) fill(STATIC_TEXT, [&](Quads& q) {
    for (int i = 0; i < shown; i++) {
      const BoardRects& b = layout.boards[i];
      const int name = TextSlots::of(i, TextSlots::NAME), stats = TextSlots::of(i, TextSlots::STATS);
      // The fit of either depends on the widths of both.
      if (text.ready(name) && text.ready(stats)) {
        const Header natural = fitHeader(layout, b, 1, 1);
        const Header h = fitHeader(layout, b, text.widthAt(name, natural.name.px), text.widthAt(stats, natural.stats.px));
        text.draw(q, name, h.name, k);
        text.draw(q, stats, h.stats, k);
        text.fit(name, h.name.px * k);
        text.fit(stats, h.stats.px * k);
      }
      if (!pictures[i].alive) continue;
      text.draw(q, TextSlots::HOLD, b.holdLabel, k);
      text.draw(q, TextSlots::NEXT, b.nextLabel, k);
      if (!pictures[i].hold) text.draw(q, TextSlots::EMPTY, b.holdEmpty, k);
    }
    if (showTimer) text.drawTimer(q, seconds, layout.timer, k);
  });

  fill(OVERLAY_TEXT, [&](Quads& q) {
    const float opacity = float(1 - cover);
    for (int i = 0; i < shown; i++) {
      const BoardRects& b = layout.boards[i];
      const int qr = TextSlots::of(i, TextSlots::QR);
      if (!disconnected[i]) {
        if (!pictures[i].alive) text.draw(q, TextSlots::KO, b.ko, k, Color::opacity(opacity));
        continue;
      }
      const Color player = theme::color(theme::PLAYER_COLORS[colors[i]], opacity);
      if (!text.ready(qr)) {
        text.draw(q, TextSlots::DISCONNECTED, b.disconnected, k, player);
        continue;
      }
      text.drawQr(q, qr, (b.qrCode.x + b.qrCode.w / 2) * k, (b.qrCode.y + b.qrCode.h / 2) * k, Color::opacity(opacity));
      text.draw(q, TextSlots::SCAN, b.qrLabel, k, player);
    }
    if (shown) effects.drawPopups(q, text, layout, k, now, opacity);
  });
}

void Scene::State::drawLobby(const SceneInput& in, double width, double height) {
  for (int i = 0; i < BATCHES; i++) {
    fill(i, [&](Quads& q) {
      if (i != DYNAMIC || !page || !in.ambient || in.reducedMotion) return;
      Canvas c{q, *page, scale};
      ambient.draw(c, ambientRng, width, height, in.fxMs);
    });
  }
  ambientAt = in.fxMs;
  animating = in.ambient && !in.reducedMotion;
}

bool Scene::build(const SceneInput& in) {
  State& t = *s;
  t.changed = 0;
  const double elapsed = in.game && in.screen == Screen::Game ? matchTime(*in.game) : t.elapsed;
  const bool entered = in.screen != t.screen;
  const bool ticked = in.fxMs != t.fxMs || elapsed != t.elapsed;
  bool moved = entered || t.redraw;
  t.elapsed = elapsed;
  t.fxMs = in.fxMs;

  if (entered && in.screen == Screen::Results) {
    // Straight into results there are no boards to fade.
    t.enteredAt = t.screen == Screen::Game ? in.fxMs : NEVER;
    for (int i = 0; i < t.seatCount && t.screen == Screen::Game && !in.reducedMotion; i++) {
      if (in.seats[i].id == in.winnerId) t.burst.light(i, t.pictures[i], in.fxMs);
    }
  }
  if (entered && in.screen != Screen::Results) t.burst.tiles.clear();
  t.screen = in.screen;
  const bool relaid = t.relay(in);
  moved |= relaid;
  if (t.page) {
    for (int i = 0; i < BATCHES; i++) {
      t.batches[i].textureW = t.page->w;
      t.batches[i].textureH = t.page->h;
    }
  }
  if (t.textLost && t.seatCount) {
    t.text.reset(t.layout, t.scale, t.seatCount);
    t.textLost = false;
  }

  if (in.screen == Screen::Lobby) {
    const bool due = t.animating && in.fxMs - t.ambientAt >= AMBIENT_MS;
    if (!moved && !due && t.animating == (in.ambient && !in.reducedMotion)) return false;
    t.drawLobby(in, in.widthPx / in.scale, in.heightPx / in.scale);
    t.redraw = false;
    return true;
  }
  // A hidden display may miss the lobby between two matches.
  const bool over = !in.game && t.seconds >= 0;
  if (in.screen == Screen::Game) {
    if (in.game) t.enteredAt = NEVER;   // nothing covers a match
    else if (entered || over) t.enteredAt = in.fxMs;
  }
  if (in.screen == Screen::Game) moved |= t.readMatch(in, entered || relaid || over);
  moved |= t.text.revision != t.textRevision;
  if (!moved && !(t.animating && ticked)) return false;
  t.drawBoards(in, t.redraw || relaid || entered);
  t.redraw = false;
  return true;
}

}  // namespace hex
