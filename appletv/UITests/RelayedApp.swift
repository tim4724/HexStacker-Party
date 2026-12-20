import XCTest

extension XCUIApplication {
    /// Silent and in English, whatever the simulator speaks. A CI runner cannot draw the
    /// boards: `TEST_RUNNER_HEXNOGPU=1 xcodebuild test` reaches this process as HEXNOGPU.
    func launch(hooks: [String: String]) {
        launchEnvironment = hooks
        launchEnvironment["HEXSILENT"] = "1"
        launchEnvironment["HEXNOGPU"] = ProcessInfo.processInfo.environment["HEXNOGPU"]
        launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        launch()
    }
}

/// The app against a relay in the test process (HEXRELAY), with players who join by
/// themselves and keep up their pings: the whole app but for the public relay.
final class RelayedApp {
    let app = XCUIApplication()
    let relay: MockRelayServer
    private var playing: DispatchSourceTimer?

    /// `rounds`: player 1 starts this many, and everybody hard-drops until the
    /// results. 0 leaves starting to the test; nobody plays then.
    init(players: Int = 3, rounds: Int = 0, ignoreFirstJoin: Bool = false, hooks: [String: String] = [:]) throws {
        relay = try MockRelayServer(ignoreFirstJoin: ignoreFirstJoin)
        try relay.start()
        join(players: players, rounds: rounds)
        app.launch(hooks: hooks.merging(["HEXRELAY": relay.baseURL]) { $1 })
    }

    deinit {
        playing?.cancel()
        relay.stop()
    }

    private func join(players: Int, rounds: Int) {
        let relay = relay
        var left = rounds, state = ""
        relay.onEnvelope = { [unowned relay] envelope in
            switch envelope["type"] as? String {
            case "create":
                for id in stride(from: 1, through: players, by: 1) {
                    relay.pushPeerJoined(id)
                    relay.pushMessage(from: id, data: ["type": "hello", "name": "Player \(id)"])
                }
            case "set_state":
                let was = state
                state = (envelope["data"] as? [String: Any])?["roomState"] as? String ?? ""
                if state == "lobby", was != state, left > 0 {
                    left -= 1
                    relay.pushMessage(from: 1, data: ["type": "start_game"])
                } else if state == "results", was != state, left > 0 {
                    left -= 1
                    DispatchQueue.global().asyncAfter(deadline: .now() + 3) { [weak relay] in
                        relay?.pushMessage(from: 1, data: ["type": "play_again"])
                    }
                }
            default: break
            }
        }
        relay.peersOnJoin = Array(1...max(players, 1))
        let timer = DispatchSource.makeTimerSource()
        timer.schedule(deadline: .now(), repeating: 0.3)
        timer.setEventHandler { [weak relay] in
            for id in stride(from: 1, through: players, by: 1) {
                relay?.pushMessage(from: id, data: rounds > 0 ? ["type": "input", "action": "hard_drop"]
                                                              : ["type": "ping", "t": 0])
            }
        }
        timer.resume()
        playing = timer
    }

    /// What the phones last heard of the room.
    var lastSnapshot: [String: Any]? {
        relay.receivedEnvelopes(type: "set_state").last?["data"] as? [String: Any]
    }

    /// Polls by hand: XCTest's own expectations look once a second.
    func wait(_ seconds: TimeInterval = 10, for condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline, !condition() { usleep(50_000) }
        return condition()
    }
}
