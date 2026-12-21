// render/picture.h on the recording host: what reaches the surface when Filament
// declines a frame, the surface is rebuilt, or an answer comes late. What a picture
// looks like is scene_check's.

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>
#include <string>
#include <vector>

#include "hex/game.h"
#include "hex/json_parse.h"
#include "hex/json_read.h"
#include "picture.h"
#include "recording_host.h"

static size_t allocations = 0;
void* operator new(size_t size) {
  allocations++;
  if (void* p = std::malloc(size ? size : 1)) return p;
  std::abort();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, size_t) noexcept { std::free(p); }

using namespace hex;
using host::recording;

namespace {

int failures = 0;

#define CHECK(condition) check(condition, #condition, __LINE__)
void check(bool ok, const char* what, int line) {
  if (ok) return;
  failures++;
  std::fprintf(stderr, "FAIL line %d: %s\n", line, what);
}

constexpr Surface HD = {1920, 1080, 1, 0, 0, 0, 0}, UHD = {3840, 2160, 2, 0, 0, 0, 0};

// ---- a match that only moves when told to, and a host that answers ---------------------------

double now = 1000;
std::vector<const char*> pages;       // asked for, in order
std::vector<TextRequest> strings;     // of the last frame

Game match(int players) {
  PlayerSpec specs[MAX_PLAYERS];
  for (int i = 0; i < players; i++) specs[i] = {i + 1, 1};
  Game game(specs, players, 7);
  game.init();
  return game;
}

SceneInput gameScreen(const Game& game) {
  static const char* const NAMES[] = {"Emma", "Jake", "Sofia", "Liam", "Mia", "Noah", "Ava", "Leo"};
  SceneInput in;
  in.screen = Screen::Game;
  in.game = &game;
  in.seatCount = game.seatCount;
  for (int i = 0; i < in.seatCount; i++) in.seats[i] = {i + 1, NAMES[i], i, 1, false, {}};
  return in;
}

bool loadPage(uint8_t index) { return picture::loadAtlas(ATLAS_PAGES[index], &index, 1); }

void answer(const TextRequest& r) {
  static const uint8_t pixel[4] = {};
  const uint32_t px = uint32_t(r.px), margin = uint32_t(textMargin(r));
  if (!r.qr.empty()) picture::placeText(r.id, px, px, 0, pixel);
  else picture::placeText(r.id, px + 2 * margin, px + 2 * margin, int(px + margin), pixel);
}

bool frame(const SceneInput& in, bool answers = true, double ms = 16) {
  now += ms;
  const bool presented = picture::frame(now, 0, in);
  if (const char* page = picture::takeAsset()) {
    pages.push_back(page);
    if (answers) CHECK(loadPage(std::strcmp(page, ATLAS_PAGES[0].name) ? 1 : 0));
  }
  strings = picture::takeText();
  if (answers) for (const TextRequest& r : strings) answer(r);
  return presented;
}

void settle(const SceneInput& in) {
  int frames = 0;
  do frame(in); while (!picture::ready() && ++frames < 60);
  CHECK(picture::ready());
}

using Batches = std::vector<std::vector<Vertex>>;
Batches surface() { return {recording.onSurface, recording.onSurface + BATCHES}; }
bool same(const Batches& a, const Batches& b) {
  for (int i = 0; i < BATCHES; i++) {
    if (a[i].size() != b[i].size() || (!a[i].empty() && std::memcmp(a[i].data(), b[i].data(), a[i].size() * sizeof(Vertex)))) return false;
  }
  return true;
}
bool complete(const Batches& b) { return !b[0].empty() && !b[STATIC_TEXT].empty() && !b[DYNAMIC].empty(); }

Value perf() { return json::parse(picture::perf().c_str()); }

// ---- the surface --------------------------------------------------------------------------------

void nothingWithoutOne() {
  const Game game = match(2);
  CHECK(!frame(gameScreen(game)) && pages.empty() && strings.empty() && !picture::ready());
  CHECK(!loadPage(0));
}

void stillPicture() {
  const Game game = match(2);
  const SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);
  CHECK(pages.size() == 1 && complete(surface()));
  const int before = recording.presented, sets = recording.sets;
  for (int i = 0; i < 60; i++) {
    const size_t allocated = allocations;
    CHECK(!frame(in) && allocations == allocated);
  }
  CHECK(recording.presented == before && recording.sets == sets);
  host::detach();
}

