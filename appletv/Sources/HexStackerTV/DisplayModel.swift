import AVFoundation
import SwiftUI

/// The display "shell": folds the core's chrome documents into the published `ui`
/// that DisplayChromeView renders, and sends it what the remote asks for.
final class DisplayModel: ObservableObject {

    @Published private(set) var ui = UiModel()
    // Gallery carousel marker (HEXGALLERY): the currently-rendered state's
    // name, read by the UI test through the accessibility bridge. "pending"
    // is a sentinel the test waits past for the first real state.
    @Published private(set) var galleryMarker = "pending"

    let host = HexHost()
    private let advertiser = RoomAdvertiser()
    private var goDismissal: DispatchWorkItem?

    let galleryMode = launchEnvironment["HEXGALLERY"] != nil
    // Frozen-capture harness modes (HEXGALLERY carousel, HEXSHOT single state):
    // render one settled state, with no animations at all: DisplayRootView zeroes
    // every transaction's animation in this mode, so captures always show end
    // frames and no future animation can reintroduce mid-flight gallery shots.
    // A clip is there for its motion.
    let shotMode = launchEnvironment["HEXGALLERY"] != nil
        || launchEnvironment["HEXSHOT"].map { DisplayModel.row($0)?["clip"] == nil } == true
    private var galleryIndex = 0

    // The one transition token: every screen/overlay change cross-fades with
    // this. Views declare plain .transition(.opacity); the model wraps its
    // state changes in withAnimation(Self.fade).
    static let fade = Animation.easeInOut(duration: 0.3)

    // MARK: - Boot

    func start() {
        setvbuf(stdout, nil, _IOLBF, 0)   // whoever reads the HexShot and HexPerf lines waits for them
        if launchEnvironment["HEXSILENT"] == nil {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try? AVAudioSession.sharedInstance().setActive(true)
        }
        // Hold the screensaver off for the whole session, lobby included. It stops
        // the app's display link, and with it the core: a match started from a phone
        // behind it never advances until someone presses the remote, and tvOS has no
        // API to dismiss one that is already up. The cost is an idle TV staying awake
        // while the app is open. Mirrors Android's FLAG_KEEP_SCREEN_ON and the web
        // wake lock, which hold for the same span.
        UIApplication.shared.isIdleTimerDisabled = true

        host.onChrome = { [weak self] in self?.take($0) }
        host.start()

        if galleryMode {
            presentGalleryState()
        } else if let key = launchEnvironment["HEXSHOT"] {
            show(shot: key) { [weak self] in
                print("HexShot: ready \(key)")
                if Self.row(key)?["clip"] != nil { self?.replay(key) }
            }
        } else if launchEnvironment["HEXTOUR"] != nil {
            tour()
        } else if launchEnvironment["HEXDEMO"] != nil {
            show(fixture: ["scenario": "bench",
                           "players": launchEnvironment["HEXPLAYERS"].flatMap(Int.init) ?? 8,
                           "level": launchEnvironment["HEXLEVEL"].flatMap(Int.init) ?? 1])
        }
    }

    // MARK: - The chrome document

    private func take(_ chrome: ChromeDocument) {
        var next = ui
        next.take(chrome)
        if next.fades(from: ui) {
            withAnimation(Self.fade) { ui = next }
        } else if next != ui {
            // Every write to @Published state invalidates the SwiftUI tree.
            ui = next
        }
        holdGo()
        if let room = ui.joinableRoom { advertiser.advertise(room: room) } else { advertiser.withdraw() }
    }

