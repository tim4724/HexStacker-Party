package com.hexstacker.tv.screenshot

import com.hexstacker.core.EngineJson
import com.hexstacker.core.UiModel
import java.io.File
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject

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

    /** The scene recorded for this `fixture` object. */
    fun chrome(fixture: String): UiModel {
        val key = EngineJson.parseToJsonElement(fixture).jsonObject
        return EngineJson.decodeFromJsonElement(documents[key] ?: error("no recorded scene $fixture"))
    }
}
