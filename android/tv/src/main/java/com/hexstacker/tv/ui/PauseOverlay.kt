package com.hexstacker.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import com.hexstacker.tv.R

/**
 * Pause overlay (web `#pause-overlay`): "Paused" over a compact Game music switch
 * row and a Continue / New game button pair. The music row is the Android/tvOS
 * addition (the display has no toolbar mute on TV).
 * Default focus = Continue; D-pad Up from the buttons reaches the music switch.
 *
 * Stateless: [musicOn] (= !isMuted) and [hostColorIndex] from the coordinator;
 * [onToggleMusic] flips mute, [onContinue] = `remoteTogglePause()`,
 * [onNewGame] = `remoteReturnToLobby()`.
 */
@Composable
fun PauseOverlay(
    hostColorIndex: Int?,
    musicOn: Boolean,
    onToggleMusic: () -> Unit,
    onContinue: () -> Unit,
    onNewGame: () -> Unit,
    modifier: Modifier = Modifier,
    musicFocusedForShot: Boolean = false,
) {
    val continueFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) { continueFocus.requestFocus() }
    val hostColor = hostTint(hostColorIndex)

    BoxWithConstraints(modifier.fillMaxSize().background(Tokens.overlayBg)) {
        val vp = Vp(maxWidth.value, maxHeight.value)
        val btnMin = vp.vhDp(260f, 34f, 420f) // overlay CTA min-width clamp(260px,34vh,420px)
        val btnGap = vp.vwDp(16f, 2f, 32f) // #pause-buttons gap clamp(1rem,2vw,2rem)
        val btnFont = vp.vhSp(17.6f, 2.4f, 27.2f) // clamp(1.1rem,2.4vh,1.7rem)
        val btnPad = PaddingValues(
            horizontal = vp.vwDp(24f, 3f, 48f),
            vertical = vp.vhDp(14.4f, 2f, 27.2f),
        )

        Column(
            // .game-overlay: a centred column, its rows 20px apart, padded 8px above
            // and 16px below.
            Modifier.fillMaxSize().padding(top = vp.px(8f), bottom = vp.px(16f)),
            verticalArrangement = Arrangement.spacedBy(vp.px(20f), Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = webLabel(R.string.paused),
                style = AppType.overlayTitle.copy(
                    fontSize = vp.vhSp(25.6f, 4f, 56f), // clamp(1.6rem,4vh,3.5rem)
                    color = Tokens.textPrimary,
                ),
                // #pause-overlay h1 margin-bottom clamp(1.5rem,3vh,3rem)
                modifier = Modifier.padding(bottom = vp.vhDp(24f, 3f, 48f)),
            )

            // Content-hugging: the label sits right next to the switch (a row spanning
            // the button pair left a large dead gap between them).
            MusicSwitch(
                isOn = musicOn,
                tint = hostColor,
                rowHeight = vp.vhDp(66f, 7f, 108f),
                onToggle = onToggleMusic,
                focusedForShot = musicFocusedForShot,
                // Both buttons are nearly equidistant. Pixel rounding can select
                // New Game on Down, making a quick Down + Select end the round.
                modifier = Modifier.focusProperties { down = continueFocus },
            )

            Row(horizontalArrangement = Arrangement.spacedBy(btnGap)) {
                ChromeButton(
                    text = stringResource(R.string.continue_btn),
                    primary = true,
                    tint = hostColor,
                    focusRequester = continueFocus,
                    fontSize = btnFont,
                    contentPadding = btnPad,
                    minWidth = btnMin,
                    onClick = onContinue,
                )
                ChromeButton(
                    text = webLabel(R.string.new_game),
                    primary = false,
                    tint = Tokens.accentPrimary,
                    fontSize = btnFont,
                    contentPadding = btnPad,
                    minWidth = btnMin,
                    onClick = onNewGame,
                )
            }
        }
    }
}

@Preview(widthDp = 960, heightDp = 540)
@Composable
private fun PausePreview() {
    var on by remember { mutableStateOf(true) }
    PauseOverlay(
        hostColorIndex = 4,
        musicOn = on,
        onToggleMusic = { on = !on },
        onContinue = {},
        onNewGame = {},
    )
}
