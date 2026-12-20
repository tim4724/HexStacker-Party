package com.hexstacker.tv.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hexstacker.core.UiModel
import com.hexstacker.tv.R
import kotlinx.coroutines.delay

/**
 * Results (web `renderResults` / `#results-screen`) over the engine's picture: the
 * winner's name as the title in their colour, the standings, and Play again + New
 * game. The winner's piece and confetti sit in the margins beside the standings.
 * The Play again primary CTA is host-tinted (web `applyHostTint`). No anti-misclick
 * gate on the TV (a couch remote, not a phone): buttons are live and focusable
 * immediately.
 *
 * Once this display's highscore board has a score (web
 * `#results-screen.has-global`), the standings and the board's top 10 sit side by
 * side in two equal columns under their headings and the buttons shrink to a slim
 * row, with the confetti all over the screen and showing softly through the lists.
 * There and with 5+ rows (web `.dense`) the title grows and the bands tighten.
 */
@Composable
fun ResultsScreen(
    results: UiModel.Results,
    hostColor: Int?,
    onPlayAgain: () -> Unit,
    onNewGame: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val rows = results.rows
    val highscores = results.highscores
    val withBoard = highscores.isNotEmpty()
    val solo = results.solo
    val winner = results.winner

    val playAgainFocus = remember { FocusRequester() }
    // Buttons are live immediately: no anti-misclick gate on the TV. Grab D-pad
    // focus for the primary CTA on entry.
    LaunchedEffect(Unit) { playAgainFocus.requestFocus() }

    // Buttons fade in with the list (web #results-buttons fadeIn .4s). Reduce
    // Motion shows them settled.
    val reduceMotion = LocalReduceMotion.current
    val buttonsEnter = remember { Animatable(if (reduceMotion) 1f else 0f) }
    if (!reduceMotion) LaunchedEffect(Unit) { buttonsEnter.animateTo(1f, tween(400)) }

    // Transparent: the boards fade out and the winner's tiles fly in the engine's picture.
    BoxWithConstraints(modifier.fillMaxSize()) {
        val vp = Vp(maxWidth.value, maxHeight.value)
        // #results-list: rows share the 57vh the title and buttons leave, capped at
        // 13.3vh / 11.3vw so 1-4 players don't balloon; gap 1.9vh. At 5+ rows
        // (web #results-screen.dense) the list gets 62vh, gap 1.1vh.
        val n = maxOf(1, rows.size)
        val dense = n > 4
        val listH = vp.hDp * if (dense) 0.62f else 0.57f
        // Beside the board: --col-w min(42vw, 75vh) per column, and each list sizes its
        // rows from its own count (boardRowH), with gaps of 0.14 rows.
        val colW = minOf(vp.wDp * 0.42f, vp.hDp * 0.75f)
        val bodyGap = vp.wDp * 0.03f // #results-body gap 3vw
        // --standings-width: what the winner's confetti keeps clear.
        val standingsW = if (withBoard) 2f * colW + bodyGap else minOf(vp.wDp * 0.9f, vp.hDp * 1.05f)
        val gap: Float
        val rowH: Float
        if (withBoard) {
            rowH = boardRowH(rows.size, colW, vp)
            gap = rowH * 0.14f
        } else {
            gap = vp.hDp * if (dense) 0.011f else 0.019f
            rowH = minOf(vp.hDp * 0.133f, vp.wDp * 0.113f, (listH - (n - 1) * gap) / n)
        }

        // #round-winner: "{name} wins!" in the winner's colour; a lone player's title
        // is just their name.
        val winnerName = winner?.name?.ifEmpty { stringResource(R.string.player) }.orEmpty()
        val title = if (solo) winnerName else stringResource(R.string.round_winner, winnerName)
        val titleStyle = AppType.resultsTitle.lineBox(1.12f).copy(
            // clamp(1.6rem, 6vmin, 4.4rem); dense / beside the board min(7vw, 7.8vh)
            fontSize = if (dense || withBoard) vp.vhvw(7.8f, 7f).sp else vp.vminSp(25.6f, 6f, 70.4f),
            color = winner?.color?.let { playerColor(it) } ?: Color(0xFFFFD700),
        )

        // Only a won round celebrates: more than one row, and the top one ranked
        // first (a lone player, or a round of late joiners, has no winner).
        val winnerColor = winner?.color?.takeIf { !solo && rows.first().rank == 1 }
        if (winnerColor != null) {
            if (withBoard) {
                // .wide-winner: the upper pieces reach 22% in from either edge, so a
                // title past 55% of the width takes their place.
                val titleWidth = rememberTextMeasurer().measure(title, titleStyle, softWrap = false, maxLines = 1).size.width
                HighscoreConfetti(winnerColor, upperPieces = titleWidth <= constraints.maxWidth * 0.55f)
            } else {
                WinnerConfetti(winnerColor, standingsW.dp)
            }
        }

        val standings: @Composable () -> Unit = {
            Column(
                // #results-list beside the board: the confetti shows softly through.
                if (withBoard) Modifier.background(Tokens.bgPrimary.copy(alpha = 0.5f)) else Modifier,
                verticalArrangement = Arrangement.spacedBy(gap.dp),
            ) {
                rows.forEachIndexed { i, row ->
                    // Keyed like LobbyScreen's PlayerGrid: late joiners append at
                    // runtime, and the key keeps each row's entrance Animatable with its player.
                    key(row.id) {
                        ResultRow(
                            row = row,
                            index = i,
                            solo = solo,
                            rowH = rowH,
                            card = if (withBoard) Tokens.bgCard.copy(alpha = 0.6f) else Tokens.bgCard,
                            vp = vp,
                        )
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
                dense -> Arrangement.spacedBy((vp.hDp * 0.04f).dp, Alignment.CenterVertically)
                else -> Arrangement.spacedBy(vp.vhDp(24f, 7.8f, 88f), Alignment.CenterVertically)
            },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = title,
                style = titleStyle,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .widthIn(max = (vp.wDp * 0.89f).dp)
                    .then(
                        // Keeps the confetti off the title: a box .12em taller than the
                        // line on both sides, and box-shadow 0 0 1.5vw 1vw.
                        if (withBoard) {
                            val box = GenericShape { size, _ ->
                                val more = size.height / 1.12f * 0.12f
                                addRect(Rect(0f, -more, size.width, size.height + more))
                            }
                            Modifier
                                .dropShadow(
                                    box,
                                    Shadow(radius = (vp.wDp * 0.015f).dp, color = Tokens.bgPrimary, spread = (vp.wDp * 0.01f).dp),
                                )
                                .background(Tokens.bgPrimary, box)
                        } else {
                            Modifier
                        },
                    ),
            )

            if (withBoard) {
                // #results-body: both columns hang from the top, so the headings sit level.
                Row(horizontalArrangement = Arrangement.spacedBy(bodyGap.dp)) {
                    Column(
                        Modifier.width(colW.dp),
                        verticalArrangement = Arrangement.spacedBy((vp.hDp * 0.016f).dp),
                    ) {
                        BoardHead(stringResource(R.string.leaderboard_round), vp)
                        standings()
                    }
                    HighscoreBoard(highscores, standings = rows.size, colW = colW, vp = vp)
                }
            } else {
                Box(Modifier.width(standingsW.dp)) { standings() }
            }

            Row(
                Modifier.graphicsLayer {
                    alpha = buttonsEnter.value
                    // No offscreen buffer (see LobbyScreen's EntranceBand): Play again
                    // is focused during this fade and its ring + 1.06 scale overflow
                    // the Row bounds, which the Auto strategy's alpha buffer clips.
                    compositingStrategy = CompositingStrategy.ModulateAlpha
                },
                horizontalArrangement = Arrangement.spacedBy(vp.vwDp(12.8f, 1.5f, 24f)),
            ) {
                // Beside the board the buttons shrink to a slim row: min-width 16vw,
                // padding 1.7vh 2vw, font max(0.75rem, 2.9vh).
                val btnFont = if (withBoard) maxOf(vp.px(12f).value, vp.hDp * 0.029f).sp else vp.vhSp(17.6f, 2.4f, 27.2f)
                val btnPadding = if (withBoard) {
                    PaddingValues(horizontal = (vp.wDp * 0.02f).dp, vertical = (vp.hDp * 0.017f).dp)
                } else {
                    PaddingValues(horizontal = vp.vwDp(24f, 3f, 48f), vertical = vp.vhDp(14.4f, 2f, 27.2f))
                }
                val btnMinW = if (withBoard) (vp.wDp * 0.16f).dp else vp.vhDp(260f, 34f, 420f)
                ChromeButton(
                    text = webLabel(R.string.play_again),
                    primary = true,
                    tint = hostTint(hostColor), // web tints the primary CTA with the host color (applyHostTint)
                    focusRequester = playAgainFocus,
                    fontSize = btnFont,
                    contentPadding = btnPadding,
                    minWidth = btnMinW,
                    onClick = onPlayAgain,
                )
                ChromeButton(
                    text = webLabel(R.string.new_game),
                    primary = false,
                    tint = Tokens.accentPrimary,
                    fontSize = btnFont,
                    contentPadding = btnPadding,
                    minWidth = btnMinW,
                    onClick = onNewGame,
                )
            }
        }
    }
}

/** A row's font: max(1rem, 2.5vh, row-h * 0.36). Everything in a row scales off it. */
private fun rowFont(rowH: Float, vp: Vp): Float = maxOf(vp.px(16f).value, vp.hDp * 0.025f, rowH * 0.36f)

/**
 * One standings row (web `.result-row`): a neutral [card] whose name carries the
 * player's colour, with everything sized off the row height [rowH] (web `--row-h`).
 */
@Composable
private fun ResultRow(row: UiModel.Row, index: Int, solo: Boolean, rowH: Float, card: Color, vp: Vp) {
    val shape = RoundedCornerShape(Tokens.radiusCard) // .result-row 20px
    val font = rowFont(rowH, vp)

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
            alpha = enter.value * if (row.joining) 0.75f else 1f
            translationY = (1f - enter.value) * 5.dp.toPx() // resultRowIn translateY(10px)
        }
        .clip(shape)

    // Late joiners get the recessed socket treatment (.result-row--joining)
    // instead of the card.
    val box = if (row.joining) {
        base.background(Tokens.socketEmpty, shape).border(0.5.dp, Tokens.hairlineFaint, shape)
    } else {
        base.background(card, shape)
    }

    Row(
        box.padding(horizontal = (rowH * 0.25f).dp),
        horizontalArrangement = Arrangement.spacedBy((rowH * 0.22f).dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!solo) {
            RowRank(
                text = if (row.joining) stringResource(R.string.late_joiner_rank) else row.rank?.toString().orEmpty(),
                font = font,
                minEm = 1.1f,
            )
        }
        // .result-info: one baseline-aligned line, the name takes the room and
        // lines/level sit at the right end.
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy((font * 0.5f).dp)) {
            RowName(row.name.ifEmpty { stringResource(R.string.player) }, row.color, font)
            if (row.joining) {
                RowStat(stringResource(R.string.new_player), font)
            } else {
                val lines = row.lines ?: 0
                // .result-stats gap 1em of its own font, less the .5em the row adds.
                RowStat(pluralStringResource(R.plurals.n_lines, lines, lines), font)
                RowStat(
                    stringResource(R.string.level_n, row.level ?: 1),
                    font,
                    Modifier.padding(start = (font * (STATS_EM - 0.5f)).dp),
                )
            }
        }
    }
}

