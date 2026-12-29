#include "hex/session.h"

#include <algorithm>
#include <utility>

#include "hex/json_parse.h"
#include "hex/json_read.h"
#include "hex/relay_frame.h"

namespace hex {

namespace {

constexpr double SWEEP_MS = 1000;
constexpr double BUSY_RETRY_MS = 1000;       // doubling while the relay stays busy
constexpr double BUSY_RETRY_MAX_MS = 8000;
constexpr double BUSY_OVER_MS = 15000;       // without a refusal: longer than the longest retry
constexpr double LOBBY_HELLO_WAIT_MS = 750;  // leave time for the 200 ms fall within the first second

// The parser stops behind the value it read. JSON.parse takes nothing but
// whitespace there, and no scalar is of use here.
bool isOneContainer(const std::string& text) {
  size_t i = text.find_first_not_of(" \t\r\n");
  if (i == std::string::npos || (text[i] != '{' && text[i] != '[')) return false;
  bool quoted = false;
  for (int depth = 0; i < text.size(); i++) {
    const char c = text[i];
    if (quoted) {
      if (c == '\\') i++;
      else if (c == '"') quoted = false;
    } else if (c == '"') {
      quoted = true;
    } else if (c == '{' || c == '[') {
      depth++;
    } else if ((c == '}' || c == ']') && --depth == 0) {
      return text.find_first_not_of(" \t\r\n", i + 1) == std::string::npos;
    }
  }
  return false;
}

// A peer index the relay sent, NO_PEER for anything else.
int peerOf(const Value* v) {
  return json::is_num(v) && v->num >= 0 && v->num <= 1e6 && v->num == int(v->num) ? int(v->num) : NO_PEER;
}

}  // namespace

Session::Session(const SessionConfig& config)
    : airconsole_(config.link.platform == "airconsole"),
      web_(config.link.platform == "web"),
      rng_{config.seed},
      link_(config.link, out_, due_),
      room_([this] { return rng_.next(); }) {
  if (airconsole_) {
    room_.setLivenessEnabled(false);   // the platform says who is gone, and keeps its own boards
  } else {
    room_.setMuted(config.muted);
    board_ = config.highscores;
    rankHighscores({});
  }
  link_.open();
}

// ---- time ------------------------------------------------------------------------------

void Session::advance(double nowMs) {
  const double now = std::max(now_, nowMs);
  link_.watchOpening(now);
  while (const auto fired = due_.take(now)) {
    now_ = std::max(now_, fired->at);
    fire(*fired);
  }
  now_ = now;
}

void Session::fire(const Deadlines::Fired& fired) {
  switch (fired.timer) {
    case Timer::SWEEP: return sweep();
    case Timer::PUBLISH: return publishNow();
    case Timer::COUNTDOWN: return digit_ == 0 ? startPlaying() : showDigit(digit_ - 1);
    case Timer::ROOM_REPLY: return giveUpSocket();
    case Timer::RECONNECT: return link_.open();
    case Timer::GAVE_UP:
      chromeStale_ = true;
      return link_.show(LinkState::GAVE_UP);
    case Timer::LOBBY_JOIN:
      // Only the lobby falls back. The phone still sees helloSeen:false.
      if (room_.state() == RoomState::LOBBY) chromeStale_ = true;
      return;
    case Timer::LANE: return closeLane(fired.peer);
  }
}

void Session::frame(double nowMs) {
  frameEvents_.clear();
  if (fixture_) return fixture_(nowMs);
  if (!room_.paused()) fxMs_ += std::clamp(nowMs - frameMs_, 0.0, MAX_FRAME_DELTA_MS);
  frameMs_ = nowMs;
  if (!game_) return;
  if (room_.state() != RoomState::PLAYING || room_.paused()) return game_->resetFrameClock();
  game_->frame(nowMs);
  takeEvents();
}

void Session::takeEvents() {
  if (game_->events.count == 0) return;
  for (const SimEvent& event : game_->events) frameEvents_.push(event);
  game_->events.clear();
  publishBatch(Publish::NONE, [this] { dispatchEvents(); });
}

// ---- telling the controllers ---------------------------------------------------------------

void Session::publish(Publish hint) {
  chromeStale_ = true;
  if (batch_) {
    *batch_ = std::max(*batch_, hint);
    return;
  }
  if (hint == Publish::NONE) return;
  if (hint == Publish::SOON && publishedMs_ && now_ - *publishedMs_ < SNAPSHOT_THROTTLE_MS) {
    return due_.arm(Timer::PUBLISH, *publishedMs_ + SNAPSHOT_THROTTLE_MS);
  }
  publishNow();
}

void Session::publishNow() {
  if (!inRoom_) return;   // joined() will
  due_.disarm(Timer::PUBLISH);
  publishedMs_ = now_;
  link_.send(relay::setState(room_.snapshot()));
}

// The relay dropped something we sent and does not say what. Only a snapshot is worth
// sending again: the controllers sit on the old one until the next change.
void Session::relayBusy() {
  if (!inRoom_ || due_.armed(Timer::PUBLISH, NO_PEER)) return;
  busyRetryMs_ = now_ - busyMs_ > BUSY_OVER_MS ? BUSY_RETRY_MS
      : std::clamp(busyRetryMs_ * 2, BUSY_RETRY_MS, BUSY_RETRY_MAX_MS);
  busyMs_ = now_;
  due_.arm(Timer::PUBLISH, now_ + busyRetryMs_);
}

// A group of changes goes out as one, as strong as its strongest and no weaker
// than `floor`. Anything in between would show controllers a room that never was.
template <class Group>
void Session::publishBatch(Publish floor, Group group) {
  batch_ = floor;
  group();
  const Publish hint = *batch_;
  batch_.reset();
  if (hint != Publish::NONE) publish(hint);
}

void Session::transition(RoomState to) { publish(room_.transitionTo(to).publish); }

// ---- the relay -------------------------------------------------------------------------------

bool Session::relay(const std::string& text, std::string& reply) {
  if (!isOneContainer(text)) return false;
  const relay::Inbound in = relay::classify(text);
  if (in.route == relay::Inbound::NONE) return false;
  if (!link_.current()) return true;

  if (in.route == relay::Inbound::MESSAGE) {
    const int from = peerOf(&in.from);
    if (from == NO_PEER || (airconsole_ && from == 0)) return true;
    if (!airconsole_ && in.data.has("__rtc")) {
      if (!isUtf8(canonical_stringify(in.data))) return true;
      if (!findLane(from)) lanes_.push_back({from, std::nullopt});
      out_.rtc.push_back({from, in.data});
    } else if (from == 0 && json::str_field(in.data, "type") == "_heartbeat") {
      heartbeatEchoed();
    } else {
      dispatch(from, in.data, &reply);
    }
  } else if (in.route == relay::Inbound::PROTOCOL) {
    const std::string type = json::str_field(in.frame, "type");
    const std::string room = json::str_field(in.frame, "room");
    const int peer = peerOf(in.frame.find("index"));
    if (type == "created" && !room.empty()) {
      created(room, json::str_field(in.frame, "instance"), json::str_field(in.frame, "region"));
    } else if (type == "joined" && !room.empty()) {
      // Discovery can find a reused code. Only our own room recognizes the
      // display's clientId and returns it to slot zero.
      if (peer != 0) roomLost();
      else joined(room, json::num_list(in.frame, "peers"));
    } else if (type == "peer_joined" && peer != NO_PEER) {
      const RoomCore::Change change = room_.peerJoined(peer, now_);
      if (change.changed) {
        due_.arm(Timer::LOBBY_JOIN, now_ + LOBBY_HELLO_WAIT_MS, 0, peer);
        publish(change.publish);
      }
    } else if (type == "peer_left" && peer != NO_PEER) {
      peerLeft(peer);
    } else if (type == "error") {
      const std::string message = json::str_field(in.frame, "message");
      if (link_.room.empty()) giveUpSocket();   // whatever it says: we got no room
      else if (message == "Room not found" || message == "Room is full") roomLost();
      else if (message == "Server busy") relayBusy();
    }
  }
  return true;
}

void Session::created(const std::string& room, const std::string& instance, const std::string& region) {
  if (link_.room.empty() && inRound()) {
    // In place of the room we lost. The relay numbers its phones from 1 again, so the
    // seats wait for their players under numbers no phone gets. Who had none is gone.
    const std::vector<Player> players = room_.players();
    for (const Player& p : players) {
      if (!room_.isParticipant(p.peerIndex)) {
        room_.peerLeft(p.peerIndex);
        continue;
      }
      room_.rekey(p.peerIndex, ++parked_);
      if (game_) game_->rekey(p.peerIndex, parked_);
    }
    link_.instance = instance;
    region_ = region;
    return joined(room, {});
  }
  const bool replacing = !link_.room.empty();
  if (replacing) {
    // Nothing queued for the old room may reach a new occupant of the same slot.
    out_.send.clear();
    closeLanes();
  }
  inRoom_ = true;
  wasAway_ = false;
  link_.settled();
  link_.room = room;
  link_.instance = instance;
  region_ = region;
  clearRoom();
  if (replacing) publish(Publish::NOW);
  armSweep();
}

// The relay does not know our room any more, as after its restart. A round goes on in
// a new one, which its players join by the codes on their boards. Back from the
// background it is over: most likely the room ran out while nobody was here.
void Session::roomLost() {
  // An empty lobby only needs a new code. It stays on screen meanwhile.
  const bool empty = room_.state() == RoomState::LOBBY && room_.players().empty();
  if (!empty && (!inRound() || wasAway_)) return reset();
  closeLanes();
  link_.room = link_.instance = "";
  reconnect();
}

// Back in the room after a drop. One change however many are missing, and a publish
// even when nobody is: it takes down the controllers' own reconnect overlays.
void Session::joined(const std::string& room, const std::vector<double>& peers) {
  if (link_.room != room) claimUrls_.clear();
  link_.room = room;
  std::vector<int> missing;
  for (const Player& p : room_.players()) {
    const bool here = std::find(peers.begin(), peers.end(), p.peerIndex) != peers.end();
    if (here) room_.onSeen(p.peerIndex, now_);
    else missing.push_back(p.peerIndex);
  }
  publishBatch(Publish::NOW, [&] {
    for (const int peer : missing) peerLeft(peer);
    // Not before: the survivors' stamps are as old as the drop.
    inRoom_ = true;
    wasAway_ = false;
    armSweep();
    link_.settled();
    thaw(PauseReason::CONNECTION);
    // A surviving lane may have brought a player back during the outage.
    resume(PauseReason::AUTO);
    checkEveryoneGone();
  });
}

void Session::peerLeft(int peer) {
  due_.disarm(Timer::LOBBY_JOIN, peer);
  closeLane(peer);
  if (!room_.find(peer)) return;
  if (game_) game_->softDropEnd(peer);
  const RoomCore::Left left = room_.peerLeft(peer);
  if (left.action == RoomCore::Left::DISCONNECTED) {
    room_.markDisconnected(peer);
    checkEveryoneGone();
  }
  if (left.returnedToLobby) leaveRound();
  publish(left.publish);
}

// ---- the link ----------------------------------------------------------------------------------

void Session::socketOpened() {
  if (link_.current()) link_.opened(now_);
}

void Session::socketClosed(int code) {
  if (!link_.current() || airconsole_) return;
  hostSocket_ = false;
  linkLost(code);
}

void Session::linkLost(int code) {
  chromeStale_ = true;
  const auto outcome = link_.failed(code, now_);
  // Try the owner once after a drop. If that dial or join failed too, the
  // machine may be gone. Keep the room and its secret for code-only discovery
  // on every subsequent attempt, including the Reconnect button.
  if (!inRoom_ && outcome == relay::Closed::RETRY && !link_.instance.empty()) {
    link_.instance.clear();
    claimUrls_.clear();
  }
  inRoom_ = false;
  if (outcome == relay::Closed::ROOM_CLOSED) return reset();
  if (inRound()) freeze(PauseReason::CONNECTION);
}

// The socket is open and good for nothing: the same as a drop.
void Session::giveUpSocket() {
  link_.close();
  linkLost(0);
}

void Session::reconnect() {
  // A display that took our slot keeps it, and foreground() brings back its own.
  if (airconsole_ || suspended_ || link_.state() == LinkState::REPLACED) return;
  chromeStale_ = true;
  inRoom_ = offline_;   // fixtures simulate the socket without ever leaving their room
  if (inRound()) freeze(PauseReason::CONNECTION);
  link_.restart();
  link_.show(LinkState::CONNECTING);
  link_.open();
}

// The party survives: no close_room, the room stays pinned, and the closed socket
// tells the controllers at once.
void Session::background() {
  if (airconsole_ || suspended_) return;
  chromeStale_ = true;
  suspended_ = true;
  wasAway_ = true;
  inRoom_ = false;
  if (inRound()) freeze(PauseReason::CONNECTION);
  closeLanes();
  link_.close();
  if (link_.state() != LinkState::REPLACED) link_.show(LinkState::CONNECTING);
  due_.clearExcept(Timer::LOBBY_JOIN);   // the same seats keep their original deadlines
}

void Session::foreground() {
  if (!suspended_) return;
  suspended_ = false;
  reconnect();
}

void Session::quit() {
  if (airconsole_) return;
  link_.send(relay::closeRoom());
  link_.close();
  due_.clear();
}

void Session::reset() {
  inRoom_ = false;
  link_.close();
  link_.room = link_.instance = "";
  closeLanes();
  due_.clear();
  transition(RoomState::LOBBY);
  clearRoom();
  region_.clear();
  rtt_.reset();
  hostColor_.reset();
  epoch_++;
  link_.restart();
  link_.show(LinkState::CONNECTING);
  link_.open();
}

void Session::goOffline() {
  offline_ = true;
  closeLanes();
  out_.highscores.reset();
  out_.muted.reset();
}

// A room without anybody in it. Mute stays.
void Session::clearRoom() {
  chromeStale_ = true;
  music(Music::OFF);
  due_.disarm(Timer::COUNTDOWN);
  due_.disarm(Timer::PUBLISH);
  for (const Player& p : room_.players()) due_.disarm(Timer::LOBBY_JOIN, p.peerIndex);
  publishedMs_.reset();
  game_.reset();
  room_.reset();
  overlay_ = false;
  ranking_.clear();
  claimUrls_.clear();
}

// ---- liveness -------------------------------------------------------------------------------------

void Session::armSweep() {
  heartbeatMs_.reset();
  echoMs_ = now_;
  beating_ = false;
  due_.arm(Timer::SWEEP, now_ + SWEEP_MS, SWEEP_MS);
}

void Session::heartbeatEchoed() {
  if (!inRoom_) return;
  echoMs_ = now_;
  if (web_ && heartbeatMs_) rtt_ = now_ - *heartbeatMs_;   // nobody else shows it
}

// Our own link first: through a dead one everybody looks silent.
void Session::sweep() {
  if (!inRoom_) return;
  if (!airconsole_ && linkDead()) return;
  const std::vector<int> expired = room_.expiredPeers(now_);
  for (const int peer : expired) room_.markDisconnected(peer);
  if (!expired.empty()) {
    checkEveryoneGone();
    publish(Publish::NOW);   // the host may have moved
  }
  if (!hold_ && room_.graceTick(now_)) returnToLobby();
}

bool Session::linkDead() {
  heartbeatMs_ = now_;
  Value heartbeat = Value::Obj();
  heartbeat.set("type", Value::Str("_heartbeat"));
  link_.send(relay::sendTo(0, std::move(heartbeat)));
  const bool dead = beating_ && now_ - echoMs_ > SELF_HEARTBEAT_DEAD_MS;
  beating_ = true;
  if (!dead) return false;

  if (inRound()) freeze(PauseReason::CONNECTION);
  if (link_.state() == LinkState::OK) {
    chromeStale_ = true;
    link_.show(LinkState::RECONNECTING);
  }
  if (link_.connected()) {
    inRoom_ = false;
    link_.open();
  }
  return true;
}

// Everybody in the round is gone: freeze, and once somebody who came late has waited
// long enough, give up on it.
void Session::checkEveryoneGone() {
  if (room_.state() != RoomState::PLAYING || !room_.allParticipantsDisconnected()) return;
  if (room_.graceTick(now_)) return returnToLobby();
  freeze(PauseReason::AUTO);
}

// ---- the round ---------------------------------------------------------------------------------------

bool Session::inRound() const {
  return room_.state() == RoomState::PLAYING || room_.state() == RoomState::COUNTDOWN;
}

void Session::start() {
  if (!inRoom_ || inRound()) return;
  // Remote Play/Pause must respect the same roster as the Start button.
  const auto& players = room_.players();
  if (std::any_of(players.begin(), players.end(), [this](const Player& p) { return playerVisible(p); })) startRound();
}

void Session::startRound() {
  fixture_ = nullptr;   // a staged room that is started plays on by itself
  due_.disarm(Timer::COUNTDOWN);
  game_.reset();
  room_.resume(PauseReason::NONE);
  overlay_ = false;
  room_.setResults(std::nullopt);
  ranking_.clear();
  room_.clearAlive();
  room_.pruneDeparted();
  room_.clearDisconnected(now_);
  chromeStale_ = true;
  if (room_.players().empty()) return returnToLobby();   // they had all left
  room_.admitWaiting();
  transition(RoomState::COUNTDOWN);
  if (hold_) freeze(PauseReason::AUTO);
  showDigit(COUNTDOWN_SECONDS);
}

// Under a hold the digit stands, silent, until the thaw.
void Session::showDigit(int digit) {
  chromeStale_ = true;
  digit_ = digit;
  beepOwed_ = room_.paused();
  if (beepOwed_) return;
  if (!room_.muted()) out_.audio.push_back(digit == 0 ? Cue::GO : Cue::BEEP);
  runCountdown();
}

// The digit's whole time, also after a pause.
void Session::runCountdown() {
  if (digit_ == 0 && !room_.allParticipantsDisconnected()) music(Music::PLAYING);
  due_.arm(Timer::COUNTDOWN, now_ + (digit_ == 0 ? COUNTDOWN_GO_HOLD_MS : COUNTDOWN_STEP_MS));
}

void Session::startPlaying() {
  const double random = rng_.next() / 4294967296.0;
  startMatch(uint32_t(random * 0xFFFFFFFF));
  // A player may have returned during GO after we skipped the music.
  if (!room_.paused()) music(Music::PLAYING);
}

void Session::startMatch(uint32_t seed) {
  transition(RoomState::PLAYING);
  room_.freezeParticipantOrder();
  PlayerSpec seats[MAX_PLAYERS];
  int count = 0;
  for (const int peer : room_.participants()) {
    const Player* player = room_.find(peer);
    seats[count++] = {peer, player ? player->startLevel : 1};
  }
  game_.emplace(seats, count, seed);
  game_->init();
  // Whoever dropped in the countdown is flagged already.
  checkEveryoneGone();
}

void Session::dispatchEvents() {
  for (const SimEvent& event : frameEvents_) {
    if (event.type == SimEvent::GAME_END) {
      endMatch(event);
      continue;
    }
    for (const Command& c : toCommands(*game_, event)) {
      if (c.type != Command::PLAYER_STATE) continue;
      if (!c.alive) publish(room_.setAlive(c.playerId, false).publish);
      if (!c.lines) continue;
      Value state = Value::Obj();
      state.set("type", Value::Str("player_state"));
      state.set("lines", Value::Num(*c.lines));
      link_.send(relay::sendTo(c.playerId, std::move(state)));
    }
  }
}

void Session::endMatch(const SimEvent& end) {
  std::vector<ResultRow> ranking;
  for (const PlayerResult& r : end.results) {
    ResultRow row;
    row.playerId = r.playerId;
    row.alive = r.alive;
    row.lines = r.lines;
    row.level = r.level;
    row.rank = r.rank;
    ranking.push_back(std::move(row));
  }
  room_.enrichResults(ranking);
  ranking_ = ranking;
  room_.setResults(ranking);
  transition(RoomState::RESULTS);   // carries them
  music(Music::OFF);
  if (airconsole_) return;
  rankHighscores(std::move(ranking));
  if (!offline_) out_.highscores = board_;
}

void Session::rankHighscores(std::vector<ResultRow> ranking) {
  Value stored;
  if (isOneContainer(board_)) stored = json::parse(board_.c_str());
  highscores_ = RoomCore::addHighscores(stored, std::move(ranking));
  board_ = "[";
  for (const HighscoreRow& row : highscores_) {
    if (board_.size() > 1) board_ += ",";
    board_ += "{\"name\":" + json_quote(row.name) + ",\"lines\":" + js_number_to_string(row.lines) + "}";
  }
  board_ += "]";
}

void Session::returnToLobby() {
  if (room_.state() == RoomState::LOBBY) return;
  room_.resume(PauseReason::NONE);
  overlay_ = false;
  music(Music::OFF);
  room_.pruneDeparted();
  room_.admitWaiting();
  room_.setResults(std::nullopt);
  room_.clearAlive();
  const Publish hint = room_.transitionTo(RoomState::LOBBY).publish;
  leaveRound();   // first: nobody counts as gone any more, so the room has a host to name
  publish(hint);
}

// What is left of the round once the room is back in the lobby.
void Session::leaveRound() {
  due_.disarm(Timer::COUNTDOWN);
  game_.reset();
  room_.clearDisconnected(now_);
  ranking_.clear();
}

// ---- the pause ------------------------------------------------------------------------------------------

// The room decides whether the reason takes.
void Session::freeze(PauseReason reason) {
  const RoomCore::Change change = room_.pause(reason);
  if (!change.changed) return;
  due_.disarm(Timer::COUNTDOWN);
  if (game_) game_->pause();
  if (music_ == Music::PLAYING) music(Music::PAUSED);
  overlay_ = reason == PauseReason::MANUAL;
  publish(change.publish);
}

void Session::thaw(PauseReason reason) {
  const RoomCore::Change change = room_.resume(reason);
  if (!change.changed) return;
  overlay_ = false;
  if (room_.paused()) return publish(change.publish);
  if (game_) {
    game_->resume();
    music(Music::PLAYING);
  } else if (room_.state() == RoomState::COUNTDOWN) {
    if (beepOwed_ && !room_.muted()) out_.audio.push_back(Cue::BEEP);
    beepOwed_ = false;
    runCountdown();
  }
  publish(change.publish);
}

// Neither returning players nor remote keys can resume behind the link overlay.
void Session::resume(PauseReason reason) {
  if (inRoom_ && !hold_) thaw(reason);
}

void Session::togglePause() {
  if (!inRoom_) return;
  switch (room_.pauseReason()) {
    case PauseReason::NONE: freeze(PauseReason::MANUAL); break;
    case PauseReason::MANUAL: resume(PauseReason::MANUAL); break;
    // Only a returning player lifts this one. Its overlay is the way to the lobby.
    case PauseReason::AUTO:
      overlay_ = !overlay_;
      chromeStale_ = true;
      break;
    case PauseReason::CONNECTION: break;
  }
}

void Session::playPause() {
  if (inRound()) togglePause();
  else start();
}

void Session::setHold(bool on) {
  if (on == hold_) return;
  hold_ = on;
  if (on) freeze(PauseReason::AUTO);
  else resume(PauseReason::AUTO);
}

void Session::setMaster(int peer) {
  room_.setMaster(peer);
  publish(Publish::NOW);
}

// ---- sound -------------------------------------------------------------------------------------------------

void Session::setMuted(bool muted) {
  if (muted == room_.muted()) return;
  const RoomCore::Change change = room_.setMuted(muted);
  if (!airconsole_ && !offline_) out_.muted = muted;
  publish(change.publish);
}

// The cues go out muted or not: the player behind them keeps the volume.
void Session::music(Music to) {
  if (to == music_) return;
  const Music from = std::exchange(music_, to);
  out_.audio.push_back(to == Music::OFF ? Cue::MUSIC_STOP
      : to == Music::PAUSED ? Cue::MUSIC_PAUSE
      : from == Music::PAUSED ? Cue::MUSIC_RESUME : Cue::MUSIC_START);
}

// ---- lanes --------------------------------------------------------------------------------------------------

Session::Lane* Session::findLane(int peer) {
  for (Lane& lane : lanes_) {
    if (lane.peer == peer) return &lane;
  }
  return nullptr;
}

void Session::laneReset(int peer) {
  if (!findLane(peer)) lanes_.push_back({peer, std::nullopt});
  findLane(peer)->link.emplace();
  due_.arm(Timer::LANE, now_ + FASTLANE_WATCHDOG_MS, 0, peer);
}

bool Session::lane(int peer, const std::string& text, std::string& reply) {
  if (!isOneContainer(text)) return false;
  Lane* lane = findLane(peer);
  if (!lane || !lane->link) return true;
  due_.arm(Timer::LANE, now_ + FASTLANE_WATCHDOG_MS, 0, peer);
  std::vector<Value> events;
  std::string ack = lane->link->receive(text, events);
  for (const Value& event : events) dispatch(peer, event, nullptr);
  if (findLane(peer)) reply = std::move(ack);   // an event may have closed it
  return true;
}

void Session::closeLane(int peer) {
  Lane* lane = findLane(peer);
  if (!lane) return;
  lanes_.erase(lanes_.begin() + (lane - lanes_.data()));
  due_.disarm(Timer::LANE, peer);
  out_.rtc.push_back({peer, Value()});
}

void Session::closeLanes() {
  while (!lanes_.empty()) closeLane(lanes_.front().peer);
}

const std::string& Session::claimUrl(int peer) {
  std::string& url = claimUrls_[peer];
  if (!url.empty() || airconsole_) return url;
  url = link_.joinUrl();
  // Before the fragment, which carries the instance.
  if (!url.empty()) url.insert(std::min(url.find('#'), url.size()), "?claim=" + std::to_string(peer));
  return url;
}

// ---- what goes out --------------------------------------------------------------------------------------------

bool Session::pending() {
  if (std::exchange(chromeStale_, false)) {
    const Player* host = room_.find(room_.host());
    if (host && playerVisible(*host)) hostColor_ = host->color;
    Value document = chrome(std::nullopt);
    std::string text = canonical_stringify(document);
    if (text != shownChrome_) {
      shownChrome_ = std::move(text);
      out_.chrome = std::move(document);
    }
  }
  if (offline_) {
    // At boot the initial open is still queued. A fixture loaded over a live
    // display must instead close its existing socket, exactly once.
    out_.send.clear();
    out_.link.clear();
    if (hostSocket_) out_.link.emplace_back();
  }
  return !out_.empty();
}

void Session::drain(std::string& json) {
  if (!pending()) {
    json = "{}";
    return;
  }
  // The round trip time never causes a drain, it rides along with one.
  if (out_.chrome.type != Value::UNDEF || rtt_ != shownRtt_) out_.chrome = chrome(rtt_);
  shownRtt_ = rtt_;
  if (!out_.link.empty()) hostSocket_ = !out_.link.back().empty();
  out_.drain(json);
}

}  // namespace hex
