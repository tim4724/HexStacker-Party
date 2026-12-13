import SwiftUI
import UIKit
import HexStackerKit

/// Results screen (web `renderResults` / `#results-screen`, Android
/// `ResultsScreen`). Three bands centred on the falling-piece backdrop (the
/// BoardScene shows it over the frozen boards on results, so this view paints
/// no scrim): the brand lockup, the ranked rows, PLAY AGAIN + NEW GAME. The
/// triad badge sits in the corner like the lobby's, and a soft radial glow in
/// the winner's colour tints the backdrop. The PLAY AGAIN primary CTA is
/// host-tinted (web `applyHostTint`). No anti-misclick gate on the TV (a couch
/// remote, not a phone): the buttons are live and focusable immediately.
///
/// With highscores (web `#results-screen.has-global`) the lockup gives way to two
/// equal columns under headings, the round's standings centred against the
/// display's top 10, and the buttons slim down to one row beneath both.
///
/// The whole-screen fade is the parent's job: DisplayChromeView presents this via
/// `.transition(.opacity)`, so this view only stages its own row + button entrance.
struct ResultsView: View {
    let results: [MatchResult]
    /// This display's board after the round; empty = the plain screen.
    let highscores: [HighscoreEntry]
    let hostColorSlot: Int?
    let vp: Vp
    /// Frozen capture: no new-best glow (it starts after the gallery's capture).
    var shotMode = false
    let onPlayAgain: () -> Void
    let onNewGame: () -> Void

    private enum Field { case playAgain, newGame }
    @FocusState private var focus: Field?

    /// Buttons fade in with the list (web .result-actions), matching the 0.4s row
    /// stagger duration with no per-row delay. Reduce Motion shows them settled
    /// (web results.css forces this gate open under prefers-reduced-motion).
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var buttonsShown = false

    /// Winner glow color: the lowest-rank player's identity color at 0.08 (web
    /// --winner-glow), gold #FFD700 at 0.06 as the no-winner fallback (Android
    /// parity for the no-winner-color case).
    private static func glow(for sorted: [MatchResult]) -> Color {
        if let slot = sorted.first?.colorIndex {
            return UITheme.player(slot: slot).opacity(0.08)
        }
        return Color(red: 1, green: 0.843, blue: 0).opacity(0.06)
    }

    /// 180px tile of grayscale noise (the web bakes the equivalent from an SVG
    /// feTurbulence data URI). Seeded xorshift so gallery captures stay
    /// byte-stable across launches.
    private static let noiseTile: UIImage = {
        let side = 180
        var state: UInt64 = 0x9E3779B97F4A7C15
        var pixels = [UInt8](repeating: 0, count: side * side)
        for i in pixels.indices {
            state ^= state << 13
            state ^= state >> 7
            state ^= state << 17
            pixels[i] = UInt8(truncatingIfNeeded: state)
        }
        let provider = CGDataProvider(data: Data(pixels) as CFData)!
        let image = CGImage(width: side, height: side,
                            bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: side,
                            space: CGColorSpaceCreateDeviceGray(),
                            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
                            provider: provider, decode: nil,
                            shouldInterpolate: false, intent: .defaultIntent)!
        return UIImage(cgImage: image)
    }()