/** .result-stats: 0.72em of the row font. */
private const val STATS_EM = 0.72f

/** The rank ordinal (.result-rank): tabular, centred in a column [minEm] wide. */
@Composable
private fun RowRank(text: String, font: Float, minEm: Float) {
    Text(
        text = text,
        style = AppType.resultRank.copy(fontSize = font.sp, color = Tokens.textSecondary, fontFeatureSettings = "tnum"),
        textAlign = TextAlign.Center,
        modifier = Modifier.widthIn(min = (font * minEm).dp),
    )
}

/** The name (.result-name): the player's colour, shrinking to fit like the web's name
 *  fitter, then the ellipsis. */
@Composable
private fun RowScope.RowName(name: String, color: Int?, font: Float) {
    Text(
        text = name,
        style = AppType.resultName.lineBox(1.1f).copy(color = color?.let { playerColor(it) } ?: Tokens.textPrimary),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        autoSize = TextAutoSize.StepBased(minFontSize = (font * NAME_FIT_MIN_SCALE).sp, maxFontSize = font.sp),
        modifier = Modifier.weight(1f).alignByBaseline(),
    )
}

/** "30 lines" / "Level 4" (.result-stats), on the name's baseline. */
@Composable
private fun RowScope.RowStat(text: String, font: Float, modifier: Modifier = Modifier) {
    Text(
        text = text,
        style = AppType.resultStats.copy(fontSize = (font * STATS_EM).sp, color = Tokens.textSecondary, fontFeatureSettings = "tnum"),
        maxLines = 1,
        softWrap = false,
        modifier = modifier.alignByBaseline(),
    )
}

