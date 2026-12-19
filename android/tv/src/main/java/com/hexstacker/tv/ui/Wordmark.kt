package com.hexstacker.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.TextUnit
import com.hexstacker.tv.R

/**
 * The brand title (web `.brand-lockup`): "HexStacker" as one word with the coral
 * PARTY tab hanging tilted under its end. [size] is the wordmark's font size; the
 * tab's measures are in its own em, as in the CSS.
 */
@Composable
fun Wordmark(size: TextUnit, modifier: Modifier = Modifier) {
    val em = with(LocalDensity.current) { size.toDp() }
    val tabEm = em * 0.34f // .brand-lockup__sub font-size .34em
    // The box reserves the tab's room below the word (padding-bottom .78em).
    Box(modifier.height(em * 1.78f)) {
        Text(
            text = stringResource(R.string.wordmark_main),
            style = AppType.wordmark.lineBox(1f).copy(fontSize = size, color = Tokens.textPrimary),
            maxLines = 1,
            softWrap = false,
        )
        Text(
            text = stringResource(R.string.wordmark_sub),
            style = AppType.wordmarkTab.lineBox(1f).copy(fontSize = size * 0.34f, color = Tokens.bgPrimary),
            maxLines = 1,
            softWrap = false,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .offset(x = -tabEm * 0.96f, y = tabEm * 2.98f) // right .96em, top 2.98em
                .rotate(-7f)
                .background(Tokens.coral, RoundedCornerShape(tabEm * 0.46f))
                .padding(horizontal = tabEm * 0.56f, vertical = tabEm * 0.23f),
        )
    }
}
