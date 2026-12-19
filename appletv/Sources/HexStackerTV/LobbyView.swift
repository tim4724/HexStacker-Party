import SwiftUI
import HexStackerKit

/// The lobby (web #lobby-screen, display.css): the wordmark, then the QR card
/// beside the player grid with Start under both, and this display's highscore
/// at the bottom. The view paints no background: the falling pieces render
/// beneath it. Entrance stagger replays on every (re-)entry because the view
/// leaves composition when the screen changes (web: display:none restarts the
/// one-shot CSS animations).
struct LobbyView: View {
    let data: LobbyData
    /// This display's highscore #1, the score to beat; nil before any.
    let record: HighscoreEntry?
    let qrPending: Bool
    let vp: Vp
    let onStart: () -> Void

    private enum Field { case start, info }
    @FocusState private var focus: Field?

    // Peers already seen while the lobby is up: the join pop fires only for
    // newly arriving players, not on entry or on unrelated roster churn.
    // Seeded at identity creation so the first body render (before any
    // onAppear) already knows the entry roster.
    @State private var seenPeers: Set<Int>

    init(data: LobbyData, record: HighscoreEntry? = nil, qrPending: Bool, vp: Vp,
         onStart: @escaping () -> Void) {
        self.data = data
        self.record = record
        self.qrPending = qrPending
        self.vp = vp
        self.onStart = onStart
        _seenPeers = State(initialValue: Set(data.players.map { $0.peerIndex }))
    }

    var body: some View {
        let H = vp.h
        let m = LobbyMetrics(vp: vp, playerCount: data.players.count)

        ZStack(alignment: .top) {
            // web #lobby-screen h1: top 6vh.
            Wordmark(size: min(vp.w * 0.09, H * 0.079))
                .padding(.top, H * 0.06 - vp.safe.top)
                .modifier(Entrance(dy: -16, delay: 0, duration: 0.55))

            // web #lobby-main: centred in the screen under its 9vh top padding.
            VStack(spacing: m.rowGap) {
                HStack(spacing: m.colGap) {
                    QrCardView(qrText: data.qrText, joinURL: data.joinURL,
                               width: m.qrW, height: m.rosterH, radius: m.cardW * 0.07, vp: vp)
                        // Stale-room dim, only once a code is showing. No scoped
                        // .animation(value:) here: one firing mid-entrance snapped
                        // the block's in-flight slide (~10px single-frame jump,
                        // measured). The model animates qrPending flips via
                        // withAnimation instead.
                        .opacity(qrPending ? 0.4 : 1)
                    playerGrid(m: m)
                }
                startButton()
                    // Full-width section, mirroring the ⓘ band: Down from the
                    // far top-right corner would otherwise miss the centered
                    // Start (same off-axis beam problem, opposite direction).
                    .frame(maxWidth: .infinity)
                    .focusSection()
            }
            .frame(maxHeight: .infinity)
            .padding(.top, H * 0.09 - vp.safe.top)
            .padding(.bottom, -vp.safe.bottom)
            .modifier(Entrance(dy: 16, delay: 0.12, duration: 0.55))

            // web #lobby-records: bottom max(5.5vh, 36px), left/right 12vw.
            if let record {
                LobbyRecord(top: record, vp: vp)
                    .frame(maxWidth: vp.w * 0.76, maxHeight: .infinity, alignment: .bottom)
                    .padding(.bottom, max(H * 0.055, 36) - vp.safe.bottom)
            }

            // Top-right ⓘ: pushes the About page. Icon-only, so there is no
            // TV-only string. The full-width .focusSection() is what makes the
            // corner reachable: d-pad Up from the bottom-center Start projects
            // a narrow vertical beam that misses a small far-corner target, and
            // a section spanning the top edge catches the move and routes it to
            // its only focusable child (the tvOS API for off-axis targets).
            let margin = H * 0.05
            let infoD = max(40, min(H * 0.07, 64))
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    Spacer()
                    NavigationLink(value: AboutRoute.about) {
                        InfoGlyph(diameter: infoD)
                    }
                    .buttonStyle(InfoCircleStyle(diameter: infoD))
                    .accessibilityIdentifier("info-button")   // icon-only; names it for UI tests
                    .focused($focus, equals: .info)
                    .modifier(Entrance(dy: 0, delay: 0.6, duration: 0.5))
                }
                .padding(.top, margin * 0.2)
                .padding(.trailing, margin * 0.2)
                .focusSection()
                Spacer()
            }
        }
        .defaultFocus($focus, .start)
        .onAppear {
            // Imperative seed alongside .defaultFocus: the buttons insert at
            // opacity 0 (the entrance stagger), and the focus engine skips
            // entrance-transparent views. Assigning FocusState directly works
            // even while transparent (same pattern as ResultsView).
            focus = .start
        }
        .onChange(of: data.players.map { $0.peerIndex }) { _, ids in
            // Track exactly the CURRENT roster (not a grow-only union): a
            // peer who leaves is forgotten, so a disconnect + rejoin pops
            // again (web parity, where a rejoin re-creates the card element
            // and .join-pop replays).
            seenPeers = Set(ids)
        }
    }

    /// web #player-list: two rows, filled in join order.
    private func playerGrid(m: LobbyMetrics) -> some View {
        let sorted = data.players.sorted { $0.joinedAt < $1.joinedAt }
        return VStack(spacing: m.cardGap) {
            ForEach(0..<2, id: \.self) { r in
                HStack(spacing: m.cardGap) {
                    ForEach(0..<m.cols, id: \.self) { c in
                        let slot = r * m.cols + c
                        let seat = slot < sorted.count ? sorted[slot] : nil
                        PlayerCardView(seat: seat, w: m.cardW, h: m.cardH, vp: vp,
                                       pop: seat.map { !seenPeers.contains($0.peerIndex) } ?? false)
                            .id(seat?.peerIndex ?? -(slot + 1))
                    }
                }
            }
        }
    }

    private func startButton() -> some View {
        let hasPlayers = !data.players.isEmpty
        return ChromeButton(text: hasPlayers ? tr("lobby_start") : tr("waiting_for_players"),
                            tint: UITheme.hostTint(data.hostColorSlot),
                            enabled: hasPlayers,
                            metrics: vp.startButton,
                            action: onStart)
            .focused($focus, equals: .start)
    }
}

