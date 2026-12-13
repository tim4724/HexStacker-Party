package com.hexstacker.tv.audio

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.annotation.VisibleForTesting
import androidx.core.net.toUri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.RenderersFactory
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.mp3.Mp3Extractor
import com.hexstacker.tv.R

/**
 * Main enqueues audio commands in the same order as the display and Activity callbacks.
 * A dedicated looper owns the player, tracks, fades and marker callbacks. Preparing the
 * first decoder and releasing it can both block for several frames on a TV.
 */
@MainThread
@OptIn(UnstableApi::class)
class MusicPlayer(context: Context) {
    private val appContext = context.applicationContext
    private val thread = HandlerThread("hex-audio").apply { start() }
    private val commands = Handler(thread.looper)
    // Separate handler so cancelling a fade never removes a pending lifecycle command.
    private val fades = Handler(thread.looper)
    private var released = false

    private fun enqueue(action: () -> Unit) {
        if (!released) commands.post(action)
    }

    // Only the audio looper accesses the state below. The match can be running
    // while playback is suppressed by mute or Home. Neither should end the loop.
    private enum class Loop { STOPPED, PLAYING, PAUSED }
    private var loop = Loop.STOPPED
    private var muted = false
    private var background = false
    private val audible get() = !muted && !background
    private val keepAlive = OutputKeepAlive()
    private val beeps = lazy(LazyThreadSafetyMode.NONE) { BeepSynth() }
    private val player = lazy(LazyThreadSafetyMode.NONE) {
        val uri = "android.resource://${appContext.packageName}/${R.raw.lunar_joyride}".toUri()
        // Named factories instead of the defaults, which reference every extractor and
        // renderer Media3 has and so keep all of them through R8. The one track is an MP3.
        val renderers = RenderersFactory { handler, _, audioListener, _, _ ->
            arrayOf(MediaCodecAudioRenderer(appContext, MediaCodecSelector.DEFAULT, handler, audioListener))
        }
        val source = ProgressiveMediaSource.Factory(
            DefaultDataSource.Factory(appContext),
            ExtractorsFactory { arrayOf(Mp3Extractor()) },
        )
        // Constructed here so ExoPlayer binds to the audio thread’s looper.
        ExoPlayer.Builder(appContext, renderers, source)
            .setHandleAudioBecomingNoisy(false)
            .build()
            .apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(C.USAGE_GAME)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                        .build(),
                    /* handleAudioFocus = */ true,
                )
                repeatMode = Player.REPEAT_MODE_ONE
                volume = MASTER_VOLUME
                setMediaItem(MediaItem.fromUri(uri))
                prepare()
            }
    }

    /** The first player joined. Prepare ahead of GO, without decoding in an empty lobby. */
    fun warmUp() = enqueue {
        if (audible) {
            beeps.value
            player.value
        }
    }

    private fun cancelFade() = fades.removeCallbacksAndMessages(null)

    private fun fadeTo(target: Float, durationMs: Long, onComplete: () -> Unit = {}) {
        cancelFade()
        val p = player.value
        val start = p.volume
        if (!p.playWhenReady || start == target) {
            onComplete()
            return
        }
        val startTime = SystemClock.uptimeMillis()
        fades.post(object : Runnable {
            override fun run() {
                val t = ((SystemClock.uptimeMillis() - startTime).toFloat() / durationMs).coerceIn(0f, 1f)
                p.volume = start + (target - start) * t
                if (t < 1f) fades.postDelayed(this, FADE_STEP_MS) else onComplete()
            }
        })
    }

    /** Reconcile every gate, including when a mute interrupts a pause/stop fade. */
    private fun syncPlayback(fadeIn: Boolean = false) {
        cancelFade()
        if (!audible || loop != Loop.PLAYING) {
            if (player.isInitialized()) player.value.pause()
            return
        }
        val p = player.value
        p.volume = if (fadeIn) 0f else MASTER_VOLUME
        p.play()
        if (fadeIn) fadeTo(MASTER_VOLUME, PAUSE_FADE_MS)
    }

    fun setMuted(value: Boolean) = enqueue {
        if (muted != value) {
            muted = value
            syncPlayback()
        }
    }

    /** GO starts a fresh loop. A muted start defers playback until unmute. */
    fun start() = enqueue {
        loop = Loop.PLAYING
        if (player.isInitialized()) player.value.seekTo(0L)
        syncPlayback()
    }

    fun stop() = enqueue {
        loop = Loop.STOPPED
        // Rewind at the next start, so an interrupted fade needs no pending seek.
        if (player.isInitialized()) fadeTo(0f, STOP_FADE_MS) { player.value.pause() }
    }

    fun pause() = enqueue {
        if (loop == Loop.PLAYING) {
            loop = Loop.PAUSED
            if (player.isInitialized()) fadeTo(0f, PAUSE_FADE_MS) { player.value.pause() }
        }
    }

    fun resume() = enqueue {
        // A countdown pause before GO must never start music.
        if (loop == Loop.PAUSED) {
            loop = Loop.PLAYING
            syncPlayback(fadeIn = true)
        }
    }

    fun playCountdownBeep() = enqueue { if (audible) beeps.value.play(isGo = false) }
    fun playGoTone() = enqueue { if (audible) beeps.value.play(isGo = true) }

    fun pauseForBackground() = enqueue {
        background = true
        syncPlayback()
        keepAlive.stop()
    }

    fun resumeFromBackground() = enqueue {
        background = false
        keepAlive.start()
        syncPlayback()
    }

    @VisibleForTesting
    internal fun inspectPlayer(block: (Player?) -> Unit) = enqueue {
        block(if (player.isInitialized()) player.value else null)
    }

    fun release() {
        if (released) return
        released = true
        commands.post {
            cancelFade()
            keepAlive.stop()
            if (player.isInitialized()) player.value.release()
            if (beeps.isInitialized()) beeps.value.release()
            // Media3 posts its final analytics events during release. Let them
            // flush before quitSafely starts rejecting new listener messages.
            commands.post { thread.quitSafely() }
        }
    }

    companion object {
        const val MASTER_VOLUME = 0.50f
        private const val FADE_STEP_MS = 16L
        private const val STOP_FADE_MS = 400L
        private const val PAUSE_FADE_MS = 300L
    }
}
