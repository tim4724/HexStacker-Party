// hex/layout.h against tests/fixtures/layout-corpus.jsonl, first recorded from the
// canvas display the web had before. One line per surface and player count:
//
//   w, h, scale, safe, n    the input: device pixels, device pixels per layout unit, the
//                           insets in device pixels, players
//   mode, cols, rows, d     the grid and tile diameter
//   geo                     the tile lattice of a board. tileR, tileH: the drawn tile
//   boards                  per board its rects and anchors. A text has px, align, baseline
//                           and, where it is squeezed, maxWidth. cells: the centres of the
//                           first, the first lowered and the last cell. popups: the middle
//                           of the first and the last row
//     header.fit            the font sizes for a name and stats that wide at their full size
//     stack.cases           the tile centres for rows ready, batches counting down and a rise.
//                           The widths, cases and popup rows are the same for every board
//   timer, timerPlate       the clock and its fixed background
//
// Every field of every line is compared. Without safe insets it must give the SAME
// DOUBLES, no tolerance. With insets the recorder added the offset to finished
// positions, where this code starts from it: the same numbers rounded at another
// step, so those lines allow INSET_TOLERANCE.
//
// Not in the corpus, so held by nothing here: the corner radius of the plate.

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <string>
#include <utility>
#include <vector>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex/constants.h"
#include "hex/json_read.h"
#include "hex/layout.h"

using namespace hex;

