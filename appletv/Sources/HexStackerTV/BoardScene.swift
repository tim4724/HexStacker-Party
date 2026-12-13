import QuartzCore
import SpriteKit
import HexStackerKit

/// The SpriteKit remainder after the SwiftUI chrome migration: the per-player
/// game boards + match timer, and the lobby's ambient falling-piece background.
/// Everything else (lobby content, results, overlays, focus) lives in the
/// SwiftUI tree above this scene (DisplayChromeView). The scene stays the
/// per-frame pump for the coordinator via `update(_:)` → `onTick`.
final class BoardScene: SKScene {

    /// Coordinator tick pump (nil while the model is in a frozen shot mode).
    var onTick: ((Double) -> Void)?
    /// Roster lookup for board building / garbage tinting (reads the published lobby).
    var rosterLookup: ((Int) -> (colorSlot: Int, name: String)?)?

    // Lobby ambient = the animated falling pieces (web lobby background). The
    // accent vignette above them is SwiftUI (AmbientVignette), not a scene node.
    // Shown in LOBBY and RESULTS; hidden behind the boards in GAME.
    private let lobbyBg = LobbyBackgroundNode()

    private let gameLayer = SKNode()
    private let timerNode = SKNode()          // container for the fixed-advance timer glyphs
    // Change-gate for the once-a-second timer text. A value struct, not an
    // interpolated string: the gate runs every frame.
    private struct TimerKey: Equatable { let seconds: Int; let fontSize: CGFloat; let playerCount: Int }
    private var lastTimerKey: TimerKey?
    private var timerGlyphs: [SKLabelNode] = []

    private var boardNodes: [Int: BoardNode] = [:]
    private var prepared: [Int: BoardNode] = [:]
    private var preparation: Task<Void, Never>?
    /// Rejoin-QR URL per disconnected player. Kept here, not only on the node, because
    /// ensureBoards rebuilds every node (a mid-game rekey, a size/inset change) and a
    /// rebuilt node must come back with its QR (Android BoardSurfaceView `disconnects`).
    private var rejoinURLs: [Int: String] = [:]
    /// The seat state each board node was last updated from, so an unchanged seat can skip
    /// [BoardNode.update]. A controller input moves exactly ONE board and gravity steps at
    /// most a couple per frame, but every snapshot used to re-sync all eight — rebuilding
    /// ghost, preview, near-clear, piece, clearing and HUD nodes for seats that had not
    /// moved, on the main thread, which is also where JavaScriptCore runs. Android removed
    /// the same waste from its renderer (`BoardSurfaceView`'s per-board display-list cache);
    /// web never had it, because its per-board tile cache is gated on exactly this comparison.
    ///
    /// The gate is `PlayerSnapshot` equality rather than a hand-listed signature — the type
    /// is already Equatable, so there is no field to forget. Sound because `update` is a
    /// pure function of the seat plus caches keyed on it. Game events, particle updates
    /// and SpriteKit actions run independently. Rebuilding or releasing the boards
    /// clears this cache.
    private var lastRenderedSeat: [Int: PlayerSnapshot] = [:]
    private var currentPlayerCount = -1
    private var currentGridRows = 1           // board-grid rows, for the timer size (web cachedGridRows)
    private var lastBoardIds: [Int] = []      // the player-id set the boards were built for
    private var lastTime: TimeInterval = 0
    private var requestedScreen: DisplayScreen = .lobby  // last showScreen(), may predate didMove
    // The last rendered snapshot, replayed after a size/inset change. A frozen
    // gallery shot renders exactly once, and the tvOS safe-area insets can land
    // an instant AFTER that render; without the replay the boards would keep
    // the inset-less layout forever (live games self-heal on the next frame).
    private var lastSnapshot: GameSnapshot?

    // tvOS overscan / title-safe area. Content lays out inside playRect while
    // full-bleed backgrounds still fill `size`.
    private var safe = UIEdgeInsets.zero
    private var playRect: CGRect {
        return CGRect(x: safe.left, y: safe.bottom,
                      width: max(1, size.width - safe.left - safe.right),
                      height: max(1, size.height - safe.top - safe.bottom))
    }

