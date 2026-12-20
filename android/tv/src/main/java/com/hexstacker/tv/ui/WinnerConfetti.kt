package com.hexstacker.tv.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.Dp
import kotlin.math.min

/** One scrap: % across, % down, angle, tile colour. Angle 0 marks a small hexagon
 *  among the tilted strips. */
private class Scrap(val x: Float, val y: Float, val degrees: Float, val tile: Int)

private fun scraps(vararg v: Float) =
    v.toList().chunked(4) { (x, y, degrees, tile) -> Scrap(x, y, degrees, tile.toInt()) }

/** The web's `WINNER_CONFETTI` (DisplayUI.js), left side then right, in % of the side. */
private val WINNER_CONFETTI = listOf(
    scraps(
        32f, 27f, 0f, 3f, 71f, 13f, 10f, 4f, 66f, 65f, -35f, 2f, 86f, 77f, 0f, 3f,
        33f, 78f, 9f, 6f, 81f, 21f, -18f, 6f, 37f, 56f, -24f, 4f, 79f, 31f, 0f, 4f,
    ),
    scraps(
        16f, 23f, 30f, 3f, 63f, 61f, -9f, 4f, 44f, 19f, 7f, 2f, 14f, 75f, -10f, 2f,
        37f, 69f, 0f, 6f, 67f, 81f, -18f, 3f, 30f, 51f, 20f, 6f, 79f, 54f, 0f, 4f,
    ),
)

/** The web's `HIGHSCORE_CONFETTI`, in % of the screen. */
private val HIGHSCORE_CONFETTI = scraps(
    6f, 9f, 21f, 2f, 12f, 16f, 0f, 6f, 24f, 5f, -27f, 4f, 31f, 13f, 16f, 3f,
    69f, 14f, -27f, 4f, 75f, 6f, 0f, 6f, 89f, 15f, 19f, 2f,
    3f, 26f, 0f, 4f, 4f, 43f, -17f, 6f, 2f, 60f, 21f, 2f, 5f, 74f, 0f, 3f,
    49.5f, 23f, -19f, 6f, 50.3f, 36f, 0f, 2f, 50.5f, 49f, -14f, 3f, 49.6f, 61f, 27f, 4f,
    97f, 31f, -16f, 3f, 96f, 47f, 0f, 6f, 98f, 63f, 17f, 4f, 95f, 76f, -21f, 2f,
    24f, 31f, -25f, 2f, 33f, 37f, 0f, 6f, 19f, 44f, 13f, 4f, 28f, 51f, 32f, 3f,
    21f, 57f, -27f, 4f, 34f, 64f, 16f, 2f, 16f, 77f, 17f, 6f, 29f, 79f, 0f, 4f,
    72f, 33f, 23f, 4f, 84f, 41f, -19f, 3f, 65f, 46f, 0f, 2f, 77f, 51f, 31f, 6f,
    69f, 59f, -14f, 3f, 83f, 65f, 0f, 4f, 64f, 64f, 22f, 6f, 75f, 76f, -27f, 2f,
    6f, 87f, -23f, 4f, 14f, 94f, 0f, 2f, 27f, 92f, 23f, 3f, 73f, 88f, 0f, 6f,
    75f, 95f, -18f, 2f, 86f, 86f, 24f, 4f, 92f, 91f, 0f, 3f,
)

/** One of the winner's pieces (display.css `.winner-confetti svg`): as wide as the
 *  smaller of a share of the width and a share of the height, centred at a point,
 *  turned. */
private class WinnerPiece(val ofWidth: Float, val ofHeight: Float, val x: Float, val y: Float, val degrees: Float)

/** Two per side, in shares of the side's width. */
private val SIDE_PIECES = listOf(
    listOf(WinnerPiece(0.65f, 0.24f, 0.50f, 0.40f, -17f), WinnerPiece(0.30f, 0.11f, 0.73f, 0.87f, 43f)),
    listOf(WinnerPiece(0.65f, 0.24f, 0.50f, 0.37f, 107f), WinnerPiece(0.26f, 0.10f, 0.21f, 0.13f, -70f)),
)

