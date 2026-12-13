package com.hexstacker.tv.ui

import android.graphics.BlurMaskFilter
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hexstacker.core.render.Theme
import com.hexstacker.tv.R
import kotlinx.coroutines.delay

/**
 * Results overlay (web `renderResults` / `#results-screen`, tvOS `buildResults`).
 * Sits over the host chrome's lobby backdrop (brand fill + falling-piece ambient,
 * opaque over the frozen boards: web `#bg-canvas.over-game`) and adds only the
 * winner's radial glow. Three bands centered as a group (spread over the height
 * beside the highscore board): the HEX STACKER wordmark, the standings, PLAY AGAIN +
 * NEW GAME; the triad badge takes the lobby's corner.
 * The PLAY AGAIN primary CTA is host-tinted (web `applyHostTint`). No anti-misclick
 * gate on the TV (a couch remote, not a phone): buttons are live and focusable
 * immediately.
 *
 * Stateless: [results] from the coordinator's `showResults`, [hostColorIndex] the
 * current host's color slot; [onPlayAgain] = `remoteStartMatch()`, [onNewGame] =
 * `remoteReturnToLobby()`.
 *
 * Once this display's highscore board has a score ([highscores], web
 * `#results-screen.has-global`), the standings and the board's top 10 sit side by
 * side in two equal columns under their headings and the buttons shrink to a slim
 * row. There and with 5+ rows (web `.dense`) the wordmark stays, compact, so the
 * lists keep its height.
 */
