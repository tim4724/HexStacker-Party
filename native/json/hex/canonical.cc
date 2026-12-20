#include "hex/canonical.h"

#include <algorithm>
#include <cmath>
#include <cstdio>

#include "hex/jsonnum.h"

namespace hex {

Value Value::Null() { Value v; v.type = NUL; return v; }
Value Value::Bool(bool x) { Value v; v.type = BOOL; v.b = x; return v; }
Value Value::Num(double x) { Value v; v.type = NUM; v.num = x; return v; }
Value Value::Str(std::string s) { Value v; v.type = STR; v.str = std::move(s); return v; }
Value Value::Str(const char* s) { Value v; v.type = STR; v.str = s; return v; }
Value Value::Arr() { Value v; v.type = ARR; return v; }
Value Value::Obj() { Value v; v.type = OBJ; return v; }

void Value::push(Value x) { arr.push_back(std::move(x)); }

void Value::set(std::string key, Value x) {
  for (auto& kv : obj) {
    if (kv.first == key) { kv.second = std::move(x); return; }
  }
  obj.emplace_back(std::move(key), std::move(x));
}
void Value::set(const char* key, Value x) { set(std::string(key), std::move(x)); }

namespace {

// Every node appends into ONE buffer: a std::string returned per node would
// allocate per node and copy every byte once per nesting level.

// The bytes JSON may not carry raw: the C0 controls, the quote and the
// backslash. Everything else, UTF-8 continuation bytes included, is copied
// verbatim, which is what makes the run-based loop below legal.
constexpr bool escapes(unsigned char c) { return c < 0x20 || c == '"' || c == '\\'; }
struct EscapeTable {
  bool hit[256];
  constexpr EscapeTable() : hit{} { for (int i = 0; i < 256; i++) hit[i] = escapes((unsigned char)i); }
};
constexpr EscapeTable kEscape{};

// Scans for the next byte that escapes and bulk-appends the run before it.
void quote_into(const std::string& s, std::string& o) {
  o += '"';
  const char* const p = s.data();
  const size_t n = s.size();
  size_t run = 0;
  for (size_t i = 0; i < n; i++) {
    const unsigned char c = (unsigned char)p[i];
    if (!kEscape.hit[c]) continue;
    if (i > run) o.append(p + run, i - run);
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\b': o += "\\b"; break;
      case '\t': o += "\\t"; break;
      case '\n': o += "\\n"; break;
      case '\f': o += "\\f"; break;
      case '\r': o += "\\r"; break;
      default: {                             // the remaining C0 controls
        char buf[8];
        std::snprintf(buf, sizeof buf, "\\u%04x", c);
        o += buf;
      }
    }
    run = i + 1;
  }
  if (n > run) o.append(p + run, n - run);
  o += '"';
}

void stringify_into(const Value& v, std::string& o) {
  switch (v.type) {
    case Value::NUL:
    case Value::UNDEF:  // only reachable as an array element; JS maps undefined -> null
      o += "null";
      return;
    case Value::BOOL:
      o += v.b ? "true" : "false";
      return;
    case Value::NUM:
      if (std::isfinite(v.num)) js_number_into(v.num, o);
      else o += "null";
      return;
    case Value::STR:
      quote_into(v.str, o);
      return;
    case Value::ARR:
      o += '[';
      for (size_t i = 0; i < v.arr.size(); i++) {
        if (i) o += ',';
        stringify_into(v.arr[i], o);  // UNDEF elements fall through to "null"
      }
      o += ']';
      return;
    case Value::OBJ: {
      // Object.keys(...).filter(v[k] !== undefined).sort()
      std::vector<const std::pair<std::string, Value>*> kept;
      kept.reserve(v.obj.size());
      for (const auto& kv : v.obj)
        if (kv.second.type != Value::UNDEF) kept.push_back(&kv);
      std::sort(kept.begin(), kept.end(),
                [](const auto* a, const auto* b) { return a->first < b->first; });
      o += '{';
      for (size_t i = 0; i < kept.size(); i++) {
        if (i) o += ',';
        quote_into(kept[i]->first, o);
        o += ':';
        stringify_into(kept[i]->second, o);
      }
      o += '}';
      return;
    }
  }
  o += "null";
}

}  // namespace

std::string json_quote(const std::string& s) {
  std::string o;
  o.reserve(s.size() + 2);
  quote_into(s, o);
  return o;
}

std::string canonical_stringify(const Value& v) {
  std::string o;
  // Only containers are worth pre-sizing: a lone scalar stays inside the
  // small-string buffer.
  if (v.type == Value::ARR || v.type == Value::OBJ) o.reserve(4096);
  stringify_into(v, o);
  return o;
}

void canonical_stringify_into(const Value& v, std::string& out) {
  out.clear();
  stringify_into(v, out);
}

uint32_t fnv1a(const std::string& utf8) {
  uint32_t h = 0x811c9dc5u;
  for (unsigned char b : utf8) { h ^= b; h *= 0x01000193u; }
  return h;
}

std::string fnv1a_hex(const std::string& utf8) {
  char b[9];
  std::snprintf(b, sizeof b, "%08x", fnv1a(utf8));
  return std::string(b);
}

}  // namespace hex
