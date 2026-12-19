import SwiftUI

/// Results screen (web `renderResults` / `#results-screen`). Three bands,
/// centred: "{name} wins!" in the winner's colour, the ranked rows, Play
/// again + New game, with the winner's piece and confetti behind them. The view paints no background. The Play again primary CTA is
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
    /// Its highscores are this display's board after the round; empty = the plain screen.
    let results: ChromeDocument.Results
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
        let rows = results.rows, winner = results.winner
        let board = !results.highscores.isEmpty
        let dense = rows.count > 4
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
        let winnerName = nameOrPlayer(winner?.name ?? "")
        let title = results.solo ? winnerName : tr("round_winner", winnerName)
        // With the board the bands spread evenly over the height left (web
        // space-evenly); without it these collapse and the bands sit centred.
        let spread = Spacer(minLength: 0).frame(maxHeight: board ? .infinity : 0)

        VStack(spacing: 0) {
            spread
            Text(title)
                .styled(font: AppFont.extraBold, size: titleSize,
                        color: winner?.color.map { UITheme.player(slot: $0) } ?? Color(rgb: 0xFFD700))
                .lineLimit(1)
                .truncationMode(.tail)
                .lineHeight(1.12, size: titleSize)
                .background {
                    if board {
                        // Keeps the confetti off the name: web #round-winner's box, with
                        // its padding, and box-shadow 0 0 1.5vw 1vw.
                        Rectangle().fill(UITheme.bgPrimary)
                            .background(Rectangle().fill(UITheme.bgPrimary).padding(-W * 0.01).blur(radius: W * 0.0075))
                            .padding(.vertical, -titleSize * 0.12)
                    }
                }
                .frame(maxWidth: W * 0.89)
            spread
            Group {
                if board {
                    boards(colW: colW, colGap: colGap)
                } else {
                    // web #results-list: the rows share 57vh (62vh when dense),
                    // capped at 13.3vh and 11.3vw so 1-4 players don't balloon.
                    let n = CGFloat(max(rows.count, 1))
                    let rowGap = H * (dense ? 0.011 : 0.019)
                    let rowH = min(H * 0.133, W * 0.113, (H * (dense ? 0.62 : 0.57) - (n - 1) * rowGap) / n)
                    standings(rowW: standingsW, rowH: rowH, gap: rowGap)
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
            if !results.solo, rows.first?.rank == 1, let slot = winner?.color, PlayerPieces.cells.indices.contains(slot) {
                // web fitResultNames: a long title needs the room of the upper pieces.
                let wide = AppFont.width(of: title, font: AppFont.extraBold, size: titleSize, tracking: 0) > W * 0.55
                WinnerConfetti(slot: slot, sideW: board ? nil : (W - standingsW) / 2, wideWinner: wide, vp: vp)
                    .ignoresSafeArea()
            }
        }
        .defaultFocus($focus, .playAgain)
        .onAppear {
            withAnimation(.easeOut(duration: 0.4)) { buttonsShown = true }
            // Imperative seed alongside .defaultFocus, as PauseOverlayView does.
            focus = .playAgain
        }
    }

    private func standings(rowW: CGFloat, rowH: CGFloat, gap: CGFloat) -> some View {
        VStack(spacing: gap) {
            // Keyed by player like the lobby grid: late joiners append at
            // runtime, and the id keeps each row's entrance with its player
            // rather than restaging the whole list.
            ForEach(Array(results.rows.enumerated()), id: \.element.id) { i, row in
                ResultRow(res: row, index: i, solo: results.solo, soft: !results.highscores.isEmpty,
                          rowW: rowW, rowH: rowH, vp: vp)
            }
        }
    }

    /// web `#results-screen.has-global`: "This match" and "Local highscores"
    /// as two equal columns hung from the top, each sizing its rows from its
    /// own count. Only the names the board holds show: no empty slots (those
    /// are AirConsole's). The confetti behind both lists shows through, softened.
    private func boards(colW: CGFloat, colGap: CGFloat) -> some View {
        let H = vp.h
        // web --row-h beside the board: n rows and n-1 gaps of 0.14 rows in
        // --board-h 54vh, capped at 13.3vh and the regular card's proportion
        // (col/7.9) so long names fit as they do there.
        func rowH(_ count: Int) -> CGFloat {
            min(H * 0.133, colW / 7.9, H * 0.54 / (CGFloat(max(count, 1)) * 1.14 - 0.14))
        }
        let roundH = rowH(results.rows.count)
        let boardH = rowH(results.highscores.count)
        // The board enters after the standings (web globalBoardLead): heading
        // and first row a beat after the last standing, then its rows 0.06s
        // apart.
        let lead = 0.2 + 0.08 * Double(results.rows.count) + 0.12

        return HStack(alignment: .top, spacing: colGap) {
            VStack(spacing: H * 0.016) {
                BoardHead(text: tr("leaderboard_round"), vp: vp)
                standings(rowW: colW, rowH: roundH, gap: roundH * 0.14)
                    .background(UITheme.bgPrimary.opacity(0.5))
            }
            .frame(width: colW)
            VStack(spacing: H * 0.016) {
                BoardHead(text: tr("local_scores"), vp: vp)
                    .modifier(Entrance(dy: 10, delay: lead, duration: 0.4))
                VStack(spacing: boardH * 0.14) {
                    ForEach(Array(results.highscores.enumerated()), id: \.offset) { i, entry in
                        BoardRow(entry: entry, rowW: colW, rowH: boardH, vp: vp)
                            .modifier(Entrance(dy: 10, delay: lead + 0.06 * Double(i), duration: 0.4))
                    }
                }
                .background(UITheme.bgPrimary.opacity(0.72))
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
        // Not 0: the focus engine passes over what it takes for hidden, and after a round,
        // where nothing had the focus, it never came back for the button.
        .opacity(reduceMotion || buttonsShown ? 1 : 0.02)
    }
}

/// web fallback for unnamed players.
private func nameOrPlayer(_ name: String) -> String { name.isEmpty ? tr("player") : name }

/// The winner's lobby piece, large and small, among scraps (web
/// `.winner-confetti`, `renderWinnerConfetti`). Beside one list they fill the two
/// margins; with two lists the pieces frame the title and the buttons and the
/// scraps spread over the whole screen.
private struct WinnerConfetti: View {
    let slot: Int
    /// The width of a margin beside the standings; nil with two lists.
    let sideW: CGFloat?
    let wideWinner: Bool
    let vp: Vp

    private typealias Piece = (w: CGFloat, cap: CGFloat, x: CGFloat, y: CGFloat, angle: Double)
    private typealias Scrap = (x: CGFloat, y: CGFloat, angle: Double, tile: Int)

    /// Left and right margin: width as a fraction of the margin and its cap in
    /// screen heights, centre (across, down), rotation in degrees.
    private static let sidePieces: [[Piece]] = [
        [(0.65, 0.24, 0.50, 0.40, -17), (0.30, 0.11, 0.73, 0.87, 43)],
        [(0.65, 0.24, 0.50, 0.37, 107), (0.26, 0.10, 0.21, 0.13, -70)],
    ]

    /// With two lists, as fractions of the screen: the upper two first, which make
    /// way for a wide title.
    private static let framePieces: [Piece] = [
        (0.12, 0.16, 0.17, 0.10, -17), (0.09, 0.12, 0.82, 0.10, -70),
        (0.11, 0.11, 0.80, 0.93, 107), (0.09, 0.12, 0.22, 0.91, 43),
    ]

    /// web WINNER_CONFETTI: top-left corner (% across, % down), rotation, tile
    /// colour. No rotation marks a small hexagon among the tilted strips.
    private static let sideScraps: [[Scrap]] = [
        [(32, 27, 0, 3), (71, 13, 10, 4), (66, 65, -35, 2), (86, 77, 0, 3),
         (33, 78, 9, 6), (81, 21, -18, 6), (37, 56, -24, 4), (79, 31, 0, 4)],
        [(16, 23, 30, 3), (63, 61, -9, 4), (44, 19, 7, 2), (14, 75, -10, 2),
         (37, 69, 0, 6), (67, 81, -18, 3), (30, 51, 20, 6), (79, 54, 0, 4)],
    ]

    /// web HIGHSCORE_CONFETTI: the same of the whole screen, by their centres.
    private static let scatter: [Scrap] = [
        (6, 9, 21, 2), (12, 16, 0, 6), (24, 5, -27, 4), (31, 13, 16, 3),
        (69, 14, -27, 4), (75, 6, 0, 6), (89, 15, 19, 2),
        (3, 26, 0, 4), (4, 43, -17, 6), (2, 60, 21, 2), (5, 74, 0, 3),
        (49.5, 23, -19, 6), (50.3, 36, 0, 2), (49.6, 61, 27, 4), (50.5, 78, -14, 3),
        (97, 31, -16, 3), (96, 47, 0, 6), (98, 63, 17, 4), (95, 76, -21, 2),
        (24, 31, -25, 2), (33, 37, 0, 6), (19, 44, 13, 4), (28, 51, 32, 3),
        (21, 57, -27, 4), (34, 64, 16, 2), (16, 77, 17, 6), (29, 79, 0, 4),
        (72, 33, 23, 4), (84, 41, -19, 3), (65, 46, 0, 2), (77, 51, 31, 6),
        (69, 59, -14, 3), (83, 65, 0, 4), (64, 71, 22, 6), (75, 76, -27, 2),
        (6, 87, -23, 4), (14, 94, 0, 2), (27, 92, 23, 3), (73, 88, 0, 6),
        (75, 95, -18, 2), (86, 86, 24, 4), (92, 91, 0, 3),
    ]

    var body: some View {
        let H = vp.h
        if let sideW {
            let hexW = min(sideW * 0.08, H * 0.026), stripW = min(sideW * 0.05, H * 0.01)
            HStack(spacing: 0) {
                ForEach(0..<2, id: \.self) { i in
                    if i == 1 { Spacer(minLength: 0) }
                    layer(Self.sidePieces[i], Self.sideScraps[i], width: sideW, hexW: hexW, stripW: stripW, corner: true)
                }
            }
        } else {
            layer(wideWinner ? Array(Self.framePieces.dropFirst(2)) : Self.framePieces, Self.scatter, width: vp.w,
                  hexW: min(vp.w * 0.014, H * 0.024), stripW: min(vp.w * 0.006, H * 0.01), corner: false)
        }
    }

    /// `corner`: the scraps are placed by their top-left corner.
    private func layer(_ pieces: [Piece], _ scraps: [Scrap], width: CGFloat, hexW: CGFloat, stripW: CGFloat,
                       corner: Bool) -> some View {
        let H = vp.h
        return ZStack {
            ForEach(Array(pieces.enumerated()), id: \.offset) { _, p in
                let w = min(width * p.w, H * p.cap)
                PieceShape(slot: slot, viewBox: CGSize(width: 260, height: 260))
                    .fill(UITheme.player(slot: slot))
                    .frame(width: w, height: w)
                    .rotationEffect(.degrees(p.angle))
                    .position(x: width * p.x, y: H * p.y)
            }
            ForEach(Array(scraps.enumerated()), id: \.offset) { _, s in
                let hex = s.angle == 0
                let size = hex ? CGSize(width: hexW, height: hexW / 1.15) : CGSize(width: stripW, height: stripW * 2.4)
                Group {
                    if hex {
                        RoundedHex(cornerR: 0)
                    } else {
                        RoundedRectangle(cornerRadius: H * 0.0035, style: .circular)
                    }
                }
                .foregroundColor(UITheme.tileColors[s.tile] ?? .clear)
                .frame(width: size.width, height: hex ? size.width : size.height)
                .rotationEffect(.degrees(s.angle))
                .position(x: width * s.x / 100 + (corner ? size.width / 2 : 0),
                          y: H * s.y / 100 + (corner ? size.height / 2 : 0))
            }
        }
        .frame(width: width, height: H)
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
            .background(UITheme.bgPrimary)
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

private func nameText(_ name: String, size: CGFloat, color: Int?) -> some View {
    Text(nameOrPlayer(name))
        .styled(font: AppFont.extraBold, size: size,
                color: color.map { UITheme.player(slot: $0) } ?? UITheme.textPrimary, tracking: -0.01)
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
    let entry: ChromeDocument.Results.Highscore
    let rowW: CGFloat
    let rowH: CGFloat
    let vp: Vp

    var body: some View {
        let m = RowMetrics(rowH: rowH, vp: vp)
        HStack(spacing: m.gap) {
            rankText("\(entry.rank)", size: m.font, minWidth: 1.5)   // room for "10"
            HStack(alignment: .firstTextBaseline, spacing: m.font * 0.5) {
                nameText(entry.name, size: m.font, color: entry.color)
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
                        .background(Capsule(style: .circular).fill(UITheme.sun))
                        .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + m.font * 0.28 }
                }
                statText(tr("n_lines", entry.lines), rowFont: m.font)
            }
        }
        .padding(.horizontal, m.pad)
        .frame(width: rowW, height: rowH)
        .background(RoundedRectangle(cornerRadius: 20, style: .circular).fill(entry.best ? UITheme.sun.opacity(0.11) : .clear))
    }
}

/// One ranked row (web `.result-row`): rank | name | lines + level at the
/// right end, on a neutral card with the name in the player's colour.
/// Everything scales off the row height. Late joiners get the recessed socket
/// treatment (web `.result-row--joining`: socket fill, faint hairline, dimmed)
/// and "New player" in place of the stats.
private struct ResultRow: View {
    let res: ChromeDocument.Results.Row
    let index: Int
    let solo: Bool
    /// Lets the confetti behind the list show through the card.
    let soft: Bool
    let rowW: CGFloat
    let rowH: CGFloat
    let vp: Vp

    /// Stagger entrance: fade + 10pt upward drift, delay 0.2 + 0.08*index s.
    /// Reduce Motion renders the row settled (decorative entrance).
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    private var baseOpacity: CGFloat { res.joining ? 0.75 : 1 }   // .result-row--joining dim

    var body: some View {
        let m = RowMetrics(rowH: rowH, vp: vp)
        HStack(spacing: m.gap) {
            if !solo {
                rankText(res.joining ? "–" : "\(res.rank ?? 0)", size: m.font, minWidth: 1.1)
            }
            // .result-info: the name takes the room, the fixed-size stats sit
            // at the right end on its baseline.
            HStack(alignment: .firstTextBaseline, spacing: m.font * 0.5) {
                nameText(res.name, size: m.font, color: res.color)
                // web .result-stats: "30 lines" and "Level 4" 1em apart; a late
                // joiner's "New player" in their place.
                HStack(spacing: m.font * 0.72) {
                    if res.joining {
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
        if res.joining {
            RoundedRectangle(cornerRadius: 20, style: .circular)
                .fill(UITheme.socket(0.55))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .circular)
                    .strokeBorder(UITheme.hairline(0.05), lineWidth: 1))
        } else {
            RoundedRectangle(cornerRadius: 20, style: .circular).fill(UITheme.bgCard.opacity(soft ? 0.6 : 1))
        }
    }
}