    /// GO holds 0.4s, then the scrim fades off while the core still holds the
    /// countdown (web renderCountdown). A pause stops the hold, and the whole of it
    /// starts again after.
    private func holdGo() {
        guard ui.holdsGo else {
            goDismissal?.cancel()
            goDismissal = nil
            return
        }
        guard goDismissal == nil, !shotMode else { return }
        let dismissal = DispatchWorkItem { [weak self] in withAnimation(Self.fade) { self?.ui.goDismissed = true } }
        goDismissal = dismissal
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: dismissal)
    }

    // MARK: - Intents (remote / focus-engine driven)

    // The button beneath the link overlay keeps the focus, so it takes Select there.

    /// Start in the lobby, Play again on the results.
    func startMatch() { if !ui.linkOverlay { host.event(HEX_EV_START) } }
    func newGame() { if !ui.linkOverlay { host.event(HEX_EV_LOBBY) } }
    func togglePause() { host.event(HEX_EV_PAUSE) }
    func toggleMusic() { host.event(HEX_EV_MUTE, ui.chrome.muted ? 0 : 1) }
    func reconnect() { host.event(HEX_EV_RECONNECT) }

    /// Play/Pause context action (Start / Pause / Continue / Play Again).
    /// Inert while About/Licenses cover the lobby (the button can't start a
    /// match under a legal page) or while the connection overlay is up (it
    /// can't start a match under a frozen, relay-less simulation).
    func playPause() {
        guard ui.aboutPath.isEmpty, !ui.linkOverlay else { return }
        host.event(HEX_EV_PLAY_PAUSE)
    }

    /// The About stack path, bound into the lobby's NavigationStack.
    func setAboutPath(_ path: [AboutRoute]) { ui.aboutPath = path }

    /// Menu button: only the lobby root lets it through (return false), so tvOS
    /// exits the app from there and nowhere else. During a match it toggles pause;
    /// on results it returns to the lobby, as Back does on the web display. Under
    /// the connection overlay it is consumed without acting: the match is already
    /// held for the reconnect.
    ///
    /// While About/Licenses are up, the NavigationStack is the ONLY owner of
    /// Menu: it pops one level itself (on press-ENDED). This handler must
    /// consume the press WITHOUT touching aboutPath. Popping here too (this
    /// fires on press-BEGAN) double-popped on a real remote press: the stack's
    /// ENDED pop landed after the root's pop transition settled, and Licenses
    /// fell straight through to the lobby. Fast synthetic test presses masked
    /// it (a UINavigationController declines a pop while one is in flight).
    /// The consume keeps a bubbled press off super's default app-exit.
    func handleMenu() -> Bool {
        if !ui.aboutPath.isEmpty { return true }
        switch ui.chrome.screen {
        case .lobby: return false
        case .game: if !ui.linkOverlay { togglePause() }
        case .results: newGame()
        }
        return true
    }

    // MARK: - App lifecycle (the rest of it is HexHost's)

    /// Frames rendered up to resign-active feed the system snapshot, the image the
    /// return transition shows. Dim the QR now so a possibly-stale room code never
    /// presents as live on resume.
    func appWillResignActive() { ui.resigned = true }

    func appDidBecomeActive() {
        if ui.resigned { withAnimation(Self.fade) { ui.resigned = false } }
    }

    // MARK: - Gallery (HEXSHOT / HEXGALLERY / HEXTOUR)

    /// The rows of scripts/gallery/scenarios.json.
    private static let manifest: [String: Any] = {
        guard let url = Bundle.main.url(forResource: "scenarios", withExtension: "json"),
              let json = (try? JSONSerialization.jsonObject(with: Data(contentsOf: url))) as? [String: Any]
        else { return [:] }
        return json
    }()
    private static let rows = manifest["scenarios"] as? [[String: Any]] ?? []

    private static func row(_ key: String) -> [String: Any]? { rows.first { $0["key"] as? String == key } }

    /// The stills, in the order of the file. The UI test reads each key back through
    /// the accessibility marker. Without a GPU the rows that are all boards are left out.
    private static let gallery = rows.filter { row in
        let scenario = (row["fixture"] as? [String: Any])?["scenario"] as? String
        let boardsOnly = scenario == "playing" || scenario == "disconnected-controller"
        return row["clip"] == nil && !(boardsOnly && launchEnvironment["HEXNOGPU"] != nil)
    }
    static var galleryCount: Int { gallery.count }

    /// Advance to the next gallery state (Play/Pause in gallery mode). The marker
    /// keeps reporting the PREVIOUS name until the new state signals ready, so
    /// the UI test reliably waits for a changed value before capturing.
    func advanceGallery() {
        guard galleryIndex + 1 < Self.gallery.count else { return }
        galleryIndex += 1
        presentGalleryState()
    }

    private func presentGalleryState() {
        guard let key = Self.gallery[galleryIndex]["key"] as? String else { return }
        show(shot: key) { [weak self] in
            // The boards are on the screen. SwiftUI gives no such sign, so its own
            // commit gets a moment; on the main queue, so a busy runner pushes the
            // marker out with it.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { self?.galleryMarker = key }
        }
    }

    private func show(shot key: String, ready: (() -> Void)? = nil) {
        guard let fixture = Self.row(key)?["fixture"] as? [String: Any]
        else { return print("HexShot: no fixture for \(key)") }
        show(fixture: fixture, ready: ready)
        ui.focusMusicForShot = key == "pause-music"
        // One runloop late: a NavigationStack that is INSERTED with a non-empty path
        // (after a results state) resets it to [] as it attaches.
        let path: [AboutRoute] = key == "about" ? [.about] : key == "licenses" ? [.about, .licenses] : []
        DispatchQueue.main.async { [weak self] in self?.ui.aboutPath = path }
    }

    /// A clip row stands at its first frame until the recorder runs, then plays.
    private func replay(_ key: String) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            guard var fixture = Self.row(key)?["fixture"] as? [String: Any] else { return }
            fixture["replay"] = true
            self?.show(fixture: fixture) { print("HexShot: replay \(key)") }
        }
    }

    /// The same timeline as Android TV. Keep the first scene offline while
    /// the recorder starts, then schedule all steps from one clock.
    private func tour() {
        show(shot: "lobby-empty") { [weak self] in
            print("HexShot: ready tour")
            guard let tour = Self.manifest["tour"] as? [String: Any],
                  let steps = tour["steps"] as? [[String: Any]] else { return }
            let start = DispatchTime.now() + .seconds(5)
            for (index, step) in steps.enumerated() {
                guard let ms = step["at"] as? Int else { continue }
                DispatchQueue.main.asyncAfter(deadline: start + .milliseconds(ms)) { [weak self] in
                    if index == 0 { print("HexTour: start") }
                    if let fixture = step["fixture"] as? [String: Any] {
                        self?.show(fixture: fixture)
                    } else if let key = step["shot"] as? String {
                        if key == "license-text" {
                            self?.setAboutPath([.about, .licenses, .license(0)])
                        } else {
                            self?.show(shot: key)
                        }
                    }
                    if index == steps.count - 1 { print("HexTour: last") }
                }
            }
        }
    }

    private func show(fixture: [String: Any], ready: (() -> Void)? = nil) {
        ui.offline = true
        host.show(fixture: fixture, ready: ready)
    }
}
