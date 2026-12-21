// The screens of the gallery, the clips and the benchmark, put into the live session.
#pragma once

#include <functional>

#include "hex/session.h"

namespace hex {

// `json` is the `fixture` object of a row in scripts/gallery/scenarios.json. The header
// of native/test/fixtures_check.cc describes its keys. Two things the corpus does not have:
//
//   "replay": true        the scene runs, from `t` on. Without it the screen stands still
//   "scenario": "bench"   bench_tape.inc, the match of `players` at `level`, over and
//                         over. It runs by itself, with a `t` it stands there.
//                         `tape` plays other ops on `seed`, with soft drops at the
//                         speed `softDrop`: artwork/ad-clip/tape.cc records them
//
// Null, or why there is no such screen. The session is offline from here on either way.
//
// `draw` is called whenever the scene has to look at the session, before the screen is
// there: at the empty lobby it comes in by, at the start of a countdown, and with a `t`
// at every frame up to it.
// That is how the scene knows an effect that is under way. It sees nothing before
// hex_surface has given it one, so with a `t` the surface comes first.
const char* loadFixture(Session& session, const Value& json, const std::function<void()>& draw = [] {});

}  // namespace hex
