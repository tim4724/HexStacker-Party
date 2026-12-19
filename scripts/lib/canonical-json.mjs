// The text every corpus is written in: keys sorted at every level, no whitespace,
// numbers as JSON.stringify prints them. The C++ twin is native/json/hex/canonical.h.
export function canonicalStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalStringify(v[k])).join(',') + '}';
}
