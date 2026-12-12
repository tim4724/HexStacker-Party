package com.hexstacker.tv.audio

import android.os.Looper
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MusicPlayerTest {
    private val instr = InstrumentationRegistry.getInstrumentation()

    @Test
    fun mutedAndBackgroundTransitionsKeepTheMatchState() {
        lateinit var music: MusicPlayer
        instr.runOnMainSync { music = MusicPlayer(instr.targetContext) }

        // Query on the owning looper, after all commands above the probe in the queue.
        fun checkPlayback(expected: Boolean?, requirePlaying: Boolean = false) {
            val deadline = SystemClock.uptimeMillis() + 5000
            do {
                val sampled = CountDownLatch(1)
                var requested: Boolean? = null
                var playing = false
                var onMain = true
                instr.runOnMainSync {
                    music.inspectPlayer {
                        onMain = Looper.myLooper() == Looper.getMainLooper()
                        requested = it?.playWhenReady
                        playing = it?.isPlaying == true && it.volume > 0f
                        sampled.countDown()
                    }
                }
                assertTrue("audio queue stalled", sampled.await(10, TimeUnit.SECONDS))
                assertFalse(onMain)
                assertEquals(expected, requested)
                if (!requirePlaying || playing) return
                SystemClock.sleep(30)
            } while (SystemClock.uptimeMillis() < deadline)
            error("music did not start")
        }

        try {
            instr.runOnMainSync {
                music.resumeFromBackground()
                music.pause()
                music.resume() // pre-GO
                music.setMuted(true)
                music.warmUp()
                music.start()
            }
            checkPlayback(null) // no player allocated
            instr.runOnMainSync { music.setMuted(false) }
            checkPlayback(true, requirePlaying = true)
            instr.runOnMainSync {
                music.pause()
                music.setMuted(true) // interrupts the fade
                music.resume()
            }
            checkPlayback(false)
            instr.runOnMainSync {
                music.pauseForBackground()
                music.setMuted(false)
            }
            checkPlayback(false)
            instr.runOnMainSync { music.resumeFromBackground() }
            checkPlayback(true, requirePlaying = true)
            instr.runOnMainSync {
                music.stop()
                music.setMuted(true)
                music.setMuted(false)
                music.pauseForBackground()
                music.resumeFromBackground()
            }
            checkPlayback(false)
        } finally {
            instr.runOnMainSync { music.release() }
        }
    }
}
