package com.hexstacker.tv

import android.graphics.Bitmap
import android.graphics.Color
import java.nio.ByteBuffer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The bitmaps that answer a text request, as native/scene/hex/text_slots.h wants them. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HexTextTest {

    private val app = RuntimeEnvironment.getApplication()

    private fun raster(parts: String, outline: Int = 0, color: String = "#FF0000", spacing: Float = 0f) = rasterise(
        app,
        Json.parseToJsonElement(
            """{"id":1,"parts":$parts,"px":40,"weight":900,"color":"$color","spacing":$spacing,"outline":$outline}""",
        ).jsonObject,
    )

    private fun Bitmap.inkedColumns() =
        (0 until width).filter { x -> (0 until height).any { y -> Color.alpha(getPixel(x, y)) > 0 } }

    @Test
    fun isAsWideAsTheAdvancePlusTheMarginOnBothSides() {
        val one = raster("""[{"lit":"H"}]""").bitmap
        val two = raster("""[{"lit":"HH"}]""").bitmap
        val spaced = raster("""[{"lit":"HH"}]""", spacing = 0.5f).bitmap
        assertTrue("one letter more, the margin once", two.width - 4 in 2 * (one.width - 4) - 2..2 * (one.width - 4))
        assertEquals("half an em after each letter", two.width + 40f, spaced.width.toFloat(), 1f)
        assertTrue("the margin is empty", one.inkedColumns().first() >= 2 && one.inkedColumns().last() < one.width - 2)
        val outlined = raster("""[{"lit":"H"}]""", outline = 3).bitmap
        assertEquals("the outline widens the margin", one.width + 6, outlined.width)
        assertEquals("above and below too", one.height + 6, outlined.height)
    }

    @Test
    fun theBaselineIsWhereTheLettersStand() {
        val r = raster("""[{"lit":"H"}]""")
        val lowest = (0 until r.bitmap.height).last { y -> (0 until r.bitmap.width).any { x -> Color.alpha(r.bitmap.getPixel(x, y)) > 128 } }
        assertEquals(r.baseline - 1, lowest)
    }

    @Test
    fun copiesOutAsRgba() {
        val bitmap = raster("""[{"lit":"HHH"}]""", color = "#FF8000").bitmap
        val pixels = ByteBuffer.allocate(bitmap.byteCount).also(bitmap::copyPixelsToBuffer).array()
        val solid = pixels.toList().chunked(4).first { it[3] == 0xFF.toByte() }
        assertEquals(listOf(0xFF, 0x80, 0, 0xFF).map { it.toByte() }, solid)
    }

    @Test
    fun theOutlineIsTheBoardsColour() {
        val bitmap = raster("""[{"lit":"H"}]""", outline = 4).bitmap
        val y = bitmap.height / 2
        val first = (0 until bitmap.width).first { x -> Color.alpha(bitmap.getPixel(x, y)) == 255 }
        assertEquals(0xFF090F20.toInt(), bitmap.getPixel(first, y))
    }

    private fun width(parts: String) = raster(parts).bitmap.width

    /** Every key the engine uses, in a language whose words differ from the keys. */
    @Test
    @Config(qualifiers = "de")
    fun speaksTheDevicesLanguage() {
        val texts = mapOf(
            """{"key":"hud_hold"}""" to "Halten",
            """{"key":"hud_next"}""" to "Vorschau",
            """{"key":"hud_empty"}""" to "Leer",
            """{"key":"hud_level","n":3}""" to "Lv 3",
            """{"key":"n_lines","n":1}""" to "1 Zeile",
            """{"key":"n_lines","n":24}""" to "24 Zeilen",
            """{"key":"ko"}""" to "K.O.",
            """{"key":"double"}""" to "DOUBLE",
            """{"key":"triple"}""" to "TRIPLE!",
            """{"key":"disconnected"}""" to "Getrennt",
            """{"key":"scan_to_rejoin"}""" to "Scannen",
        )
        for ((part, text) in texts) assertEquals(part, width("""[{"lit":"$text"}]"""), width("[$part]"))
        assertEquals(width("""[{"lit":"Lv 3  ·  24 Zeilen"}]"""), width("""[{"key":"hud_level","n":3},{"lit":"  ·  "},{"key":"n_lines","n":24}]"""))
    }

    @Test
    fun aQrCodeIsExactlyTheAskedSize() {
        for (px in listOf(220, 221, 97)) {
            val code = qrBitmap("https://hexstacker.com/ABCD?claim=3#eu1", px)
            assertEquals(px, code.width)
            assertEquals(px, code.height)
            assertEquals("white around", Color.WHITE, code.getPixel(0, 0))
            assertTrue("modules inside", code.inkedBlack())
        }
    }

    private fun Bitmap.inkedBlack() = (0 until width).any { x -> getPixel(x, height / 2) == Color.BLACK }
}
