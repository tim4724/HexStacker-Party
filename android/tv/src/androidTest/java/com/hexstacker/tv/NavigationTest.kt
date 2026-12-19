package com.hexstacker.tv

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.hexstacker.tv.ui.PauseOverlay
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * Drives the lobby's D-pad focus + the About/Licenses page stack against the
 * real app on a TV emulator (the Android analog of the tvOS
 * UITests/NavigationTests): START holds focus after the entrance, Up reaches
 * the ⓘ, Select pushes About then Licenses then a license's text page, and
 * Back pops one level per press with focus re-seated at every stop.
 *
 * uiautomator (not the Compose test rule) on purpose: it injects real key
 * events through the window and never waits for Compose idleness, which the
 * lobby's infinite ambient animation would stall. Focus regressions are
 * invisible to unit tests and screenshots (a lost D-pad focus renders
 * pixel-identical until a key is pressed); this live loop is what catches them.
 *
 * Back is never pressed at the lobby root: there it exits to the launcher by
 * design, which would end the run.
 */
@RunWith(AndroidJUnit4::class)
class NavigationTest {

    /** The chrome recases some labels of the catalogue (ui/WebLabels.kt). */
    private fun label(text: String) = By.text(Pattern.compile(Pattern.quote(text), Pattern.CASE_INSENSITIVE or Pattern.UNICODE_CASE))

    @Test
    fun downFromMusicReturnsToContinue() {
        val instr = InstrumentationRegistry.getInstrumentation()
        val device = UiDevice.getInstance(instr)
        val ctx = instr.targetContext
        val activity = instr.startActivitySync(
            Intent(ctx, ComponentActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ComponentActivity
        fun assertFocused(text: String) {
            val selector = By.focused(true).hasDescendant(label(text))
            assertTrue("Expected focus on $text", device.wait(Until.hasObject(selector), 5000))
        }
        try {
            instr.runOnMainSync {
                activity.setContent {
                    PauseOverlay(
                        hostColor = 0, musicOn = true,
                        onToggleMusic = {}, onContinue = {}, onNewGame = {},
                    )
                }
            }
            val resume = ctx.getString(R.string.continue_btn)
            val music = ctx.getString(R.string.settings_game_music)
            assertTrue("pause menu not visible", device.wait(Until.hasObject(label(music)), 15000))
            // A standalone ComponentActivity can have no initial focus. Navigate
            // to Music from either row before checking the two directions below.
            device.pressDPadUp()
            device.pressDPadUp()
            assertFocused(music)
            device.pressDPadDown()
            assertFocused(resume)
            device.pressDPadRight()
            assertFocused(ctx.getString(R.string.new_game))
        } finally {
            instr.runOnMainSync { activity.finish() }
            instr.waitForIdleSync()
        }
    }

    @Test
    fun lobbyFocusAndAboutLicensesNavigation() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val device = UiDevice.getInstance(instrumentation)
        val ctx = instrumentation.targetContext

        ctx.startActivity(
            Intent(ctx, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )

        // Labels from the app's own resources (the emulator locale governs which
        // translation both sides see).
        val waiting = ctx.getString(R.string.waiting_for_players)
        val privacy = ctx.getString(R.string.privacy)
        val licenses = ctx.getString(R.string.licenses_title)

        // Entrance stagger + the deferred focus seed (requestFocus applies once
        // the window gains focus) settle before the first press. The focusable
        // node and its label are separate nodes in the a11y tree (the clickable
        // wrapper carries focus, the Text child carries the string), so focus
        // checks match "focused node with the label as descendant".
        fun focusedWithText(text: String) = By.focused(true).hasDescendant(label(text))
        assertTrue("lobby START button not found", device.wait(Until.hasObject(label(waiting)), 15_000))
        assertTrue(
            "START must hold focus after the entrance",
            device.wait(Until.hasObject(focusedWithText(waiting)), 5_000),
        )

        // Up reaches the ⓘ; Select pushes About. Asserted via the outcome: if
        // focus were lost (the regression class this test exists for), Select
        // would do nothing and About never opens.
        device.pressDPadUp()
        device.pressDPadCenter()
        assertTrue(
            "About did not open (Up must reach the info button)",
            device.wait(Until.hasObject(label(privacy)), 5_000),
        )
        assertTrue(
            "LICENSES must hold focus on About entry",
            device.wait(Until.hasObject(focusedWithText(licenses)), 5_000),
        )

        // Select drills into the Licenses list; the first row (Lunar Joyride,
        // assembleLicenseList leads with the music credit) seats focus, so a
        // further Select opens its text page (the CC BY 3.0 URL fallback).
        device.pressDPadCenter()
        assertTrue("Licenses list did not open", device.wait(Until.hasObject(By.textContains("Lunar Joyride")), 5_000))
        device.pressDPadCenter()
        assertTrue(
            "license text page did not open (first row must hold focus)",
            device.wait(Until.hasObject(By.textContains("creativecommons.org")), 5_000),
        )

        // Back pops one level per press: text -> list -> About -> lobby.
        device.pressBack()
        assertTrue(
            "Back did not pop to the Licenses list",
            device.wait(Until.hasObject(By.textContains("Outfit")), 5_000),
        )
        device.pressBack()
        assertTrue("Back did not pop to About", device.wait(Until.hasObject(label(privacy)), 5_000))
        assertFalse(
            "Back from Licenses must stop at About, not fall through to the lobby",
            device.hasObject(label(waiting)),
        )
        device.pressBack()
        assertTrue("Back did not return to the lobby", device.wait(Until.hasObject(label(waiting)), 5_000))
        assertTrue(
            "focus must re-seat on START after the pop",
            device.wait(Until.hasObject(focusedWithText(waiting)), 5_000),
        )
    }
}
