import Foundation
import Testing
@testable import HexStackerKit

/// The chrome documents of every gallery row, as the web recorded them.
private let fixtures: [(rows: [String], json: String)] = {
    let file = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("tests/fixtures/fixtures-corpus.jsonl")
    guard let text = try? String(contentsOf: file, encoding: .utf8) else { return [] }
    return text.split(separator: "\n").compactMap { line in
        guard let object = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any],
              let chrome = object["chrome"], let data = try? JSONSerialization.data(withJSONObject: chrome)
        else { return nil }
        return (object["rows"] as? [String] ?? [], String(decoding: data, as: UTF8.self))
    }
}()

private func decode(_ json: String) throws -> ChromeDocument {
    try JSONDecoder().decode(ChromeDocument.self, from: Data(json.utf8))
}

private func document(_ row: String) throws -> ChromeDocument {
    try decode(#require(fixtures.first { $0.rows.contains(row) }).json)
}

@Suite struct UiModelTests {

    @Test func everyFixtureDocumentDecodes() throws {
        #expect(fixtures.count > 100)
        for fixture in fixtures { _ = try decode(fixture.json) }
    }

    @Test func documentsKeepWhatTheyShow() throws {
        let lobby = try document("lobby-highscores")
        #expect(lobby.screen == .lobby && lobby.canStart && lobby.players.count == 4)
        #expect(lobby.room?.joinUrl.hasPrefix("https://") == true && lobby.record != nil)
        #expect(try document("countdown").countdown != nil)
        #expect(try document("pause").pause?.overlay == true)

        let results = try #require(try document("results-highscores").results)
        #expect(!results.solo && results.rows.count == 4 && results.winner?.name == results.rows[0].name)
        #expect(results.rows.map(\.rank) == [1, 2, 3, 4] && !results.highscores.isEmpty)
        #expect(try document("results-solo").results?.solo == true)
    }

    @Test func linkOverlayStaysUpThroughTheReconnectButton() {
        var ui = UiModel(), chrome = ChromeDocument()
        func link(_ state: String) {
            chrome.link = .init(state: state, attempt: 0, max: 5)
            ui.take(chrome)
        }
        link("connecting"); #expect(!ui.linkOverlay, "a first connect shows nothing")
        link("ok"); #expect(!ui.linkOverlay && !ui.qrPending)
        link("connecting"); #expect(!ui.linkOverlay && ui.qrPending, "back from the background: the code dims")
        link("ok")
        link("reconnecting"); #expect(ui.linkOverlay)
        link("gave_up"); #expect(ui.linkOverlay)
        link("connecting"); #expect(ui.linkOverlay, "the button's own attempt")
        link("ok"); #expect(!ui.linkOverlay)
        ui.offline = true
        link("reconnecting"); #expect(ui.linkOverlay)
        link("connecting"); #expect(!ui.linkOverlay && !ui.qrPending, "a fixture has no relay to wait for")
        link("replaced"); #expect(ui.linkOverlay)
    }

    @Test func goIsDismissedOnceAndComesBackWithAPause() {
        var ui = UiModel(), chrome = ChromeDocument()
        chrome.screen = .game
        chrome.countdown = 1
        ui.take(chrome)
        #expect(!ui.holdsGo)
        chrome.countdown = 0
        ui.take(chrome)
        #expect(ui.holdsGo && ui.countdown == 0)
        ui.goDismissed = true
        #expect(ui.countdown == nil)
        chrome.pause = .init(overlay: true)
        ui.take(chrome)
        #expect(!ui.holdsGo && ui.countdown == 0)
        chrome.pause = nil
        ui.take(chrome)
        ui.goDismissed = true
        chrome.countdown = nil
        let last = ui
        ui.take(chrome)
        #expect(ui.countdown == nil && !ui.goDismissed && !ui.fades(from: last))
    }

    @Test func aMatchStartClosesTheAboutPages() {
        var ui = UiModel(), chrome = ChromeDocument()
        ui.aboutPath = [.about, .licenses]
        ui.take(chrome)
        #expect(ui.aboutPath.count == 2)
        chrome.screen = .game
        ui.take(chrome)
        #expect(ui.aboutPath.isEmpty)
    }

    @Test func onlyAJoinableRoomIsAdvertised() {
        var ui = UiModel(), chrome = ChromeDocument()
        chrome.room = .init(code: "ABCD", joinHost: "hexstacker.com", joinUrl: "https://hexstacker.com/ABCD")
        func room(_ state: String, players: Int) -> String? {
            chrome.link = .init(state: state, attempt: 0, max: 5)
            chrome.players = (1...players).map { .init(id: $0, name: "P", color: 0, level: 1) }
            ui.take(chrome)
            return ui.joinableRoom
        }
        #expect(room("ok", players: 7) == "ABCD")
        #expect(room("ok", players: 8) == nil)
        #expect(room("connecting", players: 1) == nil)
        #expect(room("replaced", players: 1) == nil)
    }

    @Test func rosterChangesDoNotFade() {
        var ui = UiModel(), chrome = ChromeDocument()
        let last = ui
        chrome.players = [.init(id: 1, name: "Ann", color: 5, level: 9)]
        chrome.host = 1
        ui.take(chrome)
        #expect(!ui.fades(from: last) && ui.hostColor == 5)
        chrome.screen = .game
        ui.take(chrome)
        #expect(ui.fades(from: last))
    }
}
