package com.hexstacker.tv.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Text
import com.hexstacker.tv.R
import kotlinx.coroutines.launch

/**
 * Full lobby (web `#lobby-screen` / `updatePlayerList`): the wordmark, then the join
 * card beside the player grid with the host-coloured Start button under both, as
 * one centred block, and this display's highscore along the bottom edge. Rendered
 * over the host chrome's lobby backdrop. Stateless: [data] is supplied by the
 * integrator (players pre-sorted by join time); [onStart] fires `remoteStartMatch()`.
 *
 * Every length is the web's `min(vh, vw)` math, so the block needs no fitting: at
 * its widest (eight seats) it spans 89% of the screen, inside the TV title-safe area.
 *
 * The QR bitmap is rendered once per join URL off-thread (see
 * [rememberLobbyQrBitmap]); pass [qrOverride] to inject a pre-rendered bitmap
 * instead.
 */
// Dim level for the QR card while the room awaits re-confirmation (matches tvOS).
private const val QR_PENDING_ALPHA = 0.4f

@Composable
fun LobbyScreen(
    data: LobbyData,
    onStart: () -> Unit,
    modifier: Modifier = Modifier,
    qrOverride: androidx.compose.ui.graphics.ImageBitmap? = null,
    // The relay link dropped and the room isn't re-confirmed yet: the shown QR/code
    // may point at a dead room (a rejoin can land in a fresh room), so dim the card
    // until the rejoin settles. Visual-only: no TV-only copy to invent.
    qrPending: Boolean = false,
    // When supplied, the top-right info button is focusable and opens the About
    // screen (Privacy / Imprint QR + Licenses); null keeps it a plain,
    // non-focusable glyph (previews / screenshot fixtures with no navigation).
    onOpenAbout: (() -> Unit)? = null,
    // This display's highscore #1, the score to beat (web #lobby-records); null
    // while the board is empty.
    record: HighscoreRow? = null,
) {
    val startFocus = remember { FocusRequester() }
    val generatedQr by rememberLobbyQrBitmap(data.joinUrl) // called unconditionally (Compose rule)
    val qrBitmap = qrOverride ?: generatedQr?.takeIf { data.joinUrl.isNotBlank() }
    val hasPlayers = data.players.isNotEmpty()

    // Seat D-pad focus on Start (the main action) on entry: the disabled Start is
    // still a stable focus target (ChromeButton gates the action, not the focus
    // node), so the engine doesn't grab the info button in an empty lobby.
    LaunchedEffect(Unit) { startFocus.requestFocus() }

    // Transparent: the host chrome owns the lobby backdrop (brand fill +
    // falling-piece ambient), shared with the About/Licenses pages so page
    // swaps fade only the content. Screenshot fixtures wrap this in the same
    // backdrop with frozen pieces.
    BoxWithConstraints(modifier.fillMaxSize()) {
        val vp = Vp(maxWidth.value, maxHeight.value)

        // The lobby has exactly two shapes, chosen by the roster alone: a 2x2 grid,
        // opening to all eight seats in two rows once a fifth player joins
        // (web .full-roster). Empty sockets past the roster stay visible as free seats.
        val full = data.players.size > 4
        val cardW = (if (full) vp.vhvw(37f, 16.4f) else vp.vhvw(43f, 29f)).dp // --card-w
        val cardGap = vp.vhvw(2.2f, 1.4f).dp // --card-gap
        val rosterH = (if (full) vp.vhvw(41f, 24f) else vp.vhvw(44f, 30f)).dp // --roster-h
        val cardH = (rosterH - cardGap) / 2 // --card-h
        val qrW = rosterH / 1.32f // --qr-w

        // #lobby-screen h1: top 6vh, min(9vw, 7.9vh), fadeDown .55s.
        EntranceBand(
            startOffsetY = (-8).dp,
            delayMs = 0,
            modifier = Modifier.align(Alignment.TopCenter).padding(top = (vp.hDp * 0.06f).dp),
        ) {
            Wordmark(size = vp.vhvw(7.9f, 9f).sp)
        }

        // #lobby-main, centred under the screen's 9vh top padding: fadeUp .55s .12s.
        EntranceBand(
            startOffsetY = 8.dp,
            delayMs = 120,
            modifier = Modifier.align(Alignment.Center).padding(top = (vp.hDp * 0.09f).dp),
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(vp.vhvw(4.5f, 3f).dp), // row-gap
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(vp.vhvw(3.6f, 2.4f).dp)) { // column-gap
                    QrCard(
                        qrBitmap = qrBitmap,
                        joinHost = data.joinHost,
                        joinCode = data.joinCode,
                        vp = vp,
                        qrW = qrW,
                        height = rosterH,
                        radius = cardW * 0.07f,
                        modifier = Modifier.alpha(if (qrPending) QR_PENDING_ALPHA else 1f),
                    )
                    PlayerGrid(
                        players = data.players,
                        vp = vp,
                        visibleSlots = if (full) MAX_PLAYERS else 4,
                        cols = if (full) 4 else 2,
                        cardW = cardW,
                        cardH = cardH,
                        gap = cardGap,
                    )
                }
                // #start-btn: one label whatever the head count, as wide as its text
                // needs past min(47vh, 41vw).
                val startFont = vp.vhvw(3.55f, 3.2f)
                ChromeButton(
                    text = stringResource(if (hasPlayers) R.string.lobby_start else R.string.waiting_for_players),
                    primary = true,
                    tint = hostTint(data.hostColorIndex),
                    enabled = hasPlayers,
                    focusRequester = startFocus,
                    style = AppType.startLabel,
                    fontSize = startFont.sp,
                    contentPadding = PaddingValues(horizontal = (startFont * 1.65f).dp),
                    minWidth = vp.vhvw(47f, 41f).dp,
                    modifier = Modifier.height(vp.vhvw(9.4f, 8f).dp),
                    onClick = onStart,
                )
            }
        }

        // The highscore #1 along the bottom edge, clear of the actions (web
        // #lobby-records: bottom max(5.5vh, 36px), 12vw to either side). Out of the
        // layout, so it moves nothing.
        if (record != null) {
            FadeIn(
                Modifier
                    .align(Alignment.BottomCenter)
                    .padding(
                        bottom = maxOf(vp.hDp * 0.055f, vp.px(36f).value).dp,
                        start = (vp.wDp * 0.12f).dp,
                        end = (vp.wDp * 0.12f).dp,
                    ),
            ) {
                LobbyRecord(record, vp)
            }
        }

        // Top-right info button: the entry to the About screen (Privacy / Imprint
        // QR + Licenses). Icon-only by design: no TV-only string to invent. When
        // navigation is wired it is focusable (D-pad Up from Start reaches it).
        InfoButton(
            onOpen = onOpenAbout,
            diameter = vp.vminDp(51f, 6f, 78f),
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(top = (vp.hDp * TV_OVERSCAN).dp, end = (vp.wDp * TV_OVERSCAN).dp),
        )
    }
}

