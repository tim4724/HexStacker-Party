import XCTest

/// Drives the Siri Remote against live games with scripted players (`RelayedApp`) to
/// exercise the display-side input path end to end: Play/Pause pauses and resumes a
/// running game, and the d-pad moves focus across the pause overlay. No screenshots:
/// the CI artifact carries only the gallery states (ScreenshotTests); the pause /
/// focus visuals are covered by the pause and pause-music gallery rows.
///
/// Menu is only pressed where the app consumes it (a game, the About stack): at
/// the lobby root tvOS backgrounds the app, which would invalidate the rest of
/// the flow.
final class NavigationTests: XCTestCase {

    override func setUp() { continueAfterFailure = false }

    private var pausedHeading: XCUIElement {
        XCUIApplication().staticTexts.matching(NSPredicate(format: "label ==[c] 'paused'")).firstMatch
    }

    /// Starts a match with the Start button and waits out the countdown.
    private func startMatch(_ app: XCUIApplication) {
        let start = app.buttons["Start game"]
        XCTAssertTrue(start.waitForExistence(timeout: 20), "lobby START button not found")
        Thread.sleep(forTimeInterval: 1.5)   // the entrance stagger
        XCUIRemote.shared.press(.select)
        XCTAssertTrue(start.waitForNonExistence(timeout: 5), "Select on START did not start the match")
        Thread.sleep(forTimeInterval: 4.5)   // past the countdown
    }

    /// An eight-player match should reach results twice in one launch.
    func testEightBoardRematch() throws {
        let host = try RelayedApp(players: 8, rounds: 2), app = host.app
        let playAgain = app.buttons["Play again"]
        XCTAssertTrue(playAgain.waitForExistence(timeout: 45), "First round never reached results")
        Thread.sleep(forTimeInterval: 1.0)
        XCTAssertTrue(playAgain.hasFocus, "the results must open with Play again focused")
        XCTAssertTrue(playAgain.waitForNonExistence(timeout: 10), "Rematch never left results")
        XCTAssertTrue(playAgain.waitForExistence(timeout: 45), "Rematch never reached results")
        XCTAssertEqual(app.state, .runningForeground)
    }

    func testRemoteDrivesPauseAndFocus() throws {
        let host = try RelayedApp(), app = host.app
        startMatch(app)
        let remote = XCUIRemote.shared

        remote.press(.playPause)
        XCTAssertTrue(pausedHeading.waitForExistence(timeout: 5), "Play/Pause did not pause the game")
        Thread.sleep(forTimeInterval: 1.0)

        // Continue and New game side by side, the music switch above them.
        XCTAssertTrue(app.buttons["Continue"].hasFocus)
        remote.press(.right)
        Thread.sleep(forTimeInterval: 0.4)
        XCTAssertTrue(app.buttons["New game"].hasFocus)
        remote.press(.up)
        Thread.sleep(forTimeInterval: 0.4)
        XCTAssertFalse(app.buttons["New game"].hasFocus)

        // The switch mutes the whole room, or unmutes it: the setting outlives a launch.
        func muted() -> Bool? { host.lastSnapshot?["displayMuted"] as? Bool }
        let before = muted()
        XCTAssertNotNil(before)
        remote.press(.select)
        XCTAssertTrue(host.wait { muted() != before }, "the phones never heard of the switch")
        remote.press(.select)
        XCTAssertTrue(host.wait { muted() == before })

        remote.press(.playPause)
        XCTAssertTrue(pausedHeading.waitForNonExistence(timeout: 5), "Play/Pause did not resume the game")
        XCTAssertEqual(app.state, .runningForeground)
    }

