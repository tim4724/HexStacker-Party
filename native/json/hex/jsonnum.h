// ECMA-262 Number::toString. The corpora are byte-exact JSON, and JSON.stringify
// prints a number as the SHORTEST decimal that round-trips to the same binary64,
// which the printf family cannot reproduce.
//
// Backed by the vendored google/double-conversion: its EcmaScriptConverter is
// preconfigured to Number.prototype.toString (shortest digits, exponent form
// only outside [1e-6, 1e21), -0 prints "0"). For every finite value this equals
// JSON.stringify(value).
#pragma once

#include <string>

namespace hex {

// JSON.stringify(v) for a finite double v. A NaN or Infinity prints as text
// that is not valid JSON, so a bug that produces one surfaces in the first diff.
std::string js_number_to_string(double v);

// Same digits appended to `out`, without a temporary std::string per number.
void js_number_into(double v, std::string& out);

}  // namespace hex
