// hex/layout.h against tests/fixtures/layout-corpus.jsonl, first recorded from the
// canvas display the web had before. One line per surface and player count:
//
//   w, h, scale, safe, n    the input: device pixels, device pixels per layout unit, the
//                           insets in device pixels, players
//   mode, cols, rows, d, band, usable, above, below, boardOffset
//                           what boardLayout() chose
//   geo                     the tile lattice of a board. tileR, tileH: the drawn tile
//   boards                  per board its rects and anchors. A text has px, align, baseline
//                           and, where it is squeezed, maxWidth. cells: the centres of the
//                           first, the first lowered and the last cell. popups: the middle
//                           of the first and the last row
//     header.fit            the font sizes for a name and stats that wide at their full size
//     stack.cases           the tile centres for rows ready, batches counting down and a rise
//   timer
//
// Every field of every line is compared. Without safe insets it must give the SAME
// DOUBLES, no tolerance. With insets the recorder added the offset to finished
// positions, where this code starts from it: the same numbers rounded at another
// step, so those lines allow INSET_TOLERANCE.
//
// Not in the corpus, so held by nothing here: the corner radius of the plate.

#include <cmath>
#include <cstdio>
#include <fstream>
#include <string>

#include "corpus_diff.h"
#include "corpus_record.h"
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

// `recorded` supplies the case inputs (measured widths, backlogs, popup rows).
Value json(const Layout& l, const BoardRects& b, const Value& recorded) {
  Value fits = Value::Arr();
  for (const Value& f : recorded.find("header")->find("fit")->arr) {
    const Value nameW = *f.find("nameW"), statsW = *f.find("statsW");
    const Header h = fitHeader(l, b, nameW.num, statsW.num);
    fits.push(object({{"nameW", nameW}, {"statsW", statsW}, {"namePx", num(h.name.px)}, {"statsPx", num(h.stats.px)}}));
  }
  const Header header = fitHeader(l, b, 1, 1);

  Value cases = Value::Arr();
  for (const Value& c : recorded.find("stack")->find("cases")->arr) {
    const Value ready = *c.find("ready"), batches = *c.find("batches"), rise = *c.find("rise");
    std::vector<int> lines;
    for (const Value& n : batches.arr) lines.push_back(int(n.num));
    StackRows rows;
    stackRows(b.stack, int(ready.num), lines, rise.num, rows);
    Value ys = Value::Arr();
    for (double y : rows.ys) ys.push(num(y));
    cases.push(object({{"ready", ready}, {"batches", batches}, {"rise", rise}, {"pitch", num(rows.pitch)}, {"ys", ys}}));
  }

  Value next = Value::Arr();
  for (const PreviewPiece& p : b.next) next.push(json(p));

  Value popups = Value::Arr();
  for (const Value& p : recorded.find("popups")->arr) {
    Value popup = json(cellCenter(l, b, 4, int(p.find("row")->num)));
    popup.set("row", *p.find("row"));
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
      {"header", object({{"w", num(l.headerWidth)}, {"name", json(header.name)}, {"stats", json(header.stats)}, {"fit", fits}})},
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

// The line again, with this build's answers in place of the recorded ones.
Value recompute(const Value& line) {
  const Value &w = *line.find("w"), &h = *line.find("h"), &scale = *line.find("scale"),
              &safe = *line.find("safe"), &n = *line.find("n");
  const Layout l = computeLayout({w.num, h.num, scale.num, safe.find("l")->num, safe.find("t")->num,
                                  safe.find("r")->num, safe.find("b")->num}, int(n.num));
  Value boards = Value::Arr();
  const Value& recorded = *line.find("boards");
  for (size_t i = 0; i < recorded.arr.size(); i++) boards.push(json(l, l.boards[i], recorded.arr[i]));

  const char* const modes[] = {"side", "top", "compact", "split"};
  return object({
      {"w", w}, {"h", h}, {"scale", scale}, {"safe", safe}, {"n", n},
      {"mode", Value::Str(modes[int(l.mode)])}, {"cols", num(l.cols)}, {"rows", num(l.rows)}, {"d", num(l.d)},
      {"band", num(l.band)}, {"usable", num(l.usable)}, {"above", num(l.above)}, {"below", num(l.below)},
      {"boardOffset", num(l.boardOffset)},
      {"geo", object({{"cellSize", num(l.cellSize)}, {"hexSize", num(l.hexSize)}, {"hexH", num(l.hexH)},
                      {"colW", num(l.colW)}, {"pad", num(l.pad)}, {"tileR", num(l.tileR)}, {"tileH", num(l.tileH)}})},
      {"boards", boards},
      {"timer", json(l.timer)},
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
