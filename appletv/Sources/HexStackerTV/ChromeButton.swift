import SwiftUI

/// The shared TV button (web .btn-primary / .btn-secondary): a flat pill,
/// primary = `tint` (the host's colour) with ink text, secondary (no tint) =
/// soft card, disabled = quiet card. Focus adds the white ring and a slight
/// scale (the tvOS focus convention). The tint is live state, so a host
/// handoff recolours primaries by plain re-render.
struct ChromeButton: View {
    let text: String
    var tint: Color? = nil
    var enabled = true
    let metrics: ButtonMetrics
    let action: () -> Void

    var body: some View {
        // A disabled button stays FOCUSABLE (action gated to a no-op) so
        // the cursor never vanishes while a screen waits on state.
        Button(action: enabled ? action : {}) {
            ChromeButtonLabel(text: text, primary: tint != nil, enabled: enabled, metrics: metrics)
        }
        .buttonStyle(ChromeButtonStyle(tint: tint, enabled: enabled))
    }
}

/// A secondary ChromeButton that pushes `value` on the enclosing
/// NavigationStack instead of running an action: same skin, but the push/pop
/// (and the focus handoff across it) belongs to the framework.
struct ChromeLink<V: Hashable>: View {
    let text: String
    let metrics: ButtonMetrics
    let value: V

    var body: some View {
        NavigationLink(value: value) {
            ChromeButtonLabel(text: text, primary: false, enabled: true, metrics: metrics)
        }
        .buttonStyle(ChromeButtonStyle(tint: nil, enabled: true))
    }
}

/// The shared pill face (text, metrics, color), worn by the button and the link.
private struct ChromeButtonLabel: View {
    let text: String
    let primary: Bool
    let enabled: Bool
    let metrics: ButtonMetrics

    var body: some View {
        Text(text)
            .styled(font: AppFont.bold, size: metrics.font,
                    color: !enabled ? UITheme.textSecondary
                        : (primary ? UITheme.ink : UITheme.textPrimary),
                    tracking: metrics.tracking)
            .lineLimit(1)
            .padding(.horizontal, metrics.hPad)
            .frame(minWidth: metrics.minWidth)
            .frame(height: metrics.height)
    }
}

/// The shared focus/press animation feel, used by every focusable chrome
/// control (ChromeButton, the lobby ⓘ, the music switch, the license rows) so
/// the whole remote UI moves as one.
enum PressFeel {
    /// Slightly springy, tracking the system focus engine's own feel.
    static let focus = Animation.spring(response: 0.28, dampingFraction: 0.75)
    /// Fast plain ease so the click lands instantly.
    static let press = Animation.easeOut(duration: 0.1)
}

private struct ChromeButtonStyle: ButtonStyle {
    let tint: Color?
    let enabled: Bool
    @Environment(\.isFocused) private var focused

    func makeBody(configuration: Configuration) -> some View {
        // Disabled pills stay focusable but must not sink (web: no :active
        // on :disabled).
        let pressed = configuration.isPressed && enabled
        return configuration.label
            .background(Capsule(style: .circular).fill(fill))
            // The white ring shows on the quiet disabled fill too: the cursor
            // must stay visible while the pill waits for players.
            .overlay(Capsule(style: .circular).stroke(focused ? Color.white : .clear, lineWidth: 4))
            // Press sinks the pill back to rest size (web .btn:active).
            .scaleEffect(pressed ? 1.0 : (focused ? 1.06 : 1.0))
            .animation(PressFeel.focus, value: focused)
            .animation(PressFeel.press, value: pressed)
    }

    private var fill: Color {
        enabled ? tint ?? UITheme.bgCardSoft : UITheme.bgCard
    }
}
