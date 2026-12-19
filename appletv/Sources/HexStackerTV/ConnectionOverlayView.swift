import SwiftUI

/// Full-screen overlay for the DISPLAY's own relay link (web `#reconnect-overlay`).
/// While auto-retrying it reads RECONNECTING / "Attempt N of M"; once the client
/// gives up it reads DISCONNECTED with a focusable RECONNECT. When showReconnect
/// is false (a terminal slot-0 eviction: another display took over the room) it
/// is heading-only, mirroring the web dropping the reconnect button. All copy is
/// the web i18n source (no TV-only strings).
struct ConnectionOverlayView: View {
    let disconnected: Bool
    let showReconnect: Bool
    let attempt: Int
    let maxAttempts: Int
    let hostColorSlot: Int?
    let vp: Vp
    let onReconnect: () -> Void

    // Nothing else is focusable in the gave-up state, so RECONNECT must grab
    // focus when it appears or the D-pad can't reach it (Android
    // LaunchedEffect(disconnected, showReconnect) parity).
    @FocusState private var reconnectFocused: Bool
    private var grabsFocus: Bool { disconnected && showReconnect }

    var body: some View {
        ZStack {
            UITheme.overlayBg.ignoresSafeArea()
            // web .game-overlay: 20px between rows; the web's status line stays
            // in the column while empty, so the button sits two gaps under the
            // heading.
            VStack(spacing: disconnected ? 40 : 20) {
                OverlayHeading(text: disconnected ? tr("disconnected") : tr("reconnecting"), vp: vp)

                if !disconnected && attempt > 0 {
                    // "Attempt N of M" (clamp N to M) once numbered retries begin.
                    // attempt == 0 is the heartbeat path's unnumbered immediate
                    // retry: heading-only, matching the web's empty status line.
                    // web .game-overlay__status clamp(1.2rem,2.4vh,1.6rem).
                    Text(tr("attempt_n_of_m", min(attempt, maxAttempts), maxAttempts))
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
