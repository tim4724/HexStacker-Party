import SwiftUI

/// The chrome palette, mirrored from public/shared/theme.css.
enum UITheme {
    private static let playerColors: [Color] = [
        Color(rgb: 0xFF6B6B), Color(rgb: 0xFF8C42), Color(rgb: 0xFFE066), Color(rgb: 0x7BED6F),
        Color(rgb: 0x4ECDC4), Color(rgb: 0x5B7FFF), Color(rgb: 0xA78BFA), Color(rgb: 0xF178D8),
    ]

    /// PLAYER_COLORS by colour slot; out of range falls back to slot 0, as on the web.
    static func player(slot: Int) -> Color {
        playerColors.indices.contains(slot) ? playerColors[slot] : playerColors[0]
    }

    /// --action-color: the host's colour, coral while no host is seated.
    static func hostTint(_ slot: Int?) -> Color { slot.map { player(slot: $0) } ?? coral }

    /// TILE_COLORS by piece id (the winner confetti's scraps).
    static let tileColors: [Int: Color] = [
        1: Color(rgb: 0xFF7666), 2: Color(rgb: 0x40DFC7), 3: Color(rgb: 0xFFCF55),
        4: Color(rgb: 0xAC95FF), 5: Color(rgb: 0xA2E66C), 6: Color(rgb: 0xFF91C9),
    ]

    static let bgPrimary = Color(rgb: 0x141C33)
    static let bgCard = Color(rgb: 0x233050)
    static let bgCardSoft = Color(rgb: 0x344667)
    static let textPrimary = Color(rgb: 0xFFF5DF)
    static let textSecondary = Color(rgb: 0xB7C4DF)
    static let textFaint = Color(rgb: 0xF7F1E8).opacity(0.4)
    /// --btn-primary-text: the ink on player colours and filled buttons.
    static let ink = Color(rgb: 0x080E1B)
    static let accentPrimary = Color(rgb: 0xFF6B6B)
    static let accentSecondary = Color(rgb: 0xFF8C42)
    static let coral = Color(rgb: 0xFF7666)
    static let sun = Color(rgb: 0xFFCF55)
    static let border = hairline(0.08)

    /// --overlay-bg: the scrim behind every game overlay.
    static let overlayBg = bgPrimary.opacity(0.88)

    /// Recessed socket fill, rgba(21, 18, 31, a): empty slots and round buttons.
    static func socket(_ a: CGFloat) -> Color { Color(rgb: 0x15121F).opacity(a) }
    /// Warm-paper hairline, rgba(255, 248, 236, a).
    static func hairline(_ a: CGFloat) -> Color { Color(rgb: 0xFFF8EC).opacity(a) }
}

extension Color {
    init(rgb: UInt32) {
        self.init(red: Double(rgb >> 16 & 0xFF) / 255, green: Double(rgb >> 8 & 0xFF) / 255,
                  blue: Double(rgb & 0xFF) / 255)
    }
}

extension Text {
    /// `tracking` is CSS letter-spacing in em.
    func styled(font: String, size: CGFloat, color: Color, tracking: CGFloat = 0) -> Text {
        self.font(.custom(font, size: size))
            .foregroundColor(color)
            .kerning(size * tracking)
    }
}

extension View {
    /// CSS line-height in em: a line of text lays out at Outfit's natural
    /// height (`AppFont.lineHeight`), trimmed or padded evenly to `em`.
    func lineHeight(_ em: CGFloat, size: CGFloat) -> some View {
        padding(.vertical, (em - AppFont.lineHeight) * size / 2)
    }
}
