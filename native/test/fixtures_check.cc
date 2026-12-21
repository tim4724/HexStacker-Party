// The gallery screens against tests/fixtures/fixtures-corpus.jsonl, first recorded from
// the JS engine and the display the web had before, and the bench.
//
// A line is one screen. `fixture` is the input and names it, and is the JSON that
// hex_fixture() takes:
//
//   scenario     'playing', 'lobby', 'results', ...: those of loadFixture()
//   players      1..8 (the lobby also 0). A variant has its own count
//   variant      a named set of boards. Without it every board is at `level`
//   level        1..15, default 1. Above 1 it also is the level of every lobby badge
//   names        'long', or the list of names to use. Default: the short ones
//   host         the colour slot of the host. One that is not seated takes the last
//                seat. Default: the room elects
//   highscores   true: this display's board has scores. 'results-transition' always
//                ends with them
//   stacked      true: the attack of 'garbage-attack' gets a second one on top
//   t            0..120000 ms since the screen's replay was started, in a match since its first
//                frame. Default: the still it shows before. A match runs in frames of
//                16 ms, and every t is a multiple of that
//
// The rest is expected:
//
//   rows         the keys in scripts/gallery/scenarios.json that show this screen, if any
//   chrome       the chrome document, as drained
//   room         the room's snapshot
//   disconnected the lost seats, each with the text of its rejoin QR
//   state        the engine (hex/state_json.h), null without a match. Only the first line
//                with a state has it in full, later ones have its hash
//   events       what the scene animates, `at` on the clock of t. 'winner' is the burst
//   globalBoards AirConsole's boards, which the page fills in beside the document
//
// Ids are relay peers, slot + 1: peer 0 is the display. The ghost is left out of the state.
//
// One session shows every screen after the other, so nothing of one may stay for the
// next. Each has to stand still, and one with a `t` has to look the same when it got
// there by running.
//
// Not of the session, and copied through: {ambient}, since the scene makes its own
// falling pieces; AirConsole's `globalBoards`, which its page adds; and the `winner`
// event, which is the scene entering the results.

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "corpus_record.h"
#include "hex/fixtures.h"
#include "hex/json_read.h"
#include "hex/state_json.h"

using namespace hex;

namespace {

int failures = 0;

void check(bool ok, const std::string& what) {
  if (ok) return;
  failures++;
  std::fprintf(stderr, "FAIL %s\n", what.c_str());
}

// On the heap: it is too large for the stack of a wasm check.
std::unique_ptr<Session> boot() {
  SessionConfig c;
  c.link.platform = "web";
  c.link.relayUrl = "wss://ws.hexstacker.com";
  c.link.baseUrl = "https://hexstacker.com";
  return std::make_unique<Session>(c);
}

class Screen {
 public:
  Value recompute(const Value& line) {
    if (line.has("ambient")) return line;
    const Value& fixture = *line.find("fixture");
    const std::string name = canonical_stringify(fixture);

    base_ = session_.fxMs();
    events_ = Value::Arr();
    looked_ = false;
    const char* error = loadFixture(session_, fixture, [this] { look(); });
    if (error) return Value::Str(error);
    check(looked_, name + " does not come in by the lobby");
    const std::string shown = picture();
    const double fx = session_.fxMs();
    Value events = events_;
    for (int i = 0; i < 40; i++) frame();
    check(picture() == shown && session_.fxMs() == fx, name + " does not stand still");

    if (const Value* t = fixture.find("t")) {
      Value running = fixture;
      running.set("t", Value::Num(0));
      running.set("replay", Value::Bool(true));
      loadFixture(session_, running);
      frame();   // starts the clock
      for (double at = 0; at < t->num; at += 16) frame();
      check(picture() == shown, name + " comes out another way when it runs");
    }

    Value out = line;
    Value chrome = *document_.find("chrome");
    const Value* recorded = line.find("chrome");   // a new line has none
    // The page names no maximum before its first connection.
    if (recorded && recorded->find("link")->find("max")->num == 0) {
      Value link = *chrome.find("link");
      check(link.find("max")->num == 5, name + ": link.max");
      link.set("max", Value::Num(0));
      chrome.set("link", std::move(link));
    }
    // Nor a room code before the first lobby.
    const Value* room = recorded ? recorded->find("room") : nullptr;
    if (room && room->type == Value::OBJ && room->find("code")->type == Value::NUL) {
      Value staged = *chrome.find("room");
      check(staged.find("code")->str.empty(), name + ": room.code");
      staged.set("code", Value::Null());
      chrome.set("room", std::move(staged));
    }
    out.set("chrome", std::move(chrome));
    out.set("room", *document_.find("room"));
    out.set("state", *document_.find("state"));

    // It names the winner first, so the rest are in their place.
    Value expected = json::arr_field(line, "events");
    Value all = Value::Arr();
    for (Value& e : expected.arr) if (json::str_field(e, "type") == "winner") all.push(std::move(e));
    for (Value& e : events.arr) all.push(std::move(e));
    out.set("events", std::move(all));

    Value gone = Value::Obj();
    for (const double peer : json::num_list(*document_.find("look"), "disconnected")) {
      gone.set(std::to_string(int(peer)), Value::Str(session_.claimUrl(int(peer))));
    }
    out.set("disconnected", std::move(gone));
    const Value& state = *out.find("state");
    if (state.type == Value::OBJ) seen_.insert(fnv1a_hex(canonical_stringify(state)));
    return out;
  }