/// web #lobby-main's custom properties: pure min(vh, vw) math.
private struct LobbyMetrics {
    let cols: Int
    let cardW: CGFloat
    let cardH: CGFloat
    let cardGap: CGFloat
    let rosterH: CGFloat
    let qrW: CGFloat
    let colGap: CGFloat
    let rowGap: CGFloat

    init(vp: Vp, playerCount: Int) {
        let w = vp.w, h = vp.h
        // Four sockets, and all eight once a fifth player joins (web .full-roster).
        let full = playerCount > 4
        cols = full ? 4 : 2
        cardW = full ? min(h * 0.37, w * 0.164) : min(h * 0.43, w * 0.29)
        cardGap = min(h * 0.022, w * 0.014)
        rosterH = full ? min(h * 0.41, w * 0.24) : min(h * 0.44, w * 0.30)
        cardH = (rosterH - cardGap) / 2
        qrW = rosterH / 1.32
        colGap = min(h * 0.036, w * 0.024)
        rowGap = min(h * 0.045, w * 0.03)
    }
}

// MARK: - Entrance

/// Fade + slide a view into place (web fadeDown/fadeUp entrance keyframes).
/// `dy` is the starting offset (negative = starts above and drops).
/// Reduce Motion renders the view settled: the entrance is decorative, and the
/// slide + stagger are exactly the class of motion the setting opts out of.
struct Entrance: ViewModifier {
    let dy: CGFloat
    let delay: Double
    let duration: Double
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    func body(content: Content) -> some View {
        if reduceMotion {
            content
        } else {
            content
                .opacity(shown ? 1 : 0)
                .offset(y: shown ? 0 : dy)
                .onAppear {
                    withAnimation(.easeOut(duration: duration).delay(delay)) { shown = true }
                }
        }
    }
}

// MARK: - Wordmark

/// "HexStacker" with the coral PARTY tab hung under its end (web
/// .brand-lockup): the tab is placed in its own em from the wordmark's top
/// right corner, and the lockup reserves 0.78em below the word for it.
private struct Wordmark: View {
    let size: CGFloat

