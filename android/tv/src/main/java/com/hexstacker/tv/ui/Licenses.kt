package com.hexstacker.tv.ui

import android.content.Context
import androidx.annotation.RawRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.hexstacker.tv.R
import com.mikepenz.aboutlibraries.Libs

/**
 * One row of the Licenses screen: a shipped component and the license it
 * ships under. [body] is the full license text when available, otherwise null — the
 * screen then shows only the license name + [url].
 */
data class LicenseEntry(
    val name: String,
    val author: String?,
    val license: String?,
    val url: String?,
    val body: String?,
)

/**
 * Builds the licenses list once. It is the AboutLibraries-collected dependencies
 * (parsed from res/raw/aboutlibraries.json, generated at build time by the Gradle
 * plugin) plus the attributions a dependency scan can't see: what the native engine
 * (native/) is built from, the font (OFL), and the lobby music (CC BY).
 *
 * The Apache-2.0 body — which nearly every dependency uses — is embedded in the
 * report by the plugin. Licenses it couldn't resolve to embedded text (the WebRTC
 * BSD-3-Clause) fall back to a bundled copy in res/raw; anything still missing shows
 * the license name + URL.
 */
@Composable
fun rememberLicenseEntries(): List<LicenseEntry> {
    val context = LocalContext.current
    return remember { buildLicenseEntries(context) }
}

private fun buildLicenseEntries(context: Context): List<LicenseEntry> {
    val json = rawText(context, R.raw.aboutlibraries)
    val libs = Libs.Builder().withJson(json).build()

    val deps = libs.libraries.map { lib ->
        val license = lib.licenses.firstOrNull()
        LicenseEntry(
            name = lib.name.ifBlank { lib.uniqueId },
            author = lib.developers.mapNotNull { it.name }.joinToString()
                .ifBlank { lib.organization?.name },
            license = license?.name,
            url = license?.url,
            body = (license?.licenseContent ?: fallbackBody(context, license?.name))?.plus(bundledNotices(context, lib.uniqueId)),
        )
    }

    // Attributions that are not Gradle dependencies (so AboutLibraries never sees
    // them) but whose code / assets do ship in the APK.
    val music = LicenseEntry(
        name = "Lunar Joyride",
        author = "FoxSynergy",
        license = "CC BY 3.0",
        url = "https://creativecommons.org/licenses/by/3.0/",
        body = CC_BY_MUSIC,
    )
    // The raw OFL text is font-neutral; the font contributes its own copyright header.
    val font = LicenseEntry(
        name = "Outfit",
        author = "The Outfit Project Authors",
        license = "SIL Open Font License 1.1",
        url = "https://github.com/Outfitio/Outfit-Fonts",
        body = "$OFL_OUTFIT\n\n${rawText(context, R.raw.license_ofl_1_1)}",
    )
    val engine = listOf(
        LicenseEntry(
            name = "Filament",
            author = "The Android Open Source Project",
            license = "Apache License 2.0",
            url = "https://github.com/google/filament",
            body = libs.licenses.first { it.spdxId == "Apache-2.0" }.licenseContent +
                "\n\n" + assetText(context, "filament-notices.txt"),
        ),
        LicenseEntry(
            name = "double-conversion",
            author = "The V8 project authors",
            license = "BSD 3-Clause License",
            url = "https://github.com/google/double-conversion",
            body = rawText(context, R.raw.license_double_conversion),
        ),
        LicenseEntry(
            name = "Zstandard",
            author = "Meta Platforms, Inc. and affiliates",
            license = "BSD 3-Clause License",
            url = "https://github.com/facebook/zstd",
            body = rawText(context, R.raw.license_zstd),
        ),
    )
    return assembleLicenseList(deps + engine, music, font)
}

/**
 * Final display order for the Licenses screen: the app's most audible/visible credits
 * lead ([music], then the [font]), followed by the code alphabetically. Pure (no
 * Android context) so the ordering is unit-testable and the screenshot fixture renders
 * through the same code the app runs, rather than a hand-copied order that can
 * silently drift.
 */
internal fun assembleLicenseList(code: List<LicenseEntry>, music: LicenseEntry, font: LicenseEntry): List<LicenseEntry> =
    listOf(music, font) + code.sortedBy { it.name.lowercase() }

/** Bundled full text for licenses the AboutLibraries report couldn't embed itself. */
private fun fallbackBody(context: Context, licenseName: String?): String? {
    val n = licenseName?.lowercase() ?: return null
    return when {
        "bsd" in n && "3" in n -> rawText(context, R.raw.license_bsd_3_clause)
        else -> null
    }
}

/** What a dependency bundles itself, which its own license entry leaves out. */
private fun bundledNotices(context: Context, uniqueId: String): String = when (uniqueId) {
    "io.github.webrtc-sdk:android" -> "\n\n" + assetText(context, "webrtc-notices.txt")
    "com.squareup.okhttp3:okhttp" -> "\n\n$PUBLIC_SUFFIX_LIST"
    else -> ""
}

/** native/notices/, shared with tvOS. */
private fun assetText(context: Context, name: String): String =
    context.assets.open(name).bufferedReader().use { it.readText() }

private fun rawText(context: Context, @RawRes id: Int): String =
    context.resources.openRawResource(id).bufferedReader().use { it.readText() }

// Mirrors the header of the font's upstream OFL.txt.
private const val OFL_OUTFIT =
    "Copyright 2021 The Outfit Project Authors (https://github.com/Outfitio/Outfit-Fonts)"

// MPL 2.0 asks for the license and where to get the source, not for its full text.
private const val PUBLIC_SUFFIX_LIST =
    "OkHttp includes the Public Suffix List.\n" +
        "Licensed under the Mozilla Public License 2.0\n" +
        "https://mozilla.org/MPL/2.0/\n" +
        "Source: https://publicsuffix.org/list/public_suffix_list.dat"

// CC licenses are canonically referenced by their deed URL rather than a bundled
// legal text; this is the standard CC-BY attribution for the lobby track.
private const val CC_BY_MUSIC =
    "\"Lunar Joyride\" by FoxSynergy\n" +
        "https://opengameart.org/content/lunar-joyride-8-bit\n" +
        "Licensed under Creative Commons Attribution 3.0 Unported (CC BY 3.0)\n" +
        "https://creativecommons.org/licenses/by/3.0/"