void declined() {
  Game game = match(2);
  const SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);

  // The match goes on under frames that Filament does not take.
  recording.decline = true;
  for (int i = 0; i < 5; i++) {
    game.input(1, Input::HARD_DROP);
    game.update(400);
    game.events.clear();
    CHECK(!frame(in) && !picture::ready());
  }
  recording.decline = false;
  CHECK(frame(in));
  settle(in);
  const Batches after = surface();
  host::detach();
  host::attach(nullptr, HD);
  settle(in);
  CHECK(same(after, surface()) && complete(after));

  // Nothing moves any more, and still the picture is owed.
  recording.decline = true;
  host::resize(HD);
  for (int i = 0; i < 5; i++) CHECK(!frame(in));
  recording.decline = false;
  int presented = 0;
  for (int i = 0; i < 10; i++) presented += frame(in);
  CHECK(presented == 3 && same(after, surface()));
  host::detach();
}

// A browser gives a page in an iframe that is not displayed a window of no size.
void withoutSize() {
  const Game game = match(3);
  const SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);
  const Batches reference = surface();
  host::detach();

  Surface none = HD;
  none.widthPx = none.heightPx = 0;
  host::attach(nullptr, none);
  pages.clear();
  const int presented = recording.presented;
  picture::pass(in);
  for (int i = 0; i < 5; i++) CHECK(!frame(in, false));
  CHECK(!picture::ready() && pages.empty() && recording.presented == presented);
  host::resize(HD);
  settle(in);
  CHECK(same(reference, surface()));
  host::detach();
}

void rebuilt() {
  const Game game = match(3);
  const SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);
  const Batches reference = surface();

  for (const bool pageFirst : {false, true}) {
    host::detach();
    CHECK(!picture::ready());
    host::attach(nullptr, HD);
    if (pageFirst) CHECK(loadPage(0));
    settle(in);
    CHECK(same(reference, surface()));
  }

  // A page that was on its way to the old surface.
  host::detach();
  host::attach(nullptr, HD);
  pages.clear();
  frame(in, false);
  host::detach();
  host::attach(nullptr, HD);
  settle(in);
  CHECK(pages.size() == 2);

  // The same surface once more costs a picture, no page and no string.
  const size_t asked = pages.size();
  const int uploads = recording.uploads;
  host::resize(HD);
  CHECK(!picture::ready() && frame(in));
  settle(in);
  CHECK(pages.size() == asked && recording.uploads == uploads && same(reference, surface()));
  host::detach();
}

// ---- answers --------------------------------------------------------------------------------------

void latePage() {
  const Game game = match(1);
  const SceneInput in = gameScreen(game);
  pages.clear();
  host::attach(nullptr, HD);
  frame(in, false);
  host::resize(UHD);
  settle(in);
  CHECK(pages.size() == 2 && host::atlas() == &ATLAS_PAGES[1]);
  CHECK(loadPage(0) && !picture::ready());   // the answer to the first request
  for (int i = 0; i < 5; i++) frame(in, false);
  CHECK(strings.empty() && !picture::ready());
  CHECK(loadPage(1));
  settle(in);
  CHECK(pages.size() == 3 && host::atlas() == &ATLAS_PAGES[1]);
  host::detach();
}

// The strings were there first: each buffer of a swap chain still gets the page.
void pageLast() {
  const Game game = match(1);
  const SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  frame(in, false);
  for (const TextRequest& r : strings) answer(r);
  for (int i = 0; i < 5; i++) frame(in, false);
  CHECK(strings.empty() && !picture::ready() && surface()[0].empty() && !surface()[STATIC_TEXT].empty());
  CHECK(loadPage(0));
  for (int i = 0; i < 3; i++) CHECK(!picture::ready() && frame(in, false));
  CHECK(picture::ready() && complete(surface()));
  host::detach();
}

