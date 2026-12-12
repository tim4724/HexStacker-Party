package com.hexstacker.tv.render

import org.junit.Assert.assertEquals
import org.junit.Test

class BoardFramePacerTest {
    @Test
    fun onlyFullRoomsWaitForTheNextRefreshOnInput() {
        for (players in 1..8) {
            val pacer = BoardFramePacer(60f, startNs = 0L)
            pacer.delayNs(0L)
            val delay = pacer.delayNs(1_000_000L, immediate = !BoardFramePacer.paceInputs(players))
            assertEquals(if (players == 8) 15_666_666L else 0L, delay)
        }
    }

    @Test
    fun lateWakeupsDoNotAccumulateAndIdleBoardsDoNotCatchUp() {
        val period = 16_666_666L
        val pacer = BoardFramePacer(60f, startNs = 0L)
        assertEquals(0L, pacer.delayNs(0L))
        for (frame in 1..600) {
            val deadline = frame * period
            assertEquals(50_000L, pacer.delayNs(deadline - 50_000L))
            assertEquals(0L, pacer.delayNs(deadline + 100_000L))
        }
        val afterIdle = 900 * period + 123L
        assertEquals(0L, pacer.delayNs(afterIdle))
        assertEquals(period, pacer.delayNs(afterIdle))
    }
}
