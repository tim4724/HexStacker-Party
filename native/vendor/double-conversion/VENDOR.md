# Vendored google/double-conversion

Upstream: https://github.com/google/double-conversion

- **Tag:** `v3.3.1`
- **Tarball:** `https://github.com/google/double-conversion/archive/refs/tags/v3.3.1.tar.gz`
- **Tarball sha256:** `fe54901055c71302dcdc5c3ccbe265a6c191978f3761ce1414d0895d6b0ea90e`
- **License:** BSD-3-Clause (see `LICENSE`).

## What's here

Only the library source subdirectory `double-conversion/` (all `*.cc` + `*.h`)
plus `LICENSE`. `native/CMakeLists.txt` builds the translation units directly
under the tree's strict-FP flags (target `hex_double_conversion`).

## Rationale

The corpora are byte-exact JSON. `JSON.stringify` prints each number as the
**shortest decimal string that round-trips** to the same IEEE-754 binary64
(ECMA-262 `Number::toString`), which the `printf` family does not reproduce.
double-conversion's `DoubleToStringConverter` in shortest mode emits exactly
those digits (`native/json/hex/jsonnum.cc`).

## Updating

Re-download the tag tarball, verify the sha256 above, and replace the
`double-conversion/` subdir + `LICENSE` wholesale. No local modifications are
made to upstream sources.
