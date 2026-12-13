package com.hexstacker.tv.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.unit.IntSize
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.hypot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GlowCacheTest {
    @Test
    fun glowsFadeInTheirOwnColourWithoutBands() {
        for ((stop, color) in listOf(
            0.55f to Tokens.accentPrimary.copy(alpha = 0.06f),
            0.60f to Color.Yellow.copy(alpha = 0.08f),
        )) {
            for ((w, h) in listOf(1920 to 1080, 721 to 1281)) {
                val glow = GlowCache.bake(color, stop, IntSize(w, h))
                assertSame(glow, GlowCache.cached(color, stop, IntSize(w, h)))
                if (w == 1920) assertTrue(glow.bitmap.width * glow.bitmap.height < w * h * 0.8)

                val bmp = glow.bitmap.asAndroidBitmap()
                val px = ByteBuffer.allocate(bmp.byteCount).also { bmp.copyPixelsToBuffer(it) }.array()
                fun at(x: Int, y: Int, c: Int) = px[(y * bmp.width + x) * 4 + c].toInt() and 0xFF

                // Premultiplied channels track the colour times the alpha everywhere: a
                // falloff toward transparent black drew a ring darker than the backdrop.
                val rgb = floatArrayOf(color.red, color.green, color.blue)
                for (y in 0 until bmp.height) for (x in 0 until bmp.width) {
                    val a = at(x, y, 3)
                    for (c in 0..2) {
                        if (abs(at(x, y, c) - rgb[c] * a) > 2f) fail("hue drift at $x,$y on ${w}x$h")
                    }
                }

                // Placed and scaled like CSS: full strength at (0.5w, 0.3h), half at half
                // the farthest-corner radius x stop, within the one-level dither.
                val radius = stop * hypot(w * 0.5f, h * 0.7f)
                val cx = w / 2 - glow.origin.x.toInt()
                val cy = (h * 0.3f).toInt() - glow.origin.y.toInt()
                assertEquals(color.alpha * 255, at(cx, cy, 3).toFloat(), 1.5f)
                assertEquals(color.alpha * 255 / 2, at(cx + (radius / 2).toInt(), cy, 3).toFloat(), 1.5f)

                // Along the radius the alpha never sits on one level long enough to band
                // (undithered, each of its ~15-20 levels spans 30-70 px).
                var run = 1
                var longest = 1
                for (x in cx + 1 until bmp.width) {
                    run = if (at(x, cy, 3) == at(x - 1, cy, 3)) run + 1 else 1
                    longest = maxOf(longest, run)
                }
                assertTrue("alpha bands ${longest}px wide on ${w}x$h", longest < 24)

                // Clear beyond the radius.
                if (hypot(w * 0.5f - glow.origin.x, h * 0.3f - glow.origin.y) > radius + 2) {
                    assertEquals(0, at(0, 0, 3))
                }
            }
        }
    }
}
