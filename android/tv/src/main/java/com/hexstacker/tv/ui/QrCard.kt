package com.hexstacker.tv.ui

import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hexstacker.tv.R
import kotlin.math.min

/**
 * The lobby's join card (web `#qr-container`): a white card as tall as the roster
 * beside it, "Scan to join" above the code and the join address below it, inside
 * the card. [qrW] is the card's width and the code's square; lengths the CSS gives
 * in `cqw` are fractions of it.
 *
 * Like the web's, the card keeps its place but stays invisible until the join
 * address exists; here the room is confirmed mid-entrance, so the card fades in
 * instead of popping.
 */
@Composable
fun QrCard(
    qrBitmap: ImageBitmap?,
    joinHost: String,
    joinCode: String,
    vp: Vp,
    qrW: Dp,
    height: Dp,
    radius: Dp,
    modifier: Modifier = Modifier,
) {
    val cardAlpha by animateFloatAsState(
        // Starts at full alpha when composed with the room already known:
        // animateFloatAsState only animates on change.
        if (joinHost.isNotEmpty() || joinCode.isNotEmpty()) 1f else 0f,
        tween(300, easing = LinearOutSlowInEasing),
        label = "qrCard",
    )
    Column(
        modifier
            .size(qrW, height)
            .graphicsLayer { alpha = cardAlpha }
            .clip(RoundedCornerShape(radius))
            .background(Tokens.white),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // Rows 1fr / qr-w / 1fr: the heading sits on the bottom of its band. A long
        // translation shrinks to the card's 4% insets instead of wrapping out of the band.
        val heading = stringResource(R.string.lobby_scan)
        val headingStyle = AppType.qrHeading.lineBox(1.08f).copy(color = Tokens.bgPrimary)
        val (headingSize, _) = rememberFittedSize(
            heading,
            headingStyle,
            size = min(vp.hDp * 0.036f, qrW.value * 0.08f), // min(3.6vh, 8cqw)
            availPx = with(LocalDensity.current) { (qrW * 0.92f).toPx() },
        )
        Box(Modifier.weight(1f), contentAlignment = Alignment.BottomCenter) {
            Text(heading, style = headingStyle.copy(fontSize = headingSize.sp), maxLines = 1, softWrap = false)
        }

        Box(Modifier.size(qrW).padding(qrW * 0.05f)) {
            // The bitmap lands async once the room is known: fade the modules in
            // over the white card instead of popping. A bitmap present from the
            // first frame starts at full alpha.
            val moduleAlpha by animateFloatAsState(
                if (qrBitmap != null) 1f else 0f,
                tween(300, easing = LinearOutSlowInEasing),
                label = "qrModules",
            )
            if (qrBitmap != null) {
                Image(
                    bitmap = qrBitmap,
                    contentDescription = null, // decorative; the address below is the text equivalent
                    modifier = Modifier.fillMaxSize().graphicsLayer { alpha = moduleAlpha },
                    contentScale = ContentScale.Fit,
                )
            }
        }

        // The address shrinks with its length instead of hiding any of it:
        // min(7.6cqw, 156cqw / characters).
        val urlSize = qrW.value * min(0.076f, 1.56f / (joinHost.length + joinCode.length).coerceAtLeast(1))
        Box(Modifier.weight(1f), contentAlignment = Alignment.TopCenter) {
            Row(Modifier.padding(top = (urlSize * 0.15f).dp)) { // #join-url padding .15em
                Text(
                    text = joinHost.lowercase(), // .join-url__host text-transform lowercase
                    style = AppType.joinHost.lineBox(1.2f).copy(fontSize = urlSize.sp, color = Tokens.bgPrimary),
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier.alignByBaseline(),
                )
                Text(
                    text = joinCode,
                    style = AppType.joinCode.lineBox(1.2f).copy(fontSize = urlSize.sp, color = Tokens.joinCode),
                    maxLines = 1,
                    softWrap = false,
                    modifier = Modifier.alignByBaseline(),
                )
            }
        }
    }
}
