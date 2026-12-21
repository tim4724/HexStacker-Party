#include "picture.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <optional>
#include <utility>

#include "host.h"

namespace hex::picture {
namespace {

// After a surface, a page or a string: every buffer of the swap chain has it then.
constexpr int SETTLE = 3;

Scene scene;
uint32_t surfaceSeen = 0, textTexture = 0;
const AtlasPage* asked = nullptr;
std::vector<int> awaited;   // the strings the host still owes
int due = 0;                // frames to present, whatever the scene says
bool anew = false;
uint32_t stale = 0;         // bit i: the host has an older batch i
std::optional<double> inputAt;   // the first press whose picture is still to come

struct Samples {
  float v[512];
  uint32_t count = 0;
  void add(double ms) { v[count++ % 512] = float(ms); }
  float at(double quantile) const {
    const uint32_t n = std::min(count, 512u);
    if (!n) return 0;
    float sorted[512];
    std::copy(v, v + n, sorted);
    std::sort(sorted, sorted + n);
    return sorted[uint32_t((n - 1) * quantile)];
  }
};

struct Counters {
  Samples interval, sim, build, submit, gpu, input;
  double first = 0, last = 0;
  int presented = 0, skipped = 0, textUploads = 0;
  size_t quads = 0;   // at most in a frame
} counters;
uint32_t droppedBefore = 0;

using Clock = std::chrono::steady_clock;
double msSince(Clock::time_point start) { return std::chrono::duration<double, std::milli>(Clock::now() - start).count(); }

void build(const SceneInput& in) {
  if (scene.build(in)) {
    stale |= scene.changed();
    due = std::max(due, 1);
  }
  // Also before the first board is drawn, and when build() had nothing to draw.
  if (textTexture != scene.text().texture) {
    textTexture = scene.text().texture;
    awaited.clear();   // every slot was asked for anew
    host::createText(scene.text().width, scene.text().height);
  }
}

void upload() {
  size_t quads = 0;
  for (int i = 0; i < BATCHES; i++) {
    quads += scene.batch(i).count();
    if (stale >> i & 1) host::setBatch(i, scene.batch(i));
  }
  stale = 0;
  counters.quads = std::max(counters.quads, quads);
}

}  // namespace

bool visible() { return host::attached() && host::surface().widthPx > 0 && host::surface().heightPx > 0; }

void pass(SceneInput in) {
  if (!visible()) return;
  if (surfaceSeen != host::surfaceRevision()) {
    surfaceSeen = host::surfaceRevision();
    asked = nullptr;
    due = SETTLE;
    scene.redraw();
  }
  if (!host::hasText()) scene.resetText();
  scene.setAtlas(host::atlas());
  const Surface& s = host::surface();
  in.widthPx = s.widthPx, in.heightPx = s.heightPx, in.scale = s.scale;
  in.safeL = s.safeL, in.safeT = s.safeT, in.safeR = s.safeR, in.safeB = s.safeB;
  if (anew) {
    // By way of the lobby, which takes the last match down.
    SceneInput lobby = in;
    lobby.screen = Screen::Lobby;
    scene.redraw();
    build(lobby);
    anew = false;
  }
  build(in);
}

bool frame(double nowMs, double simMs, SceneInput in) {
  if (!visible()) return false;
  if (counters.last) counters.interval.add(nowMs - counters.last);
  else counters.first = nowMs;
  counters.last = nowMs;
  counters.sim.add(simMs);

  const Clock::time_point start = Clock::now();
  pass(in);
  if (stale) upload();
  counters.build.add(msSince(start));
  if (!due) {
    inputAt.reset();
    return false;
  }

  const Clock::time_point submitted = Clock::now();
  const bool presented = host::present();
  counters.submit.add(msSince(submitted));
  if (const double gpu = host::gpuMs(); gpu > 0) counters.gpu.add(gpu);
  if (presented) {
    due--;
    if (inputAt) counters.input.add(std::max(0., nowMs - *inputAt));   // a frame's time may lie before it
    inputAt.reset();
  }
  ++(presented ? counters.presented : counters.skipped);
  return presented;
}

void restart() {
  anew = true;
  asked = nullptr;
  inputAt.reset();
  retext();
}

const char* takeAsset() {
  const AtlasPage* wanted = scene.wantedAtlas();
  if (!visible() || wanted == host::atlas() || wanted == asked) return nullptr;
  asked = wanted;
  return wanted->name;
}

std::vector<TextRequest> takeText() {
  std::vector<TextRequest> requests = std::exchange(scene.text().requests, {});
  for (const TextRequest& r : requests) awaited.push_back(r.id);
  return requests;
}

bool loadAtlas(const AtlasPage& page, const uint8_t* bytes, uint32_t length) {
  if (!host::loadAtlas(page, bytes, length)) return false;
  asked = nullptr;   // a late page replaces the right one: that is asked for again
  due = SETTLE;
  return true;
}

void placeText(int id, uint32_t width, uint32_t height, int baseline, const uint8_t* rgbaPremultiplied) {
  awaited.erase(std::remove(awaited.begin(), awaited.end(), id), awaited.end());
  const Sprite* at = scene.text().place(id, width, height, baseline);
  if (!at) return;
  host::uploadText(at->x, at->y, width, height, rgbaPremultiplied);
  counters.textUploads++;
  due = SETTLE;
}

void retext() {
  scene.resetText();
  due = SETTLE;
}

bool ready() {
  return host::atlas() && host::atlas() == scene.wantedAtlas() && surfaceSeen == host::surfaceRevision()
      && awaited.empty() && scene.text().requests.empty() && !due;
}

void inputArrived(double nowMs) {
  if (!inputAt) inputAt = nowMs;
}

std::string perf() {
  const Counters& c = counters;
  uint32_t dropped = 0;
  for (int i = 0; i < BATCHES; i++) dropped += scene.batch(i).dropped;
  const float frame = c.interval.at(.5);
  int late = 0;
  for (uint32_t i = 0; i < std::min(c.interval.count, 512u); i++) late += c.interval.v[i] > frame * 1.5f;

  char out[768];
  int n = std::snprintf(out, sizeof out, "{\"fps\":%.1f,\"presented\":%d,\"skipped\":%d,\"late\":%d",
                        c.last > c.first ? c.presented * 1000. / (c.last - c.first) : 0., c.presented, c.skipped, late);
  const std::pair<const char*, const Samples*> times[] = {
      {"frameMs", &c.interval}, {"simMs", &c.sim}, {"buildMs", &c.build}, {"submitMs", &c.submit}, {"gpuMs", &c.gpu},
      {"inputToFrameMs", &c.input}};
  for (const auto& [name, samples] : times) {
    if (samples->count) n += std::snprintf(out + n, sizeof out - n, ",\"%s\":{\"p50\":%.2f,\"p95\":%.2f}", name, samples->at(.5), samples->at(.95));
  }
  std::snprintf(out + n, sizeof out - n, ",\"quads\":%u,\"dropped\":%u,\"textUploads\":%d}",
                unsigned(c.quads), unsigned(dropped - droppedBefore), c.textUploads);
  droppedBefore = dropped;
  const double last = c.last;
  counters = Counters();
  counters.first = counters.last = last;
  return out;
}

}  // namespace hex::picture
