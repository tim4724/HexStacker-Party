package com.hexstacker.tv.screenshot

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import com.hexstacker.core.UiModel
import com.hexstacker.tv.DisplayChrome
import com.hexstacker.tv.LobbyPage
import com.hexstacker.tv.ui.LicenseEntry
import com.hexstacker.tv.ui.LicensesScreen
import com.hexstacker.tv.ui.LobbyScreen
import com.hexstacker.tv.ui.PauseOverlay
import com.hexstacker.tv.ui.QrRenderer
import com.hexstacker.tv.ui.Tokens
import com.hexstacker.tv.ui.assembleLicenseList
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Screenshots of the chrome for the cross-platform gallery. Every state renders through
 * the app's real [DisplayChrome] from a chrome document of [GalleryFixtures], on the bare
 * background: the JVM has no engine to draw the boards or the lobby's ambient.
 *
 * Three shots call one full-screen widget instead, because they need a seam beyond that:
 * the lobby injects a QR code (async in the app), `licenses` a fixed dependency list (the
 * real one reads build-time AboutLibraries metadata not on the test classpath), and
 * `pause_music` the focused switch (real focus can't fire headless).
 *
 * Runs headless on the JVM (no emulator) via Robolectric's NATIVE graphics mode +
 * Roborazzi, at the TV's 960x540dp window and 1080p. These are record-only
 * smoke tests: capturing a frame asserts the composable renders without throwing, and
 * the PNGs land in `build/outputs/roborazzi/` for human review (regenerate with
 * `./gradlew :tv:recordRoborazziDebug`). They are NOT automated golden gates (no
 * goldens committed, `:tv:verifyRoborazziDebug` is not run), matching the repo rule
 * that UI regressions are caught via the gallery, not visual snapshots.
 *
 * Determinism: entrance/idle animations are frozen by disabling the compose test
 * clock's auto-advance and stepping a fixed amount.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w960dp-h540dp-land-xhdpi") // 960x540dp @ 2.0 density = 1920x1080px
class ComposeScreenshotTest {

    @get:Rule
    val compose = createComposeRule()

    private fun shoot(name: String, settleMs: Long = 1_800L, content: @Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { Backdrop(content) }
        // Step past the entrance animations to a fixed frame.
        compose.mainClock.advanceTimeBy(settleMs)
        compose.onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Composable
    private fun Backdrop(content: @Composable () -> Unit) =
        Box(Modifier.fillMaxSize().background(Tokens.bgPrimary)) { content() }

    private fun chromeShot(
        name: String,
        fixture: String,
        page: LobbyPage = LobbyPage.Lobby,
        settleMs: Long = 1_800L,
    ) {
        val model = GalleryFixtures.chrome(fixture)
        shoot(name, settleMs) { DisplayChrome(model = model, picture = {}, page = page) }
    }

    // ── Lobby ─────────────────────────────────────────────────────────────────────

    private fun lobbyShot(name: String, fixture: String) {
        val model = GalleryFixtures.chrome(fixture)
        // Modules-only, like the production render.
        val qr = QrRenderer.render(model.room!!.joinUrl, 480, light = 0x00000000).asImageBitmap()
        shoot(name) { LobbyScreen(model = model, onStart = {}, qrOverride = qr) }
    }

    @Test fun lobby() = lobbyShot("lobby", """{"scenario":"lobby","players":4,"host":0}""")
    @Test fun lobby2p() = lobbyShot("lobby_2p", """{"scenario":"lobby","players":2,"host":0}""")
    @Test fun lobby8p() = lobbyShot("lobby_8p", """{"scenario":"lobby","players":8,"host":0}""")
    @Test fun lobbyLongNames() = lobbyShot("lobby_long_names", """{"scenario":"lobby","players":4,"host":0,"names":"long"}""")
    @Test fun lobbyWaiting() = lobbyShot("lobby_waiting", """{"scenario":"lobby","players":0}""")
    @Test fun lobbyHighscores() = lobbyShot("lobby_highscores", """{"scenario":"lobby","players":4,"host":0,"highscores":true}""")

    // ── The lobby's pages ─────────────────────────────────────────────────────────

    // Only the dependency data is made up. The order comes from the app's own
    // assembleLicenseList, which is why the list is unsorted here.
    @Test
    fun licenses() = shoot("licenses") {
        LicensesScreen(
            entries = assembleLicenseList(
                code = listOf(
                    LicenseEntry("WebRTC SDK", "The WebRTC project authors", "The 3-Clause BSD License", null, "Copyright (c) 2011, The WebRTC project authors."),
                    LicenseEntry("Compose UI", "The Android Open Source Project", "Apache License 2.0", null, "Apache License 2.0\n\n(full text...)"),
                    LicenseEntry("Filament", "The Android Open Source Project", "Apache License 2.0", null, "Apache License 2.0\n\n(full text...)"),
                    LicenseEntry("double-conversion", "The V8 project authors", "BSD 3-Clause License", null, "Copyright 2006-2011, the V8 project authors."),
                    LicenseEntry("stb_image", "Sean Barrett", "MIT License", null, "MIT License\n\n(full text...)"),
                ),
                music = LicenseEntry("Lunar Joyride", "FoxSynergy", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0/", null),
                font = LicenseEntry("Outfit", "The Outfit Project Authors", "SIL Open Font License 1.1", null, "Copyright 2021 The Outfit Project Authors"),
            ),
            onOpenLicense = {},
        )
    }

    // The QR URLs derive from the locale (English default → /en/).
    @Test fun about() = chromeShot("about", """{"scenario":"lobby","players":0}""", page = LobbyPage.About)

    // ── Results ───────────────────────────────────────────────────────────────────

    @Test fun results() = chromeShot("results", """{"scenario":"results","players":4,"host":0}""")
    @Test fun resultsSolo() = chromeShot("results_solo", """{"scenario":"results","players":1,"host":0}""")
    @Test fun results8p() = chromeShot("results_8p", """{"scenario":"results","players":8,"host":0}""")

    // Settled past the board rows' staggered entrance (the last of ten lands 2s in).
    private fun highscoresShot(name: String, fixture: String) = chromeShot(name, fixture, settleMs = 2_600L)

    @Test fun resultsHighscores() =
        highscoresShot("results_highscores", """{"scenario":"results","players":4,"host":0,"highscores":true}""")
    @Test fun resultsHighscoresSolo() =
        highscoresShot("results_highscores_solo", """{"scenario":"results","players":1,"host":0,"highscores":true}""")
    @Test fun resultsHighscores8p() =
        highscoresShot("results_highscores_8p", """{"scenario":"results","players":8,"host":0,"highscores":true}""")

    // A winner's name whose title leaves the upper pieces no room (web .wide-winner).
    @Test
    fun resultsHighscoresWideWinner() {
        val scene = GalleryFixtures.chrome("""{"scenario":"results","players":4,"host":0,"highscores":true}""")
        val winner = "WWWWWWWWWWWWWWWW"
        val results = scene.results!!
        val model = scene.copy(
            results = results.copy(
                winner = results.winner!!.copy(name = winner),
                rows = results.rows.mapIndexed { i, row -> if (i == 0) row.copy(name = winner) else row },
            ),
        )
        shoot("results_highscores_wide_winner", 2_600L) { DisplayChrome(model = model, picture = {}) }
    }

    // Gallery clip (scenarios.json `results-transition`): 1s in, the round ends into
    // results with the local board, the web and tvOS clips' timeline. Filmed on the
    // virtual clock, two 16ms frames per capture (31.25 fps) for 5s, into
    // results_transition/NNN.png (scripts/gallery/encode-android-clip.sh).
    @Test
    fun resultsTransitionClip() {
        var model by mutableStateOf(
            GalleryFixtures.chrome("""{"scenario":"results-transition","players":4,"host":0,"variant":"lv1","t":992}"""),
        )
        compose.mainClock.autoAdvance = false
        compose.setContent { Backdrop { DisplayChrome(model = model, picture = {}) } }
        for (frame in 0 until CLIP_FRAMES) {
            if (frame == CLIP_SWITCH_FRAME) {
                model = GalleryFixtures.chrome("""{"scenario":"results-transition","players":4,"host":0,"variant":"lv1","t":1008}""")
            }
            compose.mainClock.advanceTimeBy(CLIP_FRAME_MS)
            compose.onRoot().captureRoboImage("$OUT/results_transition/%03d.png".format(frame))
        }
    }

    // ── Countdown / pause ─────────────────────────────────────────────────────────

    @Test fun countdown() = chromeShot("countdown", """{"scenario":"countdown","players":4}""")
    @Test fun pause() = chromeShot("pause", """{"scenario":"pause","players":4,"host":0}""")

    // Real focus events can't fire here (Robolectric's headless compose host never
    // gains window focus), so this seeds the switch's focused state through the
    // shot-only override — the same `focused` boolean the focus system drives, so the
    // styling is the genuine focused visual.
    @Test
    fun pauseMusic() = shoot("pause_music") {
        PauseOverlay(
            hostColor = 0,
            musicOn = true,
            onToggleMusic = {},
            onContinue = {},
            onNewGame = {},
            musicFocusedForShot = true,
        )
    }

    // ── Connection overlay: lost mid-game, and a room that never opened ─────────────

    @Test fun connectionReconnecting() = chromeShot("connection_reconnecting", """{"scenario":"reconnecting","players":4}""")
    @Test fun connectionDisconnected() =
        chromeShot("connection_disconnected", """{"scenario":"disconnected","players":4,"host":0}""")
    @Test fun createErrorRetry() = chromeShot("create_error_retry", """{"scenario":"create-error-retry","players":0}""")
    @Test fun createError() = chromeShot("create_error", """{"scenario":"create-error","players":0}""")

    private companion object {
        // Roborazzi resolves relative paths from the module dir (the test working dir).
        const val OUT = "build/outputs/roborazzi"
        const val CLIP_FRAME_MS = 32L
        const val CLIP_FRAMES = 157          // 5s
        const val CLIP_SWITCH_FRAME = 31     // 1s
    }
}
