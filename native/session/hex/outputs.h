// What the host must act on since the last drain, and the one JSON object it gets
// it as. Keys are there only when there is something in them. The host performs
// them in this order:
//
//   send    complete relay frames, for the socket that is open now
//   link    {"op":"open","url":...} | {"op":"close"}, in order. An open replaces the
//           socket before it; nothing that one still says may come in any more.
//   rtc     {"peer":3,"signal":{"__rtc":...}} | {"peer":3,"close":true}, in order
//   audio   the cues below, in order
//   asset   atlas pages for hex_asset: "atlas-1x" | "atlas-full"
//   text    strings and QR codes for hex_text. native/scene/hex/text_slots.h says what
//           the bitmap has to look like.
//             {"id":12,"parts":[{"key":"hud_level","n":3},{"lit":"  \u00b7  "},...],
//              "px":16,"weight":550,"color":"#B7C4DF","spacing":0,"outline":0}
//             {"id":40,"qr":"https://...","px":220}
//           The keys: hud_hold hud_next hud_empty hud_level n_lines ko double triple
//           disconnected scan_to_rejoin
//   store   {"highscores":"<text>","muted":true}, what to keep for the next launch
//   chrome  the document renderChrome explains in public/display/DisplayUI.js, whole
#pragma once

#include <optional>
#include <string>
#include <vector>

#include "hex/canonical.h"

namespace hex {

enum class Cue { BEEP, GO, MUSIC_START, MUSIC_PAUSE, MUSIC_RESUME, MUSIC_STOP };
inline constexpr const char* CUE_NAMES[] = {"beep", "go", "music_start", "music_pause", "music_resume", "music_stop"};

struct Outputs {
  struct Rtc { int peer; Value signal; };   // UNDEF closes the connection

  std::vector<std::string> send;
  std::vector<std::string> link;            // a URL to open, empty to close
  std::vector<Rtc> rtc;
  std::vector<Cue> audio;
  std::vector<std::string> asset;
  std::vector<Value> text;                  // as they go out
  std::optional<std::string> highscores;
  std::optional<bool> muted;
  Value chrome;                             // UNDEF while it has not moved

  bool empty() const;
  // Writes the object into `json` and starts over.
  void drain(std::string& json);
};

// False for text no host can decode. Half a surrogate pair out of a JSON escape
// makes such text, so what a phone wrote is checked before it is handed on.
bool isUtf8(const std::string& text);

}  // namespace hex
