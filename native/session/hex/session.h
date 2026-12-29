// The display: one room, its match and its relay link, and everything that
// happens in between. The same on every platform; session_check replays what it does.
//
// No clock, no IO: the host calls in with the time and drains what has to go out.
// Every entry point is advance(), then one of the calls below it, then pending().
#pragma once

#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "hex/canonical.h"
#include "hex/deadlines.h"
#include "hex/fastlane.h"
#include "hex/game.h"
#include "hex/link.h"
#include "hex/outputs.h"
#include "hex/randomizer.h"
#include "hex/room_core.h"

namespace hex {

struct SessionConfig {
  LinkConfig link;
  uint32_t seed = 0;         // the one random stream: auto names and match seeds
  std::string highscores;    // the stored board, as the last `store` gave it out
  bool muted = false;
};

class Session {
 public:
  // Large, for the match inside: not for a stack.
  explicit Session(const SessionConfig& config);

  // ---- time -------------------------------------------------------------------------
  // Fires what is due. The clock never runs backwards.
  void advance(double nowMs);
  // One frame of the simulation, by the frames' own clock.
  void frame(double nowMs);

  // ---- what the scene shows ------------------------------------------------------------
  const RoomCore& room() const { return room_; }
  // From the first frame of a round until the lobby. Its seats are in board order.
  const Game* game() const { return game_ ? &*game_ : nullptr; }
  // What the simulation did in the last frame.
  const List<SimEvent, 9 * MAX_PLAYERS + 1>& frameEvents() const { return frameEvents_; }
  // The clock of the effects: the frames' own, which a frozen room stops.
  double fxMs() const { return fxMs_; }
  // Where the code on a dropped player's board leads. Empty on AirConsole, whose
  // players join through its app.
  const std::string& claimUrl(int peer);

  // ---- what comes in ------------------------------------------------------------------
  // One frame off the relay, one packet from a peer's lane. False when it is none.
  // `reply` goes back the way it came.
  bool relay(const std::string& text, std::string& reply);
  bool lane(int peer, const std::string& text, std::string& reply);
  void laneReset(int peer);
  void closeLane(int peer);
  // Whether the match took a press since the last call.
  bool pressed() { return std::exchange(pressed_, false); }

  void socketOpened();
  void socketClosed(int code);
  void reconnect();
  void background();
  void foreground();
  void quit();
  void reset();              // a fresh room, also when the relay closed ours

  // The display's own buttons.
  void start();
  void returnToLobby();
  void togglePause();
  void playPause();
  void setMuted(bool muted);

  void setHold(bool on);     // AirConsole shows an ad or paused the game itself
  void setMaster(int peer);  // AirConsole's master controller, or NO_PEER

  // For the rest of this session no socket is opened and nothing is stored.
  void goOffline();

  // ---- what goes out --------------------------------------------------------------------
  // What the renderer asks of the host, in the words of outputs.h.
  void askAsset(const char* page) { out_.asset.push_back(page); }
  void askText(Value request) { out_.text.push_back(std::move(request)); }
  bool pending();
  void drain(std::string& json);
  // For the e2e specs: `snapshot` as published, `order` the participants, `seats` the
  // boards while a round runs, `ended` on the results, `room` null until one is open.
  Value state() const;

 private:
  friend class Fixture;      // fixtures.cc

  enum class Music { OFF, PLAYING, PAUSED };
  struct Lane { int peer; std::optional<FastlaneLink> link; };   // no link before the channel opens

  // session.cc
  void fire(const Deadlines::Fired& fired);
  void publish(Publish hint);
  void publishNow();
  void relayBusy();
  template <class Group> void publishBatch(Publish floor, Group group);
  void transition(RoomState to);

  void created(const std::string& room, const std::string& instance, const std::string& region);
  void joined(const std::string& room, const std::vector<double>& peers);
  void roomLost();
  void peerLeft(int peer);
  void linkLost(int code);
  void giveUpSocket();
  void clearRoom();
  void heartbeatEchoed();
  void armSweep();
  void sweep();
  bool linkDead();

  void startRound();
  void startPlaying();
  void startMatch(uint32_t seed);
  void showDigit(int digit);
  void runCountdown();
  void takeEvents();
  void dispatchEvents();
  void endMatch(const SimEvent& end);
  void leaveRound();
  void checkEveryoneGone();
  bool inRound() const;
  void freeze(PauseReason reason);
  void thaw(PauseReason reason);
  void resume(PauseReason reason);
  void music(Music to);
  void rankHighscores(std::vector<ResultRow> ranking);

  Lane* findLane(int peer);
  void closeLanes();

  // dispatch.cc
  void dispatch(int from, const Value& msg, std::string* reply);
  void hello(int from, const Value& msg);
  void input(int from, const Value& msg);
  void softDrop(int from, const Value* speed);

  // chrome.cc
  bool playerVisible(const Player& player) const;
  Value chrome(std::optional<double> rtt) const;
  Value resultsChrome() const;

  const bool airconsole_, web_;
  Mulberry32 rng_;
  Outputs out_;
  Deadlines due_;
  Link link_;
  RoomCore room_;
  std::optional<Game> game_;          // from the first frame of a round until the lobby
  List<SimEvent, 9 * MAX_PLAYERS + 1> frameEvents_;
  std::vector<Lane> lanes_;
  double frameMs_ = 0, fxMs_ = 0;     // of the last frame
  bool pressed_ = false;
  std::map<int, std::string> claimUrls_;   // of this room
  std::function<void(double)> fixture_;   // the frames' way through one, in place of the round's

  double now_ = 0;                    // of the call, or of the timer that fires in it
  std::optional<Publish> batch_;      // while a batch runs: what it has earned so far
  std::optional<double> publishedMs_;
  double busyRetryMs_ = 0;            // the last wait after a `Server busy`, and when that came
  double busyMs_ = 0;

  // In the room, not merely on an open socket: until the relay has answered it
  // routes nothing to us, and silence means nothing.
  bool inRoom_ = false;
  bool suspended_ = false;            // in the background
  bool wasAway_ = false;              // it was, and no room has answered since
  int parked_ = 10000;                // the last number given to a seat without a phone; the relay stops at 8192
  bool offline_ = false;
  bool hostSocket_ = false;           // a socket the host has actually been asked to open
  std::optional<double> heartbeatMs_;
  double echoMs_ = 0;
  bool beating_ = false;              // a heartbeat went out since the sweep started
  std::string region_;
  std::optional<double> rtt_;

  int digit_ = 0;                     // of the countdown, 0 is GO
  bool beepOwed_ = false;             // the first digit came up under a hold
  bool overlay_ = false;              // the pause overlay, which an auto pause comes without
  bool hold_ = false;
  Music music_ = Music::OFF;
  std::string board_;                 // the highscores as stored
  std::vector<HighscoreRow> highscores_;
  std::vector<ResultRow> ranking_;    // as labelled when the round ended
  std::optional<int> hostColor_;      // the last shown host's, also after they left

  int epoch_ = 0;
  bool chromeStale_ = true;
  std::string shownChrome_;           // the last document, without the rtt
  std::optional<double> shownRtt_;
};

}  // namespace hex