/** "Highscore  Name · 30 lines" (web .lobby-record), on one baseline. */
@Composable
private fun LobbyRecord(record: HighscoreRow, vp: Vp) {
    // clamp(10px, min(1.6vw, 2.2vh), 32px)
    val size = vp.vhvw(2.2f, 1.6f).coerceIn(vp.px(10f).value, vp.px(32f).value)
    val label = AppType.recordLabel.lineBox(1.1f).copy(fontSize = size.sp, color = Tokens.textSecondary)
    Row(horizontalArrangement = Arrangement.spacedBy((size * 0.6f).dp)) {
        Text(
            text = stringResource(R.string.leaderboard_record),
            style = label,
            maxLines = 1,
            modifier = Modifier.alignByBaseline(),
        )
        Text(
            text = record.name,
            style = AppType.recordName.lineBox(1f).copy(fontSize = (size * 1.2f).sp, color = Tokens.textPrimary),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.alignByBaseline().weight(1f, fill = false),
        )
        Text(
            text = "· " + pluralStringResource(R.plurals.n_lines, record.lines, record.lines),
            style = label,
            maxLines = 1,
            modifier = Modifier.alignByBaseline(),
        )
    }
}

/**
 * Top-right info button, the lobby entry to the About screen. With [onOpen] it is a
 * focusable circular button (white focus ring, D-pad reachable above Start); without
 * it, a plain non-focusable glyph (previews / screenshot fixtures). Icon-only: the
 * universal info affordance needs no text, so there is no TV-only copy to mirror.
 */