// A name consisting only of zero-width characters measures just the margins.
void zeroWidthName() {
  const Game game = match(1);
  SceneInput in = gameScreen(game);
  in.seats[0].name = "\u200B";
  host::attach(nullptr, HD);
  frame(in, false);
  CHECK(loadPage(0));
  for (const TextRequest& r : strings) {
    if (r.parts.size() == 1 && r.parts[0].literal == in.seats[0].name) {
      static const uint8_t pixel[4] = {};
      picture::placeText(r.id, 2 * textMargin(r), 12, 8, pixel);
    } else answer(r);
  }
  settle(in);
  for (const Vertex& v : recording.onSurface[STATIC_TEXT]) CHECK(std::isfinite(v.x) && std::isfinite(v.y));
  host::detach();
}

void lateStrings() {
  const Game game = match(1);
  const SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);
  picture::retext();
  CHECK(!picture::ready());
  frame(in, false);
  const std::vector<TextRequest> first = strings;
  CHECK(first.size() > 19);
  picture::retext();
  frame(in, false);
  const std::vector<TextRequest> second = strings;
  CHECK(second.size() == first.size());
  const int uploads = recording.uploads;
  for (const TextRequest& r : first) answer(r);
  CHECK(recording.uploads == uploads);       // outdated
  for (int i = 0; i < 5; i++) frame(in);
  CHECK(!picture::ready());
  for (int twice = 0; twice < 2; twice++) for (const TextRequest& r : second) answer(r);
  for (int i = 0; i < 3; i++) CHECK(!picture::ready() && frame(in));   // each buffer of a swap chain
  CHECK(picture::ready());
  host::detach();
}

// ---- what goes over -----------------------------------------------------------------------------------

void popupComesAndGoes() {
  Game game = match(1);
  SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);
  CHECK(surface()[OVERLAY_TEXT].empty());
  SimEvent clear;
  clear.type = SimEvent::LINE_CLEAR;
  clear.playerId = 1;
  clear.lines = 2;
  clear.cells.push({4, 12});
  in.events = &clear;
  in.eventCount = 1;
  CHECK(frame(in));
  in.eventCount = 0;
  in.fxMs += 100;
  CHECK(frame(in) && !surface()[OVERLAY_TEXT].empty());
  in.fxMs += 700;
  CHECK(frame(in) && surface()[OVERLAY_TEXT].empty() && complete(surface()));
  host::detach();
}

// The scene can be walked up to a moment. Only what it has come to goes to the host.
void walkedTo() {
  Game game = match(1);
  SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);
  SimEvent clear;
  clear.type = SimEvent::LINE_CLEAR;
  clear.playerId = 1;
  clear.lines = 2;
  clear.cells.push({4, 12});
  in.events = &clear;
  in.eventCount = 1;
  picture::pass(in);
  in.eventCount = 0;
  CHECK(recording.batches[OVERLAY_TEXT].empty() && !picture::ready());
  for (in.fxMs = 20; in.fxMs < 300; in.fxMs += 20) picture::pass(in);
  CHECK(recording.batches[OVERLAY_TEXT].empty() && strings.empty());
  CHECK(frame(in) && !surface()[OVERLAY_TEXT].empty());
  for (; in.fxMs < 900; in.fxMs += 20) picture::pass(in);
  CHECK(frame(in) && surface()[OVERLAY_TEXT].empty());
  host::detach();
}

