// What the display shows around the boards, the document that
// renderChrome in public/display/DisplayUI.js explains, and what it says of itself
// to the e2e specs.
#include <algorithm>

#include "hex/session.h"

namespace hex {

namespace {

Value orNull(bool known, Value value) { return known ? std::move(value) : Value::Null(); }

Value text(const std::string& s) { return orNull(!s.empty(), Value::Str(s)); }

Value number(const std::optional<double>& n) { return orNull(n.has_value(), Value::Num(n.value_or(0))); }

Value pauseName(PauseReason reason) {
  static constexpr const char* NAMES[] = {"", "manual", "auto", "connection"};
  return text(NAMES[int(reason)]);
}

Value linkValue(const Link& link) {
  Value v = Value::Obj();
  v.set("state", Value::Str(LINK_STATE_NAMES[int(link.state())]));
  v.set("attempt", Value::Num(link.attempt()));
  v.set("max", Value::Num(relay::MAX_RECONNECT_ATTEMPTS));
  return v;
}

// "https://hexstacker.com/ABCD#eu1" -> "hexstacker.com"
std::string hostOf(const std::string& url) {
  const size_t scheme = url.find("://");
  const size_t start = scheme == std::string::npos ? 0 : scheme + 3;
  return url.substr(start, url.find_first_of("/?#", start) - start);
}

Value nameAndColor(const ResultRow& row) {
  Value v = Value::Obj();
  v.set("name", Value::Str(row.playerName.value_or("")));
  v.set("color", orNull(row.colorIndex.has_value(), Value::Num(row.colorIndex.value_or(0))));
  return v;
}

Value seatValue(const Game& game, const Seat& seat) {
  const Board& board = seat.board;
  int ready = 0;
  for (const GarbageBatch& g : board.pending) ready += g.lines;
  Value queue = Value::Arr();
  for (const GarbageBatch& g : seat.queue) {
    Value batch = Value::Obj();
    batch.set("lines", Value::Num(g.lines));
    batch.set("senderId", Value::Num(game.seats[g.sender].id));
    batch.set("msLeft", Value::Num(g.msLeft));
    queue.push(std::move(batch));
  }
  Value piece = Value::Obj();
  piece.set("type", Value::Str(PIECE_TYPE_NAMES[board.piece.type]));
  piece.set("rot", Value::Num(board.piece.rot));
  piece.set("anchorCol", Value::Num(board.piece.anchorCol));
  piece.set("anchorRow", Value::Num(board.piece.anchorRow));
  piece.set("anchorY", Value::Num(board.piece.anchorY));

  Value v = Value::Obj();
  v.set("id", Value::Num(seat.id));
  v.set("lines", Value::Num(board.lines));
  v.set("level", Value::Num(board.level()));
  v.set("alive", Value::Bool(board.alive));
  v.set("readyLines", Value::Num(ready));
  v.set("queue", std::move(queue));
  v.set("piece", orNull(board.piece.type != 0, std::move(piece)));
  v.set("gridVersion", Value::Num(board.gridVersion));
  return v;
}

}  // namespace

Value Session::resultsChrome() const {
  // Who sat the round out has no rank and comes last.
  std::vector<ResultRow> ranking = ranking_;
  std::stable_sort(ranking.begin(), ranking.end(), [](const ResultRow& a, const ResultRow& b) {
    return a.rank.value_or(999) < b.rank.value_or(999);
  });
  Value rows = Value::Arr();
  for (const ResultRow& r : ranking) {
    Value row = nameAndColor(r);
    row.set("id", Value::Num(r.playerId));
    row.set("rank", orNull(!r.newPlayer, Value::Num(r.rank.value_or(0))));
    row.set("lines", orNull(!r.newPlayer, Value::Num(r.lines.value_or(0))));
    row.set("level", orNull(!r.newPlayer, Value::Num(r.level.value_or(1))));
    row.set("joining", Value::Bool(r.newPlayer));
    rows.push(std::move(row));
  }
  Value highscores = Value::Arr();
  for (size_t i = 0; i < highscores_.size(); i++) {
    const HighscoreRow& h = highscores_[i];
    const bool fresh = h.playerId != NO_PEER;
    const auto mine = std::find_if(ranking.begin(), ranking.end(),
                                   [&](const ResultRow& r) { return fresh && r.playerId == h.playerId; });
    Value row = Value::Obj();
    row.set("rank", Value::Num(double(i + 1)));
    row.set("name", Value::Str(h.name));
    row.set("lines", Value::Num(h.lines));
    row.set("best", Value::Bool(fresh && i == 0));
    const std::optional<int> color = mine == ranking.end() ? std::nullopt : mine->colorIndex;
    row.set("color", orNull(color.has_value(), Value::Num(color.value_or(0))));
    highscores.push(std::move(row));
  }
  Value v = Value::Obj();
  v.set("solo", Value::Bool(ranking.size() == 1));
  v.set("winner", ranking.empty() ? Value::Null() : nameAndColor(ranking[0]));
  v.set("rows", std::move(rows));
  v.set("highscores", std::move(highscores));
  return v;
}

// Reserve the seat in the snapshot, but hold the drop and Start tint
// until the phone's name and colour arrive or its own wait expires.
bool Session::playerVisible(const Player& player) const {
  return room_.state() != RoomState::LOBBY || !due_.armed(Timer::LOBBY_JOIN, player.peerIndex);
}

Value Session::chrome(std::optional<double> rtt) const {
  const bool lobby = room_.state() == RoomState::LOBBY, results = room_.state() == RoomState::RESULTS;

  Value doc = Value::Obj();
  doc.set("epoch", Value::Num(epoch_));
  doc.set("screen", Value::Str(lobby ? "lobby" : results ? "results" : "game"));

  const std::string joinUrl = link_.joinUrl();
  Value room = Value::Obj();
  room.set("code", Value::Str(link_.room));
  room.set("joinHost", Value::Str(hostOf(joinUrl)));
  room.set("joinUrl", Value::Str(joinUrl));
  doc.set("room", orNull(!joinUrl.empty(), std::move(room)));
  // A dropped player's seat counts as free: they may be the one who looks for it.
  doc.set("joinable", Value::Bool(!link_.room.empty() && link_.state() == LinkState::OK
                                  && room_.connectedCount() < RoomCore::MAX_SEATS));

  Value relay = Value::Obj();
  relay.set("region", text(region_));
  relay.set("rtt", number(rtt));
  doc.set("relay", std::move(relay));
  doc.set("link", linkValue(link_));

  Value players = Value::Arr();
  for (const Player* p : room_.byJoinOrder()) {
    if (!playerVisible(*p)) continue;
    Value row = Value::Obj();
    row.set("id", Value::Num(p->peerIndex));
    row.set("name", Value::Str(p->name));
    row.set("color", Value::Num(p->color));
    row.set("level", Value::Num(p->startLevel));
    players.push(std::move(row));
  }
  doc.set("canStart", Value::Bool(!players.arr.empty()));
  doc.set("players", std::move(players));
  doc.set("hostColor", orNull(hostColor_.has_value(), Value::Num(hostColor_.value_or(0))));

  Value record = Value::Obj();
  if (!highscores_.empty()) {
    record.set("name", Value::Str(highscores_[0].name));
    record.set("lines", Value::Num(highscores_[0].lines));
  }
  doc.set("record", orNull(!highscores_.empty(), std::move(record)));
  doc.set("countdown", orNull(room_.state() == RoomState::COUNTDOWN, Value::Num(digit_)));

  Value pause = Value::Obj();
  pause.set("reason", pauseName(room_.pauseReason()));
  // It makes way for the reconnect overlay.
  pause.set("overlay", Value::Bool(overlay_ && inRoom_ && link_.state() != LinkState::RECONNECTING));
  doc.set("pause", orNull(room_.paused(), std::move(pause)));
  doc.set("muted", Value::Bool(room_.muted()));
  doc.set("results", results ? resultsChrome() : Value::Null());
  return doc;
}

Value Session::state() const {
  Value disconnected = Value::Arr(), order = Value::Arr(), seats = Value::Arr();
  for (const Player& p : room_.players()) {
    if (!p.connected) disconnected.push(Value::Num(p.peerIndex));
  }
  for (const int id : room_.participants()) order.push(Value::Num(id));
  if (game_ && room_.state() == RoomState::PLAYING) {
    for (int i = 0; i < game_->seatCount; i++) seats.push(seatValue(*game_, game_->seats[i]));
  }

  Value v = Value::Obj();
  v.set("snapshot", room_.snapshot());
  v.set("roomState", Value::Str(roomStateName(room_.state())));
  v.set("paused", Value::Bool(room_.paused()));
  v.set("pauseReason", pauseName(room_.pauseReason()));
  v.set("disconnected", std::move(disconnected));
  v.set("link", linkValue(link_));
  v.set("room", text(link_.room));
  v.set("instance", text(link_.instance));
  v.set("order", std::move(order));
  v.set("seats", std::move(seats));
  v.set("elapsed", orNull(game_.has_value(), Value::Num(game_ ? game_->elapsed : 0)));
  v.set("ended", Value::Bool(room_.state() == RoomState::RESULTS));
  return v;
}

}  // namespace hex
