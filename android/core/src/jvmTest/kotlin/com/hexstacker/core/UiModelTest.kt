package com.hexstacker.core

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject

class UiModelTest {

    private val documents = File(System.getProperty("hexcore.fixtures")).readLines()
        .map { Json.parseToJsonElement(it).jsonObject }
        .filter { "chrome" in it }

    /** Every recorded chrome document, decoded as the app does it and written out again. */
    @Test
    fun carriesEveryFieldOfTheChromeDocument() {
        assertTrue(documents.size > 100, "only ${documents.size} documents in the corpus")
        val writer = Json { encodeDefaults = true }
        for (line in documents) {
            val document = line.getValue("chrome").jsonObject
            val model = EngineJson.decodeFromJsonElement<UiModel>(document)
            val shown = JsonObject(document - setOf("epoch", "relay"))
            assertEquals<Any>(shown, writer.encodeToJsonElement(model), "${line["fixture"]}")
        }
    }

    @Test
    fun theHostTintsTheActions() {
        val players = listOf(UiModel.Player(3, "Ann", 5, 1), UiModel.Player(4, "Bo", 2, 1))
        assertEquals(2, UiModel(players = players, host = 4).hostColor)
        assertEquals(null, UiModel(players = players).hostColor)
    }
}