// From one match straight to the next, without a lobby between them.
void restarted() {
  Game old = match(2);
  for (int i = 0; i < 8; i++) {
    old.input(2, Input::HARD_DROP);
    old.update(400);
  }
  old.events.clear();
  const Game next = match(2);
  SceneInput in = gameScreen(next);
  host::attach(nullptr, HD);
  settle(in);
  const Batches reference = surface();

  SceneInput before = gameScreen(old);
  before.fxMs = 50000;
  before.seats[1].disconnected = true;
  SimEvent lock;
  lock.type = SimEvent::PIECE_LOCK;
  lock.playerId = 1;
  lock.cells.push({4, 12});
  before.events = &lock;
  before.eventCount = 1;
  frame(before);
  settle(gameScreen(old));
  CHECK(!same(reference, surface()));
  picture::retext();
  frame(gameScreen(old), false);   // a host that asks nobody any more
  const size_t owed = strings.size();
  picture::restart();
  CHECK(!picture::ready() && frame(in, false) && strings.size() == owed);
  for (const TextRequest& r : strings) answer(r);
  settle(in);
  CHECK(same(reference, surface()));

  // Into a lobby, with strings and then a page that nobody brought.
  picture::retext();
  frame(in, false);
  picture::restart();
  settle(SceneInput());
  host::detach();
  host::attach(nullptr, HD);
  pages.clear();
  frame(SceneInput(), false);
  picture::restart();
  settle(SceneInput());
  CHECK(pages.size() == 2);

  // Behind a TV's lobby the pieces go on falling, though the clock starts over.
  SceneInput lobby;
  lobby.ambient = true;
  lobby.fxMs = 90000;
  settle(lobby);
  picture::restart();
  lobby.fxMs = 0;
  frame(lobby);
  for (int i = 0; i < 4; i++) frame(lobby);
  lobby.fxMs = 40;
  CHECK(frame(lobby));
  host::detach();
}

// ---- perf ----------------------------------------------------------------------------------------------

void counters() {
  Game game = match(1);
  const SceneInput in = gameScreen(game);
  host::attach(nullptr, HD);
  settle(in);
  perf();
  for (int i = 0; i < 10; i++) frame(in);
  Value p = perf();
  CHECK(json::num_field(p, "presented") == 0 && json::num_field(p, "dropped") == 0 && !p.has("inputToFrameMs"));
  CHECK(json::num_field(*p.find("frameMs"), "p50") == 16);

  // A backlog no batch holds.
  game.seats[0].queue.push({5000, 0, 1000});
  CHECK(frame(in));
  CHECK(json::num_field(perf(), "dropped") > 900);
  game.seats[0].queue.clear();
  CHECK(frame(in));
  CHECK(json::num_field(perf(), "dropped") == 0);

  // The largest of the frames.
  const auto drawn = [&] {
    CHECK(frame(in));
    size_t quads = 0;
    for (const std::vector<Vertex>& batch : surface()) quads += batch.size() / 4;
    return quads;
  };
  game.seats[0].queue.push({4, 0, 1000});
  const size_t most = drawn();
  game.seats[0].queue.clear();
  CHECK(drawn() < most && json::num_field(perf(), "quads") == double(most));

  // 24 ms at a pace of 16 is not late yet.
  for (int i = 0; i < 20; i++) frame(in, true, i == 5 ? 24 : i == 8 || i == 13 ? 40 : 16);
  p = perf();
  CHECK(json::num_field(p, "late") == 2);
  CHECK(json::num_field(*p.find("frameMs"), "p50") == 16 && json::num_field(*p.find("frameMs"), "p95") == 40);

  // To its picture, however many frames Filament declines. Without one there is nothing
  // to measure.
  picture::inputArrived(now + 6);
  CHECK(!frame(in));
  game.input(1, Input::LEFT);
  CHECK(frame(in) && !perf().has("inputToFrameMs"));
  picture::inputArrived(now + 6);
  picture::inputArrived(now + 9);
  game.input(1, Input::LEFT);
  recording.decline = true;
  CHECK(!frame(in));
  recording.decline = false;
  CHECK(frame(in));
  CHECK(json::num_field(*perf().find("inputToFrameMs"), "p50") == 26);
  host::detach();
}

}  // namespace

int main() {
  nothingWithoutOne();
  stillPicture();
  declined();
  withoutSize();
  rebuilt();
  latePage();
  pageLast();
  zeroWidthName();
  lateStrings();
  popupComesAndGoes();
  walkedTo();
  restarted();
  counters();
  std::printf("picture: %d failures\n", failures);
  return failures ? 1 : 0;
}