 private:
  void frame() {
    now_ += 16;
    session_.advance(now_);
    session_.frame(now_);
  }

  void look() {
    if (!std::exchange(looked_, true)) {
      check(!session_.game() && session_.room().state() == RoomState::LOBBY && session_.room().players().empty(),
            "the scene does not see the empty lobby first");
    }
    for (const SimEvent& e : session_.frameEvents()) {
      const char* type = e.type == SimEvent::LINE_CLEAR ? "line_clear" : e.type == SimEvent::PIECE_LOCK ? "piece_lock"
          : e.type == SimEvent::GARBAGE_CANCELLED ? "garbage_cancelled" : nullptr;
      if (!type) continue;   // the page shows the others by the boards
      Value event = Value::Obj();
      event.set("at", Value::Num(session_.fxMs() - base_));
      event.set("type", Value::Str(type));
      event.set("playerId", Value::Num(e.playerId));
      if (e.type != SimEvent::PIECE_LOCK) event.set("lines", Value::Num(e.lines));
      else event.set("pieceType", Value::Num(e.pieceType));
      if (e.type != SimEvent::GARBAGE_CANCELLED) {
        Value cells = Value::Arr();
        for (const Cell& c : e.cells) {
          Value cell = Value::Arr();
          cell.push(Value::Num(c.col));
          cell.push(Value::Num(c.row));
          cells.push(std::move(cell));
        }
        event.set("cells", std::move(cells));
      }
      events_.push(std::move(event));
    }
  }

  // Everything the hosts and the scene can see, as text. document_ keeps it.
  std::string picture() {
    std::string drained, state = "null";
    session_.drain(drained);
    const Value out = json::parse(drained.c_str());
    for (const auto& kv : out.obj) check(kv.first == "chrome", "a fixture puts out " + drained);
    document_ = Value::Obj();
    if (const Value* chrome = out.find("chrome")) chrome_ = *chrome;
    document_.set("chrome", chrome_);
    document_.set("look", session_.state());
    document_.set("room", *document_.find("look")->find("snapshot"));
    if (session_.game()) dumpState(*session_.game(), state);
    // In full where the corpus has it in full.
    const std::string hash = fnv1a_hex(state);
    document_.set("state", seen_.count(hash) ? Value::Str(hash) : json::parse(state.c_str()));
    return canonical_stringify(*document_.find("look")) + canonical_stringify(chrome_) + state;
  }

