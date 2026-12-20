import Foundation

/// What the SwiftUI chrome renders from: the core's chrome document, and the few
/// things only this app knows.
struct UiModel: Equatable {
    private(set) var chrome = ChromeDocument()
    /// The overlay of the display's own relay link. It outranks everything
    /// beneath it: the remote declines while it is up and the pause overlay hides.
    private(set) var linkOverlay = false
    /// GO was shown for long enough: its scrim fades while the core still holds it.
    var goDismissed = false
    /// A gallery or bench screen: there is no relay to confirm anything.
    var offline = false
    /// The app lost the foreground, and the system takes its snapshot.
    var resigned = false
    /// The lobby's NavigationStack path. Here rather than in the view, so that a
    /// match start can clear it and the gallery can seed it.
    var aboutPath: [AboutRoute] = []
    /// The pause-music shot renders the Game Music switch focused.
    var focusMusicForShot = false

    mutating func take(_ next: ChromeDocument) {
        chrome = next
        // "connecting" keeps what is there: a first connect shows nothing, one that
        // the Reconnect button started keeps the overlay the button sits on (web
        // renderLinkOverlay).
        if next.link.state != "connecting" { linkOverlay = next.link.state != "ok" } else if offline { linkOverlay = false }
        if !holdsGo { goDismissed = false }
        // A phone can start a match while About or Licenses is open.
        if next.screen != .lobby { aboutPath = [] }
    }

    /// GO is up and its time runs.
    var holdsGo: Bool { chrome.countdown == 0 && chrome.pause == nil }

    var countdown: Int? { goDismissed ? nil : chrome.countdown }

    /// The relay has not confirmed the shown code (yet, or again): it may lead nowhere.
    var qrPending: Bool { !offline && (resigned || chrome.link.state != "ok") }

    /// The host's colour slot, which tints the primary buttons.
    var hostColor: Int? { chrome.players.first { $0.id == chrome.host }?.color }

    /// Whether phones nearby should find the room: while somebody could join it.
    var joinableRoom: String? {
        chrome.link.state == "ok" && chrome.players.count < 8 ? chrome.room?.code : nil
    }

    /// Screens, overlays and the join code cross-fade into their next state. The
    /// roster does not: its cards bring their own animations.
    func fades(from last: UiModel) -> Bool {
        chrome.screen != last.chrome.screen || countdown != last.countdown
            || chrome.pause != last.chrome.pause || linkOverlay != last.linkOverlay
            || chrome.room != last.chrome.room || qrPending != last.qrPending
    }
}

/// A page pushed on the lobby's NavigationStack: About, its Licenses list,
/// then one license's text (by index into LicensesListView.entries).
enum AboutRoute: Hashable {
    case about, licenses
    case license(Int)
}