@Composable
fun ResultsScreen(
    results: List<ResultCard>,
    hostColorIndex: Int?,
    onPlayAgain: () -> Unit,
    onNewGame: () -> Unit,
    modifier: Modifier = Modifier,
    highscores: List<HighscoreRow> = emptyList(),
) {
    val withBoard = highscores.isNotEmpty()
    // Where the round's column starts, for the corner badge below.
    var roundTop by remember { mutableFloatStateOf(Float.MAX_VALUE) }
    val sorted = remember(results) { results.sortedBy { it.rank ?: 999 } }
    val solo = sorted.size == 1
    val winnerGlow = sorted.firstOrNull()?.colorIndex
        ?.let { playerColor(it).copy(alpha = 0.08f) }
        ?: Color(0xFFFFD700).copy(alpha = 0.06f) // default gold #ffd700 @ 0.06

    val playAgainFocus = remember { FocusRequester() }
    // Buttons are live immediately — no anti-misclick gate on the TV. Grab D-pad
    // focus for the primary CTA on entry.
    LaunchedEffect(Unit) { playAgainFocus.requestFocus() }

    // Buttons fade in with the list (web .result-actions fade, matching the 0.4s
    // row stagger duration; no per-row delay). Reduce Motion shows them settled
    // (web results.css forces this gate open under prefers-reduced-motion).
    val reduceMotion = LocalReduceMotion.current
    val buttonsEnter = remember { Animatable(if (reduceMotion) 1f else 0f) }
    if (!reduceMotion) LaunchedEffect(Unit) { buttonsEnter.animateTo(1f, tween(400)) }

    // Baked once per size like the lobby vignette (see GlowCache): the drifting
    // pieces beneath damage the full screen every frame.
    BoxWithConstraints(modifier.fillMaxSize().radialGlow(winnerGlow, stop = 0.6f)) {
        val vp = Vp(maxWidth.value, maxHeight.value)
        // #results-list: rows share the ~57vh the title and buttons leave, capped at
        // 13.3vh / 11.3vw so 1-4 players don't balloon; gap 1.9vh. At 5+ rows
        // (web #results-screen.dense) the title shrinks and the list gets 62vh,
        // gap 1.1vh.
        val n = maxOf(1, sorted.size)
        val dense = n > 4
        val compact = dense || withBoard
        val listH = vp.hDp * if (dense) 0.62f else 0.57f
        // Beside the board: --col-w min(42vw, 75vh) per column, and each list sizes its
        // rows from its own count (boardRowH), with gaps of 0.14 rows.
        val colW = minOf(vp.wDp * 0.42f, vp.hDp * 0.75f)
        val gap: Float
        val rowH: Float
        if (withBoard) {
            rowH = boardRowH(sorted.size, colW, vp)
            gap = rowH * 0.14f
        } else {
            gap = vp.hDp * if (dense) 0.011f else 0.019f
            rowH = minOf(vp.hDp * 0.133f, vp.wDp * 0.113f, (listH - (n - 1) * gap) / n)
        }
        val standings: @Composable () -> Unit = {
            Column(verticalArrangement = Arrangement.spacedBy(gap.dp)) {
                sorted.forEachIndexed { i, res ->
                    // Keyed like LobbyScreen's PlayerGrid: late joiners append to `sorted` at
                    // runtime, and the key keeps each row's entrance Animatable with its player.
                    key(res.playerId) {
                        ResultRow(res = res, index = i, solo = solo, rowH = rowH, vp = vp)
                    }
                }
            }
        }
        Column(
            Modifier
                .fillMaxSize()
                .padding(horizontal = vp.vwDp(16f, 3f, 32f), vertical = (vp.hDp * 0.044f).dp),
            verticalArrangement = when {
                // Beside the board the bands spread over the height the lists leave.
                withBoard -> spaceEvenlyOver((vp.hDp * 0.04f).dp)
                compact -> Arrangement.spacedBy((vp.hDp * 0.04f).dp, Alignment.CenterVertically)
                else -> Arrangement.spacedBy(vp.vhDp(24f, 7.8f, 88f), Alignment.CenterVertically)
            },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // #results-screen h1 clamp(1.6rem, 6vmin, 4.4rem), compact clamp(1.4rem, 4.5vmin, 3.3rem)
            Wordmark(mainSize = if (compact) vp.vminSp(22.4f, 4.5f, 52.8f) else vp.vminSp(25.6f, 6f, 70.4f))

            if (withBoard) {
                // #results-body: both columns hang from the top, so the headings sit level.
                Row(horizontalArrangement = Arrangement.spacedBy((vp.wDp * 0.03f).dp)) {
                    Column(
                        Modifier
                            .width(colW.dp)
                            .onGloballyPositioned { roundTop = it.positionInRoot().y },
                        verticalArrangement = Arrangement.spacedBy((vp.hDp * 0.016f).dp),
                    ) {
                        BoardHead(stringResource(R.string.leaderboard_round), vp)
                        standings()
                    }
                    HighscoreBoard(highscores, standings = results.size, colW = colW, vp = vp)
                }
            } else {
                Box(Modifier.width(minOf(vp.wDp * 0.9f, vp.hDp * 1.05f).dp)) { standings() } // min(90vw, 105vh)
            }

            Row(
                Modifier.graphicsLayer {
                    alpha = buttonsEnter.value
                    // No offscreen buffer (see LobbyScreen's EntranceBand): PLAY AGAIN
                    // is focused during this fade and its ring + 1.06 scale overflow
                    // the Row bounds, which the Auto strategy's alpha buffer clips.
                    compositingStrategy = CompositingStrategy.ModulateAlpha
                },
                horizontalArrangement = Arrangement.spacedBy(vp.vwDp(12.8f, 1.5f, 24f)),
            ) {
                // Beside the board the buttons shrink to a slim row: min-width 13vw,
                // padding 1.4vh 1.5vw, font max(0.75rem, 1.6vh).
                val btnFont = if (withBoard) maxOf(vp.px(12f).value, vp.hDp * 0.016f).sp else vp.vhSp(17.6f, 2.4f, 27.2f)
                val btnPadding = if (withBoard) {
                    PaddingValues(horizontal = (vp.wDp * 0.015f).dp, vertical = (vp.hDp * 0.014f).dp)
                } else {
                    PaddingValues(horizontal = vp.vwDp(24f, 3f, 48f), vertical = vp.vhDp(14.4f, 2f, 27.2f))
                }
                val btnMinW = if (withBoard) (vp.wDp * 0.13f).dp else vp.vhDp(260f, 34f, 420f)
                ChromeButton(
                    text = stringResource(R.string.play_again),
                    primary = true,
                    tint = hostTint(hostColorIndex), // web tints the primary CTA with the host color (applyHostTint)
                    focusRequester = playAgainFocus,
                    fontSize = btnFont,
                    contentPadding = btnPadding,
                    minWidth = btnMinW,
                    onClick = onPlayAgain,
                )
                ChromeButton(
                    text = stringResource(R.string.new_game),
                    primary = false,
                    tint = Tokens.accentPrimary,
                    fontSize = btnFont,
                    contentPadding = btnPadding,
                    minWidth = btnMinW,
                    onClick = onNewGame,
                )
            }
        }

        // Triad corner badge, placed and faded exactly like the lobby's. At the TV
        // overscan inset it sits further in than the web's, so the round's heading
        // beside a tall board or round would run under it: then it stays out.
        val overscan = Theme.Size.tvOverscan.toFloat()
        val badgeSize = vp.vminDp(40f, 6.4f, 80f)
        val badgeBottom = with(LocalDensity.current) { ((vp.hDp * overscan).dp + badgeSize).toPx() }
        if (!withBoard || roundTop >= badgeBottom) {
            BadgeFadeIn(
                Modifier
                    .align(Alignment.TopStart)
                    .padding(top = (vp.hDp * overscan).dp, start = (vp.wDp * overscan).dp),
            ) {
                TriadMark(Modifier.size(badgeSize))
            }
        }
    }
}

