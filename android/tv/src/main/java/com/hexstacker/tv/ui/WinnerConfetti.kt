package com.hexstacker.tv.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.Dp
import kotlin.math.min

/**
 * The scraps of the web's `WINNER_CONFETTI` (DisplayUI.js), left side then right:
 * % across the side, % down the screen, angle, tile colour. Angle 0 marks a small
 * hexagon among the tilted strips.
 */
private val WINNER_CONFETTI = listOf(
    listOf(
        intArrayOf(32, 27, 0, 3), intArrayOf(71, 13, 10, 4), intArrayOf(66, 65, -35, 2), intArrayOf(86, 77, 0, 3),
        intArrayOf(33, 78, 9, 6), intArrayOf(81, 21, -18, 6), intArrayOf(37, 56, -24, 4), intArrayOf(79, 31, 0, 4),
    ),
    listOf(
        intArrayOf(16, 23, 30, 3), intArrayOf(63, 61, -9, 4), intArrayOf(44, 19, 7, 2), intArrayOf(14, 75, -10, 2),
        intArrayOf(37, 69, 0, 6), intArrayOf(67, 81, -18, 3), intArrayOf(30, 51, 20, 6), intArrayOf(79, 54, 0, 4),
    ),
)

/** One of the winner's pieces (display.css `.winner-confetti svg`): as wide as the
 *  smaller of a share of the side and a share of the screen height, centred at a
 *  point of the side, turned. */
private class WinnerPiece(val ofSide: Float, val ofHeight: Float, val x: Float, val y: Float, val degrees: Float)

private val WINNER_PIECES = listOf(
    listOf(WinnerPiece(0.65f, 0.24f, 0.50f, 0.40f, -17f), WinnerPiece(0.30f, 0.11f, 0.73f, 0.87f, 43f)),
    listOf(WinnerPiece(0.65f, 0.24f, 0.50f, 0.37f, 107f), WinnerPiece(0.26f, 0.10f, 0.21f, 0.13f, -70f)),
)

/**
 * The winner's celebration beside the standings (web `.winner-confetti`): in each of
 * the two margins left by [standingsWidth], the lobby piece of colour [slot] twice
 * (large and small, plain faces in the player's colour) among eight scraps in tile
 * colours. Static, drawn behind the results content.
 */
@Composable
fun WinnerConfetti(slot: Int, standingsWidth: Dp, modifier: Modifier = Modifier) {
    val cells = PieceShapes.playerPieceCells(slot) ?: return
    val color = playerColor(slot)
    Canvas(modifier.fillMaxSize()) {
        val sideW = (size.width - standingsWidth.toPx()) / 2f
        val h = size.height
        for (side in 0..1) {
            val x0 = if (side == 0) 0f else size.width - sideW
            for (piece in WINNER_PIECES[side]) {
                val w = min(piece.ofSide * sideW, piece.ofHeight * h)
                withTransform({
                    translate(x0 + piece.x * sideW, piece.y * h)
                    rotate(piece.degrees, Offset.Zero)
                    translate(-w / 2f, -w / 2f)
                }) {
                    drawPath(pieceTiles(cells, 260f, Size(w, w)), color) // centeredPieceArt(cells, 260, 260)
                }
            }
            for ((x, y, degrees, tile) in WINNER_CONFETTI[side]) {
                val left = x0 + x / 100f * sideW
                val top = y / 100f * h
                val scrap = TILE_COLORS.getValue(tile)
                if (degrees == 0) {
                    // .hex: min(8%, 2.6vh) wide, 1.15 : 1, pointed left and right.
                    val w = min(0.08f * sideW, 0.026f * h)
                    val hh = w / 1.15f
                    val hex = Path().apply {
                        moveTo(left + 0.25f * w, top)
                        lineTo(left + 0.75f * w, top)
                        lineTo(left + w, top + 0.5f * hh)
                        lineTo(left + 0.75f * w, top + hh)
                        lineTo(left + 0.25f * w, top + hh)
                        lineTo(left, top + 0.5f * hh)
                        close()
                    }
                    drawPath(hex, scrap)
                } else {
                    // A strip min(5%, 1vh) wide, 1 : 2.4, corners .35vh, turned about its centre.
                    val w = min(0.05f * sideW, 0.01f * h)
                    val size = Size(w, 2.4f * w)
                    val r = min(0.0035f * h, w / 2f)
                    rotate(degrees.toFloat(), Offset(left + w / 2f, top + size.height / 2f)) {
                        drawRoundRect(scrap, Offset(left, top), size, CornerRadius(r))
                    }
                }
            }
        }
    }
}
