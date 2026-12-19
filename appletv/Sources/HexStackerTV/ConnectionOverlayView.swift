import SwiftUI

/// Full-screen overlay for the DISPLAY's own relay link (web `#reconnect-overlay`).
/// While auto-retrying it reads RECONNECTING / "Attempt N of M"; once the core
/// gives up it reads DISCONNECTED with a focusable RECONNECT, and that button's own
/// attempt reads RECONNECTING / CONNECTING. When another display took over the room
/// ("replaced") it is heading-only: rejoining would evict that display right back.
/// All copy is the web i18n source (no TV-only strings).
struct ConnectionOverlayView: View {
    let link: ChromeDocument.Link
    let hostColorSlot: Int?
    let vp: Vp
    let onReconnect: () -> Void

    // Nothing else is focusable in the gave-up state, so RECONNECT must grab
    // focus when it appears or the D-pad can't reach it (Android
    // LaunchedEffect parity).
    @FocusState private var reconnectFocused: Bool
    private var grabsFocus: Bool { link.state == "gave_up" }
    private var disconnected: Bool { grabsFocus || link.state == "replaced" }

    /// No number: the retry after a silent link is not counted.
    private var status: String? {
        if link.state == "connecting" { return tr("connecting") }
        guard link.state == "reconnecting", link.attempt > 0 else { return nil }
        return tr("attempt_n_of_m", link.attempt, link.max)
    }

    var body: some View {
        ZStack {
            UITheme.overlayBg.ignoresSafeArea()
            // web .game-overlay: 20px between rows; the web's status line stays
            // in the column while empty, so the button sits two gaps under the
            // heading.
            VStack(spacing: disconnected ? 40 : 20) {
                OverlayHeading(text: disconnected ? tr("disconnected") : tr("reconnecting"), vp: vp)

                if let status {
                    // web .game-overlay__status clamp(1.2rem,2.4vh,1.6rem).
                    Text(status)
                        .styled(font: AppFont.semibold, size: vp.vh(19.2, 2.4, 25.6),
                                color: UITheme.textSecondary, tracking: 0.04)
                }

                if grabsFocus {
                    ChromeButton(text: tr("reconnect"), tint: UITheme.hostTint(hostColorSlot),
                                 metrics: vp.overlayButton, action: onReconnect)
                        .focused($reconnectFocused)
                }
            }
        }
        .onChange(of: grabsFocus, initial: true) { _, grab in
            if grab { reconnectFocused = true }
        }
    }
}
