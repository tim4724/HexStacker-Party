package com.hexstacker.baselineprofile

import android.content.ComponentName
import android.content.Intent
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Generates the app-specific baseline profile for the :tv app: the cold start up to the
 * lobby, and the chrome a match shows for a moment only (countdown, results), which is
 * over before the JIT gets to it.
 *
 * The match screens need no controller: a fixture of the engine stages them
 * (MainActivity's `hexShot`). Play itself is not covered, it is native code.
 *
 * Run with `./gradlew :tv:generateReleaseBaselineProfile` (downloads the managed AVD's
 * system image on first run). The profile is written to
 * `tv/src/release/generated/baselineProfiles/` and should be committed.
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {

    @get:Rule
    val rule = BaselineProfileRule()

    // The startup path, so it also goes into the startup profile: AGP uses that one to
    // lay out the launch classes contiguously in the dex. The screens below stay out.
    @Test
    fun startup() = rule.collect(packageName = TV_PACKAGE, includeInStartupProfile = true) {
        launch()
        // Let the full startup story play: entrance bands (~950ms) and the relay
        // create/fail settling.
        Thread.sleep(5_000)
    }

    @Test
    fun countdown() = rule.collect(packageName = TV_PACKAGE) {
        launch("""{"scenario":"countdown","players":4,"replay":true}""")
        awaitText("GO")
    }

    @Test
    fun results() = rule.collect(packageName = TV_PACKAGE) {
        launch("""{"scenario":"results-transition","players":4,"host":0,"replay":true}""")
        awaitText("Play again")
        Thread.sleep(3_000) // the entrances of rows, buttons and confetti
    }

    private fun MacrobenchmarkScope.launch(fixture: String? = null) {
        pressHome()
        // Explicit component: the TV app registers only a LEANBACK_LAUNCHER intent
        // filter, so the default getLaunchIntentForPackage-based launch finds nothing
        // on a phone AVD.
        startActivityAndWait(
            Intent(Intent.ACTION_MAIN).apply {
                component = ComponentName(TV_PACKAGE, TV_ACTIVITY)
                fixture?.let { putExtra("hexShot", it) }
            },
        )
    }

    /** The app ignores a fixture it cannot read, and the profile would be the lobby's. */
    private fun MacrobenchmarkScope.awaitText(text: String) =
        check(device.wait(Until.hasObject(By.text(text)), 15_000)) { "no \"$text\" on the screen" }

    private companion object {
        // The install identity (:tv's applicationId) and the activity's class name
        // are NOT the same string here: the app ships under the AirConsole game id
        // while its Kotlin package stays com.hexstacker.tv. ComponentName wants one
        // of each, so deriving the second from the first would resolve to nothing.
        const val TV_PACKAGE = "com.couchgames.stacker"
        const val TV_ACTIVITY = "com.hexstacker.tv.MainActivity"
    }
}
