import SwiftUI
import HexStackerKit

/// Results screen (web `renderResults` / `#results-screen`). Three bands,
/// centred: "{name} wins!" in the winner's colour, the ranked rows, Play
/// again + New game. The winner's piece and confetti fill the margins beside
/// the rows. The view paints no background. The Play again primary CTA is
/// host-tinted (web `applyHostTint`). No anti-misclick gate on the TV (a couch
/// remote, not a phone): the buttons are live and focusable immediately.
///
/// With highscores (web `#results-screen.has-global`) the standings and the
/// display's top 10 sit in two equal top-aligned columns under headings, the
/// buttons slim down, and the bands spread over the height. There and with 5+
/// rows (web `.dense`) the title grows and the bands close up.
///
/// The whole-screen fade is the parent's job: DisplayChromeView presents this via
/// `.transition(.opacity)`, so this view only stages its own row + button entrance.
struct ResultsView: View {
    let results: [MatchResult]
    /// This display's board after the round; empty = the plain screen.
    let highscores: [HighscoreEntry]
    let hostColorSlot: Int?
    let vp: Vp
    let onPlayAgain: () -> Void
    let onNewGame: () -> Void

    private enum Field { case playAgain, newGame }
    @FocusState private var focus: Field?

    /// Buttons fade in with the list (web #results-buttons fadeIn 0.4s). Reduce
    /// Motion shows them settled.
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var buttonsShown = false

