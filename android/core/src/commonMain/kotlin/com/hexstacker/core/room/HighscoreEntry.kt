package com.hexstacker.core.room

import kotlinx.serialization.Serializable

/**
 * One row of the local highscore board, as `RoomCore.addHighscores` returns it. The
 * name is stored as it read when its round ended. [playerId] is set on this round's
 * entries (so they take the player's colour), [best] on a new #1.
 */
@Serializable
data class HighscoreEntry(
    val rank: Int,
    val name: String? = null,
    val lines: Int,
    val playerId: Int? = null,
    val best: Boolean = false,
)