    var body: some View {
        let tab = size * 0.34
        Text(verbatim: "HexStacker")
            .styled(font: AppFont.extraBold, size: size, color: UITheme.textPrimary, tracking: -0.035)
            .lineHeight(1, size: size)
            .padding(.bottom, size * 0.78)
            .overlay(alignment: .topTrailing) {
                Text(verbatim: "PARTY")
                    .styled(font: AppFont.black, size: tab, color: UITheme.bgPrimary, tracking: 0.02)
                    .lineHeight(1, size: tab)
                    .padding(.vertical, tab * 0.23)
                    .padding(.horizontal, tab * 0.56)
                    .background(RoundedRectangle(cornerRadius: tab * 0.46).fill(UITheme.coral))
                    .fixedSize()
                    .rotationEffect(.degrees(-7))
                    .offset(x: -tab * 0.96, y: tab * 2.98)
            }
    }
}

// MARK: - Highscore #1

/// "Highscore  Name · N lines" on one line (web .lobby-record).
private struct LobbyRecord: View {
    let top: HighscoreEntry
    let vp: Vp

    var body: some View {
        // web #lobby-records font-size clamp(10px, min(1.6vw, 2.2vh), 32px).
        let size = min(max(10, min(vp.w * 0.016, vp.h * 0.022)), 32)
        HStack(alignment: .firstTextBaseline, spacing: size * 0.6) {
            Text(tr("leaderboard_record"))
                .styled(font: AppFont.bold, size: size, color: UITheme.textSecondary)
            Text(top.name ?? tr("player"))
                .styled(font: AppFont.extraBold, size: size * 1.2, color: UITheme.textPrimary, tracking: 0.04)
            Text("· " + tr("n_lines", top.lines))
                .styled(font: AppFont.bold, size: size, color: UITheme.textSecondary)
        }
        .lineLimit(1)
    }
}

// MARK: - Player card

struct PlayerCardView: View {
    let seat: LobbySeat?
    let w: CGFloat
    let h: CGFloat
    let vp: Vp

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var breatheDim = false
    // Latched at identity creation, NOT read live from the parent: the same
    // roster update that seats a new player also records the peer as seen
    // (LobbyView.onChange), which recomposes this card with pop == false
    // before its first frame commits. Visuals keyed on the live flag (the
    // old `pop && !popped`) resolved settled and the join pop never ran.
    // Seeded here, the card's first frame is small + clear regardless of
    // that recompose, and onAppear plays the pop.
    @State private var popped: Bool
    // Join drop (web dropIntoSocket, keep in sync with DisplayUI.js): the
    // card stays an empty socket until the dropped hex lands, then pops.
    // Latched at identity creation like `popped`. Landing fires from the
    // fall's completion, not a timer: the fall can start a few frames late
    // (the join's first render), and a timer then popped the card mid-fall.
    @State private var fallen = false
    @State private var landed: Bool
    @State private var dropping: Bool
    @State private var namePose: NamePose

    init(seat: LobbySeat?, w: CGFloat, h: CGFloat, vp: Vp, pop: Bool) {
        self.seat = seat
        self.w = w
        self.h = h
        self.vp = vp
        // UIAccessibility, not the environment: init runs before environment
        // installation, and the seeded value must already be settled so the
        // card never renders a small/clear first frame under Reduce Motion.
        let animate = pop && !UIAccessibility.isReduceMotionEnabled
        _popped = State(initialValue: !animate)
        _landed = State(initialValue: !animate)
        _dropping = State(initialValue: animate)
        _namePose = State(initialValue: animate ? .lifted : .rest)
    }

    /// Socket opening width: the hex spans 36 of the 40 units of the web's
    /// .player-card__opening svg, itself clamp(28px, 5.5vmin, 56px) wide.
    private var openW: CGFloat { 0.9 * max(28, min(vp.vmin * 0.055, 56)) }
    /// web .player-card border-radius calc(--card-w * .07).
    private var radius: CGFloat { w * 0.07 }