@Composable
private fun InfoButton(
    onOpen: (() -> Unit)?,
    diameter: Dp,
    modifier: Modifier = Modifier,
) {
    var focused by remember { mutableStateOf(false) }
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val ringFocused = onOpen != null && focused
    // Focus pops the disc slightly (tvOS InfoCircleStyle parity); press sinks
    // it back and deepens the recess (web .icon-btn:active).
    val scale by animateFloatAsState(
        targetValue = if (pressed) 1f else if (ringFocused) 1.06f else 1f,
        label = "infoButtonScale",
    )
    // Round utility button (web .icon-btn): recessed translucent disc + warm
    // hairline ring.
    Box(
        modifier
            .size(diameter)
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .clip(CircleShape)
            .background(if (pressed) Tokens.socketBtnPressed else Tokens.socketBtn, CircleShape)
            .border(
                width = if (ringFocused) 1.5.dp else 0.5.dp,
                color = if (ringFocused) Tokens.white else Tokens.hairlineRing,
                shape = CircleShape,
            )
            .then(
                if (onOpen != null) {
                    Modifier
                        .onFocusChanged { focused = it.isFocused }
                        .clickable(
                            interactionSource = interaction,
                            indication = null,
                            onClick = onOpen,
                        )
                } else {
                    Modifier
                },
            ),
        contentAlignment = Alignment.Center,
    ) {
        // Drawn info glyph (dot + rounded stem) rather than a font letter, so it reads
        // as an icon and stays identical to the tvOS button regardless of the font.
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(diameter * 0.055f),
        ) {
            Box(
                Modifier
                    .size(diameter * 0.13f)
                    .background(Tokens.textPrimary, CircleShape),
            )
            Box(
                Modifier
                    .size(width = diameter * 0.13f, height = diameter * 0.3f)
                    .background(Tokens.textPrimary, RoundedCornerShape(percent = 50)),
            )
        }
    }
}

/**
 * Player-card grid: packs N players into the first N seats. The slot/column
 * bucket and sizing come from the caller (web `updatePlayerList` + `--cols`).
 *
 * A hand-rolled row/column grid, NOT LazyVerticalGrid: lazy containers clip
 * content to their bounds (the scrollable-viewport clip, applied even with
 * scrolling disabled), which cuts off the join-pop's scale overshoot on cards
 * along the grid's outer edge. The join-pop replays only for genuinely new
 * players, tracked by an explicit seen-set (web `lobbyKnownPlayers`):
 * `key(peerIndex)` alone is not enough, because keyed siblings only match
 * within the same Row, so a card pushed across a row boundary by a grid
 * reflow (5th player joins, someone leaves) would lose its composition state
 * and re-pop.
 */
@Composable
private fun PlayerGrid(players: List<LobbyPlayer>, vp: Vp, visibleSlots: Int, cols: Int, cardW: Dp, cardH: Dp, gap: Dp) {
    val rows = visibleSlots / cols

    // Seen peerIndexes, seeded with the entry roster so returning to the lobby
    // (About, results) doesn't re-drop every seat (tvOS seenPeers parity).
    // Pruned to the live roster first, so a departed player's index pops again
    // if it is ever reassigned. Mutating a remembered set during composition is
    // safe here: both operations are idempotent per roster state.
    val knownPlayers = remember { players.mapTo(mutableSetOf()) { it.peerIndex } }
    knownPlayers.retainAll(players.mapTo(mutableSetOf()) { it.peerIndex })

    Column(verticalArrangement = Arrangement.spacedBy(gap)) {
        for (row in 0 until rows) {
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (col in 0 until cols) {
                    val slot = row * cols + col
                    val player = players.getOrNull(slot)
                    key(player?.peerIndex ?: "empty-$slot") {
                        if (player != null) {
                            // add() is true only the first time this player is
                            // composed; a reflowed (re-created) card skips the pop.
                            val isNew = remember(player.peerIndex) { knownPlayers.add(player.peerIndex) }
                            JoinDrop(play = isNew, player = player, vp = vp, cardW = cardW, cardH = cardH)
                        } else {
                            PlayerCard(null, vp, cardW, cardH)
                        }
                    }
                }
            }
        }
    }
}