    /// Menu during a game pauses it, with Continue focused, and must NOT background
    /// the app (only the lobby root lets Menu through to the system exit).
    ///
    /// The match starts with the Start button, which leaves the focus engine on a
    /// removed button; the pause overlay must still open with Continue focused.
    func testMenuPausesDuringGame() throws {
        let host = try RelayedApp(), app = host.app
        startMatch(app)

        XCUIRemote.shared.press(.menu, forDuration: 0.5)
        XCTAssertTrue(pausedHeading.waitForExistence(timeout: 5), "Menu did not pause the game")
        Thread.sleep(forTimeInterval: 1.0)
        XCTAssertTrue(app.buttons["Continue"].hasFocus, "the pause overlay must open with Continue focused")
        XCTAssertEqual(app.state, .runningForeground, "Menu during a game must not background the app")
    }

    /// Drives the lobby's native focus + the About/Licenses NavigationStack:
    /// START holds focus after the entrance stagger, d-pad Up reaches the ⓘ
    /// link, Select pushes About then Licenses, and Menu pops back one level
    /// per press (consumed by the stack, so the app must stay foregrounded).
    /// Menu is never pressed at the lobby root: there it exits to the home
    /// screen by design, which would invalidate the rest of the run.
    func testLobbyFocusAndAboutLicensesNavigation() throws {
        let host = try RelayedApp(), app = host.app
        let remote = XCUIRemote.shared

        // Let the lobby entrance stagger settle (longest delay 0.6s + 0.5s).
        let start = app.buttons["Start game"]
        XCTAssertTrue(start.waitForExistence(timeout: 20), "lobby START button not found")
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertTrue(start.hasFocus, "START must hold focus after the entrance")

        // Up reaches the ⓘ link; Select pushes the About page.
        remote.press(.up)
        Thread.sleep(forTimeInterval: 0.5)
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["Privacy"].waitForExistence(timeout: 5), "About page did not open")

        // The LICENSES link is About's only focusable; Select drills in.
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["Lunar Joyride"].waitForExistence(timeout: 5), "Licenses list did not open")

        // Select on the first row pushes that license's text as its own page.
        remote.press(.select)
        let licenseBody = app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS 'Creative Commons Attribution'")).firstMatch
        XCTAssertTrue(licenseBody.waitForExistence(timeout: 5), "license text page did not open")

        // Menu pops the text page back to the list ("Outfit" is a row that is
        // not part of the Lunar Joyride body, so it discriminates the pages).
        remote.press(.menu)
        XCTAssertTrue(app.staticTexts["Outfit"].waitForExistence(timeout: 5), "Menu did not pop back to the Licenses list")

        // Menu pops one level per press: Licenses -> About -> lobby. The
        // NavigationStack must be Menu's ONLY owner (handleMenu consumes
        // without popping): a second popper at the root double-popped on a
        // real remote press and Licenses fell straight through to the lobby.
        // Synthetic presses mask that timing (a nav controller declines a pop
        // while one is in flight), so beyond the pop itself, the assertions
        // pin the contract: About visible, lobby NOT visible, still-About 1s
        // later. The half-second press is the closest synthetic approximation
        // of the real-remote timing.
        remote.press(.menu, forDuration: 0.5)
        XCTAssertTrue(app.staticTexts["Privacy"].waitForExistence(timeout: 5), "Menu did not pop back to About")
        Thread.sleep(forTimeInterval: 1.0)
        XCTAssertFalse(start.exists, "Menu from Licenses must stop at About, not fall through to the lobby")
        XCTAssertTrue(app.staticTexts["Privacy"].exists, "About must still be up 1s after the pop")
        remote.press(.menu)
        XCTAssertTrue(start.waitForExistence(timeout: 5), "Menu did not pop back to the lobby")
        Thread.sleep(forTimeInterval: 1.5)
        // The stack restores focus to the element that pushed (the ⓘ), the
        // native back-navigation contract; Down then returns to START.
        XCTAssertTrue(app.buttons["info-button"].hasFocus, "focus must restore to the ⓘ after the pop")
        remote.press(.down)
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertTrue(start.hasFocus, "d-pad Down must reach START from the ⓘ")
        XCTAssertEqual(app.state, .runningForeground, "the stack must consume Menu (no app exit)")
    }
}