/** Beside two lists: two above them and two below, in shares of the screen. */
private val UPPER_PIECES = listOf(
    WinnerPiece(0.12f, 0.16f, 0.17f, 0.10f, -17f), WinnerPiece(0.09f, 0.12f, 0.82f, 0.10f, -70f),
)
private val LOWER_PIECES = listOf(
    WinnerPiece(0.11f, 0.11f, 0.80f, 0.93f, 107f), WinnerPiece(0.09f, 0.12f, 0.22f, 0.91f, 43f),
)

/**
 * The winner's celebration beside the standings (web `.winner-confetti`): in each of
 * the two margins left by [standingsWidth], the lobby piece of colour [slot] twice
 * (large and small, plain faces in the player's colour) among eight scraps in tile
 * colours. Static, drawn behind the results content.
 */
@Composable
fun WinnerConfetti(slot: Int, standingsWidth: Dp) {
    val cells = PieceShapes.playerPieceCells(slot) ?: return
    Canvas(Modifier.fillMaxSize()) {
        val sideW = (size.width - standingsWidth.toPx()) / 2f
        val h = size.height
        for (side in 0..1) {
            val x0 = if (side == 0) 0f else size.width - sideW
            for (piece in SIDE_PIECES[side]) drawWinnerPiece(piece, cells, slot, x0, sideW)
            // A hexagon min(8%, 2.6vh) wide, a strip min(5%, 1vh).
            for (s in WINNER_CONFETTI[side]) {
                val w = if (s.degrees == 0f) min(0.08f * sideW, 0.026f * h) else min(0.05f * sideW, 0.01f * h)
                val box = scrapBox(s, w)
                drawScrap(s, Offset(x0 + s.x / 100f * sideW + box.width / 2f, s.y / 100f * h + box.height / 2f), box)
            }
        }
    }
}

/**
 * The same beside two lists (web `.has-global .winner-confetti`): scraps all over the
 * screen, also behind the lists, and the pieces around the title and the buttons. A
 * wide title takes the place of the [upperPieces].
 */
@Composable
fun HighscoreConfetti(slot: Int, upperPieces: Boolean) {
    val cells = PieceShapes.playerPieceCells(slot) ?: return
    Canvas(Modifier.fillMaxSize()) {
        val pieces = if (upperPieces) UPPER_PIECES + LOWER_PIECES else LOWER_PIECES
        for (piece in pieces) drawWinnerPiece(piece, cells, slot, 0f, size.width)
        for (s in HIGHSCORE_CONFETTI) {
            val w = if (s.degrees == 0f) min(0.014f * size.width, 0.024f * size.height) else min(0.006f * size.width, 0.01f * size.height)
            drawScrap(s, Offset(s.x / 100f * size.width, s.y / 100f * size.height), scrapBox(s, w))
        }
    }
}

private fun DrawScope.drawWinnerPiece(piece: WinnerPiece, cells: List<IntArray>, slot: Int, x0: Float, width: Float) {
    val w = min(piece.ofWidth * width, piece.ofHeight * size.height)
    withTransform({
        translate(x0 + piece.x * width, piece.y * size.height)
        rotate(piece.degrees, Offset.Zero)
        translate(-w / 2f, -w / 2f)
    }) {
        drawPath(pieceTiles(cells, 260f, Size(w, w)), playerColor(slot)) // centeredPieceArt(cells, 260, 260)
    }
}

private fun scrapBox(scrap: Scrap, width: Float) = Size(width, if (scrap.degrees == 0f) width / 1.15f else 2.4f * width)

private fun DrawScope.drawScrap(scrap: Scrap, center: Offset, box: Size) {
    val color = TILE_COLORS.getValue(scrap.tile)
    val left = center.x - box.width / 2f
    val top = center.y - box.height / 2f
    if (scrap.degrees == 0f) {
        // Pointed left and right.
        val hex = Path().apply {
            moveTo(left + 0.25f * box.width, top)
            lineTo(left + 0.75f * box.width, top)
            lineTo(left + box.width, center.y)
            lineTo(left + 0.75f * box.width, top + box.height)
            lineTo(left + 0.25f * box.width, top + box.height)
            lineTo(left, center.y)
            close()
        }
        drawPath(hex, color)
    } else {
        rotate(scrap.degrees, center) {
            // Corners .35vh.
            drawRoundRect(color, Offset(left, top), box, CornerRadius(min(0.0035f * size.height, box.width / 2f)))
        }
    }
}