namespace {

const char* const CORPUS = "/layout-corpus.jsonl";

// Layout units, absolute: two units in the last place of a coordinate in 1024..2048.
constexpr double INSET_TOLERANCE = 5e-13;

Value object(std::initializer_list<std::pair<const char*, Value>> fields) {
  Value v = Value::Obj();
  for (const auto& f : fields) v.set(f.first, f.second);
  return v;
}

Value num(double v) { return Value::Num(v); }

Value json(const Point& p) { return object({{"x", num(p.x)}, {"y", num(p.y)}}); }

Value json(const Rect& r) {
  Value v = object({{"x", num(r.x)}, {"y", num(r.y)}, {"w", num(r.w)}, {"h", num(r.h)}});
  if (r.r > 0) v.set("r", num(r.r));
  return v;
}

Value json(const Text& t) {
  const char* const align[] = {"left", "center", "right"};
  const char* const baseline[] = {"alphabetic", "middle", "top"};
  Value v = object({{"x", num(t.x)}, {"y", num(t.y)}, {"px", num(t.px)},
                    {"align", Value::Str(align[int(t.align)])},
                    {"baseline", Value::Str(baseline[int(t.baseline)])}});
  if (t.maxWidth > 0) v.set("maxWidth", num(t.maxWidth));
  return v;
}

Value json(const PreviewPiece& p) { return object({{"x", num(p.x)}, {"y", num(p.y)}, {"size", num(p.size)}}); }

struct StackCase { int ready; std::vector<int> batches; double rise; };
const StackCase STACK_CASES[] = {{2, {3}, 0}, {0, {1, 2}, .5}, {5, {5, 5, 5}, 0}, {0, {5, 5, 5, 5}, 0}};

Value json(const Layout& l, const BoardRects& b) {
  Value fits = Value::Arr();
  for (const auto& [nameW, statsW] : {std::pair<double, double>{1, 1}, {100000, 100000}, {100000, 1}}) {
    const Header h = fitHeader(l, b, nameW, statsW);
    fits.push(object({{"nameW", num(nameW)}, {"statsW", num(statsW)}, {"namePx", num(h.name.px)}, {"statsPx", num(h.stats.px)}}));
  }
  const Header header = fitHeader(l, b, 1, 1);

  Value cases = Value::Arr();
  for (const StackCase& c : STACK_CASES) {
    Value batches = Value::Arr();
    for (const int lines : c.batches) batches.push(num(lines));
    StackRows rows;
    stackRows(b.stack, c.ready, c.batches, c.rise, rows);
    Value ys = Value::Arr();
    for (double y : rows.ys) ys.push(num(y));
    cases.push(object({{"ready", num(c.ready)}, {"batches", batches}, {"rise", num(c.rise)}, {"pitch", num(rows.pitch)}, {"ys", ys}}));
  }

  Value next = Value::Arr();
  for (const PreviewPiece& p : b.next) next.push(json(p));

  Value popups = Value::Arr();
  for (const int row : {0, VISIBLE_ROWS - 1}) {
    Value popup = json(cellCenter(l, b, 4, row));
    popup.set("row", num(row));
    popup.set("px", num(l.popupPx));
    popups.push(popup);
  }

  Rect plate = b.plate;
  plate.r = 0;   // see the top of the file
  return object({
      {"well", json(b.well)},
      {"plate", json(plate)},
      {"cells", object({{"first", json(cellCenter(l, b, 0, 0))},
                        {"odd", json(cellCenter(l, b, 1, 0))},
                        {"last", json(cellCenter(l, b, 8, 14))}})},
      {"header", object({{"x", num(b.headerX)}, {"w", num(b.headerWidth)}, {"name", json(header.name)},
                         {"stats", json(header.stats)}, {"fit", fits}})},
      {"hold", object({{"tray", json(b.holdTray)}, {"label", json(b.holdLabel)}, {"piece", json(b.hold)}, {"empty", json(b.holdEmpty)}})},
      {"next", object({{"tray", json(b.nextTray)}, {"label", json(b.nextLabel)}, {"pieces", next}})},
      {"stack", object({{"x", num(b.stack.x)}, {"bottom", num(b.stack.bottom)}, {"height", num(b.stack.height)},
                        {"pitch", num(b.stack.pitch)}, {"cases", cases}})},
      {"ko", json(b.ko)},
      {"disconnected", json(b.disconnected)},
      {"qr", object({{"card", json(b.qrCard)}, {"code", json(b.qrCode)}, {"label", json(b.qrLabel)}})},
      {"popups", popups},
  });
}

Surface surfaceOf(const Value& line) {
  const Value& safe = *line.find("safe");
  return {line.find("w")->num, line.find("h")->num, line.find("scale")->num,
          safe.find("l")->num, safe.find("t")->num, safe.find("r")->num, safe.find("b")->num};
}

// Check the relationships independently of the recorded coordinates. A new
// recording must not be able to bless a lopsided row or an obscured name.
const char* placement(const Surface& surface, int count) {
  const Layout l = computeLayout(surface, count);
  const double w = surface.widthPx / surface.scale, h = surface.heightPx / surface.scale;
  const double left = std::max(.025 * w, surface.safeL / surface.scale);
  const double right = w - std::max(.025 * w, surface.safeR / surface.scale);
  const double centre = (left + right) / 2;
  const Rect& clock = l.timerPlate;
  if (std::abs(count % 2 ? clock.x - left : clock.x + clock.w / 2 - centre) > .01) return "clock anchor";
  if (clock.y < std::max(.025 * h, surface.safeT / surface.scale) - .01) return "clock above safe area";
  const double end = clock.y + clock.h;
  for (int i = 0, first = 0; i < count; i++) {
    const BoardRects& b = l.boards[i];
    if (b.holdTray.y < end || b.nextTray.y < end) return "clock over tray";
    if (b.headerY >= clock.y && b.headerY <= end &&
        b.headerX - b.headerWidth / 2 < clock.x + clock.w && b.headerX + b.headerWidth / 2 > clock.x)
      return "clock over header";
    const double limit = i == first ? surface.safeL / surface.scale : l.boards[i - 1].plate.x + l.boards[i - 1].plate.w;
    if (count > 1 && (b.stack.x - b.stack.pitch / 2 < limit || b.stack.x + b.stack.pitch / 2 > b.well.x))
      return "garbage outside gap";
    if (i + 1 == count || l.boards[i + 1].plate.y != b.plate.y) {
      const double x0 = l.boards[first].holdTray.x, x1 = b.nextTray.x + b.nextTray.w;
      if (x0 < left - .01 || x1 > right + .01 || std::abs((x0 + x1) / 2 - centre) > .01) return "row margins";
      first = i + 1;
    }
  }
  return nullptr;
}

// The line again, with this build's answers in place of the recorded ones.
Value recompute(const Value& line) {
  const Value &w = *line.find("w"), &h = *line.find("h"), &scale = *line.find("scale"),
              &safe = *line.find("safe"), &n = *line.find("n");
  const Layout l = computeLayout(surfaceOf(line), int(n.num));
  Value boards = Value::Arr();
  for (int i = 0; i < int(n.num); i++) boards.push(json(l, l.boards[i]));

  const char* const modes[] = {"side", "top", "compact", "split"};
  return object({
      {"w", w}, {"h", h}, {"scale", scale}, {"safe", safe}, {"n", n},
      {"mode", Value::Str(modes[int(l.mode)])}, {"cols", num(l.cols)}, {"rows", num(l.rows)}, {"d", num(l.d)},
      {"geo", object({{"cellSize", num(l.cellSize)}, {"hexSize", num(l.hexSize)}, {"hexH", num(l.hexH)},
                      {"colW", num(l.colW)}, {"pad", num(l.pad)}, {"tileR", num(l.tileR)}, {"tileH", num(l.tileH)}})},
      {"boards", boards},
      {"timer", json(l.timer)},
      {"timerPlate", json(l.timerPlate)},
  });
}

// Replaces each number of `actual` by the recorded one it is within `tolerance`
// of. Everything else is left for diff_val, which has no tolerance.
void snap(Value& actual, const Value& recorded, double tolerance) {
  if (actual.type != recorded.type) return;
  if (actual.type == Value::NUM && std::fabs(actual.num - recorded.num) <= tolerance) actual.num = recorded.num;
  for (size_t i = 0; i < actual.arr.size() && i < recorded.arr.size(); i++)
    snap(actual.arr[i], recorded.arr[i], tolerance);
  for (auto& field : actual.obj)
    if (const Value* r = recorded.find(field.first)) snap(field.second, *r, tolerance);
}

int replay(const std::string& path) {
  std::ifstream in(path);
  if (!in) { std::fprintf(stderr, "cannot open %s\n", path.c_str()); return 2; }
  int lines = 0, failures = 0;
  for (std::string text; std::getline(in, text);) {
    lines++;
    Value recorded;
    std::string err;
    if (!corpus::read_line(text, recorded, &err)) {
      std::fprintf(stderr, "line %d: %s\n", lines, err.c_str());
      return 2;
    }
    if (const char* why = placement(surfaceOf(recorded), int(recorded.find("n")->num))) {
      std::fprintf(stderr, "FAIL line %d: %s\n", lines, why);
      failures++;
    }
    Value actual = recompute(recorded);
    for (const auto& inset : recorded.find("safe")->obj)
      if (inset.second.num != 0) { snap(actual, recorded, INSET_TOLERANCE); break; }
    const corpus::Diff d = corpus::diff_val(recorded, actual, "");
    if (d.differ) {
      std::fprintf(stderr, "FAIL line %d (%gx%g, %g players) %s: recorded %s, got %s\n", lines,
                   recorded.find("w")->num, recorded.find("h")->num, recorded.find("n")->num,
                   d.path.c_str(), d.expected.c_str(), d.actual.c_str());
      failures++;
    }
  }
  std::printf("layout: %d lines, %d failed\n", lines, failures);
  return lines == 0 || failures ? 1 : 0;
}

}  // namespace

int main(int argc, char** argv) {
  std::string fixtures, out;
  if (corpus::wants_record(argc, argv, &fixtures, &out))
    return corpus::record(fixtures + CORPUS, out + CORPUS, recompute);
  if (argc != 2) { std::fprintf(stderr, "usage: layout_check <fixtures>\n"); return 2; }
  return replay(argv[1] + std::string(CORPUS));
}
