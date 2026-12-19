package com.hexstacker.tv.ui

import android.content.res.Resources
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalResources
import com.hexstacker.tv.R
import java.util.Locale

/**
 * The catalogue holds the web's original labels; the web recases some of them for
 * display (`webLabels` in public/shared/i18n.js) and this display shows the same text.
 * Both tables are gated against the web by tests/i18n-android-parity.test.js.
 */
private val SENTENCE_CASED = setOf(
    R.string.paused, R.string.reconnecting, R.string.disconnected, R.string.reconnect, R.string.scan_to_rejoin,
)

private val EN_LABELS = mapOf("New Game" to "New game", "Play Again" to "Play again", "Game Music" to "Game music")

/** The string [id] as the web display shows it. */
@Composable
fun webLabel(@StringRes id: Int): String = LocalResources.current.webLabel(id)

fun Resources.webLabel(@StringRes id: Int): String {
    val text = getString(id)
    if (id !in SENTENCE_CASED) return EN_LABELS[text] ?: text
    // Turkish is the one catalogue whose lowercase differs from the root rules (I, ı),
    // and a Turkish device always resolves it. Any other device language may be
    // showing the English fallback, which its own rules could miscase.
    val locale = configuration.locales[0].takeIf { it.language == "tr" } ?: Locale.ROOT
    return text.take(1) + text.drop(1).lowercase(locale)
}
