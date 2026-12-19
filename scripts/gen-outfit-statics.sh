#!/usr/bin/env bash
#
# Bake the web's variable Outfit (public/shared/fonts, latin + latin-ext) into
# one static TTF per weight for the TV apps: Android API 25 cannot move a
# variable axis, and tvOS addresses a face by name. Each weight is its own
# family ("Outfit 550", PostScript name "Outfit-550") so no weight matching
# gets between a call site and the instance it asked for.
#
# The output is committed, so an ordinary build needs neither uv nor fonttools.
#
# Usage: gen-outfit-statics.sh [--check]
#   --check   fail unless the committed files match a regeneration byte for byte
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TVOS="$ROOT/appletv/Sources/HexStackerTV/Resources/fonts"
ANDROID="$ROOT/android/tv/src/main/res/font"
WEIGHTS="550 650 700 800 900"

OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

# shellcheck disable=SC2086
uv run --no-project --with fonttools==4.69.1 --with brotli==1.2.1 \
  python - "$ROOT/public/shared/fonts" "$OUT" $WEIGHTS <<'PY'
import sys

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

src, out, *weights = sys.argv[1:]


def instance(name, weight):
    font = TTFont(f"{src}/{name}", recalcTimestamp=False)
    instancer.instantiateVariableFont(font, {"wght": weight}, inplace=True)
    font.flavor = None
    return font


for weight in map(int, weights):
    latin, ext = instance("Outfit.woff2", weight), instance("Outfit-ext.woff2", weight)
    # The subsets share a few codepoints. Left in, the merger swaps the latin
    # glyph for the ext copy (a 'locl' lookup), which has none of the latin
    # kerning or mark anchors.
    for table in ext["cmap"].tables:
        for codepoint in latin.getBestCmap():
            table.cmap.pop(codepoint, None)
    font = Merger().merge([latin, ext])

    names = font["name"]
    names.names = [n for n in names.names if n.nameID in (0, 5, 14)]  # copyright, version, licence URL
    for name_id, text in ((1, f"Outfit {weight}"), (2, "Regular"), (3, f"Outfit-{weight}"),
                          (4, f"Outfit {weight}"), (6, f"Outfit-{weight}")):
        names.setName(text, name_id, 3, 1, 0x409)
    font["OS/2"].usWeightClass = weight

    # The merger stamps the current time; the source's dates keep the bytes stable.
    font["head"].created, font["head"].modified = latin["head"].created, latin["head"].modified
    font.recalcTimestamp = False
    font.save(f"{out}/{weight}.ttf")
PY

for w in $WEIGHTS; do
  for dest in "$TVOS/Outfit-$w.ttf" "$ANDROID/outfit_$w.ttf"; do
    if [ "${1:-}" = --check ]; then
      cmp "$OUT/$w.ttf" "$dest" || { echo "stale: run scripts/gen-outfit-statics.sh" >&2; exit 1; }
    else
      cp "$OUT/$w.ttf" "$dest"
    fi
  done
done
[ "${1:-}" = --check ] && echo "Outfit statics match a regeneration" || echo "wrote Outfit statics for: $WEIGHTS"
