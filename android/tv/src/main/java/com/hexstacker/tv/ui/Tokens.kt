package com.hexstacker.tv.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * The chrome's colours and radii as literals, mirroring `public/shared/theme.css`
 * `:root` and `public/shared/theme.js`. The chrome owns its palette: nothing under
 * `ui/` reads the board renderer's.
 */
object Tokens {
    val bgPrimary = Color(0xFF141C33) // --bg-primary rgb(20,28,51)
    val bgCard = Color(0xFF233050) // --bg-card
    val bgCardSoft = Color(0xFF344667) // --bg-card-soft

    val accentPrimary = Color(0xFFFF6B6B) // --accent-primary
    val coral = Color(0xFFFF7666) // --coral: the PARTY tab, the action colour without a host
    val sun = Color(0xFFFFCF55) // --sun: a new best

    val textPrimary = Color(0xFFFFF5DF) // --text-primary
    val textSecondary = Color(0xFFB7C4DF) // --text-secondary
    val textFaint = Color(0x66F7F1E8) // --text-faint rgba(247,241,232,0.40)

    val border = Color(0x14FFF8EC) // --border rgba(255,248,236,0.08)

    /** --btn-primary-text: the ink on every player and action colour. */
    val ink = Color(0xFF080E1B)
    val overlayBg = Color(0xE0141C33) // --overlay-bg rgba(bg-primary, 0.88)
    val joinCode = Color(0xFFBF382D) // .join-url__code

    val white = Color(0xFFFFFFFF)

    // Socket family: rgb(21,18,31) at alpha, the recessed fill of empty player
    // slots and round utility buttons (unchanged by the web redesign).
    val socketEmpty = Color(0x8C15121F) // .player-card.empty rgba(21,18,31,0.55)
    val socketPill = Color(0x5915121F) // rgba(21,18,31,0.35)
    val socketBtn = Color(0x6615121F) // .icon-btn rgba(21,18,31,0.4)
    val socketBtnPressed = Color(0xB315121F) // .icon-btn:active rgba(21,18,31,0.7)

    // Warm-paper hairline family (#FFF8EC) beyond the border above.
    val hairlineRing = Color(0x1FFFF8EC) // .icon-btn ring rgba(255,248,236,0.12)
    val hairlineFaint = Color(0x0DFFF8EC) // .player-card.empty ring rgba(255,248,236,0.05)

    // Radii (theme.css), halved from web px to dp like every other length here
    // (Android TV pins a 960dp-wide window against the web's 1920 design space).
    val radiusLg = 9.dp // --radius-lg 18px
    val radiusXl = 11.dp // --radius-xl 22px
    val radiusCard = 10.dp // .result-row 20px
}

/** theme.js PLAYER_COLORS: the party palette in spectrum order, one per colour slot. */
private val PLAYER_COLORS = listOf(
    Color(0xFFFF6B6B), // red
    Color(0xFFFF8C42), // tangerine
    Color(0xFFFFE066), // honey
    Color(0xFF7BED6F), // mint
    Color(0xFF4ECDC4), // teal
    Color(0xFF5B7FFF), // indigo
    Color(0xFFA78BFA), // violet
    Color(0xFFF178D8), // magenta
)

/** theme.js TILE_COLORS by piece id (1..6): the falling pieces and the winner's scraps. */
val TILE_COLORS = mapOf(
    1 to Color(0xFFFF7666),
    2 to Color(0xFF40DFC7),
    3 to Color(0xFFFFCF55),
    4 to Color(0xFFAC95FF),
    5 to Color(0xFFA2E66C),
    6 to Color(0xFFFF91C9),
)

const val MAX_PLAYERS = 8

/** TV title-safe margin per edge, as a fraction of the screen. */
const val TV_OVERSCAN = 0.05f

fun playerColor(slot: Int): Color = PLAYER_COLORS.getOrElse(slot) { PLAYER_COLORS[0] }

/** The action colour (web `--action-color`): the host's, or coral without a host. */
fun hostTint(hostColorIndex: Int?): Color =
    hostColorIndex?.let { playerColor(it) } ?: Tokens.coral
