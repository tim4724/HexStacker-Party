package com.hexstacker.core.net

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class RelayConfigTest {

    // Kept to `normalizedBase` (pure) rather than `setControllerBase`: the live base
    // is process-global. Mirrored by ParityTests.controllerBaseOverrideNormalizes
    // (Swift): the two TV apps must accept the same launch value.
    @Test
    fun normalizesTheControllerBaseOverride() {
        assertEquals("https://preview-x.hexstacker.com", RelayConfig.normalizedBase("preview-x.hexstacker.com"))
        assertEquals("https://preview-x.hexstacker.com", RelayConfig.normalizedBase("  preview-x.hexstacker.com/  "))
        assertEquals("https://preview-x.hexstacker.com", RelayConfig.normalizedBase("https://preview-x.hexstacker.com"))
        // A pasted join URL keeps only the origin (the room code is appended per room).
        assertEquals("https://preview-x.hexstacker.com", RelayConfig.normalizedBase("https://preview-x.hexstacker.com/ABCD#eu"))
        // LAN dev server: explicit http and a port survive.
        assertEquals("http://192.168.1.20:4000", RelayConfig.normalizedBase("http://192.168.1.20:4000"))
        // Nothing usable -> null, so the caller keeps production.
        assertNull(RelayConfig.normalizedBase(null))
        assertNull(RelayConfig.normalizedBase("   "))
        assertNull(RelayConfig.normalizedBase("https://"))
        assertNull(RelayConfig.normalizedBase("ftp://example.com"))
    }
}