    var body: some View {
        // ZStack, not Group: Group hands its modifiers to each child, so the
        // drop overlay would restart when the socket swaps for the card.
        ZStack {
            if let seat, landed {
                filled(seat)
                    // Join pop (web slotPopIn, keep in sync with display.css):
                    // scale 0.6→1 + fade in one back-out overshoot (peaks ~1.07
                    // just past halfway, long tail as the settle), 0.5s
                    // cubic-bezier(0.34, 1.8, 0.64, 1), only for a player
                    // arriving while the lobby is up.
                    .scaleEffect(popped ? 1.0 : 0.6)
                    .opacity(popped ? 1 : 0)
                    .onAppear {
                        guard !popped else { return }
                        withAnimation(.timingCurve(0.34, 1.8, 0.64, 1, duration: 0.5)) { popped = true }
                        landName()
                    }
            } else {
                empty
            }
        }
        .overlay {
            if dropping, let seat {
                JoinDrop(color: UITheme.player(slot: seat.colorSlot), size: openW,
                         fallen: fallen, landed: landed)
            }
        }
        .frame(width: w, height: h)
        .onAppear {
            guard dropping else { return }
            withAnimation(.timingCurve(0.55, 0, 1, 0.45, duration: JoinDrop.fall)) {
                fallen = true
            } completion: {
                landed = true
                DispatchQueue.main.asyncAfter(deadline: .now() + JoinDrop.ring) { dropping = false }
            }
        }
    }

    /// web nameLand: 0.34s after a 0.12s hold. Chained plain animations, not a
    /// keyframe animator, which runs on even where the frozen capture modes
    /// switch animations off at the root.
    private func landName() {
        withAnimation(.easeInOut(duration: 0.153).delay(0.12)) { namePose = .squash } completion: {
            withAnimation(.easeInOut(duration: 0.095)) { namePose = .rebound } completion: {
                withAnimation(.easeInOut(duration: 0.092)) { namePose = .rest }
            }
        }
    }

    /// The player's exact colour with ink text (web .player-card): name over
    /// "Level n", left aligned, and the player's piece as a faint mark.
    private func filled(_ seat: LobbySeat) -> some View {
        let em = w * 0.067
        let nameSize = em * 2
        // web fitPlayerNames: a short name leaves room for the larger, centred
        // mark; a longer one gets the small mark in the corner below it.
        let roomy = AppFont.width(of: seat.name, font: AppFont.extraBold, size: nameSize,
                                  tracking: -0.025) < w * 0.45
        let pieceW = w * (roomy ? 0.38 : 0.25)
        return VStack(alignment: .leading, spacing: em * 0.48) {
            Text(seat.name)
                .styled(font: AppFont.extraBold, size: nameSize, color: UITheme.ink, tracking: -0.025)
                .lineLimit(1)
                .truncationMode(.tail)
                .minimumScaleFactor(0.5)   // web NAME_FIT_MIN_SCALE; then the ellipsis
                .lineHeight(1.15, size: nameSize)
                .scaleEffect(namePose.scale)
                .offset(y: namePose.dy * nameSize * 1.15)
            HStack(alignment: .firstTextBaseline, spacing: em * 0.3) {
                Text(tr("level_heading"))
                Text(verbatim: "\(seat.level)")
            }
            .font(.custom(AppFont.semibold, size: em))
            .foregroundColor(UITheme.ink)
        }
        .padding(.horizontal, w * 0.08)
        .frame(width: w, height: h, alignment: .leading)
        .background(alignment: roomy ? .trailing : .bottomTrailing) {
            CardPiece(slot: seat.colorSlot)
                .frame(width: pieceW, height: pieceW * CardPiece.viewBox.height / CardPiece.viewBox.width)
                .padding(.trailing, w * 0.05)
                .padding(.bottom, roomy ? 0 : h * 0.05)
        }
        .background(RoundedRectangle(cornerRadius: radius).fill(UITheme.player(slot: seat.colorSlot)))
    }

    /// Empty slot: recessed socket (web .player-card.empty) with a faint hex
    /// opening, breathing slowly (opacity 0.5 → 0.27 → 0.5 over 3.2s). Only
    /// the hex breathes; pulsing the whole card read as background flicker
    /// once the lobby cards grew. Reduce Motion holds the hex at its bright
    /// value (web: the breathe keyframes are the one animation theme.css
    /// gates behind prefers-reduced-motion).
    private var empty: some View {
        RoundedRectangle(cornerRadius: radius)
            .fill(UITheme.socket(0.55))
            .overlay(RoundedRectangle(cornerRadius: radius).stroke(UITheme.hairline(0.05), lineWidth: 1))
            .overlay(
                RoundedHex(cornerR: openW * 0.06)
                    .fill(UITheme.hairline(0.03))
                    .overlay(RoundedHex(cornerR: openW * 0.06)
                        .stroke(Color(rgb: 0xF7F1E8).opacity(0.45), lineWidth: openW / 18))
                    .frame(width: openW, height: openW)
                    .opacity(breatheDim ? 0.27 : 0.5)
            )
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) {
                    breatheDim = true
                }
            }
    }
}