private val JoinFallEasing = CubicBezierEasing(0.55f, 0f, 1f, 0.45f)
private val JoinLandEasing = CubicBezierEasing(0f, 0f, 0.58f, 1f)
private val JoinRingEasing = CubicBezierEasing(0.2f, 0.7f, 0.3f, 1f)
private const val JOIN_FALL_MS = 200
private const val JOIN_LAND_MS = 220
private const val JOIN_RING_MS = 480

/** Join drop (web dropIntoSocket, keep in sync with DisplayUI.js): the seat
 *  stays an empty socket while a hex in the player's colour falls 4 hex
 *  heights into its opening (200ms, accelerating). On landing the card pops
 *  ([JoinPop]) and its name lands with a squash, while the hex swells to 1.6x
 *  and fades (220ms ease-out) and a ring grows to 3.2x and fades (480ms). The hex sits in a Box around the
 *  card, not inside it: the socket clips its content. [play] = false (or
 *  Reduce Motion) seats the card settled. */
@Composable
private fun JoinDrop(play: Boolean, player: LobbyPlayer, vp: Vp, cardW: Dp, cardH: Dp) {
    val animate = play && !LocalReduceMotion.current
    // Offset in hex heights; read only in the draw phase, so the fall redraws
    // the Canvas without recomposing the card.
    val drop = remember { Animatable(-4f) }
    val landT = remember { Animatable(0f) }
    var landed by remember { mutableStateOf(!animate) }
    var done by remember { mutableStateOf(!animate) }
    if (animate) LaunchedEffect(Unit) {
        drop.animateTo(0f, tween(JOIN_FALL_MS, easing = JoinFallEasing))
        landed = true
        landT.animateTo(1f, tween(JOIN_RING_MS, easing = LinearEasing))
        done = true
    }
    Box(contentAlignment = Alignment.Center) {
        if (landed) JoinPop(play = play) { PlayerCard(player, vp, cardW, cardH, landName = animate) }
        else PlayerCard(null, vp, cardW, cardH)
        if (!done) {
            val color = playerColor(player.colorIndex)
            // Same box and path as the socket opening (PlayerCard.SocketOpening).
            Canvas(Modifier.size(socketOpeningWidth(vp)).aspectRatio(SOCKET_ASPECT)) {
                val path = Path().apply { addRoundedHex(center.x, center.y, size.width * 0.45f) }
                // Shaded like the pieces: lit top half, darker lower half.
                val shade = Brush.verticalGradient(
                    0f to Color.White.copy(alpha = 0.3f), 0.5f to Color.White.copy(alpha = 0f),
                    0.5f to Color.Black.copy(alpha = 0f), 1f to Color.Black.copy(alpha = 0.18f),
                    startY = 0f, endY = size.height,
                )
                // landT spans the ring; the hex swell (u) is its first JOIN_LAND_MS.
                val t = landT.value
                val u = if (landed) JoinLandEasing.transform((t * JOIN_RING_MS / JOIN_LAND_MS).coerceAtMost(1f)) else 0f
                if (u < 1f) {
                    translate(top = drop.value * size.height) {
                        scale(1f + 0.6f * u) {
                            drawPath(path, color, alpha = 1f - u)
                            drawPath(path, shade, alpha = 1f - u)
                        }
                    }
                }
                if (landed) {
                    val e = JoinRingEasing.transform(t)
                    scale(1f + 2.2f * e) {
                        drawPath(path, color, alpha = 0.9f * (1f - e), style = Stroke(width = size.width * 0.06f))
                    }
                }
            }
        }
    }
}