    /// Lay out in points. The Metal viewport handles the screen's pixel density.
    override init(size: CGSize) {
        super.init(size: size)
        scaleMode = .aspectFit
        backgroundColor = SKTheme.bgPrimary
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func didMove(to view: SKView) {
        // The fallback SKView manages its own scene size.
        scaleMode = .resizeFill
        attach(size: view.bounds.size, insets: view.safeAreaInsets)
    }

    /// SKRenderer has no SKView to deliver didMove or safe-area changes.
    /// Install the layers once and keep the layout in sync on either path.
    func attach(size viewport: CGSize, insets: UIEdgeInsets) {
        guard viewport.width > 0, viewport.height > 0 else { return }
        let needsLayout = safe != insets
        safe = insets
        if gameLayer.parent != nil {
            if size != viewport { size = viewport }
            else if needsLayout { applySize() }
            return
        }

        addChild(lobbyBg)

        addChild(gameLayer)
        // Boot in the mode showScreen last asked for, NOT unconditionally LOBBY.
        // Booting LOBBY is right when nothing has asked yet: isHidden defaults to
        // false, and the app's first showScreen(.lobby) is swallowed by the
        // same-screen guard (UiModel also boots on .lobby), so this layer stayed
        // visible from birth and the pre-game snapshot flashed bare boards behind
        // the lobby chrome the instant a match started. But showScreen can also
        // land BEFORE the scene is presented (HEXSHOT renders a frozen game state
        // during start-up), and then it saw the defaults, decided the layer was
        // already visible, and scheduled no fadeIn, so forcing hidden here
        // stranded it hidden forever and every game shot came out empty.
        // Alpha follows: fadeIn animates from the current alpha.
        let ambientMode = requestedScreen != .game
        gameLayer.isHidden = ambientMode
        gameLayer.alpha = ambientMode ? 0 : 1
        timerNode.zPosition = 20
        timerNode.isHidden = true
        gameLayer.addChild(timerNode)

        if size != viewport { size = viewport }
        else { applySize() }
    }

    override func didChangeSize(_ oldSize: CGSize) {
        super.didChangeSize(oldSize)
        applySize()
    }

    private func applySize() {
        guard size.width > 0, size.height > 0 else { return }
        lobbyBg.configure(size: size)   // no-op when unchanged; a freeze survives
        relayout()
        if let snap = lastSnapshot { renderSnapshot(snap) }
    }

    override func update(_ currentTime: TimeInterval) {
        let deltaMs = lastTime == 0 ? 0 : (currentTime - lastTime) * 1000.0
        lastTime = currentTime
        let workStart = PerfProbe.shared != nil ? CACurrentMediaTime() : 0
        if let insets = view?.safeAreaInsets, insets != safe { safe = insets; applySize() }
        // Reduce Motion parks the ambient drift: the pool stays seeded across
        // the screen (buildRandomPool), so the lobby keeps its scattered piece
        // backdrop as a still, like the frozen gallery fixture.
        if !lobbyBg.isHidden && !UIAccessibility.isReduceMotionEnabled {
            lobbyBg.tick(dt: CGFloat(min(deltaMs, 50.0) / 1000.0))
        }
        // Advance existing bursts before the engine emits new ones at age zero.
        for board in boardNodes.values { board.advanceSparks(by: CGFloat(deltaMs / 1000)) }
        onTick?(deltaMs)
        PerfProbe.shared?.frame(deltaMs: deltaMs, frameStart: workStart, scene: self)
    }

    /// Screen change: LOBBY and RESULTS show the ambient background, GAME the
    /// boards (web: the drift covers the frozen boards on results, opaque, and
    /// fades out with it on PLAY AGAIN). The scene cross-fades its OWN layers
    /// (web parity: the game screen fades in WITH its boards over 0.3s, and the
    /// ambient drift sinks under the cross-fade instead of popping off) — as
    /// plain SKActions the swap is never a one-frame pop, regardless of how the
    /// SwiftUI chrome transaction above lands against the scene's render loop.
    /// Entering GAME starts a fresh match, so force a board rebuild even if
    /// the new roster happens to match the previous one's id set.
    func showScreen(_ screen: DisplayScreen) {
        preparation?.cancel()
        preparation = nil
        PerfProbe.shared?.screenChanged(String(describing: screen))
        requestedScreen = screen
        lobbyBg.removeAllActions()
        gameLayer.removeAllActions()
        let d = DisplayModel.fadeDuration
        if screen != .game {
            if lobbyBg.isHidden { lobbyBg.alpha = 0; lobbyBg.isHidden = false }
            lobbyBg.run(.fadeIn(withDuration: d))
            // Release the outgoing boards and their repeating actions once
            // invisible. A fast rematch cancels this sequence above.
            gameLayer.run(.sequence([.fadeOut(withDuration: d), .hide(), .run { [weak self] in
                self?.resetBoards()
            }]))
        } else {
            if gameLayer.isHidden { gameLayer.alpha = 0; gameLayer.isHidden = false }
            if gameLayer.alpha < 1 { gameLayer.run(.fadeIn(withDuration: d)) }
            lobbyBg.run(.sequence([.fadeOut(withDuration: d), .hide()]))
            lastBoardIds = []
            timerNode.isHidden = true
        }
        // An inset change can replay the outgoing snapshot during the results
        // fade. Keep its QRs until resetBoards runs or a rematch cancels it.
        if screen != .results { rejoinURLs.removeAll() }
    }

    // MARK: - Board rendering (DisplayOutput forwards)

    func renderSnapshot(_ snapshot: GameSnapshot) {
        let started = PerfProbe.shared == nil ? 0 : CACurrentMediaTime()
        defer { PerfProbe.shared?.rendered(since: started) }
        lastSnapshot = snapshot
        ensureBoards(for: snapshot)
        for p in snapshot.players {
            guard let node = boardNodes[p.id] else { continue }
            if lastRenderedSeat[p.id] == p { continue } // its node already shows exactly this
            node.update(with: p)
            lastRenderedSeat[p.id] = p
        }
        updateTimer(elapsedMs: snapshot.elapsed)
    }

    func handleGameEvent(_ event: GameEvent) {
        switch event.type {
        case "piece_lock":
            if let id = event.playerId { boardNodes[id]?.flashLock(event.blocks ?? [], typeId: event.typeId ?? 0) }
        case "line_clear":
            if let id = event.playerId { boardNodes[id]?.lineClearEffect(event.clearCells ?? [], lines: event.lines ?? 1) }
        case "garbage_sent":
            if let id = event.toId {
                boardNodes[id]?.shake()
                // Telegraph incoming garbage in the attacker's player color.
                let color = event.senderId
                    .flatMap { rosterLookup?($0)?.colorSlot }
                    .map { SKTheme.player(slot: $0) } ?? SKTheme.accentPrimary
                boardNodes[id]?.flashGarbageIncoming(lines: event.lines ?? 1, color: color)
            }
        case "garbage_cancelled":
            if let id = event.playerId { boardNodes[id]?.flashGarbageDefence(lines: event.lines ?? 1) }
        default:
            break
        }
    }

    func setDisconnected(playerId: Int, joinURL: String?) {
        rejoinURLs[playerId] = joinURL
        boardNodes[playerId]?.setDisconnected(joinURL)
    }

    func setLobbyAmbient(_ pieces: [AmbientPiece]) {
        lobbyBg.freeze(pieces)   // gallery lobby shots: freeze the falling-piece background
    }

    /// Clear a finished game or reset between frozen gallery states. The
    /// fixtures reuse the same player ids across states, so ensureBoards'
    /// id-set gate would otherwise keep a previous state's boards (including
    /// a lingering per-board disconnect QR) alive into the next capture.
    func resetBoards() {
        gameLayer.removeChildren(in: boardNodes.values.map { $0 })
        boardNodes.removeAll()
        lastRenderedSeat.removeAll()
        rejoinURLs.removeAll()
        lastBoardIds = []
        currentPlayerCount = -1
        timerNode.isHidden = true
        lastTimerKey = nil
        lastSnapshot = nil
    }

    /// Wait for the first digit to settle and use small batches so the
    /// countdown keeps animating. Starting levels can differ within a room.
    func prepareCountdown() {
        guard requestedScreen == .game, let players = lastSnapshot?.players else { return }
        preparation?.cancel()
        preparation = Task { @MainActor [weak self] in
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            var warmed = Set<Theme.StyleTier>()
            for player in players {
                guard !Task.isCancelled, let board = self?.boardNodes[player.id] else { return }
                board.prepareEffects()
                let tier = Theme.tier(forLevel: player.level)
                if warmed.insert(tier).inserted {
                    for type in EngineConstants.pieceTypeToId.values {
                        guard !Task.isCancelled else { return }
                        await board.prepareCells(typeId: type, tier: tier)
                        do { try await Task.sleep(for: .milliseconds(20)) } catch { return }
                    }
                }
            }
        }
    }

    func finishCountdown() {
        preparation?.cancel()
        preparation = nil
    }

    /// Render the shared visual-parity fixture (one board, top-left, cellSize 40)
    /// so the native pixels can be compared to the web canvas render (HEXSNAP).
    func renderStaticFixture() {
        let geo = HexGeometry(cellSize: VisualParityFixture.cellSize)
        let node = BoardNode(geometry: geo, colorSlot: 0, name: "", hudless: true)
        node.position = CGPoint(x: 0, y: size.height - CGFloat(geo.boardHeight))
        gameLayer.addChild(node)
        node.update(with: VisualParityFixture.snapshot())
        showScreen(.game)
    }

    // MARK: - Board layout

    /// Build at most one round of empty boards while the roster is settled.
    /// A fast start or changed layout simply falls through to synchronous setup.
    func prepareBoards(for seats: [LobbySeat]) {
        preparation?.cancel()
        guard !seats.isEmpty, requestedScreen != .game else {
            prepared.removeAll()
            return
        }
        preparation = Task { @MainActor [weak self] in
            do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
            guard let self, !Task.isCancelled else { return }
            let rect = playRect
            let geo = LayoutEngine.layout(playerCount: seats.count, viewportW: rect.width,
                                          viewportH: rect.height).geometry
            // A rename or host change leaves the other seats ready. Only a
            // switch into or out of neon changes the empty board artwork.
            prepared = prepared.filter { id, board in
                guard let seat = seats.first(where: { $0.peerIndex == id }) else { return false }
                return board.isPrepared(for: seat, geometry: geo)
            }
            for seat in seats where prepared[seat.peerIndex] == nil {
                guard let board = await BoardNode.prepare(geometry: geo, seat: seat),
                      !Task.isCancelled else { return }
                prepared[seat.peerIndex] = board
            }
        }
    }

    private func ensureBoards(for snapshot: GameSnapshot) {
        // Rebuild when the actual set of player ids changes, not just the count: a
        // new match with the same player count but a different roster (or a
        // mid-game rekey) must rebuild, or renderSnapshot's boardNodes[p.id] lookups
        // miss the new ids and the previous game's boards stay frozen on screen.
        let ids = snapshot.players.map { $0.id }
        guard ids != lastBoardIds else { return }
        defer { if requestedScreen == .game { prepared.removeAll() } }
        lastBoardIds = ids
        currentPlayerCount = snapshot.players.count
        gameLayer.removeChildren(in: boardNodes.values.map { $0 })
        boardNodes.removeAll()
        // Fresh nodes have no piece state yet. Invalidating the per-seat skip lets
        // a relayout through: applySize() replays lastSnapshot precisely to re-apply
        // geometry, and that replay must not be skipped. relayout(), showScreen(.game) and
        // resetBoards() all clear lastBoardIds, so every one of them arrives back here.
        lastRenderedSeat.removeAll()

        let layout = LayoutEngine.layout(playerCount: snapshot.players.count,
                                         viewportW: playRect.width, viewportH: playRect.height)
        currentGridRows = layout.gridRows
        for (i, placement) in layout.placements.enumerated() where i < snapshot.players.count {
            let player = snapshot.players[i]
            let rec = rosterLookup?(player.id)
            let color = rec?.colorSlot ?? i
            let name = rec?.name ?? "P\(player.id)"
            let node: BoardNode
            if requestedScreen == .game, let ready = prepared[player.id],
               ready.matches(geometry: layout.geometry, color: color, name: name) {
                node = ready
            } else {
                node = BoardNode(geometry: layout.geometry, colorSlot: color, name: name)
            }
            // Place within the title-safe rect. Convert the Y-down top-left
            // placement origin to a Y-up scene position inset by the safe area.
            node.position = CGPoint(x: playRect.minX + placement.originX,
                                    y: playRect.maxY - placement.originY - layout.geometry.boardHeight)
            gameLayer.addChild(node)
            boardNodes[player.id] = node
            if let url = rejoinURLs[player.id] { node.setDisconnected(url) }
        }
    }

    /// Invalidate the board layout (scene size or safe-area insets moved); the
    /// next snapshot re-lays-out against the new playRect. The timer key resets
    /// too, or its change-gate would skip the reposition.
    private func relayout() {
        currentPlayerCount = -1
        lastBoardIds = []
        lastTimerKey = nil
    }

    // MARK: - Match timer

    private func updateTimer(elapsedMs: Double) {
        let total = Int(elapsedMs / 1000)
        // Fixed size relative to scene height, not cell size, so the clock reads
        // the same regardless of board count and matches the web/Android renderers.
        // Two board rows (7-8 players) leave no free band above the top boards, so
        // shrink the clock to sit inside the name-label band instead of overlapping
        // the board frames (web drawTimer applies the same factor).
        var fs = max(24, min(size.height * 0.04, 60))
        if currentGridRows > 1 { fs *= 0.6 }
        // The text changes once a second; skip the per-frame glyph
        // re-rasterization (setStyledText re-runs layout + texture upload)
        // unless something that feeds the render actually changed.
        let key = TimerKey(seconds: total, fontSize: fs, playerCount: currentPlayerCount)
        if key == lastTimerKey && !timerNode.isHidden { return }
        lastTimerKey = key
        let chars = Array(String(format: "%02d:%02d", total / 60, total % 60))
        // Fixed per-glyph advances (web drawTimer): digits share a width, the colon
        // is narrower, so nothing shifts as the seconds tick.
        let digitAdvance = fs * 0.92, colonAdvance = fs * 0.52
        while timerGlyphs.count < chars.count {
            let l = SKLabelNode()
            l.verticalAlignmentMode = .top
            l.horizontalAlignmentMode = .center
            timerNode.addChild(l)
            timerGlyphs.append(l)
        }
        for (i, l) in timerGlyphs.enumerated() { l.isHidden = i >= chars.count }
        var advances: [CGFloat] = []
        var totalW: CGFloat = 0
        for c in chars { let a = (c == ":") ? colonAdvance : digitAdvance; advances.append(a); totalW += a }
        var cursor: CGFloat = 0
        for (i, c) in chars.enumerated() {
            let l = timerGlyphs[i]
            l.setStyledText(String(c), font: AppFont.name, size: fs, color: SKTheme.textPrimary(0.6), tracking: 0)
            l.position = CGPoint(x: cursor + advances[i] / 2, y: 0)   // web charX = cursor + advance/2
            cursor += advances[i]
        }
        timerNode.isHidden = false
        let topY = playRect.maxY - fs * 0.6
        // Odd board counts: a centered timer overlaps the middle board's stats, so
        // anchor it to the left edge instead (matches the web).
        if currentPlayerCount % 2 == 1 {
            timerNode.position = CGPoint(x: playRect.minX + fs * 0.3, y: topY)
        } else {
            timerNode.position = CGPoint(x: playRect.midX - totalW / 2, y: topY)
        }
    }

}

