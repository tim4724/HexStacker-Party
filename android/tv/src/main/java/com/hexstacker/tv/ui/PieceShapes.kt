package com.hexstacker.tv.ui

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.toArgb
import kotlin.math.sqrt

private val SQRT3 = sqrt(3f)

/**
 * The six pieces as the chrome draws them: the lobby cards' silhouettes, the
 * winner's confetti and the falling backdrop. The cell table is a fixed game
 * constant (`server/Piece.js` PIECES), so it lives here and the chrome needs
 * nothing from the engine.
 */
object PieceShapes {

    private class Shape(val id: Int, vararg qr: Int) {
        val cells: List<IntArray> = qr.toList().chunked(2) { intArrayOf(it[0], it[1]) }
    }

    /** Axial cells `[q, r]` per type with the piece id (`constants.js` PIECE_TYPE_TO_ID). */
    private val shapes = mapOf(
        "I3" to Shape(1, -1, 0, 0, 0, 1, 0),
        "V3" to Shape(2, 1, -1, 0, 0, -1, 0),
        "T3" to Shape(3, 1, 0, 0, 0, 0, 1),
        "o" to Shape(4, -1, 0, 0, 0, 0, -1, 1, -1),
        "d" to Shape(5, 1, 0, 0, 0, -1, 0, -1, 1),
        "b" to Shape(6, -1, 1, 0, 0, 1, -1, 1, 0),
    )

    /**
     * One silhouette per colour slot (web `PLAYER_PIECES`, DisplayUI.js): the lobby
     * card and the winner's confetti show the same piece. The second value counts
     * 60 degree clockwise turns, which for these entries is the engine's rotation index.
     */
    private val PLAYER_PIECES = listOf(
        "d" to 0, "o" to 0, "V3" to 0, "T3" to 0,
        "b" to 0, "I3" to 0, "V3" to 3, "I3" to 2,
    )

    /** The cells of colour [slot]'s piece, or null for a slot without one. */
    fun playerPieceCells(slot: Int): List<IntArray>? {
        val (type, turns) = PLAYER_PIECES.getOrNull(slot) ?: return null
        var cells = shapes.getValue(type).cells
        repeat(turns) { cells = turnClockwise(cells) }
        return cells
    }

    /** A falling-backdrop piece kind: its unique rotations and tile colour. */
    class Kind(val rotations: List<List<IntArray>>, val colorArgb: Int)

    val pieces: List<Kind> = shapes.values.map { Kind(rotationsOf(it.cells), tileColorArgb(it.id)) }

    fun tileColorArgb(pieceId: Int): Int = TILE_COLORS.getValue(pieceId).toArgb()

    /** Axial 60 degrees clockwise: `(q, r) -> (-r, q + r)`. */
    private fun turnClockwise(cells: List<IntArray>): List<IntArray> =
        cells.map { intArrayOf(-it[1], it[0] + it[1]) }

    /** Unique rotations, dedup on exact ordered cell coords (`_generateHexRotations`). */
    private fun rotationsOf(baseCells: List<IntArray>): List<List<IntArray>> {
        val out = mutableListOf(baseCells)
        val sigs = mutableSetOf(sig(baseCells))
        var cur = baseCells
        repeat(5) {
            cur = turnClockwise(cur)
            if (sigs.add(sig(cur))) out.add(cur)
        }
        return out
    }

    private fun sig(cells: List<IntArray>): String =
        cells.joinToString(";") { "${it[0]},${it[1]}" }
}

/**
 * Appends a flat-top hexagon of circumradius [r] with softened corners: each corner
 * is cut 17% of [r] along both edges and bridged by a curve through the vertex, the
 * shape of the web's tile outline (HexArt.js) and socket opening (DisplayUI.js).
 */
fun Path.addRoundedHex(cx: Float, cy: Float, r: Float) {
    val cut = r * (8f / 47f)
    val h = r * SQRT3 / 2f
    // Vertices clockwise from the right (y down).
    val vx = floatArrayOf(r, r / 2f, -r / 2f, -r, -r / 2f, r / 2f)
    val vy = floatArrayOf(0f, h, h, 0f, -h, -h)
    for (i in 0 until 6) {
        val p = (i + 5) % 6
        val n = (i + 1) % 6
        // Unit steps along the two edges meeting at this vertex (edge length == r).
        val inX = cx + vx[i] + (vx[p] - vx[i]) / r * cut
        val inY = cy + vy[i] + (vy[p] - vy[i]) / r * cut
        val outX = cx + vx[i] + (vx[n] - vx[i]) / r * cut
        val outY = cy + vy[i] + (vy[n] - vy[i]) / r * cut
        if (i == 0) moveTo(inX, inY) else lineTo(inX, inY)
        quadraticTo(cx + vx[i], cy + vy[i], outX, outY)
    }
    close()
}

/** The web's menu tile art in its own units (HexArt.js): 47 is a tile's circumradius. */
private const val TILE_R = 47f
private const val LATTICE_R = 50f

/**
 * Calls [tile] with the centre of every cell of [cells] and the px per art unit,
 * laid out as the web's `centeredPieceArt(cells, viewW, ...)`: the piece centred in
 * a viewBox [viewW] units wide that fills [size]'s width (the caller's box has the
 * viewBox's aspect).
 */
private inline fun forEachTile(cells: List<IntArray>, viewW: Float, size: Size, tile: (cx: Float, cy: Float, s: Float) -> Unit) {
    val s = size.width / viewW
    val xs = cells.map { 1.5f * LATTICE_R * it[0] }
    val ys = cells.map { LATTICE_R * SQRT3 * (it[1] + it[0] / 2f) }
    val ox = size.width / 2f - (xs.min() + xs.max()) / 2f * s
    val oy = size.height / 2f - (ys.min() + ys.max()) / 2f * s
    for (i in cells.indices) tile(ox + xs[i] * s, oy + ys[i] * s, s)
}

/** The tile faces of a piece. */
fun pieceTiles(cells: List<IntArray>, viewW: Float, size: Size): Path = Path().apply {
    forEachTile(cells, viewW, size) { cx, cy, s -> addRoundedHex(cx, cy, TILE_R * s) }
}

/** The lit top edge of every tile (HexArt.js, white at 40%): the lobby cards' bevel. */
fun pieceEdges(cells: List<IntArray>, viewW: Float, size: Size): Path = Path().apply {
    forEachTile(cells, viewW, size) { cx, cy, s ->
        // M-39 -12L-25 -35Q-21 -41 -14 -41H14Q21 -41 25 -35L39 -12L25 -30Q20 -36 13 -36H-13Q-20 -36 -25 -30Z
        moveTo(cx - 39f * s, cy - 12f * s)
        lineTo(cx - 25f * s, cy - 35f * s)
        quadraticTo(cx - 21f * s, cy - 41f * s, cx - 14f * s, cy - 41f * s)
        lineTo(cx + 14f * s, cy - 41f * s)
        quadraticTo(cx + 21f * s, cy - 41f * s, cx + 25f * s, cy - 35f * s)
        lineTo(cx + 39f * s, cy - 12f * s)
        lineTo(cx + 25f * s, cy - 30f * s)
        quadraticTo(cx + 20f * s, cy - 36f * s, cx + 13f * s, cy - 36f * s)
        lineTo(cx - 13f * s, cy - 36f * s)
        quadraticTo(cx - 20f * s, cy - 36f * s, cx - 25f * s, cy - 30f * s)
        close()
    }
}