/** slotPopIn: scale 0.6→1 + fade, one back-out overshoot (peaks ~1.07 just
 *  past halfway) with the bezier's long tail as the settle — 0.5s
 *  cubic-bezier(0.34, 1.8, 0.64, 1), mirroring web display.css (keep in sync).
 *  The same curve drives the alpha, exactly like the CSS animation; past its
 *  overshoot the eased fraction exceeds 1, so the layer clamps it.
 *  [play] = false renders the card settled (a known player re-composed by a
 *  grid reflow must not re-pop). */
private val SlotPopEasing = CubicBezierEasing(0.34f, 1.8f, 0.64f, 1f)

@Composable
private fun JoinPop(play: Boolean, content: @Composable () -> Unit) {
    // Reduce Motion renders the card settled: the pop is decorative.
    val animate = play && !LocalReduceMotion.current
    val scale = remember { Animatable(if (animate) 0.6f else 1f) }
    val alpha = remember { Animatable(if (animate) 0f else 1f) }
    if (animate) LaunchedEffect(Unit) {
        launch { scale.animateTo(1f, tween(500, easing = SlotPopEasing)) }
        launch { alpha.animateTo(1f, tween(500, easing = SlotPopEasing)) }
    }
    Box(
        Modifier.graphicsLayer {
            scaleX = scale.value
            scaleY = scale.value
            this.alpha = alpha.value.coerceAtMost(1f)
            // alpha<1 with the default Auto strategy composites into an offscreen buffer
            // that CLIPS to the layer bounds — the 1.08 overshoot would lose its edges
            // mid-pop. ModulateAlpha applies alpha without a buffer (no clipping),
            // matching CSS opacity which never clips.
            compositingStrategy = CompositingStrategy.ModulateAlpha
        },
    ) { content() }
}

/** The record line's entrance (web #lobby-records: opacity .4s). Reduce Motion
 *  renders it settled. */
@Composable
private fun FadeIn(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val reduce = LocalReduceMotion.current
    val anim = remember { Animatable(if (reduce) 1f else 0f) }
    if (!reduce) LaunchedEffect(Unit) { anim.animateTo(1f, tween(400)) }
    Box(modifier.graphicsLayer { alpha = anim.value }) { content() }
}

/** fadeDown/fadeUp entrance (.55s): vertical offset → 0 with alpha 0 → 1, played once.
 *  Reduce Motion renders the band settled: the slide + stagger are exactly the
 *  class of motion the setting opts out of. */
@Composable
private fun EntranceBand(
    startOffsetY: Dp,
    delayMs: Int,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val reduce = LocalReduceMotion.current
    val anim = remember { Animatable(if (reduce) 1f else 0f) }
    if (!reduce) LaunchedEffect(Unit) {
        anim.animateTo(1f, tween(durationMillis = 550, delayMillis = delayMs, easing = FastOutSlowInEasing))
    }
    Box(
        modifier.graphicsLayer {
            alpha = anim.value
            translationY = startOffsetY.toPx() * (1f - anim.value)
            // No offscreen buffer (see JoinPop): a Start button focused during the
            // entrance overflows the band bounds (focus scale + ring) and the Auto
            // strategy's alpha buffer would clip it while it slides in.
            compositingStrategy = CompositingStrategy.ModulateAlpha
        },
    ) { content() }
}

@Preview(widthDp = 960, heightDp = 540)
@Composable
private fun LobbyPreview() {
    Box(Modifier.fillMaxSize().background(Tokens.bgPrimary)) {
        LobbyBackground(Modifier.fillMaxSize(), active = true)
        LobbyPreviewContent()
    }
}

@Composable
private fun LobbyPreviewContent() {
    LobbyScreen(
        data = LobbyData(
            joinHost = "play.hexstacker.com/",
            joinCode = "WXYZ",
            joinUrl = "https://play.hexstacker.com/WXYZ",
            players = listOf(
                LobbyPlayer(0, "Alex", 0, 3),
                LobbyPlayer(1, "Sam", 4, 1),
                LobbyPlayer(2, "Jordan", 6, 5),
            ),
            hostColorIndex = 0,
        ),
        onStart = {},
    )
}
