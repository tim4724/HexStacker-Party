package com.hexstacker.tv.screenshot

import com.hexstacker.core.EngineJson
import com.hexstacker.core.UiModel
import com.hexstacker.tv.readShot
import java.io.File
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import org.robolectric.RuntimeEnvironment

/**
 * The chrome documents recorded from the web display (tests/fixtures/fixtures-corpus.jsonl),
 * decoded as the app decodes the engine's, so every platform's screenshots render the
 * same data.
 */
object GalleryFixtures {

    private val documents: Map<JsonObject, JsonObject> by lazy {
        File(System.getProperty("hexcore.fixtures")).readLines()
            .map { EngineJson.parseToJsonElement(it).jsonObject }
            .filter { "fixture" in it }
            .associate { it.getValue("fixture").jsonObject to it.getValue("chrome").jsonObject }
    }

    /** The scene recorded for a row of scripts/gallery/scenarios.json, [t] ms into it. */
    fun chrome(key: String, t: Int? = null): UiModel {
        val row = readShot(RuntimeEnvironment.getApplication(), key).fixture
        val fixture = if (t == null) row else JsonObject(row + ("t" to JsonPrimitive(t)))
        return EngineJson.decodeFromJsonElement(documents[fixture] ?: error("no recorded scene $fixture"))
    }
}
