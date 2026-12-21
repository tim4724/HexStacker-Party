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
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import com.hexstacker.core.UiModel
import com.hexstacker.tv.DisplayChrome
import com.hexstacker.tv.LobbyPage
import com.hexstacker.tv.R
import com.hexstacker.tv.ui.LicenseEntry
import com.hexstacker.tv.ui.LicensesScreen
import com.hexstacker.tv.ui.LobbyScreen
import com.hexstacker.tv.ui.PauseOverlay
import com.hexstacker.tv.ui.QrRenderer
import com.hexstacker.tv.ui.Tokens
import com.hexstacker.tv.ui.assembleLicenseList
import com.hexstacker.tv.ui.webLabel
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Screenshots of the chrome for the cross-platform gallery. Every state renders through
 * the app's real [DisplayChrome] from a row of scripts/gallery/scenarios.json and is named
 * by its key, for collect-shots.mjs. The background is bare: the JVM has no engine to draw
 * the boards or the lobby's ambient.
 *
 * Three shots call one full-screen widget instead, because they need a seam beyond that:
 * the lobby injects a QR code (async in the app), `licenses` a fixed dependency list (the
 * real one reads build-time AboutLibraries metadata not on the test classpath), and
 * `pause-music` the focused switch (real focus can't fire headless).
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
        key: String,
        page: LobbyPage = LobbyPage.Lobby,
        settleMs: Long = 1_800L,
    ) {
        val model = GalleryFixtures.chrome(key)
        shoot(key, settleMs) { DisplayChrome(model = model, picture = {}, page = page) }
    }

    // ── Lobby ─────────────────────────────────────────────────────────────────────

    private fun lobbyShot(key: String) {
        val model = GalleryFixtures.chrome(key)
        // Modules-only, like the production render.
        val qr = QrRenderer.render(model.room!!.joinUrl, 480, light = 0x00000000).asImageBitmap()
        shoot(key) { LobbyScreen(model = model, onStart = {}, qrOverride = qr) }
    }

    @Test fun lobby() = lobbyShot("lobby")
    @Test fun lobby1p() = lobbyShot("lobby-1p")
    @Test fun lobby2p() = lobbyShot("lobby-2p")
    @Test fun lobby5p() = lobbyShot("lobby-5p")
    @Test fun lobby8p() = lobbyShot("lobby-8p")
    @Test fun lobbyLongNames() = lobbyShot("lobby-long-names")
    @Test fun lobbyEmpty() = lobbyShot("lobby-empty")
    @Test fun lobbyHighscores() = lobbyShot("lobby-highscores")

    @Test
    fun lobbyDropKeepsItsProgressAcrossRows() {
        val ann = UiModel.Player(1, "Ann", 0, 1)
        val bo = UiModel.Player(2, "Bo", 1, 1)
        val cy = UiModel.Player(3, "Cy", 3, 1)
        var players by mutableStateOf(listOf(ann))
        compose.mainClock.autoAdvance = false
        compose.setContent { Backdrop { LobbyScreen(model = UiModel(players = players), onStart = {}) } }
        compose.mainClock.advanceTimeBy(900)

        // Cy answers first. Bo then fills the earlier seat, moving Cy down
        // a row about halfway through the 200 ms fall.
        compose.runOnIdle { players = listOf(ann, cy) }
        compose.mainClock.advanceTimeBy(112)
        compose.runOnIdle { players = listOf(ann, bo, cy) }
        compose.mainClock.advanceTimeBy(48)
        compose.onNodeWithText("Cy").assertDoesNotExist()
        compose.mainClock.advanceTimeBy(112)
        compose.onNodeWithText("Cy").assertExists()
        compose.onNodeWithText("Bo").assertDoesNotExist()
        compose.mainClock.advanceTimeBy(112)
        compose.onNodeWithText("Bo").assertExists()
    }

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
                    LicenseEntry("Zstandard", "Meta Platforms, Inc. and affiliates", "BSD 3-Clause License", null, "BSD License\n\n(full text...)"),
                ),
                music = LicenseEntry("Lunar Joyride", "FoxSynergy", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0/", null),
                font = LicenseEntry("Outfit", "The Outfit Project Authors", "SIL Open Font License 1.1", null, "Copyright 2021 The Outfit Project Authors"),
            ),
            onOpenLicense = {},
        )
    }

    // The QR URLs derive from the locale (English default → /en/).
    @Test fun about() = chromeShot("about", page = LobbyPage.About)

    // ── Results ───────────────────────────────────────────────────────────────────

    @Test fun results() = chromeShot("results")
    @Test fun resultsSolo() = chromeShot("results-solo")
    @Test fun results8p() = chromeShot("results-8p")

    // Settled past the board rows' staggered entrance (the last of ten lands 2s in).
    private fun highscoresShot(key: String) = chromeShot(key, settleMs = 2_600L)

    @Test fun resultsHighscores() = highscoresShot("results-highscores")
    @Test fun resultsHighscoresSolo() = highscoresShot("results-highscores-solo")
    @Test fun resultsHighscores8p() = highscoresShot("results-highscores-8p")

    // A winner's name whose title leaves the upper pieces no room (web .wide-winner).
    @Test
    fun resultsHighscoresWideWinner() {
        val scene = GalleryFixtures.chrome("results-highscores")
        val winner = "WWWWWWWWWWWWWWWW"
        val results = scene.results!!
        val model = scene.copy(
            results = results.copy(
                winner = results.winner!!.copy(name = winner),
                rows = results.rows.mapIndexed { i, row -> if (i == 0) row.copy(name = winner) else row },
            ),
        )
        shoot("results-highscores-wide-winner", 2_600L) { DisplayChrome(model = model, picture = {}) }
    }

    // The full tour records this transition. Test the controls and scores
    // after the swap without producing a second video.
    @Test
    fun roundEndShowsResults() {
        var model by mutableStateOf(GalleryFixtures.chrome("game"))
        compose.setContent { Backdrop { DisplayChrome(model = model, picture = {}) } }
        val results = GalleryFixtures.chrome("results-highscores")
        val resources = RuntimeEnvironment.getApplication().resources
        val again = compose.onNodeWithText(resources.webLabel(R.string.play_again))
        again.assertDoesNotExist()
        compose.runOnIdle { model = results }
        again.assertExists()
        compose.onNodeWithText(resources.getString(R.string.local_scores), ignoreCase = true).assertExists()
    }

    // ── Countdown / pause ─────────────────────────────────────────────────────────

    @Test fun countdown() = chromeShot("countdown")
    @Test fun pause() = chromeShot("pause")

    // Real focus events can't fire here (Robolectric's headless compose host never
    // gains window focus), so this seeds the switch's focused state through the
    // shot-only override — the same `focused` boolean the focus system drives, so the
    // styling is the genuine focused visual.
    @Test
    fun pauseMusic() = shoot("pause-music") {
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

    @Test fun reconnecting() = chromeShot("reconnecting")
    @Test fun disconnectedDisplay() = chromeShot("disconnected-display")
    @Test fun createErrorRetry() = chromeShot("create-error-retry")
    @Test fun createError() = chromeShot("create-error")

    private companion object {
        // Roborazzi resolves relative paths from the module dir (the test working dir).
        const val OUT = "build/outputs/roborazzi"
    }
}