/**
 * One standings row: the lobby player card's tonal fill (no shadow), with
 * everything sized off the row height [rowH] (web `--row-h`).
 */
@Composable
private fun ResultRow(res: ResultCard, index: Int, solo: Boolean, rowH: Float, vp: Vp) {
    val shape = RoundedCornerShape(Tokens.radiusCard) // .result-row 20px (A2)
    // Hoisted so they can be used inside non-composable lambdas / branches below.
    val lateJoinerRank = stringResource(R.string.late_joiner_rank) // DisplayUI '–' rank
    val playerFallback = stringResource(R.string.player)
    val playerCol = res.colorIndex?.let { playerColor(it) }
    val font = maxOf(vp.px(16f).value, vp.hDp * 0.025f, rowH * 0.36f) // max(1rem, 2.5vh, row-h*0.36)
    val statsFont = font * 0.72f // .result-stats 0.72em

    // Stagger entrance: fade + slide up, delay 0.2 + i*0.08 s. Reduce Motion
    // renders the row settled (decorative entrance).
    val reduceMotion = LocalReduceMotion.current
    val enter = remember(index) { Animatable(if (reduceMotion) 1f else 0f) }
    if (!reduceMotion) LaunchedEffect(index) {
        delay((200L + index * 80L))
        enter.animateTo(1f, tween(400))
    }

    val base = Modifier
        .fillMaxWidth()
        .height(rowH.dp)
        .graphicsLayer {
            alpha = enter.value * if (res.newPlayer) 0.75f else 1f
            translationY = (1f - enter.value) * 7.5.dp.toPx()
        }

    // Late joiners get the recessed socket treatment (.result-row--joining)
    // instead of the tonal card.
    val card = if (res.newPlayer) {
        base
            .clip(shape)
            .background(Tokens.socketEmpty, shape)
            .border(0.5.dp, Tokens.hairlineFaint, shape)
    } else {
        base
            .clip(shape)
            .background(Tokens.tonalCard(playerCol ?: Tokens.bgCardSoft), shape)
    }

    Row(
        card.padding(horizontal = (rowH * 0.25f).dp),
        horizontalArrangement = Arrangement.spacedBy((rowH * 0.22f).dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!solo) {
            Text(
                text = if (res.newPlayer) lateJoinerRank else res.rank?.toString().orEmpty(),
                style = AppType.resultRank.copy(
                    fontSize = font.sp,
                    color = playerCol ?: Tokens.textSecondary,
                    fontFeatureSettings = "tnum",
                ),
                textAlign = TextAlign.Center,
                modifier = Modifier.widthIn(min = (font * 1.1f).dp),
            )
        }
        // .result-info: one baseline-aligned line, the name takes the room and
        // lines/level sit at the right end (gap 1.2em, 1.5em between the stats).
        Row(Modifier.weight(1f)) {
            Text(
                text = res.name.ifEmpty { playerFallback },
                // .result-name: the lobby card's identity-name recipe
                style = AppType.cardName.copy(fontSize = font.sp, color = playerCol ?: Tokens.textPrimary),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                autoSize = fitName(font),
                modifier = Modifier.weight(1f).alignByBaseline(),
            )
            val stats = if (res.newPlayer) {
                listOf(stringResource(R.string.new_player))
            } else {
                val lines = res.lines ?: 0
                listOf(
                    pluralStringResource(R.plurals.n_lines, lines, lines),
                    stringResource(R.string.level_n, res.level ?: 1),
                )
            }
            stats.forEachIndexed { i, text ->
                Text(
                    text = text,
                    style = AppType.resultStats.copy(
                        fontSize = statsFont.sp,
                        color = Tokens.textSecondary,
                        fontFeatureSettings = "tnum",
                    ),
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier
                        .alignByBaseline()
                        .padding(start = if (i == 0) (font * 1.2f).dp else (statsFont * 1.5f).dp),
                )
            }
        }
    }
}