/** A column heading (web `.board-head`): the label over a 2px card-coloured rule, clear of the confetti. */
@Composable
private fun BoardHead(text: String, vp: Vp) {
    val size = maxOf(vp.px(13.6f).value, vp.hDp * 0.0325f) // max(.85rem, 3.25vh)
    val rule = vp.px(2f)
    Column(Modifier.background(Tokens.bgPrimary)) {
        Text(
            text = text,
            style = AppType.boardHead.copy(fontSize = size.sp, color = Tokens.textPrimary),
            maxLines = 1,
            // h2 padding-bottom calc(.2em + 2px), then the head's own .35em
            modifier = Modifier.padding(bottom = (size * 0.55f).dp + rule),
        )
        Box(Modifier.fillMaxWidth().height(rule).background(Tokens.bgCard))
    }
}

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
 * in `.has-global`): [count] rows and count-1 gaps of 0.14 rows in --board-h 54vh,
 * capped at 13.3vh and the regular card's proportion (col/7.9) so long names fit.
 */
private fun boardRowH(count: Int, colW: Float, vp: Vp): Float =
    minOf(vp.hDp * 0.133f, colW / 7.9f, vp.hDp * 0.54f / (maxOf(count, 1) * 1.14f - 0.14f))

/**
 * The local highscore board (web `#global-board`): the names it holds, best first,
 * its rows sized from their count like the standings'. No empty slots: those are AirConsole's.
 *
 * It enters after the [standings] rows (web `globalBoardLead`): the heading and
 * first row a beat after the last standing, then its rows 60ms apart.
 */
