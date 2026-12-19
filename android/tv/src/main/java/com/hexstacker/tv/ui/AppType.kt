package com.hexstacker.tv.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.hexstacker.tv.R
import kotlin.math.max
import kotlin.math.min

/**
 * Outfit, the web's one typeface (theme.css `--font-brand`), and the chrome's named
 * text styles.
 *
 * The web moves a variable axis to off-grid weights (540, 660, 810, 850 ...). API 25
 * cannot, so the app ships five static instances (`scripts/gen-outfit-statics.sh`)
 * and every style below names the nearest one; the comment carries the web weight
 * where it differs. Only these five weights exist: asking for another one makes
 * Compose pick a neighbour or fake the bold.
 *
 * CSS `letter-spacing` is em and so is `TextStyle.letterSpacing`, so tracking maps 1:1.
 */
object AppType {

    private val Outfit = FontFamily(
        Font(R.font.outfit_550, FontWeight(550)),
        Font(R.font.outfit_650, FontWeight(650)),
        Font(R.font.outfit_700, FontWeight(700)),
        Font(R.font.outfit_800, FontWeight(800)),
        Font(R.font.outfit_900, FontWeight(900)),
    )

    private fun outfit(weight: Int, tracking: Float = 0f): TextStyle = TextStyle(
        fontFamily = Outfit,
        fontWeight = FontWeight(weight),
        letterSpacing = tracking.em,
        // The text box is the font's ascent + descent, like a CSS content area.
        platformStyle = PlatformTextStyle(includeFontPadding = false),
    )

    val wordmark = outfit(800, -0.035f) // .brand-lockup 810
    val wordmarkTab = outfit(900, 0.02f) // .brand-lockup__sub 850
    val startLabel = outfit(700) // #start-btn
    val buttonLabel = outfit(700, 0.06f) // overlay and results buttons
    val qrHeading = outfit(800) // #qr-container h2 750
    val joinHost = outfit(650) // .join-url__host 600, About URLs
    val joinCode = outfit(900) // .join-url__code 850
    val cardName = outfit(800, -0.025f) // #player-list .identity-name
    val cardLevel = outfit(650) // "Level 3" 600
    val recordLabel = outfit(700) // #lobby-records
    val recordName = outfit(800, 0.04f) // .lobby-record__name
    val countdownNumber = outfit(900, 0.05f) // #countdown-overlay
    val overlayTitle = outfit(900, 0.15f) // .game-overlay h1
    val overlayStatus = outfit(650, 0.04f) // .game-overlay__status 600
    val resultsTitle = outfit(800) // #results-screen h1 820
    val resultRank = outfit(900, -0.02f) // .result-rank
    val resultName = outfit(800, -0.01f) // .result-name
    val resultStats = outfit(700) // .result-stats
    val boardHead = outfit(700) // .board-head
    val bestTag = outfit(700) // .global-board-best 740

    // TV-only surfaces (music switch, About, Licences): no web rule to mirror.
    val musicLabel = outfit(650)
    val pageTitle = outfit(800, -0.02f)
    val aboutLabel = outfit(800)
    val versionTag = outfit(650)
    val licenseRow = outfit(700)
    val licenseDetail = outfit(550)
}

/** The web name fitter's floor (DisplayUI.js NAME_FIT_MIN_SCALE): past it the ellipsis. */
const val NAME_FIT_MIN_SCALE = 0.5f

/**
 * The web's shrink-to-fit (DisplayUI.js `fitNames`): [size] sp, unless one line of
 * [text] overflows [availPx] at it; then scaled down to fit, no further than
 * [NAME_FIT_MIN_SCALE]. Returns the size and the line's width in px at that size.
 */
@Composable
fun rememberFittedSize(text: String, style: TextStyle, size: Float, availPx: Float): Pair<Float, Float> {
    val measurer = rememberTextMeasurer()
    return remember(text, style, size, availPx) {
        val full = measurer.measure(text, style.copy(fontSize = size.sp), softWrap = false, maxLines = 1).size.width.toFloat()
        // 0.98: the web's margin against a hairline overflow surviving the rescale.
        val scale = if (full <= availPx) 1f else max(NAME_FIT_MIN_SCALE, availPx / full * 0.98f)
        size * scale to min(full * scale, availPx)
    }
}

/**
 * A CSS line box tighter than the font: the line is [em] font sizes tall and the
 * font's own box (1.26 em for Outfit) is centred in it, overflowing both ways.
 * Compose's default mode pads such a line back out to the font's height; only
 * `Tight` with both edges trimmed lets a single line shrink.
 */
fun TextStyle.lineBox(em: Float): TextStyle = copy(
    lineHeight = em.em,
    lineHeightStyle = LineHeightStyle(
        LineHeightStyle.Alignment.Center,
        LineHeightStyle.Trim.Both,
        LineHeightStyle.Mode.Tight,
    ),
)
