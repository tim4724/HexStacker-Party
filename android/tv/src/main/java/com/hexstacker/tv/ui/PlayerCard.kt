package com.hexstacker.tv.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hexstacker.core.UiModel
import com.hexstacker.tv.R

/**
 * One lobby seat (web `.player-card`): a card in the player's exact colour with ink
 * lettering, or a recessed empty socket.
 *
 * Filled: name and "Level n" left-aligned and centred as a block, with the
 * player's piece as a faint ink silhouette on the right. Everything scales off
 * [cardW] (the card's em is 6.7% of it).
 * Empty: flat dark inset with a hairline ring and a faint hex opening, breathing
 * slowly. No text.
 *
 * [landName] plays the join's `nameLand` squash on the name.
 */
@Composable
fun PlayerCard(
    player: UiModel.Player?,
    vp: Vp,
    cardW: Dp,
    cardH: Dp,
    modifier: Modifier = Modifier,
    landName: Boolean = false,
) {
    val shape = RoundedCornerShape(cardW * 0.07f)

    if (player == null) {
        // Only the hex breathes (@keyframes breathe: opacity 0.5 -> 0.27 -> 0.5
        // over 3.2s ease-in-out); Reduce Motion holds it at its bright value.
        val hexAlpha = if (LocalReduceMotion.current) null else {
            val breathe = rememberInfiniteTransition(label = "socketBreathe")
            breathe.animateFloat(
                initialValue = 0.5f,
                targetValue = 0.27f,
                animationSpec = infiniteRepeatable(
                    animation = tween(1600, easing = LinearOutSlowInEasing),
                    repeatMode = RepeatMode.Reverse,
                ),
                label = "socketBreatheAlpha",
            )
        }
        Box(
            modifier
                .size(cardW, cardH)
                .clip(shape)
                .background(Tokens.socketEmpty, shape)
                .border(0.5.dp, Tokens.hairlineFaint, shape),
            contentAlignment = Alignment.Center,
        ) {
            // Read the animation on the layer so the card stays composed as the hex pulses.
            SocketOpening(
                Modifier.size(socketOpeningWidth(vp))
                    .graphicsLayer { alpha = hexAlpha?.value ?: 0.5f },
            )
        }
        return
    }

    val em = cardW.value * 0.067f // .player-card font-size calc(var(--card-w) * .067)
    val nameStyle = AppType.cardName.lineBox(1.15f).copy(color = Tokens.ink)
    val levelStyle = AppType.cardLevel.copy(fontSize = em.sp, color = Tokens.ink)
    // The name at its stylesheet size (2em), shrunk only when it overflows the
    // card's 8% insets.
    val cardPx = with(LocalDensity.current) { cardW.toPx() }
    val (nameSize, namePx) = rememberFittedSize(player.name, nameStyle, em * 2f, cardPx * 0.84f)

    // nameLand (display.css): the name drops in with a squash, .34s after .12s.
    val land = remember { Animatable(if (landName) 0f else 1f) }
    if (landName) LaunchedEffect(Unit) {
        land.animateTo(1f, tween(340, delayMillis = 120, easing = LinearEasing))
    }

    Box(modifier.size(cardW, cardH).clip(shape).background(playerColor(player.color))) {
        // The larger silhouette starts 57% across the card: a short name gets it
        // beside the text, a long one the small mark in the corner.
        CardPiece(player.color, roomy = namePx < cardPx * 0.45f, cardW = cardW, cardH = cardH)
        Column(Modifier.align(Alignment.CenterStart).padding(horizontal = cardW * 0.08f)) {
            Text(
                text = player.name,
                style = nameStyle.copy(fontSize = nameSize.sp),
                maxLines = 1,
                softWrap = false,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.graphicsLayer {
                    val (dy, sx, sy) = nameLand(land.value)
                    translationY = dy * size.height
                    scaleX = sx
                    scaleY = sy
                    transformOrigin = TransformOrigin.Center
                },
            )
            Row(
                Modifier.padding(top = (em * 0.48f).dp),
                horizontalArrangement = Arrangement.spacedBy((em * 0.3f).dp),
            ) {
                Text(stringResource(R.string.level_heading), style = levelStyle, maxLines = 1)
                Text(player.level.toString(), style = levelStyle, maxLines = 1)
            }
        }
    }
}

