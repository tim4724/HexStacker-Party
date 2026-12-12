package com.hexstacker.tv.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import kotlin.math.hypot
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GlowCacheTest {
    @Test
    fun croppedGlowsMatchFullScreenAtNativeResolution() {
        for ((stop, color) in listOf(
            0.55f to Tokens.accentPrimary.copy(alpha = 0.06f),
            0.60f to Color.Yellow.copy(alpha = 0.08f),
        )) {
            val cache = GlowCache(color, stop)
            for ((w, h) in listOf(1920 to 1080, 721 to 1281)) {
                val glow = checkNotNull(cache.get(w, h))
                assertSame(glow, cache.get(w, h))
                if (w == 1920) assertTrue(glow.bitmap.width * glow.bitmap.height < w * h * 0.8)

                val expected = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                val cx = w * 0.5f
                val cy = h * 0.3f
                val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    isDither = true
                    shader = RadialGradient(
                        cx, cy, stop * hypot(cx, h - cy), color.toArgb(), 0, Shader.TileMode.CLAMP,
                    )
                }
                Canvas(expected).drawRect(0f, 0f, w.toFloat(), h.toFloat(), paint)
                val actual = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                Canvas(actual).drawBitmap(glow.bitmap.asAndroidBitmap(), glow.origin.x, glow.origin.y, null)
                assertTrue("glow at $stop on ${w}x$h", expected.sameAs(actual))
            }
        }
    }
}
