package com.hexstacker.tv

import android.content.Intent
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import java.io.File
import kotlin.random.Random
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * From a controller's packet to the frame that shows it, as SurfaceFlinger presented it:
 * the composition is in it, the panel's own processing is not. The boards stand still but
 * for the presses, so every frame belongs to the press before it.
 *
 * Compares debug.hex.early (HexHost) off and on, alternating. Needs an awake TV:
 *
 *   ./gradlew :tv:connectedDebugAndroidTest \
 *     -Pandroid.testInstrumentationRunnerArguments.class=com.hexstacker.tv.InputToDisplayLatencyTest
 *   adb logcat -d -s HexPerf
 */
@RunWith(AndroidJUnit4::class)
class InputToDisplayLatencyTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)

    @Test
    fun pressToPresentedFrame() {
        try {
            for (early in listOf(0, 1, 0, 1)) for (players in listOf(1, 8)) measure(early, players)
        } finally {
            device.executeShellCommand("setprop debug.hex.early 0")
        }
    }

    private fun measure(early: Int, players: Int) {
        device.executeShellCommand("setprop debug.hex.early $early") // read when the host starts
        val activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra("hexShot", """{"scenario":"playing","players":$players}"""),
        ) as MainActivity
        try {
            runBlocking { withTimeout(60_000) { activity.host.presented.first { it } } }
            activity.host.laneOpened(PEER)
            press(activity, 1, 30) // for the JIT, and until the last strings are there
            val presses = press(activity, 31, 100)
            Thread.sleep(500)
            val frames = presentTimes()
            val ms = presses.mapNotNull { at -> frames.firstOrNull { it > at }?.let { (it - at) / 1e6 } }
                .filter { it < MIN_GAP_MS }.sorted()
            assertTrue("only ${ms.size} of ${presses.size} presses have a frame", ms.size >= presses.size * 0.9)
            Log.i(
                "HexPerf",
                "press to presented frame, early=$early, $players player(s): n=${ms.size} p50=%.1f ms p95=%.1f ms"
                    .format(ms[ms.size / 2], ms[ms.size * 95 / 100]),
            )
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
            instrumentation.waitForIdleSync()
        }
    }

    /** Left and right by turns, at any moment between two frames. The packets' send times. */
    private fun press(activity: MainActivity, first: Int, count: Int): List<Long> = List(count) { i ->
        Thread.sleep(MIN_GAP_MS + Random.nextLong(17))
        val number = first + i
        val packet = """{"ps":$number,"t":0,"h":[{"type":"input","action":"${if (number % 2 == 0) "left" else "right"}"}]}"""
        System.nanoTime().also { activity.host.lane(PEER, packet.encodeToByteArray()) {} }
    }

    /** When the last 127 frames of the engine's surface were presented, on nanoTime's clock. */
    private fun presentTimes(): List<Long> {
        // A file, because executeShellCommand splits at every space and knows no quotes.
        val script = File(instrumentation.targetContext.externalCacheDir, "latency.sh")
        script.writeText(
            """
            layer=$(dumpsys SurfaceFlinger --list | sed -E 's/^RequestedLayerState\{(.*) parentId=.*/\1/' |
              grep MainActivity | grep -E 'BLAST|^SurfaceView - ' | tail -1)
            dumpsys SurfaceFlinger --latency "${'$'}layer"
            """.trimIndent(),
        )
        return device.executeShellCommand("sh $script").lines()
            .mapNotNull { it.trim().split(Regex("\\s+")).takeIf { row -> row.size == 3 }?.get(1)?.toLong() }
            .filter { it in 1 until Long.MAX_VALUE }
    }

    private companion object {
        const val PEER = 1
        const val MIN_GAP_MS = 80L // well above any latency, so no frame is counted for the next press
    }
}
