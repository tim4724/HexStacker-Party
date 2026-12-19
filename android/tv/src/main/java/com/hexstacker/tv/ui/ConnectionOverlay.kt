package com.hexstacker.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.res.stringResource
import com.hexstacker.tv.R

/**
 * Full-screen overlay shown when the display's own relay link drops. Mirrors the
 * web: while auto-retrying it reads Reconnecting / "Attempt N of M"; once the
 * client gives up it reads Disconnected with a focusable Reconnect button. Copy is
 * the web i18n source (no TV-only strings). A failed first-launch create drives the
 * same overlay as a lost room (Reconnecting, then Disconnected).
 *
 * When [showReconnect] is false (a terminal slot-0 eviction: another display took over
 * the room), the Disconnected copy is shown with no reconnect affordance, mirroring the
 * web dropping the reconnect button in that state.
 */
@Composable
fun ConnectionOverlay(
    disconnected: Boolean,
    onReconnect: () -> Unit = {},
    showReconnect: Boolean = true,
    // Current retry / max, shown as "Attempt N of M" while reconnecting (web parity).
    // 0 = the heartbeat path's unnumbered immediate retry (status line hidden).
    attempt: Int = 0,
    maxAttempts: Int = 0,
    // Host tint for the Reconnect CTA (web: #reconnect-btn reads --player-color).
    // With the relay down no roster change can arrive, so the last-known host
    // color is exactly what the web shows too.
    hostColorIndex: Int? = null,
    modifier: Modifier = Modifier,
) {
    val focus = remember { FocusRequester() }
    // Take focus when the Reconnect button appears: nothing else on screen is focusable
    // in the gave-up state, so without this the D-pad can't activate the button at all.
    // Keyed on the same flags that compose the button, so the effect runs after the
    // recomposition that attached its focus target.
    LaunchedEffect(disconnected, showReconnect) {
        if (disconnected && showReconnect) runCatching { focus.requestFocus() }
    }

    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .background(Tokens.overlayBg),
        contentAlignment = Alignment.Center,
    ) {
        val vp = Vp(maxWidth.value, maxHeight.value)
        // .game-overlay stacks heading, status line and button 20px apart; the web's
        // status line keeps its slot when empty, so the button sits two gaps down.
        val gap = vp.px(20f)
        // .game-overlay pads 8px above and 16px below its centred content.
        Column(
            Modifier.padding(top = vp.px(8f), bottom = vp.px(16f)),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = if (disconnected) webLabel(R.string.disconnected) else webLabel(R.string.reconnecting),
                style = AppType.overlayTitle,
                color = Tokens.textPrimary,
                // One heading scale for every full-screen overlay state: Paused,
                // Reconnecting, Disconnected (clamp(1.6rem,4vh,3.5rem)).
                fontSize = vp.vhSp(25.6f, 4f, 56f),
            )
            // Status line only while reconnecting (web/tvOS show none in the terminal
            // disconnected state: that screen is just heading + Reconnect button).
            // attempt == 0 is the heartbeat path's unnumbered immediate retry:
            // heading-only, matching the web's empty status line.
            if (!disconnected && attempt > 0) {
                Spacer(Modifier.height(gap))
                Text(
                    // "Attempt N of M" (web clamps N to M).
                    text = stringResource(R.string.attempt_n_of_m, attempt.coerceAtMost(maxAttempts), maxAttempts),
                    style = AppType.overlayStatus,
                    color = Tokens.textSecondary,
                    // .game-overlay__status clamp(1.2rem,2.4vh,1.6rem)
                    fontSize = vp.vhSp(19.2f, 2.4f, 25.6f),
                )
            }
            if (disconnected && showReconnect) {
                Spacer(Modifier.height(gap * 2))
                ChromeButton(
                    text = webLabel(R.string.reconnect),
                    primary = true,
                    tint = hostTint(hostColorIndex),
                    fontSize = vp.vhSp(17.6f, 2.4f, 27.2f),
                    contentPadding = PaddingValues(
                        horizontal = vp.vwDp(24f, 3f, 48f),
                        vertical = vp.vhDp(14.4f, 2f, 27.2f),
                    ),
                    minWidth = vp.vhDp(260f, 34f, 420f),
                    onClick = onReconnect,
                    focusRequester = focus,
                )
            }
        }
    }
}