private val CssEase = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)

/**
 * `@keyframes nameLand` at progress [t]: translateY (as a fraction of the name's
 * height), scaleX, scaleY. Each keyframe segment eases on its own, as in CSS.
 */
private fun nameLand(t: Float): Triple<Float, Float, Float> {
    // 0%: translateY(-18%)  45%: translateY(3%) scale(1.05, .91)
    // 73%: translateY(-5%) scale(.98, 1.04)  100%: none
    val stops = floatArrayOf(0f, 0.45f, 0.73f, 1f)
    val dy = floatArrayOf(-0.18f, 0.03f, -0.05f, 0f)
    val sx = floatArrayOf(1f, 1.05f, 0.98f, 1f)
    val sy = floatArrayOf(1f, 0.91f, 1.04f, 1f)
    val i = (1..3).first { t <= stops[it] } - 1
    val k = CssEase.transform((t - stops[i]) / (stops[i + 1] - stops[i]))
    fun at(v: FloatArray) = v[i] + (v[i + 1] - v[i]) * k
    return Triple(at(dy), at(sx), at(sy))
}

/**
 * The player's piece on their card (web `.card-piece`, `centeredPieceArt(cells, 252,
 * 180)`): ink tiles with a lit top edge, the whole mark at 18%. [roomy] is the web's
 * `.roomy`: 38% of the card wide and centred, else 25% in the bottom corner.
 */
@Composable
private fun BoxScope.CardPiece(slot: Int, roomy: Boolean, cardW: Dp, cardH: Dp) {
    val cells = PieceShapes.playerPieceCells(slot) ?: return
    val w = cardW * if (roomy) 0.38f else 0.25f
    Box(
        Modifier
            .align(if (roomy) Alignment.CenterEnd else Alignment.BottomEnd)
            .padding(end = cardW * 0.05f, bottom = if (roomy) 0.dp else cardH * 0.05f)
            .size(w, w * (180f / 252f))
            // One layer, so the lit edges blend with the tiles before the mark fades.
            .graphicsLayer { alpha = 0.18f }
            .drawWithCache {
                val tiles = pieceTiles(cells, 252f, size)
                val edges = pieceEdges(cells, 252f, size)
                // The art's shade and inset face are ink on ink here: left out.
                onDrawBehind {
                    drawPath(tiles, Tokens.ink)
                    drawPath(edges, Color.White, alpha = 0.4f)
                }
            },
    )
}

/** .player-card__opening svg: clamp(28px, 5.5vmin, 56px) wide. */
fun socketOpeningWidth(vp: Vp): Dp = vp.vminDp(28f, 5.5f, 56f)

/**
 * The faint hex opening inside an empty socket (web `buildSocketOpening`'s SVG: a
 * rounded flat-top hex in a 40 x 34.64 box, cream stroke at 0.45 over a whisper fill).
 */
@Composable
private fun SocketOpening(modifier: Modifier = Modifier) {
    Canvas(modifier.aspectRatio(SOCKET_ASPECT)) {
        val path = Path().apply { addRoundedHex(center.x, center.y, size.width * 0.45f) }
        drawPath(path, Color(0x08FFF8EC)) // fill rgba(255,248,236,0.03)
        drawPath(path, Color(0x73F7F1E8), style = Stroke(width = size.width * 0.05f)) // rgba(247,241,232,0.45), 2 of 40
    }
}

/** The socket opening's box (viewBox 40 x 34.64), shared with the hex that drops into it. */
const val SOCKET_ASPECT = 2f / 1.732f
