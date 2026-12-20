// Replays tests/fixtures/json-escape-corpus.jsonl, the JSON.stringify oracle
// for the JSON string layer. Per case, BOTH directions:
//   serialize:  json_quote(raw)          == the recorded JSON.stringify output
//   round-trip: json::parse(want).str    == raw
// so an escape the writer emits wrongly and one the reader misreads are each
// caught on their own, and a matching pair of bugs cannot cancel out.
//
// Player names are free text, so the quote, backslash and control-character
// arms are reachable from any phone.

#include <cstdio>
#include <fstream>
#include <string>

#include "corpus_diff.h"
#include "corpus_record.h"
#include "hex/canonical.h"
#include "hex/json_parse.h"

using namespace hex;
using namespace hex::corpus;

namespace {

const char FILE_NAME[] = "/json-escape-corpus.jsonl";

int replay(const std::string& path) {
  std::ifstream in(path);
  if (!in) { std::fprintf(stderr, "cannot open %s\n", path.c_str()); return 2; }

  int cases = 0, bad = 0;
  std::string line, err;
  while (std::getline(in, line)) {
    if (line.empty()) continue;
    Value rec;
    if (!read_line(line, rec, &err)) {
      std::fprintf(stderr, "FAIL corpus line %d: %s\n", cases, err.c_str());
      return 1;
    }
    const Value* raw = rec.find("raw");
    const Value* want = rec.find("want");
    if (!raw || !want || raw->type != Value::STR || want->type != Value::STR) {
      std::fprintf(stderr, "FAIL case %d: missing raw/want\n", cases);
      return 1;
    }
    cases++;

    const std::string got = json_quote(raw->str);
    if (got != want->str) {
      if (++bad <= 10)
        std::fprintf(stderr, "FAIL case %d serialize: got %s, want %s\n",
                     cases, got.c_str(), want->str.c_str());
      continue;
    }
    // The recorded `want` IS a JSON string literal; parsing it must give `raw`.
    bool ok = false;
    const Value back = json::parse(want->str.c_str(), &ok);
    if (!ok || back.type != Value::STR || back.str != raw->str) {
      if (++bad <= 10)
        std::fprintf(stderr, "FAIL case %d round-trip: %s did not read back\n",
                     cases, want->str.c_str());
    }
  }

  std::printf("json escape corpus: %d cases, %d bad\n", cases, bad);
  if (cases == 0) { std::fprintf(stderr, "FAIL corpus was empty\n"); return 1; }
  return bad == 0 ? 0 : 1;
}

Value recompute(const Value& rec) {
  const Value* raw = rec.find("raw");
  if (!raw || raw->type != Value::STR) return Value();
  Value out = Value::Obj();
  out.set("raw", *raw);
  out.set("want", Value::Str(json_quote(raw->str)));
  return out;
}

}  // namespace

int main(int argc, char** argv) {
  std::string fixtures, outDir;
  if (wants_record(argc, argv, &fixtures, &outDir))
    return record(fixtures + FILE_NAME, outDir + FILE_NAME, recompute);
  if (argc != 2) {
    std::fprintf(stderr, "usage: json_escape_check <fixtures> | --record <fixtures> --out=<dir>\n");
    return 2;
  }
  return replay(std::string(argv[1]) + FILE_NAME);
}