/// The player's piece on their card (web .card-piece): the menu tile art in
/// ink at 18%. Its body and its lit top edge do not overlap, so each layer can
/// carry the opacity itself. The web's shade and inset face under the edge
/// differ from the body by less than one level at 18% and are left out.
private struct CardPiece: View {
    static let viewBox = CGSize(width: 252, height: 180)
    let slot: Int

    var body: some View {
        ZStack {
            PieceShape(slot: slot, viewBox: Self.viewBox, part: .body)
                .fill(UITheme.ink, style: FillStyle(eoFill: true))
            // 40% white over ink.
            PieceShape(slot: slot, viewBox: Self.viewBox, part: .highlight)
                .fill(Color(rgb: 0x6B6E76))
        }
        .opacity(0.18)
    }
}

/// The keyframes of web nameLand (display.css), the squash a name lands with
/// as its card pops: offset in lines, x and y scale.
private enum NamePose {
    case rest, lifted, squash, rebound

    var dy: CGFloat { [.lifted: -0.18, .squash: 0.03, .rebound: -0.05][self] ?? 0 }
    var scale: CGSize {
        [.squash: CGSize(width: 1.05, height: 0.91), .rebound: CGSize(width: 0.98, height: 1.04)][self]
            ?? CGSize(width: 1, height: 1)
    }
}

/// The hex that drops into a socket on join (web dropIntoSocket, keep in sync
/// with DisplayUI.js): falls 4 hex heights into the opening in `fall`
/// (accelerating; the parent animates `fallen`), then on `landed` swells to
/// 1.6x and fades while a ring in the player's colour grows to 3.2x and fades
/// over `ring`. The parent removes it after that, so the end state never shows.
private struct JoinDrop: View {
    static let fall = 0.2
    static let land = 0.22
    static let ring = 0.48

    let color: Color
    let size: CGFloat
    let fallen: Bool
    let landed: Bool

    var body: some View {
        let shape = RoundedHex(cornerR: size * 0.06)
        ZStack {
            // Shaded like the pieces: lit top half, darker lower half.
            shape.fill(color)
                .overlay(shape.fill(LinearGradient(stops: [
                    .init(color: .white.opacity(0.3), location: 0),
                    .init(color: .white.opacity(0), location: 0.5),
                    .init(color: .black.opacity(0), location: 0.5),
                    .init(color: .black.opacity(0.18), location: 1),
                ], startPoint: .top, endPoint: .bottom)))
                .frame(width: size, height: size)
                .scaleEffect(landed ? 1.6 : 1)
                .opacity(landed ? 0 : 1)
                .animation(.easeOut(duration: Self.land), value: landed)
                // web .join-drop svg is the opening's height, so 4 hex heights.
                .offset(y: fallen ? 0 : -4 * size * 0.866)
            shape.stroke(color, lineWidth: size * 0.06)
                .frame(width: size, height: size)
                .scaleEffect(landed ? 3.2 : 1)
                .opacity(landed ? 0 : 0.9)
                .animation(.timingCurve(0.2, 0.7, 0.3, 1, duration: Self.ring), value: landed)
                // Hidden until landing; this outer flip is outside the scoped
                // animation, so the ring appears at 0.9 and fades from there.
                .opacity(landed ? 1 : 0)
        }
    }
}

/// Flat-top hexagon with tangent-arc rounded corners (web
/// buildSocketOpening's SVG path).
struct RoundedHex: Shape {
    let cornerR: CGFloat

    func path(in rect: CGRect) -> Path {
        let r = min(rect.width, rect.height) / 2
        let cx = rect.midX, cy = rect.midY
        let pts = (0..<6).map { i -> CGPoint in
            let a = CGFloat.pi / 3 * CGFloat(i)
            return CGPoint(x: cx + r * cos(a), y: cy + r * sin(a))
        }
        func mid(_ a: CGPoint, _ b: CGPoint) -> CGPoint { CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2) }
        var p = Path()
        p.move(to: mid(pts[5], pts[0]))
        for i in 0..<6 {
            p.addArc(tangent1End: pts[i], tangent2End: mid(pts[i], pts[(i + 1) % 6]), radius: cornerR)
        }
        p.closeSubpath()
        return p
    }
}

