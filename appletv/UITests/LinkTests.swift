import XCTest

/// What only the host can get wrong: leaving and coming back, losing the relay, and
/// being replaced. The rules themselves are the core's and have their own corpora.
final class LinkTests: XCTestCase {

    override func setUp() { continueAfterFailure = false }

    /// The socket closes the moment the app leaves, without ending the party, and the
    /// return joins the same room as the same display.
    func testBackgroundKeepsTheRoom() throws {
        let host = try RelayedApp(), relay = host.relay
        XCTAssertTrue(host.app.buttons["Start game"].waitForExistence(timeout: 20))

        XCUIRemote.shared.press(.home)
        XCTAssertTrue(host.wait(3) { relay.openConnections == 0 }, "the socket outlived the app")
        XCTAssertTrue(relay.receivedEnvelopes(type: "close_room").isEmpty, "the party must survive")

        host.app.activate()
        XCTAssertTrue(host.wait { relay.receivedEnvelopes(type: "join").count == 1 }, "no rejoin")
        XCTAssertEqual(relay.receivedEnvelopes(type: "join")[0]["clientId"] as? String,
                       relay.receivedEnvelopes(type: "create")[0]["clientId"] as? String)
        XCTAssertEqual(relay.connectionCount, 2)
        XCTAssertTrue(host.app.buttons["Start game"].waitForExistence(timeout: 5))
        XCTAssertFalse(overlay(host.app).exists)
    }

    /// A round goes on after a trip to the home screen, and so does its picture.
    func testRoundGoesOnAfterTheBackground() throws {
        try XCTSkipIf(ProcessInfo.processInfo.environment["HEXNOGPU"] != nil, "there is no picture")
        let host = try RelayedApp(), relay = host.relay
        XCTAssertTrue(host.app.buttons["Start game"].waitForExistence(timeout: 20))
        relay.pushMessage(from: 1, data: ["type": "start_game"])
        XCTAssertTrue(host.wait { host.lastSnapshot?["roomState"] as? String == "playing" })

        XCUIRemote.shared.press(.home)
        XCTAssertTrue(host.wait(3) { relay.openConnections == 0 })
        host.app.activate()
        XCTAssertTrue(host.wait { relay.receivedEnvelopes(type: "join").count == 1 }, "no rejoin")
        Thread.sleep(forTimeInterval: 2)   // past the fades
        let before = XCUIScreen.main.screenshot().pngRepresentation
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertNotEqual(before, XCUIScreen.main.screenshot().pngRepresentation, "the boards stand still")
    }

    /// A lost link freezes the round under the overlay, and the rejoin lifts both.
    func testDropShowsTheOverlayAndRejoins() throws {
        let host = try RelayedApp(), relay = host.relay
        XCTAssertTrue(host.app.buttons["Start game"].waitForExistence(timeout: 20))
        relay.dropCurrentConnection()
        // It is up for a second, the time to the first attempt.
        XCTAssertTrue(host.wait { overlay(host.app).exists }, "no RECONNECTING")
        // The overlay has no button, so the one beneath it keeps the focus.
        XCUIRemote.shared.press(.select)
        XCTAssertTrue(host.wait { relay.connectionCount == 2 })
        XCTAssertTrue(overlay(host.app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(host.app.buttons["Start game"].exists)
    }

    /// An open socket can fail to join. The retry must restore the player's
    /// own pause, including a working Continue button.
    func testUnansweredJoinPreservesManualPause() throws {
        let host = try RelayedApp(players: 1, ignoreFirstJoin: true), relay = host.relay
        let resume = host.app.buttons["Continue"]
        XCTAssertTrue(host.app.buttons["Start game"].waitForExistence(timeout: 20))
        let client = try XCTUnwrap(relay.receivedEnvelopes(type: "create").first?["clientId"] as? String)
        relay.pushMessage(from: 1, data: ["type": "start_game"])
        XCTAssertTrue(host.wait { host.lastSnapshot?["roomState"] as? String == "playing" })
        relay.pushMessage(from: 1, data: ["type": "pause_game"])
        XCTAssertTrue(resume.waitForExistence(timeout: 5))

        relay.dropCurrentConnection()
        XCTAssertTrue(overlay(host.app).waitForExistence(timeout: 5))
        XCTAssertTrue(host.wait(20) { relay.receivedEnvelopes(type: "join").count == 2 })
        for join in relay.receivedEnvelopes(type: "join") {
            XCTAssertEqual(join["room"] as? String, relay.roomCode)
            XCTAssertEqual(join["clientId"] as? String, client)
        }
        XCTAssertTrue(overlay(host.app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(host.wait { resume.exists && resume.hasFocus })
        XCTAssertEqual(host.lastSnapshot?["paused"] as? Bool, true)
        XCUIRemote.shared.press(.select)
        XCTAssertTrue(resume.waitForNonExistence(timeout: 5))
        XCTAssertTrue(host.wait {
            host.lastSnapshot?["roomState"] as? String == "playing" && host.lastSnapshot?["paused"] as? Bool == false
        })
    }

    /// Another display took the room: no button, no attempt to take it back.
    func testReplacedDisplayStaysAway() throws {
        let host = try RelayedApp(), relay = host.relay
        XCTAssertTrue(host.app.buttons["Start game"].waitForExistence(timeout: 20))
        relay.closeCurrentConnection(code: 4000)
        XCTAssertTrue(host.app.staticTexts.matching(NSPredicate(format: "label ==[c] 'disconnected'")).firstMatch
            .waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 2)
        XCTAssertFalse(host.app.buttons["Reconnect"].exists)
        XCTAssertEqual(relay.connectionCount, 1)
    }

    /// A gallery or bench run opens no room, not even with a fixture that does not exist.
    func testFixtureStaysOffline() throws {
        let host = try RelayedApp(hooks: ["HEXDEMO": "1"])
        XCTAssertTrue(host.app.wait(for: .runningForeground, timeout: 20))
        Thread.sleep(forTimeInterval: 3)
        XCTAssertEqual(host.relay.connectionCount, 0)
    }

    private func overlay(_ app: XCUIApplication) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label ==[c] 'reconnecting'")).firstMatch
    }
}
