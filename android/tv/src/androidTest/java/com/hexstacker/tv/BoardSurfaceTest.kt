package com.hexstacker.tv

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.os.SystemClock
import android.view.SurfaceView
import android.view.ViewGroup
import androidx.core.view.descendants
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/** Run on both 1080p and 4K. A successful beginFrame alone can still leave a blank TV. */
@RunWith(AndroidJUnit4::class)
class BoardSurfaceTest {
    @Test
    fun eightBoardsRenderAtWindowResolution() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val intent = Intent(instrumentation.targetContext, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            .putExtra("hexShot", "game-8p")
        ActivityScenario.launch<MainActivity>(intent).use { scenario ->
            val deadline = SystemClock.elapsedRealtime() + 15000
            while (SystemClock.elapsedRealtime() < deadline) {
                SystemClock.sleep(300)
                var presented = false
                scenario.onActivity { activity ->
                    presented = activity.host.presented.value
                    if (presented) {
                        val root = activity.window.decorView as ViewGroup
                        val view = root.descendants.filterIsInstance<SurfaceView>().first()
                        assertEquals(view.width, view.holder.surfaceFrame.width())
                        assertEquals(view.height, view.holder.surfaceFrame.height())
                    }
                }
                if (!presented) continue
                val shot = instrumentation.uiAutomation.takeScreenshot() ?: continue
                // game-8p has filled wells and white level labels on both rows.
                val visible = rowVisible(shot, 0) && rowVisible(shot, 45)
                shot.recycle()
                if (visible) return
            }
            fail("Missing tiles or level labels on the eight-player surface")
        }
    }

    private fun rowVisible(shot: Bitmap, offset: Int): Boolean {
        var tiles = 0
        var letters = 0
        for (x in shot.width * 12 / 100 until shot.width * 20 / 100 step 2) {
            for (y in shot.height * (offset + 41) / 100 until shot.height * (offset + 46) / 100 step 2) {
                val pixel = shot.getPixel(x, y)
                val high = maxOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel))
                val low = minOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel))
                if (high > 170 && high - low > 70) tiles++
            }
        }
        for (x in shot.width * 16 / 100 until shot.width * 24 / 100) {
            for (y in shot.height * (offset + 5) / 100 until shot.height * (offset + 9) / 100) {
                val pixel = shot.getPixel(x, y)
                if (minOf(Color.red(pixel), Color.green(pixel), Color.blue(pixel)) > 130) letters++
            }
        }
        return tiles >= 30 && letters >= 20
    }
}