// MARK: - QR card

/// The white join card (web #qr-container), as tall as the roster: "Scan to
/// join" above the code and the join address under it, each in a band of 16%
/// of the code's width. Hidden, with its space kept, until the room exists; it
/// fades in inside the model's roomReady withAnimation transaction (no scoped
/// .animation(value:), see the pending dim in LobbyView).
private struct QrCardView: View {
    let qrText: String
    let joinURL: String
    let width: CGFloat
    let height: CGFloat
    let radius: CGFloat
    let vp: Vp

    var body: some View {
        let band = (height - width) / 2
        let (host, code) = Self.splitJoinURL(joinURL)
        // web h2 min(3.6vh, 8cqw), 7cqw in Russian (cqw = 1% of the card width).
        let headSize = min(vp.h * 0.036, width * (resolvedLocale == "ru" ? 0.07 : 0.08))
        // web #join-url min(7.6cqw, 156cqw / length): a long address shrinks to fit.
        let urlSize = width * min(0.076, 1.56 / CGFloat(max(host.count + code.count, 1)))

        // The card and its code are one baked bitmap (QRCode.cardImage says why).
        Image(uiImage: QRCode.cardImage(for: qrText, side: width, height: height,
                                        cornerRadius: radius, padding: width * 0.05))
            .overlay(alignment: .top) {
                Text(tr("lobby_scan"))
                    .styled(font: AppFont.extraBold, size: headSize, color: UITheme.bgPrimary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .lineHeight(1.08, size: headSize)
                    .padding(.horizontal, width * 0.04)
                    .frame(height: band, alignment: .bottom)
            }
            .overlay(alignment: .bottom) {
                (Text(host).styled(font: AppFont.semibold, size: urlSize, color: UITheme.bgPrimary)
                 + Text(code).styled(font: AppFont.black, size: urlSize, color: Color(rgb: 0xBF382D)))
                    .lineLimit(1)
                    .lineHeight(1.2, size: urlSize)
                    .padding(.top, urlSize * 0.15)
                    .frame(height: band, alignment: .top)
            }
            .opacity(qrText.isEmpty ? 0 : 1)
    }

    /// "https://host/CODE#instance" -> ("host/", "CODE"). Mirrors renderJoinUrl.
    /// A code-less URL (the gallery/adclip clean CTA) -> ("host", "").
    static func splitJoinURL(_ url: String) -> (host: String, code: String) {
        guard let u = URL(string: url), let host = u.host else { return ("", url) }
        let code = u.path.replacingOccurrences(of: "/", with: "")
        return code.isEmpty ? (host, "") : (host + "/", code)
    }
}

// MARK: - Info button

/// The drawn ⓘ glyph (dot + rounded stem), so it reads as an icon and matches
/// Android regardless of the font.
struct InfoGlyph: View {
    let diameter: CGFloat

    var body: some View {
        let unit = diameter * 0.13     // dot diameter == stem width
        VStack(spacing: diameter * 0.055) {
            Circle().frame(width: unit, height: unit)
            Capsule().frame(width: unit, height: diameter * 0.3)
        }
        .foregroundColor(UITheme.textPrimary)
    }
}

/// The ⓘ button chrome: recessed translucent disc + warm hairline ring (web
/// .icon-btn); focus adds the white ring + slight scale, driven by the focus
/// engine (same treatment as ChromeButtonStyle). Press sinks the scale back
/// and deepens the recess (web .icon-btn:active: rgba(21,18,31,0.7)).
private struct InfoCircleStyle: ButtonStyle {
    let diameter: CGFloat
    @Environment(\.isFocused) private var focused

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed
        return configuration.label
            .frame(width: diameter, height: diameter)
            .background(Circle().fill(UITheme.socket(pressed ? 0.7 : 0.4)))
            .overlay(Circle().stroke(focused ? Color.white : UITheme.hairline(0.12),
                                     lineWidth: focused ? 4 : 1))
            .scaleEffect(pressed ? 1.0 : (focused ? 1.06 : 1.0))
            .animation(PressFeel.focus, value: focused)
            .animation(PressFeel.press, value: pressed)
    }
}