/** A column heading (web `.board-head h2`): HUD caps, primary text. */
@Composable
private fun BoardHead(text: String, vp: Vp) {
    val size = maxOf(vp.px(12.8f).value, vp.hDp * 0.02f) // max(0.8rem, 2vh)
    Text(
        text = text.uppercase(),
        style = AppType.boardHead.copy(fontSize = size.sp, color = Tokens.textPrimary),
        maxLines = 1,
        // The web pads the heading like the board labels' underline.
        modifier = Modifier.padding(bottom = (size * 0.2f).dp + vp.px(2f)),
    )
}

/** The web name fitter: a name that overflows its room shrinks, to 0.6 of [font]; past that the ellipsis. */
private fun fitName(font: Float) = TextAutoSize.StepBased(minFontSize = (font * 0.6f).sp, maxFontSize = font.sp)

/** CSS `justify-content: space-evenly` with a `gap`: [gap] between the children, the free height shared equally around them. */
private fun spaceEvenlyOver(gap: Dp) = object : Arrangement.Vertical {
    override val spacing = gap
    override fun Density.arrange(totalSize: Int, sizes: IntArray, outPositions: IntArray) {
        val g = gap.roundToPx()
        val share = maxOf(0, totalSize - sizes.sum() - g * (sizes.size - 1)) / (sizes.size + 1)
        var y = share
        sizes.forEachIndexed { i, size ->
            outPositions[i] = y
            y += size + g + share
        }
    }
}

/**
 * A list's row height beside the board (web `#results-list` / `#global-board-list`
 * in `.has-global`): [count] rows and count-1 gaps of 0.14 rows in --board-h 62vh,
 * capped at 13.3vh and the regular card's proportion (col/7.9) so long names fit.
 */
private fun boardRowH(count: Int, colW: Float, vp: Vp): Float =
    minOf(vp.hDp * 0.133f, colW / 7.9f, vp.hDp * 0.62f / (maxOf(count, 1) * 1.14f - 0.14f))

/**
 * The local highscore board (web `#global-board`): the names it holds, best first,
 * its rows sized from their count like the standings'. No empty slots: those are AirConsole's.
 *
 * It enters after the [standings] rows (web `globalBoardLead`): the heading and
 * first row a beat after the last standing, then its rows 60ms apart.
 */
@Composable
private fun HighscoreBoard(entries: List<HighscoreRow>, standings: Int, colW: Float, vp: Vp) {
    val rowH = boardRowH(entries.size, colW, vp)
    val gap = rowH * 0.14f
    val leadMs = 200L + standings * 80L + 120L
    val reduceMotion = LocalReduceMotion.current
    val headEnter = remember { Animatable(if (reduceMotion) 1f else 0f) }
    if (!reduceMotion) LaunchedEffect(Unit) {
        delay(leadMs)
        headEnter.animateTo(1f, tween(400))
    }
    Column(Modifier.width(colW.dp), verticalArrangement = Arrangement.spacedBy((vp.hDp * 0.016f).dp)) {
        Box(
            Modifier.graphicsLayer {
                alpha = headEnter.value
                translationY = (1f - headEnter.value) * 7.5.dp.toPx()
            },
        ) {
            BoardHead(stringResource(R.string.leaderboard_heading), vp)
        }
        Column(verticalArrangement = Arrangement.spacedBy(gap.dp)) {
            entries.forEachIndexed { i, e -> HighscoreBoardRow(e, delayMs = leadMs + i * 60L, rowH = rowH, vp = vp) }
        }
    }
}

/** CSS ease-in-out, per keyframe segment like the web's newBestGlow. */
private val EaseInOut = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)

/**
 * One board row: the results row's tonal card, this round's entries in their
 * player's colour. A new #1 carries
 * the "New best" pill and glows twice as it lands (web `.new-best`).
 */
