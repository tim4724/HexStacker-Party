import Foundation

/// Everything the chrome shows, as the shared core hands it over whole. The
/// fields are explained above renderChrome in public/display/DisplayUI.js; the ones no TV screen
/// uses are left out here.
struct ChromeDocument: Decodable, Equatable {
    enum Screen: String, Decodable { case lobby, game, results }

    struct Room: Decodable, Equatable {
        let code: String?   // the ad clip's clean address has none
        let joinHost, joinUrl: String
    }

    struct Link: Decodable, Equatable {
        let state: String   // connecting, ok, reconnecting, gave_up, replaced
        let attempt, max: Int
    }

    struct Player: Decodable, Equatable {
        let id: Int
        let name: String
        let color, level: Int
    }

    struct Record: Decodable, Equatable {
        let name: String
        let lines: Int
    }

    struct Pause: Decodable, Equatable {
        let overlay: Bool
    }

    struct Results: Decodable, Equatable {
        struct Winner: Decodable, Equatable {
            let name: String
            let color: Int?
        }
        struct Row: Decodable, Equatable {
            let id: Int
            let name: String
            let color, rank, lines, level: Int?
            let joining: Bool
        }
        struct Highscore: Decodable, Equatable {
            let rank: Int
            let name: String
            let lines: Int
            let best: Bool
            let color: Int?
        }
        let solo: Bool
        let winner: Winner?
        let rows: [Row]
        let highscores: [Highscore]
    }

    var screen = Screen.lobby
    var room: Room?
    var joinable = false
    var link = Link(state: "connecting", attempt: 0, max: 0)
    var players: [Player] = []
    var hostColor: Int?   // a colour slot, which tints the primary buttons
    var canStart = false
    var record: Record?
    var countdown: Int?   // 0 is GO
    var pause: Pause?
    var muted = false
    var results: Results?
}
