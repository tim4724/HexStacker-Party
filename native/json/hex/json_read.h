// The shared field readers for JSON that crossed a boundary: is this key
// present and a number, present and a string, JS-truthy, and what an
// unparseable payload falls back to.
//
// `truthy` is JS truthiness, not a bool test. Fields arriving here were written
// by JS and decided there with `if (x)`: a missing key, `false`, `0`, `""` and
// `null` are false, every other value is true, `[]` and `{}` included.
#pragma once

#include <string>
#include <vector>

#include "hex/canonical.h"
#include "hex/json_parse.h"

namespace hex {
namespace json {

// ---- presence + type ---------------------------------------------------------
// `find` already returns nullptr for an absent OR present-but-undefined key, so
// every reader below takes the nullptr case as "the JS side sent nothing".

inline bool is_num(const Value* v) { return v && v->type == Value::NUM; }
inline bool is_str(const Value* v) { return v && v->type == Value::STR; }
inline bool is_arr(const Value* v) { return v && v->type == Value::ARR; }
inline bool is_obj(const Value* v) { return v && v->type == Value::OBJ; }

// JS truthiness. See the note up top before changing anything here.
inline bool truthy(const Value* v) {
  if (!v) return false;
  switch (v->type) {
    case Value::BOOL: return v->b;
    case Value::NUM: return v->num != 0 && v->num == v->num;   // NaN is falsy
    case Value::STR: return !v->str.empty();
    case Value::ARR:
    case Value::OBJ: return true;
    default: return false;                                     // undefined, null
  }
}

// ---- fields of an object -----------------------------------------------------
// A wrong-typed field reads as absent: `{"level": "3"}` gets the default, not a
// coerced 3. Where a caller needs JS coercion it does it locally.

inline bool truthy(const Value& o, const char* k) { return truthy(o.find(k)); }

inline double num_field(const Value& o, const char* k, double dflt = 0.0) {
  const Value* v = o.find(k);
  return is_num(v) ? v->num : dflt;
}

inline std::string str_field(const Value& o, const char* k,
                             const char* dflt = "") {
  const Value* v = o.find(k);
  return is_str(v) ? v->str : std::string(dflt);
}

// An array field as itself, or an empty array, so a caller can iterate without
// a null check.
inline Value arr_field(const Value& o, const char* k) {
  const Value* v = o.find(k);
  return is_arr(v) ? *v : Value::Arr();
}

// The numbers of an array field, skipping anything that is not one.
inline std::vector<double> num_list(const Value& o, const char* k) {
  std::vector<double> out;
  const Value* v = o.find(k);
  if (!is_arr(v)) return out;
  for (const Value& e : v->arr) {
    if (e.type == Value::NUM) out.push_back(e.num);
  }
  return out;
}

// The strings of an array field, same rule.
inline std::vector<std::string> str_list(const Value& o, const char* k) {
  std::vector<std::string> out;
  const Value* v = o.find(k);
  if (!is_arr(v)) return out;
  for (const Value& e : v->arr) {
    if (e.type == Value::STR) out.push_back(e.str);
  }
  return out;
}

// ---- whole payloads ----------------------------------------------------------

// Parse an argument, or fall back. Null and empty text count as unparseable.
inline Value parse_or(const char* json, Value fallback) {
  if (!json || !*json) return fallback;
  bool ok = false;
  Value v = parse(json, &ok);
  return ok ? v : fallback;
}

}  // namespace json
}  // namespace hex