@Composable
private fun HighscoreBoardRow(entry: HighscoreRow, delayMs: Long, rowH: Float, vp: Vp) {
    val shape = RoundedCornerShape(Tokens.radiusCard)
    val playerCol = entry.colorIndex?.let { playerColor(it) }
    val font = maxOf(vp.px(16f).value, vp.hDp * 0.025f, rowH * 0.36f) // max(1rem, 2.5vh, row-h*0.36)
    val statsFont = font * 0.72f
    val reduceMotion = LocalReduceMotion.current
    val enter = remember { Animatable(if (reduceMotion) 1f else 0f) }
    if (!reduceMotion) LaunchedEffect(Unit) {
        delay(delayMs)
        enter.animateTo(1f, tween(400))
    }
    // newBestGlow 1.3s, twice, 0.6s after the row lands: a 0.35vh ring and a 2.6vh
    // glow in the player's colour, peaking 45% in.
    val glow = remember { Animatable(0f) }
    val best = entry.best
    if (best && !reduceMotion) LaunchedEffect(Unit) {
        delay(delayMs + 600L)
        repeat(2) {
            glow.snapTo(0f)
            glow.animateTo(1f, tween(1300, easing = LinearEasing))
        }
        glow.snapTo(0f)
    }
    val glowCol = playerCol ?: Tokens.accentPrimary

    val base = Modifier
        .fillMaxWidth()
        .height(rowH.dp)
        .graphicsLayer {
            alpha = enter.value
            translationY = (1f - enter.value) * 7.5.dp.toPx()
        }
        .drawBehind {
            val p = glow.value
            val k = if (p < 0.45f) EaseInOut.transform(p / 0.45f) else EaseInOut.transform((1f - p) / 0.55f)
            if (k <= 0f) return@drawBehind
            val r = Tokens.radiusCard.toPx()
            val spread = (vp.hDp * 0.0035f).dp.toPx()
            val blur = (vp.hDp * 0.026f).dp.toPx()
            drawIntoCanvas { c ->
                val paint = android.graphics.Paint().apply {
                    isAntiAlias = true
                    color = glowCol.copy(alpha = 0.55f * k).toArgb()
                    maskFilter = BlurMaskFilter(blur * 0.85f, BlurMaskFilter.Blur.NORMAL)
                }
                c.nativeCanvas.drawRoundRect(0f, 0f, size.width, size.height, r, r, paint)
            }
            drawRoundRect(
                color = glowCol.copy(alpha = k),
                topLeft = Offset(-spread, -spread),
                size = Size(size.width + 2 * spread, size.height + 2 * spread),
                cornerRadius = CornerRadius(r + spread),
            )
        }
    val card = base.clip(shape).background(Tokens.tonalCard(playerCol ?: Tokens.bgCardSoft), shape)

    Row(
        card.padding(horizontal = (rowH * 0.25f).dp),
        horizontalArrangement = Arrangement.spacedBy((rowH * 0.22f).dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = entry.rank.toString(),
            style = AppType.resultRank.copy(
                fontSize = font.sp,
                color = playerCol ?: Tokens.textSecondary,
                fontFeatureSettings = "tnum",
            ),
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(min = (font * 1.5f).dp), // room for "10", so the names line up
        )
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = entry.name,
                style = AppType.cardName.copy(
                    fontSize = font.sp,
                    color = playerCol ?: Tokens.textPrimary,
                ),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                autoSize = fitName(font),
                modifier = Modifier.weight(1f).alignByBaseline(),
            )
            if (best) {
                val tag = font * 0.6f
                Text(
                    text = stringResource(R.string.leaderboard_new_best).uppercase(),
                    style = AppType.bestTag.copy(fontSize = tag.sp, color = Tokens.btnPrimaryText),
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier
                        .padding(start = (font * 1.2f).dp)
                        .background(glowCol, RoundedCornerShape(50))
                        .padding(start = (tag * 0.6f).dp, end = (tag * 0.6f).dp, top = (tag * 0.35f).dp, bottom = (tag * 0.3f).dp),
                )
            }
            Text(
                text = pluralStringResource(R.plurals.n_lines, entry.lines, entry.lines),
                style = AppType.resultStats.copy(
                    fontSize = statsFont.sp,
                    color = Tokens.textSecondary,
                    fontFeatureSettings = "tnum",
                ),
                maxLines = 1,
                softWrap = false,
                modifier = Modifier.alignByBaseline().padding(start = (font * 1.2f).dp),
            )
        }
    }
}

@Preview(widthDp = 960, heightDp = 540)
@Composable
private fun ResultsPreview() {
    ResultsScreen(
        results = listOf(
            ResultCard(0, 1, "ALEX", 0, 12, 4),
            ResultCard(1, 2, "SAM", 4, 8, 3),
            ResultCard(2, null, "JORDAN", 6, null, null, newPlayer = true),
        ),
        hostColorIndex = 0,
        onPlayAgain = {},
        onNewGame = {},
    )
}