    var body: some View {
        // Sort once per render (nil rank = late joiners, sorted last), then derive
        // the glow, solo flag and rows from it rather than re-sorting per access.
        let sorted = results.sorted { ($0.rank ?? 999) < ($1.rank ?? 999) }
        let glowColor = Self.glow(for: sorted)
        let solo = sorted.count == 1
        let W = vp.w, H = vp.h
        let margin = H * 0.05   // the lobby's edge margin, for the corner badge

        // #results-list: rows share the height the title and buttons leave
        // (~57vh), capped at 13.3vh (and 11.3vw) so 1-4 players don't balloon.
        // 5+ rows (web #results-screen.dense) drop the title for a ~72vh list
        // with a tighter gap; the corner badge still brands the screen.
        let dense = sorted.count > 4
        let n = CGFloat(max(sorted.count, 1))
        let rowGap = H * (dense ? 0.011 : 0.019)
        let listH = H * (dense ? 0.72 : 0.57)
        let rowH = min(H * 0.133, W * 0.113, (listH - (n - 1) * rowGap) / n)
        let rowW = min(W * 0.9, H * 1.05)
        // #results-screen gap clamp(1.5rem, 7.8vh, 5.5rem) between the bands.
        let bandGap = vp.vh(24, 7.8, 88)
        // The lobby's wordmark, at the web h1 clamp(1.6rem, 6vmin, 4.4rem).
        let titleSize = max(25.6, min(vp.vmin * 0.06, 70.4))

        // Action-button metrics.
        let btnH = vp.actionButtonH
        let btnW = max(W * 0.20, btnH * 4.5)
        let btnGap = W * 0.03

        ZStack(alignment: .top) {
            // Rasterize the two static gradients together once during the
            // entrance. Keep overlay blending against the moving scene outside.
            ZStack {
                AmbientVignette(vp: vp)
                // The single soft winner radial (web --winner-glow at 50% 30%,
                // radius 0.6x the farthest-corner distance).
                Rectangle()
                    .fill(RadialGradient(
                        colors: [glowColor, .clear],
                        center: UnitPoint(x: 0.5, y: 0.3),
                        startRadius: 0,
                        endRadius: 0.6 * hypot(W * 0.5, H * 0.7)))
                    .ignoresSafeArea()
            }
            .drawingGroup()
            // Anti-banding dither (web #results-screen::before): the low-alpha
            // radial above bands visibly on 8-bit panels; tiled grayscale noise
            // at 0.05 with overlay blending breaks the bands perceptually.
            Image(uiImage: Self.noiseTile)
                .resizable(resizingMode: .tile)
                .opacity(0.05)
                .blendMode(.overlay)
                .allowsHitTesting(false)
                .ignoresSafeArea()

            if !highscores.isEmpty {
                boardBands(sorted: sorted, solo: solo)
            } else {
                VStack(spacing: bandGap) {
                    if !dense {
                        Image(uiImage: TitleImageCache.image(mainSize: titleSize))
                            // Cancel TitleTexture's baked glyph headroom (0.3em a
                            // side) so the band gap measures from the lockup's line
                            // boxes, like the web h1.
                            .padding(.vertical, -titleSize * 0.3)
                    }

                    VStack(spacing: rowGap) {
                        ForEach(Array(sorted.enumerated()), id: \.element.playerId) { i, res in
                            // Keyed by playerId like the lobby grid: late joiners append
                            // at runtime, and the id keeps each row's entrance with its
                            // player rather than restaging the whole list.
                            ResultRow(res: res, index: i, solo: solo, rowW: rowW, rowH: rowH, vp: vp)
                        }
                    }

                    buttons(width: btnW, minWidth: nil, height: btnH, hPad: nil, gap: btnGap)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            // Triad corner badge, placed and faded in exactly as the lobby's.
            let badge = TitleImageCache.mark(width: max(40, min(vp.vmin * 0.064, 80)))
            Image(uiImage: badge)
                .position(x: margin * 0.4 + badge.size.width / 2,
                          y: margin * 0.4 + badge.size.height / 2)
                .modifier(Entrance(dy: 0, delay: 0.3, duration: 0.6))
        }
        .defaultFocus($focus, .playAgain)
        .onAppear {
            withAnimation(.easeOut(duration: 0.4)) { buttonsShown = true }
            // Imperative seed alongside .defaultFocus: the buttons insert at
            // opacity 0 (the entrance fade), and the focus engine skips
            // entrance-transparent views. Assigning FocusState directly works
            // even while transparent (LobbyView and ConnectionOverlayView do
            // the same).
            focus = .playAgain
        }
    }
}

extension ResultsView {
    /// PLAY AGAIN + NEW GAME. The primary CTA reads the host color (web
    /// applyHostTint); the winner only tints the background glow, not the button.
    private func buttons(width: CGFloat?, minWidth: CGFloat?, height: CGFloat,
                         hPad: CGFloat?, gap: CGFloat) -> some View {
        HStack(spacing: gap) {
            ChromeButton(text: trUpper("play_again"), primary: true,
                         tint: UITheme.hostTint(hostColorSlot),
                         width: width, minWidth: minWidth, height: height, hPad: hPad,
                         action: onPlayAgain)
                .focused($focus, equals: .playAgain)
            ChromeButton(text: trUpper("new_game"), primary: false,
                         tint: UITheme.hostTint(hostColorSlot),
                         width: width, minWidth: minWidth, height: height, hPad: hPad,
                         action: onNewGame)
                .focused($focus, equals: .newGame)
        }
        .opacity(reduceMotion || buttonsShown ? 1 : 0)
    }

    /// web `#results-screen.has-global`: "This match" and "Highscores" as two
    /// equal columns (--col-w min(42vw, 75vh)) 3vw apart, the board's rows at a
    /// tenth of --board-h 72vh, the round's list capped at that height at the
    /// regular card proportion (--row-cap col/7.9), both centred, then the slim
    /// button row 4vh below. Only the names the board holds show: no empty
    /// slots (those are AirConsole's).
    ///
    /// Divergence: the corner badge sits inside the TV safe area here (on the
    /// web it is in the page margin, beside the columns), so the columns narrow
    /// to keep clear of it, or a full round's heading would run under it.
    private func boardBands(sorted: [MatchResult], solo: Bool) -> some View {
        GeometryReader { g in
            boardBands(sorted: sorted, solo: solo, safeW: g.size.width)
                .frame(width: g.size.width, height: g.size.height)
        }
    }

    private func boardBands(sorted: [MatchResult], solo: Bool, safeW: CGFloat) -> some View {
        let W = vp.w, H = vp.h
        let colGap = W * 0.03
        // The badge's right edge in the safe area (placed as in body), plus its
        // own corner inset as clearance.
        let inset = H * 0.05 * 0.4
        let badgeRight = inset + max(40, min(vp.vmin * 0.064, 80))
        let colW = min(W * 0.42, H * 0.75, (safeW - colGap) / 2 - badgeRight - inset)
        let boardH = H * 0.72
        let n = CGFloat(max(sorted.count, 1))
        let rowGap = H * (sorted.count > 4 ? 0.011 : 0.019)
        let rowH = min(H * 0.133, colW / 7.9, (boardH - (n - 1) * rowGap) / n)
        let boardGap = H * 0.008
        let boardRowH = (boardH - 9 * boardGap) / 10
        // Slim buttons: font max(0.75rem, 1.6vh) over ChromeButton's 0.32
        // font/height, padding 1.5vw, min-width 13vw.
        let slimH = max(12, H * 0.016) / 0.32
        let colors = Dictionary(sorted.compactMap { r in r.colorIndex.map { (r.playerId, $0) } },
                                uniquingKeysWith: { a, _ in a })

        return VStack(spacing: H * 0.04) {
            HStack(alignment: .center, spacing: colGap) {
                VStack(spacing: H * 0.016) {
                    BoardHead(text: trUpper("leaderboard_round"), vp: vp)
                    VStack(spacing: rowGap) {
                        ForEach(Array(sorted.enumerated()), id: \.element.playerId) { i, res in
                            ResultRow(res: res, index: i, solo: solo, rowW: colW, rowH: rowH, vp: vp)
                        }
                    }
                }
                .frame(width: colW)
                VStack(spacing: H * 0.016) {
                    BoardHead(text: trUpper("leaderboard_heading"), vp: vp)
                    VStack(spacing: boardGap) {
                        ForEach(Array(highscores.enumerated()), id: \.offset) { i, e in
                            BoardRow(entry: e, colorSlot: e.playerId.flatMap { colors[$0] }, index: i,
                                     rowW: colW, rowH: boardRowH, vp: vp, glows: !shotMode)
                        }
                    }
                }
                .frame(width: colW)
            }
            buttons(width: nil, minWidth: W * 0.13, height: slimH, hPad: W * 0.015, gap: vp.vw(12.8, 1.5, 24))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// A column heading (web `.board-head h2`): HUD 700, max(0.8rem, 2vh), 0.08em
/// tracking, padded below like the AirConsole board labels' underline.
private struct BoardHead: View {
    let text: String
    let vp: Vp

    var body: some View {
        let size = max(12.8, vp.h * 0.02)
        Text(text)
            .styled(font: AppFont.name, size: size, color: UITheme.textPrimary(), tracking: 0.08)
            .lineLimit(1)
            .padding(.bottom, size * 0.2 + 2)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A board row's metrics (web `.result-row`
/// inside `#global-board-list`): font max(1rem, 2.5vh, 0.36 row), rank in a
/// 1.5em column so "10" fits and the names line up.
private struct BoardMetrics {
    let font: CGFloat
    let gap: CGFloat
    let pad: CGFloat
    init(rowH: CGFloat, vp: Vp) {
        font = max(16, vp.h * 0.025, rowH * 0.36)
        gap = rowH * 0.22
        pad = rowH * 0.25
    }
}

/// One board entry: rank | name [NEW BEST] | n lines. This round's rows take
/// the player's colour (web: only they set --player-color); a new #1 carries
/// the pill and glows twice as it lands (web newBestGlow, 1.3s x2 from
/// delay + 0.6s; skipped under Reduce Motion and in frozen captures).
private struct BoardRow: View {
    let entry: HighscoreEntry
    let colorSlot: Int?
    let index: Int
    let rowW: CGFloat
    let rowH: CGFloat
    let vp: Vp
    let glows: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var glow = false

    var body: some View {
        let m = BoardMetrics(rowH: rowH, vp: vp)
        let color = colorSlot.map { UITheme.player(slot: $0) }
        let ring = vp.h * 0.0035
        HStack(spacing: m.gap) {
            Text("\(entry.rank)")
                .styled(font: AppFont.black, size: m.font, color: color ?? UITheme.textSecondary, tracking: -0.02)
                .monospacedDigit()
                .frame(minWidth: m.font * 1.5)
            HStack(alignment: .firstTextBaseline, spacing: m.font * 1.2) {
                Text(entry.name ?? tr("player"))
                    .styled(font: AppFont.brandExtraBold, size: m.font,
                            color: color ?? UITheme.textPrimary(), tracking: 0.04)
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if entry.best, let color {
                    // web .global-board-best: 0.6em HUD pill in the player's colour.
                    let pill = m.font * 0.6
                    Text(trUpper("leaderboard_new_best"))
                        .styled(font: AppFont.name, size: pill, color: UITheme.btnPrimaryText, tracking: 0.06)
                        .lineLimit(1)
                        .fixedSize()
                        .padding(.horizontal, pill * 0.6)
                        .padding(.top, pill * 0.35)
                        .padding(.bottom, pill * 0.3)
                        .background(Capsule().fill(color))
                        .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + m.font * 0.3 }
                }
                Text(tr("n_lines", entry.lines))
                    .styled(font: AppFont.name, size: m.font * 0.72, color: UITheme.textSecondary)
                    .monospacedDigit()
                    .lineLimit(1)
                    .fixedSize()
            }
        }
        .padding(.horizontal, m.pad)
        .frame(width: rowW, height: rowH)
        .background(RoundedRectangle(cornerRadius: 20).fill(UITheme.tonalCard(color ?? UITheme.bgCardSoft)))
        .overlay(
            RoundedRectangle(cornerRadius: 20 + ring)
                .inset(by: -ring / 2)
                .stroke(color ?? .clear, lineWidth: ring)
                .shadow(color: (color ?? .clear).opacity(0.55), radius: vp.h * 0.013)
                .opacity(glow ? 1 : 0)
        )
        // web resultRowIn with --row-delay i*0.04s: fade + 10pt rise.
        .modifier(Entrance(dy: 10, delay: 0.04 * Double(index), duration: 0.4))
        .task {
            guard entry.best, color != nil, glows, !reduceMotion else { return }
            try? await Task.sleep(for: .seconds(0.04 * Double(index) + 0.6))
            for _ in 0..<2 {
                withAnimation(.easeInOut(duration: 0.585)) { glow = true }
                try? await Task.sleep(for: .seconds(0.585))
                withAnimation(.easeInOut(duration: 0.715)) { glow = false }
                try? await Task.sleep(for: .seconds(0.715))
            }
        }
    }
}

/// One ranked row (web `.result-row`): rank | name | lines + level at the
/// right end, on the lobby player card's tonal fill, flat (no shadow).
/// Everything scales off the row height. Late joiners get the recessed socket
/// treatment (web `.result-row--joining`: socket fill, faint hairline, dimmed)
/// and "New player" in place of the stats.
private struct ResultRow: View {
    let res: MatchResult
    let index: Int
    let solo: Bool
    let rowW: CGFloat
    let rowH: CGFloat
    let vp: Vp

    /// Stagger entrance: fade + 10pt upward drift, delay 0.2 + 0.08*index s.
    /// Reduce Motion renders the row settled (decorative entrance).
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    private var playerColor: Color? { res.colorIndex.map { UITheme.player(slot: $0) } }
    private var baseOpacity: CGFloat { res.newPlayer ? 0.75 : 1 }   // .result-row--joining dim

    var body: some View {
        // web .result-row font-size max(1rem, 2.5vh, 0.36 row), .result-stats 0.72em.
        let fontSize = max(16, vp.h * 0.025, rowH * 0.36)
        let statsSize = fontSize * 0.72
        // .result-name line-height 1.1: trim Baloo's taller natural line box
        // (glyphs stay centred, like CSS half-leading).
        let nameFont = UIFont(name: AppFont.brandExtraBold, size: fontSize)
        let nameTrim = nameFont.map { ($0.ascender - $0.descender - fontSize * 1.1) / 2 } ?? 0

        HStack(spacing: rowH * 0.22) {
            if !solo {
                // Heavy Orbitron in a min 1.1em centred column, player-colored.
                Text(res.newPlayer ? "–" : "\(res.rank ?? 0)")
                    .styled(font: AppFont.black, size: fontSize,
                            color: playerColor ?? UITheme.textSecondary, tracking: -0.02)
                    .frame(minWidth: fontSize * 1.1)
            }
            // .result-info: the name takes the room, the fixed-size stats sit
            // at the right end on its baseline.
            HStack(alignment: .firstTextBaseline, spacing: fontSize * 1.2) {
                Text(res.playerName ?? tr("player"))   // web fallback for unnamed players
                    .styled(font: AppFont.brandExtraBold, size: fontSize,
                            color: playerColor ?? UITheme.textPrimary(), tracking: 0.04)
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .padding(.vertical, -nameTrim)
                    .frame(maxWidth: .infinity, alignment: .leading)
                stats(size: statsSize)
            }
        }
        .padding(.horizontal, rowH * 0.25)
        .frame(width: rowW, height: rowH)
        .background(card)
        .opacity(reduceMotion || shown ? baseOpacity : 0)
        .offset(y: reduceMotion || shown ? 0 : 10)
        .onAppear {
            withAnimation(.easeOut(duration: 0.4).delay(0.2 + 0.08 * Double(index))) { shown = true }
        }
    }

    // web .result-stats: "30 lines" and "Level 4" 1.5em apart; a late joiner's
    // "New player" in their place.
    private func stats(size: CGFloat) -> some View {
        HStack(spacing: size * 1.5) {
            if res.newPlayer {
                statText(tr("new_player"), size: size)
            } else {
                statText(tr("n_lines", res.lines ?? 0), size: size)
                statText(tr("level_n", res.level ?? 1), size: size)
            }
        }
    }

    private func statText(_ text: String, size: CGFloat) -> some View {
        Text(text)
            .styled(font: AppFont.name, size: size, color: UITheme.textSecondary)
            .monospacedDigit()
            .lineLimit(1)
            .fixedSize()
    }

    @ViewBuilder private var card: some View {
        if res.newPlayer {
            RoundedRectangle(cornerRadius: 20)
                .fill(UITheme.socket(0.55))
                .overlay(RoundedRectangle(cornerRadius: 20)
                    .strokeBorder(UITheme.hairline(0.05), lineWidth: 1))
        } else {
            RoundedRectangle(cornerRadius: 20)
                .fill(UITheme.tonalCard(playerColor ?? UITheme.bgCardSoft))
        }
    }
}
