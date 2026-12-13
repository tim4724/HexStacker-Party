package com.hexstacker.tv.render

import org.junit.Assert.assertEquals
import org.junit.Test

class BoardFramePacerTest {
    @Test
    fun oneFollowUpAfterIdleDoesNotOpenTheQueueToSustainedBursts() {
        val period = 16_666_666L
        val pacer = BoardFramePacer(60f, startNs = 0L)
        val idle = 10 * period
        assertEquals(0L, pacer.delayNs(idle, changed = true))
        assertEquals(period - 1, pacer.delayNs(idle + 1))
        assertEquals(0L, pacer.delayNs(idle + 2, changed = true))
        assertEquals(period - 1, pacer.delayNs(idle + 3, changed = true))
        for (frame in 1..120) {
            val next = idle + 2 + frame * period
            assertEquals(period / 2, pacer.delayNs(next - period / 2, changed = true))
            assertEquals(0L, pacer.delayNs(next, changed = true))
            assertEquals(period - 1, pacer.delayNs(next + 1, changed = true))
        }
    }

    @Test
    fun onlyFullRoomsWaitForTheNextRefreshOnInput() {
        for (players in 1..8) {
            val pacer = BoardFramePacer(60f, startNs = 0L)
            pacer.delayNs(0L)
            val delay = pacer.delayNs(1_000_000L, immediate = !BoardFramePacer.paceInputs(players), changed = true)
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