@Composable
private fun HighscoreBoard(entries: List<UiModel.Highscore>, standings: Int, colW: Float, vp: Vp) {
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
                translationY = (1f - headEnter.value) * 5.dp.toPx()
            },
        ) {
            BoardHead(stringResource(R.string.local_scores), vp)
        }
        Column(
            Modifier.background(Tokens.bgPrimary.copy(alpha = 0.72f)), // #global-board-list
            verticalArrangement = Arrangement.spacedBy(gap.dp),
        ) {
            entries.forEachIndexed { i, e -> HighscoreBoardRow(e, delayMs = leadMs + i * 60L, rowH = rowH, vp = vp) }
        }
    }
}

/**
 * One board row. Only the standings are cards: a highscore sits on the bare
 * background, this round's entries in their player's colour. A new #1 gets the sun
 * wash and the "New best" pill (web `.new-best`).
 */
@Composable
private fun HighscoreBoardRow(entry: UiModel.Highscore, delayMs: Long, rowH: Float, vp: Vp) {
    val shape = RoundedCornerShape(Tokens.radiusCard)
    val font = rowFont(rowH, vp)
    val reduceMotion = LocalReduceMotion.current
    val enter = remember { Animatable(if (reduceMotion) 1f else 0f) }
    if (!reduceMotion) LaunchedEffect(Unit) {
        delay(delayMs)
        enter.animateTo(1f, tween(400))
    }

    Row(
        Modifier
            .fillMaxWidth()
            .height(rowH.dp)
            .graphicsLayer {
                alpha = enter.value
                translationY = (1f - enter.value) * 5.dp.toPx()
            }
            .then(if (entry.best) Modifier.background(Tokens.sun.copy(alpha = 0.11f), shape) else Modifier)
            .padding(horizontal = (rowH * 0.25f).dp),
        horizontalArrangement = Arrangement.spacedBy((rowH * 0.22f).dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RowRank(entry.rank.toString(), font, minEm = 1.5f) // room for "10", so the names line up
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy((font * 0.5f).dp)) {
            RowName(entry.name, entry.color, font)
            if (entry.best) {
                val tag = font * 0.69f // .global-board-best
                Text(
                    text = stringResource(R.string.leaderboard_new_best),
                    style = AppType.bestTag.copy(fontSize = tag.sp, color = Tokens.ink),
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier
                        .align(Alignment.CenterVertically)
                        .background(Tokens.sun, RoundedCornerShape(percent = 50))
                        .padding(horizontal = (tag * 0.78f).dp, vertical = (tag * 0.3f).dp),
                )
            }
            RowStat(pluralStringResource(R.plurals.n_lines, entry.lines, entry.lines), font)
        }
    }
}

@Preview(widthDp = 960, heightDp = 540)
@Composable
private fun ResultsPreview() {
    ResultsScreen(
        results = UiModel.Results(
            solo = false,
            winner = UiModel.Winner("Alex", 0),
            rows = listOf(
                UiModel.Row(1, 1, "Alex", 0, 12, 4, joining = false),
                UiModel.Row(2, 2, "Sam", 4, 8, 3, joining = false),
                UiModel.Row(null, 3, "Jordan", 6, null, null, joining = true),
            ),
            highscores = emptyList(),
        ),
        hostColor = 0,
        onPlayAgain = {},
        onNewGame = {},
    )
}
