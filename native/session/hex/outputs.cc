#include "hex/outputs.h"

#include <cstdint>
#include <utility>

namespace hex {

bool Outputs::empty() const {
  return send.empty() && link.empty() && rtc.empty() && audio.empty() && asset.empty() && text.empty()
      && !highscores && !muted && chrome.type == Value::UNDEF;
}

void Outputs::drain(std::string& json) {
  Value out = Value::Obj();
  const auto list = [&out](const char* key, auto& items, auto toValue) {
    if (items.empty()) return;
    Value values = Value::Arr();
    for (auto& item : items) values.push(toValue(item));
    out.set(key, std::move(values));
  };
  list("send", send, [](std::string& frame) { return Value::Str(std::move(frame)); });
  list("link", link, [](std::string& url) {
    Value op = Value::Obj();
    op.set("op", Value::Str(url.empty() ? "close" : "open"));
    if (!url.empty()) op.set("url", Value::Str(std::move(url)));
    return op;
  });
  list("rtc", rtc, [](Rtc& r) {
    Value v = Value::Obj();
    v.set("peer", Value::Num(r.peer));
    if (r.signal.type == Value::UNDEF) v.set("close", Value::Bool(true));
    else v.set("signal", std::move(r.signal));
    return v;
  });
  list("audio", audio, [](Cue cue) { return Value::Str(CUE_NAMES[int(cue)]); });
  list("asset", asset, [](std::string& page) { return Value::Str(std::move(page)); });
  list("text", text, [](Value& request) { return std::move(request); });
  if (highscores || muted) {
    Value store = Value::Obj();
    if (highscores) store.set("highscores", Value::Str(std::move(*highscores)));
    if (muted) store.set("muted", Value::Bool(*muted));
    out.set("store", std::move(store));
  }
  out.set("chrome", std::move(chrome));
  *this = Outputs();
  canonical_stringify_into(out, json);
}

bool isUtf8(const std::string& text) {
  static const uint32_t SMALLEST[] = {0, 0, 0x80, 0x800, 0x10000};   // by length: less is overlong
  for (size_t i = 0; i < text.size();) {
    const uint32_t lead = uint8_t(text[i]);
    const size_t length = lead < 0x80 ? 1 : lead >> 5 == 6 ? 2 : lead >> 4 == 14 ? 3 : lead >> 3 == 30 ? 4 : 0;
    if (length == 0 || i + length > text.size()) return false;
    uint32_t code = length == 1 ? lead : lead & (0xFF >> (length + 1));
    for (size_t k = 1; k < length; k++) {
      const uint32_t next = uint8_t(text[i + k]);
      if (next >> 6 != 2) return false;
      code = code << 6 | (next & 0x3F);
    }
    if (code < SMALLEST[length] || code > 0x10FFFF || code >> 11 == 0xD800 >> 11) return false;
    i += length;
  }
  return true;
}

}  // namespace hex
