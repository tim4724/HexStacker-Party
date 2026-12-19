import SwiftUI

/// Pause overlay (web `#pause-overlay`): "PAUSED" over the Game Music switch
/// and a Continue / New Game button pair, one centred column on the scrim. The
/// music row is the TV addition (the display has no toolbar mute on the couch).
/// Default focus = Continue; D-pad Up from the buttons reaches the music switch.
struct PauseOverlayView: View {
    let hostColorSlot: Int?
    let musicOn: Bool
    let vp: Vp
    let focusMusicForShot: Bool
    let onToggleMusic: () -> Void
    let onContinue: () -> Void
    let onNewGame: () -> Void

    private enum Field { case music, cont, newGame }
    @FocusState private var focus: Field?

    var body: some View {
        let button = vp.overlayButton

        ZStack {
            UITheme.overlayBg.ignoresSafeArea()

            // web .game-overlay: a centred column, 20px between its rows.
            VStack(spacing: 20) {
                OverlayHeading(text: tr("paused"), vp: vp)
                    .padding(.bottom, vp.vh(24, 3, 48))   // web #pause-overlay h1 margin

                // ON = the host's colour (web .settings-switch: --player-color,
                // --accent-secondary without one).
                MusicSwitchView(isOn: musicOn,
                                tint: hostColorSlot.map { UITheme.player(slot: $0) } ?? UITheme.accentSecondary,
                                rowHeight: button.height,
                                focusedForShot: focusMusicForShot,
                                onToggle: onToggleMusic)
                    .focused($focus, equals: .music)

                HStack(spacing: vp.vw(16, 2, 32)) {
                    ChromeButton(text: tr("continue_btn"), tint: UITheme.hostTint(hostColorSlot),
                                 metrics: button, action: onContinue)
                        .focused($focus, equals: .cont)
                    ChromeButton(text: tr("new_game"), metrics: button, action: onNewGame)
                        .focused($focus, equals: .newGame)
                }
            }
        }
        // Default focus = Continue; the pause-music shot seeds the switch instead.
        .defaultFocus($focus, focusMusicForShot ? .music : .cont)
        // Imperative seed alongside .defaultFocus (as ResultsView does): after a
        // match started from the lobby, focus last sat on the now-removed Start
        // button, and .defaultFocus alone left the overlay with nothing focused.
        .onAppear { focus = focusMusicForShot ? .music : .cont }
    }
}

/// The heading of a full-screen overlay (web .game-overlay h1): PAUSED,
/// RECONNECTING and DISCONNECTED read at one size.
struct OverlayHeading: View {
    let text: String
    let vp: Vp

    var body: some View {
        // web clamp(1.6rem, 4vh, 3.5rem).
        Text(text)
            .styled(font: AppFont.black, size: vp.vh(25.6, 4, 56),
                    color: UITheme.textPrimary, tracking: 0.15)
    }
}