  const std::unique_ptr<Session> booted_ = boot();
  Session& session_ = *booted_;
  std::set<std::string> seen_;         // the states of the lines before
  double now_ = 1000, base_ = 0;
  bool looked_ = false;                // at the screen that loads
  Value events_, chrome_, document_;
};

// ---- the bench -----------------------------------------------------------------------------

struct Round { double elapsed; std::string boards; int clears = 0, attacks = 0, knockouts = 0, softDrops = 0; };

// Two rounds of it on a display whose frames are never on time.
Round bench(int players, int level) {
  const std::string name = "the bench with " + std::to_string(players) + " at level " + std::to_string(level);
  const auto booted = boot();
  Session& session = *booted;
  std::string out, first, chrome;
  // Both TV hosts select the benchmark before the first drain.
  Value json = Value::Obj();
  json.set("scenario", Value::Str("bench"));
  json.set("players", Value::Num(players));
  json.set("level", Value::Num(level));
  check(!loadFixture(session, json), name + " does not load");
  check(session.game()->seatCount == players && session.game()->seats[players - 1].board.level() == level, name + " has other boards");
  const std::string state = canonical_stringify(session.state());

  Round round{};
  double now = 0;
  int rounds = 0, frames = 0;
  bool apart = false;   // a seat was gone
  Mulberry32 jitter{7};
  while (rounds < 2 && now < 400000) {
    const double elapsed = session.game()->elapsed;
    for (int i = 0; i < players; i++) round.softDrops += session.game()->seats[i].board.softDropping;
    now += 14 + jitter.below(6);
    session.advance(now);
    session.frame(now);
    for (const SimEvent& e : session.frameEvents()) {
      if (rounds) break;
      round.clears += e.type == SimEvent::LINE_CLEAR;
      round.attacks += e.type == SimEvent::GARBAGE_SENT;
      round.knockouts += e.type == SimEvent::PLAYER_KO;
      if (e.type == SimEvent::GAME_END) {
        round.elapsed = e.elapsed;
        for (const PlayerResult& r : e.results) round.boards += std::to_string(r.playerId) + ":" + std::to_string(r.lines) + " ";
      }
    }
    if (session.game()->elapsed < elapsed) {
      rounds++;
      check(session.frameEvents().count && session.frameEvents()[session.frameEvents().count - 1].type == SimEvent::GAME_END,
            name + " starts over before its end");
      check(canonical_stringify(session.state()) == state, name + " starts over with something of the last round");
    }
    if (++frames % 64 == 0) apart |= !session.state().find("disconnected")->arr.empty();
    session.drain(out);
    for (const auto& kv : json::parse(out.c_str()).obj) {
      check(kv.first == "chrome", name + " puts out " + out.substr(0, 200));
      chrome = canonical_stringify(kv.second);
    }
    if (first.empty()) first = chrome;
    if (session.game()->elapsed < elapsed) check(chrome == first, name + " starts over with the chrome of the last round");
  }
  check(rounds == 2, name + " does not end");
  // As long as the frames took, so in real time.
  check(std::abs(now - 2 * round.elapsed) < 200, name + " does not play in real time");
  check(apart == (players > 1), name + " never shows the rejoin card");
  return round;
}

void benches() {
  for (int players = 1; players <= 8; players++) {
    const Round round = bench(players, 1), higher = bench(players, 15);
    const std::string name = "the bench with " + std::to_string(players);
    check(round.elapsed > 70000, name + " is too short");
    check(round.clears >= 10 * players && round.knockouts >= std::max(1, players - 1), name + " has too little in it");
    check(round.softDrops > 0, name + " has no soft drop");
    check(players == 1 || round.attacks >= 5, name + " has too few attacks");
    check(round.elapsed == higher.elapsed && round.boards == higher.boards, name + " is another match at level 15");
  }
}

// With a `t` it stands there, and the last of four players is gone for a while.
void benchStands() {
  const auto booted = boot();
  Session& session = *booted;
  double now = 1000;
  for (const auto& [t, gone] : {std::pair<int, const char*>{5000, "[4]"}, {25000, "[]"}}) {
    const std::string name = "the bench at " + std::to_string(t);
    check(!loadFixture(session, json::parse(("{\"scenario\":\"bench\",\"players\":4,\"t\":" + std::to_string(t) + "}").c_str())), name + " does not load");
    for (int i = 0; i < 40; i++) session.frame(now += 16);
    check(std::abs(session.game()->elapsed - t) < 1e-6, name + " stands at " + std::to_string(session.game()->elapsed));
    check(canonical_stringify(*session.state().find("disconnected")) == gone, name + " has others gone");
  }
}

void benchPauses() {
  const auto booted = boot();
  Session& session = *booted;
  check(!loadFixture(session, json::parse("{\"scenario\":\"bench\",\"players\":2}")), "the bench does not load");
  double now = 1000;
  const auto play = [&](int frames) {
    while (frames-- > 0) session.frame(now += 16);
    return session.game()->elapsed;
  };
  const double before = play(100);
  session.togglePause();
  check(before > 1000 && play(100) == before, "the bench plays on under a pause");
  session.togglePause();
  const double after = play(11);   // the first one starts the clock
  check(after > before + 140 && after < before + 180, "the bench does not go on from its pause");
}

// A host that drains every frame sees every digit.
void countdownDigits() {
  const auto booted = boot();
  Session& session = *booted;
  check(!loadFixture(session, json::parse("{\"scenario\":\"countdown\",\"replay\":true}")), "the countdown does not load");
  std::string out, digits;
  for (double now = 1000; now < 5000; now += 16) {
    session.frame(now);
    session.drain(out);
    const Value drained = json::parse(out.c_str());
    if (const Value* chrome = drained.find("chrome")) digits += canonical_stringify(*chrome->find("countdown"));
  }
  check(digits == "3210", "the countdown shows " + digits);
}

// The first slot without a seat is nobody's yet, so its host takes the last seat too.
void nextSlotHosts() {
  const auto booted = boot();
  Session& session = *booted;
  check(!loadFixture(session, json::parse("{\"scenario\":\"lobby\",\"players\":4,\"host\":4}")), "the lobby does not load");
  check(canonical_stringify(*session.state().find("order")) == "[1,2,3,5]" && session.room().host() == 5, "a host in slot 4 has no seat among four");
}

// A scene that runs takes a stall for 50 ms and a jump back for nothing.
void stalls() {
  const auto booted = boot();
  Session& session = *booted;
  check(!loadFixture(session, json::parse("{\"scenario\":\"countdown\",\"replay\":true}")), "the countdown does not load");
  session.frame(1000);
  const double start = session.fxMs();
  session.frame(1016);
  check(session.fxMs() == start + 16, "a scene does not run in real time");
  session.frame(5000);
  check(session.fxMs() == start + 66, "a scene leaps over a stall");
  session.frame(4000);
  check(session.fxMs() == start + 66, "a scene runs backwards");
}

// A still lobby or results screen, and somebody presses the button on it.
void stagedStart() {
  for (const char* scene : {"lobby", "results"}) {
    const std::string name = scene;
    const auto booted = boot();
    Session& session = *booted;
    check(!loadFixture(session, json::parse(("{\"scenario\":\"" + name + "\",\"players\":2}").c_str())), name + " does not load");
    double now = 1000;
    session.advance(now);
    session.frame(now);
    const double still = session.fxMs();
    session.start();
    for (const double end = now + 5000; now < end; now += 16) {
      session.advance(now);
      session.frame(now);
    }
    check(session.fxMs() > still + 4900, name + ": the effects stand still in the countdown");
    check(session.game() && session.game()->elapsed > 1000, name + ": the match does not run");
  }
}

void refusals() {
  for (const char* bad : {"{}", "{\"scenario\":\"no such\"}", "{\"scenario\":\"playing\",\"variant\":\"no such\"}", "[]",
                          R"({"scenario":"bench","t":120001})", R"({"scenario":"countdown","t":1e999})",
                          R"({"scenario":"bench","tape":[1e99]})", R"({"scenario":"bench","tape":[5.5]})",
                          R"({"scenario":"bench","tape":[-1]})", R"({"scenario":"bench","tape":[7]})"}) {
    const auto booted = boot();
    Session& session = *booted;
    check(loadFixture(session, json::parse(bad)) != nullptr, std::string("there is a screen for ") + bad);
    std::string out;
    session.drain(out);
    check(out.find("\"link\":[") == std::string::npos, std::string("a room is opened after ") + bad);
  }
  const auto session = boot();
  check(!loadFixture(*session, json::parse(R"({"scenario":"lobby","players":1e99,"host":1e99,"level":1e99})")),
        "large numeric fixture options fail to load");
  check(session->room().players().size() == MAX_PLAYERS && session->room().host() == MAX_PLAYERS
        && session->room().players()[0].startLevel == MAX_SPEED_LEVEL, "fixture options are not clamped before conversion");
}

// Over a room with people in it, in the countdown and in the round: nothing of it goes on.
void overLiveRoom() {
  for (const double ms : {500., 4500.}) {
    const std::string name = "the fixture " + std::to_string(int(ms)) + " ms into a round";
    const auto booted = boot();
    Session& session = *booted;
    std::string out, reply;
    session.drain(out);
    session.socketOpened();
    session.relay("{\"type\":\"created\",\"room\":\"ABCD\",\"index\":0}", reply);
    session.relay("{\"type\":\"peer_joined\",\"index\":5}", reply);
    session.relay(R"({"type":"message","from":5,"data":{"type":"hello"}})", reply);
    session.start();
    double now = 0;
    const auto run = [&](double until) {
      for (; now < until; now += 16) {
        session.advance(now);
        session.frame(now);
      }
    };
    run(ms);
    session.drain(out);
    check(out.find("\"send\"") != std::string::npos, name + ": there was no room");
    check(!loadFixture(session, json::parse("{\"scenario\":\"playing\",\"players\":2}")), name + " does not load");
    session.drain(out);
    const Value first = json::parse(out.c_str());
    check(first.has("chrome") && !first.has("send") &&
          canonical_stringify(json::arr_field(first, "link")) == R"([{"op":"close"}])", name + " puts out " + out);
    check(json::str_field(session.state(), "room").empty(), name + " still names its room");
    check(canonical_stringify(json::arr_field(first, "audio")) == (ms > 3000 ? "[\"music_stop\"]" : "[]"), name + " leaves the music on");
    session.relay("{\"type\":\"peer_joined\",\"index\":6}", reply);
    run(ms + 10000);
    session.drain(out);
    check(out == "{}" && session.state().find("order")->arr.size() == 2, name + " goes on with " + out);
  }
}

}  // namespace

int main(int argc, char** argv) {
  Screen screen;
  const int result = corpus::check_lines(argc, argv, "/fixtures-corpus.jsonl", [&](const Value& line) { return screen.recompute(line); });
  if (argc != 2) return result;
  refusals();
  stalls();
  stagedStart();
  overLiveRoom();
  benches();
  benchStands();
  benchPauses();
  countdownDigits();
  nextSlotHosts();
  return result || failures ? 1 : 0;
}