    var body: some View {
        // nil rank = late joiners, sorted last.
        let sorted = results.sorted { ($0.rank ?? 999) < ($1.rank ?? 999) }
        let winner = sorted.first
        let solo = sorted.count == 1
        let board = !highscores.isEmpty
        let dense = sorted.count > 4
        let compact = dense || board
        let W = vp.w, H = vp.h

        // web --col-w and --standings-width.
        let colW = min(W * 0.42, H * 0.75)
        let colGap = W * 0.03
        let standingsW = board ? colW * 2 + colGap : min(W * 0.9, H * 1.05)
        // web #results-screen gap clamp(1.5rem, 7.8vh, 5.5rem), 4vh when compact.
        let bandGap = compact ? H * 0.04 : vp.vh(24, 7.8, 88)
        // web h1 clamp(1.6rem, 6vmin, 4.4rem), min(7vw, 7.8vh) when compact.
        let titleSize = compact ? min(W * 0.07, H * 0.078) : min(max(25.6, vp.vmin * 0.06), 70.4)
        let winnerName = winner?.playerName ?? tr("player")
        // With the board the bands spread evenly over the height left (web
        // space-evenly); without it these collapse and the bands sit centred.
        let spread = Spacer(minLength: 0).frame(maxHeight: board ? .infinity : 0)

        VStack(spacing: 0) {
            spread
            Text(solo ? winnerName : tr("round_winner", winnerName))
                .styled(font: AppFont.extraBold, size: titleSize,
                        color: winner?.colorIndex.map { UITheme.player(slot: $0) } ?? Color(rgb: 0xFFD700))
                .lineLimit(1)
                .truncationMode(.tail)
                .lineHeight(1.12, size: titleSize)
                .frame(maxWidth: W * 0.89)
            spread
            Group {
                if board {
                    boards(sorted: sorted, solo: solo, colW: colW, colGap: colGap)
                } else {
                    // web #results-list: the rows share 57vh (62vh when dense),
                    // capped at 13.3vh and 11.3vw so 1-4 players don't balloon.
                    let n = CGFloat(max(sorted.count, 1))
                    let rowGap = H * (dense ? 0.011 : 0.019)
                    let rowH = min(H * 0.133, W * 0.113, (H * (dense ? 0.62 : 0.57) - (n - 1) * rowGap) / n)
                    standings(sorted, solo: solo, rowW: standingsW, rowH: rowH, gap: rowGap)
                }
            }
            .padding(.top, bandGap)
            spread
            buttons(board ? vp.slimButton : vp.overlayButton)
                .padding(.top, bandGap)
            spread
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // web #results-screen padding 4.4vh.
        .padding(.top, H * 0.044 - vp.safe.top)
        .padding(.bottom, H * 0.044 - vp.safe.bottom)
        .background {
            // web renderResults: only a ranked winner of more than one row.
            if !solo, winner?.rank == 1, let slot = winner?.colorIndex, PlayerPieces.cells.indices.contains(slot) {
                WinnerConfetti(slot: slot, sideW: (W - standingsW) / 2, vp: vp)
                    .ignoresSafeArea()
            }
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

    private func standings(_ sorted: [MatchResult], solo: Bool, rowW: CGFloat, rowH: CGFloat,
                           gap: CGFloat) -> some View {
        VStack(spacing: gap) {
            // Keyed by playerId like the lobby grid: late joiners append at
            // runtime, and the id keeps each row's entrance with its player
            // rather than restaging the whole list.
            ForEach(Array(sorted.enumerated()), id: \.element.playerId) { i, res in
                ResultRow(res: res, index: i, solo: solo, rowW: rowW, rowH: rowH, vp: vp)
            }
        }
    }

    /// web `#results-screen.has-global`: "This match" and "Local highscores"
    /// as two equal columns hung from the top, each sizing its rows from its
    /// own count. Only the names the board holds show: no empty slots (those
    /// are AirConsole's).
    private func boards(sorted: [MatchResult], solo: Bool, colW: CGFloat, colGap: CGFloat) -> some View {
        let H = vp.h
        // web --row-h beside the board: n rows and n-1 gaps of 0.14 rows in
        // --board-h 54vh, capped at 13.3vh and the regular card's proportion
        // (col/7.9) so long names fit as they do there.
        func rowH(_ count: Int) -> CGFloat {
            min(H * 0.133, colW / 7.9, H * 0.54 / (CGFloat(max(count, 1)) * 1.14 - 0.14))
        }
        let roundH = rowH(sorted.count)
        let boardH = rowH(highscores.count)
        let colors = Dictionary(sorted.compactMap { r in r.colorIndex.map { (r.playerId, $0) } },
                                uniquingKeysWith: { a, _ in a })
        // The board enters after the standings (web globalBoardLead): heading
        // and first row a beat after the last standing, then its rows 0.06s
        // apart.
        let lead = 0.2 + 0.08 * Double(sorted.count) + 0.12

        return HStack(alignment: .top, spacing: colGap) {
            VStack(spacing: H * 0.016) {
                BoardHead(text: tr("leaderboard_round"), vp: vp)
                standings(sorted, solo: solo, rowW: colW, rowH: roundH, gap: roundH * 0.14)
            }
            .frame(width: colW)
            VStack(spacing: H * 0.016) {
                BoardHead(text: tr("local_scores"), vp: vp)
                    .modifier(Entrance(dy: 10, delay: lead, duration: 0.4))
                VStack(spacing: boardH * 0.14) {
                    ForEach(Array(highscores.enumerated()), id: \.offset) { i, e in
                        BoardRow(entry: e, color: e.playerId.flatMap { colors[$0] }.map { UITheme.player(slot: $0) },
                                 rowW: colW, rowH: boardH, vp: vp)
                            .modifier(Entrance(dy: 10, delay: lead + 0.06 * Double(i), duration: 0.4))
                    }
                }
            }
            .frame(width: colW)
        }
    }

    private func buttons(_ metrics: ButtonMetrics) -> some View {
        HStack(spacing: vp.vw(12.8, 1.5, 24)) {
            ChromeButton(text: tr("play_again"), tint: UITheme.hostTint(hostColorSlot),
                         metrics: metrics, action: onPlayAgain)
                .focused($focus, equals: .playAgain)
            ChromeButton(text: tr("new_game"), metrics: metrics, action: onNewGame)
                .focused($focus, equals: .newGame)
        }
        .opacity(reduceMotion || buttonsShown ? 1 : 0)
    }
}

/// The winner's lobby piece, large and small, and eight scraps in each margin
/// beside the standings (web `.winner-confetti`, `renderWinnerConfetti`).
/// Positions are fractions of a margin `sideW` wide and the screen high.
private struct WinnerConfetti: View {
    let slot: Int
    let sideW: CGFloat
    let vp: Vp

    /// Left and right margin: width as a fraction of the margin and its cap in
    /// screen heights, centre (across, down), rotation in degrees.
    private static let pieces: [[(w: CGFloat, cap: CGFloat, x: CGFloat, y: CGFloat, angle: Double)]] = [
        [(0.65, 0.24, 0.50, 0.40, -17), (0.30, 0.11, 0.73, 0.87, 43)],
        [(0.65, 0.24, 0.50, 0.37, 107), (0.26, 0.10, 0.21, 0.13, -70)],
    ]

    /// web WINNER_CONFETTI: top-left corner (% across, % down), rotation, tile
    /// colour. No rotation marks a small hexagon among the tilted strips.
    private static let scraps: [[(x: CGFloat, y: CGFloat, angle: Double, tile: Int)]] = [
        [(32, 27, 0, 3), (71, 13, 10, 4), (66, 65, -35, 2), (86, 77, 0, 3),
         (33, 78, 9, 6), (81, 21, -18, 6), (37, 56, -24, 4), (79, 31, 0, 4)],
        [(16, 23, 30, 3), (63, 61, -9, 4), (44, 19, 7, 2), (14, 75, -10, 2),
         (37, 69, 0, 6), (67, 81, -18, 3), (30, 51, 20, 6), (79, 54, 0, 4)],
    ]

    var body: some View {
        HStack(spacing: 0) {
            side(0)
            Spacer(minLength: 0)
            side(1)
        }
    }

    private func side(_ i: Int) -> some View {
        let H = vp.h
        let hexW = min(sideW * 0.08, H * 0.026)
        let stripW = min(sideW * 0.05, H * 0.01)
        return ZStack {
            ForEach(Array(Self.pieces[i].enumerated()), id: \.offset) { _, p in
                let w = min(sideW * p.w, H * p.cap)
                PieceShape(slot: slot, viewBox: CGSize(width: 260, height: 260))
                    .fill(UITheme.player(slot: slot))
                    .frame(width: w, height: w)
                    .rotationEffect(.degrees(p.angle))
                    .position(x: sideW * p.x, y: H * p.y)
            }
            ForEach(Array(Self.scraps[i].enumerated()), id: \.offset) { _, s in
                let color = UITheme.tileColors[s.tile] ?? .clear
                let x = sideW * s.x / 100, y = H * s.y / 100
                if s.angle == 0 {
                    RoundedHex(cornerR: 0)
                        .fill(color)
                        .frame(width: hexW, height: hexW)
                        .position(x: x + hexW / 2, y: y + hexW / 2.3)
                } else {
                    RoundedRectangle(cornerRadius: H * 0.0035)
                        .fill(color)
                        .frame(width: stripW, height: stripW * 2.4)
                        .rotationEffect(.degrees(s.angle))
                        .position(x: x + stripW / 2, y: y + stripW * 1.2)
                }
            }
        }
        .frame(width: sideW, height: H)
    }
}

/// A column heading over its underline (web `.board-head`).
private struct BoardHead: View {
    let text: String
    let vp: Vp

    var body: some View {
        let size = max(13.6, vp.h * 0.0325)
        Text(text)
            .styled(font: AppFont.bold, size: size, color: UITheme.textPrimary)
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            // h2 padding-bottom 0.2em + 2px, .board-head 0.35em, then its 2px border.
            .padding(.bottom, size * 0.55 + 4)
            .overlay(alignment: .bottom) { UITheme.bgCard.frame(height: 2) }
    }
}

/// The metrics a result row scales off its height (web `.result-row`).
private struct RowMetrics {
    let font: CGFloat
    let gap: CGFloat
    let pad: CGFloat
    init(rowH: CGFloat, vp: Vp) {
        font = max(16, vp.h * 0.025, rowH * 0.36)
        gap = rowH * 0.22
        pad = rowH * 0.25
    }
}

private func rankText(_ text: String, size: CGFloat, minWidth: CGFloat) -> some View {
    Text(text)
        .styled(font: AppFont.black, size: size, color: UITheme.textSecondary, tracking: -0.02)
        .monospacedDigit()
        .frame(minWidth: size * minWidth)
}

private func nameText(_ name: String?, size: CGFloat, color: Color?) -> some View {
    Text(name ?? tr("player"))   // web fallback for unnamed players
        .styled(font: AppFont.extraBold, size: size, color: color ?? UITheme.textPrimary, tracking: -0.01)
        .lineLimit(1)
        .truncationMode(.tail)
        .minimumScaleFactor(0.5)   // web NAME_FIT_MIN_SCALE; then the ellipsis
        .frame(maxWidth: .infinity, alignment: .leading)
}

/// web .result-stats: 0.72em of the row font.
private func statText(_ text: String, rowFont: CGFloat) -> some View {
    Text(text)
        .styled(font: AppFont.bold, size: rowFont * 0.72, color: UITheme.textSecondary)
        .monospacedDigit()
        .lineLimit(1)
        .fixedSize()
}

/// One highscore: rank | name [New best] | n lines, with no card behind it
/// (only the round's standings are cards). This round's rows take the
/// player's colour; a new #1 carries the sun wash and pill.
private struct BoardRow: View {
    let entry: HighscoreEntry
    let color: Color?
    let rowW: CGFloat
    let rowH: CGFloat
    let vp: Vp

    var body: some View {
        let m = RowMetrics(rowH: rowH, vp: vp)
        HStack(spacing: m.gap) {
            rankText("\(entry.rank)", size: m.font, minWidth: 1.5)   // room for "10"
            HStack(alignment: .firstTextBaseline, spacing: m.font * 0.5) {
                nameText(entry.name, size: m.font, color: color)
                if entry.best {
                    // web .global-board-best: taller than the name's line, it
                    // sets the row's middle and the name hangs from its top
                    // edge, which puts its centre 0.28em above the baseline.
                    let pill = m.font * 0.69
                    Text(tr("leaderboard_new_best"))
                        .styled(font: AppFont.bold, size: pill, color: UITheme.ink)
                        .lineLimit(1)
                        .fixedSize()
                        .padding(.horizontal, pill * 0.78)
                        .padding(.vertical, pill * 0.3)
                        .background(Capsule().fill(UITheme.sun))
                        .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + m.font * 0.28 }
                }
                statText(tr("n_lines", entry.lines), rowFont: m.font)
            }
        }
        .padding(.horizontal, m.pad)
        .frame(width: rowW, height: rowH)
        .background(RoundedRectangle(cornerRadius: 20).fill(entry.best ? UITheme.sun.opacity(0.11) : .clear))
    }
}

/// One ranked row (web `.result-row`): rank | name | lines + level at the
/// right end, on a neutral card with the name in the player's colour.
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

    private var baseOpacity: CGFloat { res.newPlayer ? 0.75 : 1 }   // .result-row--joining dim

    var body: some View {
        let m = RowMetrics(rowH: rowH, vp: vp)
        HStack(spacing: m.gap) {
            if !solo {
                rankText(res.newPlayer ? "–" : "\(res.rank ?? 0)", size: m.font, minWidth: 1.1)
            }
            // .result-info: the name takes the room, the fixed-size stats sit
            // at the right end on its baseline.
            HStack(alignment: .firstTextBaseline, spacing: m.font * 0.5) {
                nameText(res.playerName, size: m.font, color: res.colorIndex.map { UITheme.player(slot: $0) })
                // web .result-stats: "30 lines" and "Level 4" 1em apart; a late
                // joiner's "New player" in their place.
                HStack(spacing: m.font * 0.72) {
                    if res.newPlayer {
                        statText(tr("new_player"), rowFont: m.font)
                    } else {
                        statText(tr("n_lines", res.lines ?? 0), rowFont: m.font)
                        statText(tr("level_n", res.level ?? 1), rowFont: m.font)
                    }
                }
            }
        }
        .padding(.horizontal, m.pad)
        .frame(width: rowW, height: rowH)
        .background(card)
        .opacity(reduceMotion || shown ? baseOpacity : 0)
        .offset(y: reduceMotion || shown ? 0 : 10)
        .onAppear {
            withAnimation(.easeOut(duration: 0.4).delay(0.2 + 0.08 * Double(index))) { shown = true }
        }
    }

    @ViewBuilder private var card: some View {
        if res.newPlayer {
            RoundedRectangle(cornerRadius: 20)
                .fill(UITheme.socket(0.55))
                .overlay(RoundedRectangle(cornerRadius: 20)
                    .strokeBorder(UITheme.hairline(0.05), lineWidth: 1))
        } else {
            RoundedRectangle(cornerRadius: 20).fill(UITheme.bgCard)
        }
    }
}
