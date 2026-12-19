package com.hexstacker.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Everything the chrome shows: the engine's `chrome` document, whose fields
 * renderChrome in public/display/DisplayUI.js explains. Not here is what only the web shows
 * (`epoch`, `relay`). The defaults are the display before the engine has spoken.
 */
@Serializable
data class UiModel(
    val screen: String = "lobby", // "lobby" | "game" | "results"
    val room: Room? = null,
    val link: Link = Link(),
    val players: List<Player> = emptyList(),
    val host: Int? = null,
    val canStart: Boolean = false,
    val record: Record? = null,
    val countdown: Int? = null, // 0 is GO
    val pause: Pause? = null,
    val muted: Boolean = false,
    val results: Results? = null,
) {
    /** The host's colour slot, which tints every action. */
    val hostColor: Int? get() = players.firstOrNull { it.id == host }?.color

    /** No [code] only in a gallery scene that drew a join URL without a room. */
    @Serializable
    data class Room(val code: String?, val joinHost: String, val joinUrl: String)

    /** [state]: "connecting" | "ok" | "reconnecting" | "gave_up" | "replaced" */
    @Serializable
    data class Link(val state: String = "connecting", val attempt: Int = 0, val max: Int = 0) {
        /** The overlay is up. The button beneath it keeps the focus, so nothing there may act. */
        val down: Boolean get() = state == "reconnecting" || state == "gave_up" || state == "replaced"
    }

    @Serializable
    data class Player(val id: Int, val name: String, val color: Int, val level: Int)

    @Serializable
    data class Record(val name: String, val lines: Int)

    @Serializable
    data class Pause(val reason: String, val overlay: Boolean)

    @Serializable
    data class Results(
        val solo: Boolean,
        val winner: Winner?,
        val rows: List<Row>,
        val highscores: List<Highscore>,
    )

    @Serializable
    data class Winner(val name: String, val color: Int?)

    /** A late joiner is [joining] and has no rank, lines or level. */
    @Serializable
    data class Row(
        val rank: Int?,
        val id: Int,
        val name: String,
        val color: Int?,
        val lines: Int?,
        val level: Int?,
        val joining: Boolean,
    )

    /** [color] on the rows this round's players hold, [best] on a new #1. */
    @Serializable
    data class Highscore(val rank: Int, val name: String, val lines: Int, val best: Boolean, val color: Int?)
}

/** Reads what the engine drains. */
val EngineJson = Json { ignoreUnknownKeys = true }
