package com.hexstacker.tv

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.Drawable
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.GraphicsMode

/** Check Android's actual vector rendering, including the smallest confetti. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LauncherIconTest {
    @Test
    fun bothBadgesFitInsideTheAdaptiveIconSafeCircle() {
        val app = RuntimeEnvironment.getApplication()
        for (resource in listOf(R.mipmap.ic_launcher, R.mipmap.ic_launcher_round)) {
            val icon = app.getDrawable(resource) as AdaptiveIconDrawable
            checkLayer("foreground", icon.foreground)
            checkLayer("monochrome", requireNotNull(icon.monochrome))
        }
    }

    private fun checkLayer(name: String, drawable: Drawable) {
        // A 108dp layer leaves a 66dp circle safe under every mask.
        val size = 108 * 4
        val radius = 33 * 4
        val image = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        drawable.setBounds(0, 0, size, size)
        drawable.draw(Canvas(image))
        val pixels = IntArray(size * size)
        image.getPixels(pixels, 0, size, 0, 0, size, size)
        var maxDistanceSquared = 0.0
        for (i in pixels.indices) {
            if (Color.alpha(pixels[i]) == 0) continue
            val dx = i % size + 0.5 - size / 2
            val dy = i / size + 0.5 - size / 2
            maxDistanceSquared = maxOf(maxDistanceSquared, dx * dx + dy * dy)
        }
        assertTrue("$name is empty", maxDistanceSquared > 0)
        assertTrue("$name extends outside the mask", maxDistanceSquared <= radius * radius)
    }
}
