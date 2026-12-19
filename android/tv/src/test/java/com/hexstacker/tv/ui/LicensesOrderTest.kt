package com.hexstacker.tv.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Guards the Licenses display order produced by [assembleLicenseList]: the app's music
 * and font credits lead and the code sorts alphabetically. This is the ordering the real
 * screen (buildLicenseEntries) and the screenshot fixture both run through, so a
 * regression here is a real user-visible regression, not a fixture drift.
 */
class LicensesOrderTest {

    private fun entry(name: String) = LicenseEntry(name, author = null, license = null, url = null, body = null)

    @Test
    fun musicAndFontLeadAndTheCodeSortsAlphabetically() {
        // Deliberately out of order, and including a name that would sort before the
        // music credit if the whole list were sorted flat.
        val code = listOf(entry("WebRTC SDK"), entry("stb_image"), entry("Compose UI"), entry("AboutLibraries"))

        val ordered = assembleLicenseList(code, entry("Lunar Joyride"), entry("Outfit")).map { it.name }

        assertEquals(
            listOf("Lunar Joyride", "Outfit", "AboutLibraries", "Compose UI", "stb_image", "WebRTC SDK"),
            ordered,
        )
    }
}
