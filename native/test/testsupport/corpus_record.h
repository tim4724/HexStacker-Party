// The command line every check in native/test takes, and the --record walk
// behind its second form:
//
//   <name>_check <fixtures>                        replay the corpora under <fixtures>
//   <name>_check --record <fixtures> --out=<dir>   re-emit them under <dir>, at the
//                                                  same paths relative to <fixtures>
//
// <fixtures> is tests/fixtures; a check appends its own file names. ctest runs
// both forms for every check (native/CMakeLists.txt): record_<name> records into
// a scratch directory and then replays that directory, so a recorder is
// exercised from the day its check exists. `npm run test:native -- --record
// <name>` copies the recorded files over tests/fixtures. A check without a
// corpus accepts both forms and ignores the arguments.
//
// record() re-emits a corpus from THIS build: each line's inputs are fed back
// through the C++ and the line is written again with the C++'s own answers in
// place of the recorded ones. It never invents a case: which ops, in which
// order, with which arguments is read off the committed file.
//
// Where every line can be recomputed on its own, check_lines() is the whole check.
//
// An unexplained difference between a re-recorded file and the committed one is
// a defect in the change, never in the fixture.
#pragma once

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <string>

#include "corpus_diff.h"
#include "hex/canonical.h"

namespace hex {
namespace corpus {

// Given one parsed corpus line, return the line to write. A Value of type UNDEF
// copies the original text through verbatim (headers, scenario markers).
using Recompute = std::function<Value(const Value&)>;

// Returns 0 on success, non-zero (with a message on stderr) otherwise.
inline int record(const std::string& inPath, const std::string& outPath, const Recompute& f) {
  std::ifstream in(inPath);
  if (!in) { std::fprintf(stderr, "--record: cannot open %s\n", inPath.c_str()); return 2; }
  std::error_code ignored;
  std::filesystem::create_directories(std::filesystem::path(outPath).parent_path(), ignored);
  std::ofstream out(outPath, std::ios::binary);
  if (!out) { std::fprintf(stderr, "--record: cannot write %s\n", outPath.c_str()); return 2; }

  std::string line;
  int n = 0;
  while (std::getline(in, line)) {
    if (line.empty()) continue;
    Value v;
    std::string err;
    if (!read_line(line, v, &err)) {
      std::fprintf(stderr, "--record: parse at line %d: %s\n", n + 1, err.c_str());
      return 2;
    }
    const Value rebuilt = f(v);
    // "\n", not std::endl: the committed files end every line with a bare LF.
    out << (rebuilt.type == Value::UNDEF ? line : canonical_stringify(rebuilt)) << "\n";
    n++;
  }
  return 0;
}

// True for "--record <fixtures> --out=<dir>", with both filled in.
inline bool wants_record(int argc, char** argv, std::string* fixtures, std::string* outDir) {
  bool seen = false;
  for (int i = 1; i < argc; i++) {
    const std::string a = argv[i];
    if (a == "--record" && i + 1 < argc) { seen = true; *fixtures = argv[++i]; continue; }
    if (a.rfind("--out=", 0) == 0) { *outDir = a.substr(6); continue; }
  }
  return seen && !outDir->empty();
}

// Both forms of the command line for one JSONL file: a recomputed line has to be
// the recorded one.
inline int check_lines(int argc, char** argv, const std::string& fileName, const Recompute& f) {
  std::string fixtures, outDir;
  if (wants_record(argc, argv, &fixtures, &outDir)) return record(fixtures + fileName, outDir + fileName, f);
  if (argc != 2) {
    std::fprintf(stderr, "usage: %s <fixtures> | --record <fixtures> --out=<dir>\n", argv[0]);
    return 2;
  }
  const std::string path = argv[1] + fileName;
  std::ifstream in(path, std::ios::binary);
  int lines = 0, bad = 0;
  for (std::string text, err; std::getline(in, text);) {
    lines++;
    Value line;
    if (!read_line(text, line, &err)) {
      std::fprintf(stderr, "FAIL line %d: %s\n", lines, err.c_str());
      return 1;
    }
    const Diff d = diff_val(line, f(line), "");
    if (!d.differ || ++bad > 10) continue;
    const Value* name = line.find(line.has("name") ? "name" : "op");
    std::fprintf(stderr, "FAIL line %d (%s) at %s\n  recorded %s\n  replayed %s\n", lines, name ? name->str.c_str() : "",
                 d.path.c_str(), d.expected.c_str(), d.actual.c_str());
  }
  std::printf("%s: %d lines, %d bad\n", &fileName[1], lines, bad);
  if (lines < 2) std::fprintf(stderr, "FAIL nothing to replay in %s\n", path.c_str());   // one may be a header
  return lines >= 2 && bad == 0 ? 0 : 1;
}

}  // namespace corpus
}  // namespace hex
