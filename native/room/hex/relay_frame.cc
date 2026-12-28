#include "hex/relay_frame.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include "hex/json_parse.h"
#include "hex/json_read.h"

namespace hex {
namespace relay {

namespace {

Value typed(const char* type) {
  Value frame = Value::Obj();
  frame.set("type", Value::Str(type));
  return frame;
}

Value field(const Value& frame, const char* key) {
  const Value* v = frame.find(key);
  return v ? *v : Value::Null();
}

std::string encodeUriComponent(const std::string& s) {
  static const char HEX[] = "0123456789ABCDEF";
  std::string out;
  for (const unsigned char c : s) {
    const bool kept = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
        || (c != 0 && std::strchr("-_.!~*'()", c));
    if (kept) {
      out += char(c);
    } else {
      out += '%';
      out += HEX[c >> 4];
      out += HEX[c & 15];
    }
  }
  return out;
}

}  // namespace

Value create(const std::string& clientId, int maxClients, const std::string& url) {
  Value frame = typed("create");
  frame.set("clientId", Value::Str(clientId));
  frame.set("maxClients", Value::Num(maxClients));
  if (!url.empty()) frame.set("url", Value::Str(url));
  return frame;
}

Value join(const std::string& clientId, const std::string& room) {
  Value frame = typed("join");
  frame.set("clientId", Value::Str(clientId));
  frame.set("room", Value::Str(room));
  return frame;
}

Value sendTo(int peer, Value data) {
  Value frame = typed("send");
  frame.set("data", std::move(data));
  frame.set("to", Value::Num(peer));
  return frame;
}

Value setState(Value snapshot) {
  Value frame = typed("set_state");
  frame.set("data", std::move(snapshot));
  return frame;
}

Value closeRoom() { return typed("close_room"); }

Inbound classify(const std::string& text) {
  Inbound in;
  if (!json::Parser(text).parse(in.frame) || in.frame.type != Value::OBJ) return in;
  const std::string type = json::str_field(in.frame, "type");
  in.route = type == "message" ? Inbound::MESSAGE : type == "state" ? Inbound::STATE : Inbound::PROTOCOL;
  in.from = field(in.frame, "from");
  in.data = field(in.frame, "data");
  return in;
}

Closed closed(int code, int failuresBefore) {
  if (code == 4000) return {Closed::REPLACED};
  if (code == 4001) return {Closed::ROOM_CLOSED};
  const int attempt = failuresBefore + 1;
  if (attempt > MAX_RECONNECT_ATTEMPTS) return {Closed::GAVE_UP, attempt};
  return {Closed::RETRY, attempt, std::min(1000 * std::pow(1.5, attempt - 1), 5000.0)};
}

std::string roomUrl(const std::string& base, const std::string& room) {
  return base + "/" + encodeUriComponent(room);
}

std::string instanceUrl(const std::string& base, const std::string& room, const std::string& instance) {
  if (instance.empty()) return base;
  return roomUrl(base, room) + "?instance=" + encodeUriComponent(instance);
}

}  // namespace relay
}  // namespace hex
