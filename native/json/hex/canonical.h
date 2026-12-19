// Canonical JSON and FNV-1a: the format of every corpus line, state hash and ABI
// answer. Value is a tagged JSON tree; canonical_stringify prints it with
// recursively sorted keys and shortest-form numbers (hex/jsonnum.h), byte-identical
// to JSON.stringify over sorted keys. fnv1a hashes the UTF-8 bytes of that string.
//
// Key order: JS sorts by UTF-16 code unit. Every key here is ASCII, so the
// std::string byte compare gives the same order.
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <utility>
#include <vector>

namespace hex {

struct Value {
  enum Type { UNDEF, NUL, BOOL, NUM, STR, ARR, OBJ };
  Type type = UNDEF;
  bool b = false;
  double num = 0.0;
  std::string str;
  std::vector<Value> arr;
  std::vector<std::pair<std::string, Value>> obj;

  // Out of line (canonical.cc): a tree is built field by field at every call
  // site, and inline each call carried the temporary, its destructor and the
  // unwind pad. The deleted nullptr_t forms stop `Str({})` and `set({}, v)`
  // from picking the pointer overload with a null.
  static Value Null();
  static Value Bool(bool x);
  static Value Num(double x);
  static Value Str(std::string s);
  static Value Str(const char* s);
  static Value Str(std::nullptr_t) = delete;
  static Value Arr();
  static Value Obj();

  // Object member lookup; nullptr when the key is absent OR present-but-undefined
  // (the two are indistinguishable in JS, and canonical_stringify drops both).
  const Value* find(const std::string& key) const {
    for (const auto& kv : obj)
      if (kv.first == key && kv.second.type != UNDEF) return &kv.second;
    return nullptr;
  }
  bool has(const std::string& key) const { return find(key) != nullptr; }

  // Array append.
  void push(Value x);
  // Object set, with JS assignment semantics: an existing key is replaced in
  // place, a new one appended. A value of type UNDEF is dropped at stringify
  // time, as JSON.stringify drops undefined.
  void set(std::string key, Value x);
  void set(const char* key, Value x);
  void set(std::nullptr_t, Value) = delete;
};

// JSON.stringify with a recursive key sort and shortest-form numbers.
std::string canonical_stringify(const Value& v);

// Same bytes into a caller-owned buffer (cleared first), so a scratch string
// keeps its capacity across calls.
void canonical_stringify_into(const Value& v, std::string& out);

// JSON string escaping identical to JSON.stringify's QuoteJSONString: escapes
// " \ and control chars (\b \t \n \f \r, else \u00XX lowercase), passes bytes
// >= 0x20 through verbatim (no forward-slash escaping, no non-ASCII escaping).
std::string json_quote(const std::string& s);

// 32-bit FNV-1a over UTF-8 bytes; fnv1a_hex is its lowercase 8-digit form.
// h *= prime on uint32_t wraps exactly like Math.imul.
uint32_t fnv1a(const std::string& utf8);
std::string fnv1a_hex(const std::string& utf8);

}  // namespace hex
