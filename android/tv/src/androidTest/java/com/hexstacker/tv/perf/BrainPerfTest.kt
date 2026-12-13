package com.hexstacker.tv.perf

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.hexstacker.core.engine.EngineBridge
import com.hexstacker.core.engine.InputAction
import com.hexstacker.core.net.ControllerMessage
import com.hexstacker.core.net.Msg
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.Executors
import kotlin.math.roundToLong

/**
 * Splits the "brain" — the ~2.4 ms between an input reaching the coordinator and a snapshot
 * reaching the renderer, as `InputLatencyTest` measures it — into its stages.
 *
 * It exists because that number had become a residual: the JS binding is now ~0.08 ms and
 * the packed decode ~0.15 ms, which together account for a fraction of it, and the rest was
 * being attributed to "coordinator plumbing" by subtraction. Subtraction is not a
 * measurement, and optimising against it would be guesswork.
 *
 * Each stage is driven exactly as `DisplayCoordinator.onMessage` → `handleInput` drives it,
 * on ONE thread (the shipping shape: coordinator and engine share the game thread), so the
 * figures add up to something comparable with `InputLatencyTest`.
 */
@RunWith(AndroidJUnit4::class)
class BrainPerfTest {

    /** Compare sparse changes with simultaneous movement. Alternate directions
     *  so no player gets stuck at a wall during warmup. Includes native merge. */
    @Test
    fun frameDelivery() = runBlocking {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val bundle = ctx.assets.open("partycore.js").bufferedReader().use { it.readText() }
        Executors.newSingleThreadExecutor().asCoroutineDispatcher().use { dispatcher ->
            val bridge = EngineBridge.create(bundle, dispatcher)
            try {
                withContext(dispatcher) {
                    for (n in listOf(1, 4, 8)) {
                        for (moving in listOf(0, 1, n).distinct()) {
                            bridge.createGame((0 until n).map { EngineBridge.PlayerSpec(it, 1) }, SEED)
                            bridge.frame(0.0)
                            val left = (0 until moving).map { it to InputAction.LEFT }
                            val right = (0 until moving).map { it to InputAction.RIGHT }
                            var tick = 0
                            measureSuspend("frame: $n seats, $moving moving", 400) {
                                val batch = if (tick++ % 2 == 0) left else right
                                val snap = bridge.frame(tick * 16.667, batch).snapshot
                                if (moving > 0) check(snap?.players?.size == n)
                            }
                        }
                    }
                }
            } finally {
                bridge.close()
            }
        }
    }

    @Test
    fun whereTheBrainTimeGoes() = runBlocking {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val bundleJs = ctx.assets.open("partycore.js").bufferedReader().use { it.readText() }
        val exec = Executors.newSingleThreadExecutor { r -> Thread(r, "brain") }
        val dispatcher = exec.asCoroutineDispatcher()

        val bridge = EngineBridge.create(bundleJs, dispatcher)
        for (players in intArrayOf(2, 4, 8)) {
            header("brain stages, $players player(s)")
            bridge.createGame((0 until players).map { EngineBridge.PlayerSpec(it, 1) }, SEED)
            // Settle real content into the boards: an empty board under-measures the
            // per-seat copy and the decode both.
            var now = 0.0
            repeat(900) { now += 16.667; bridge.frame(now) }

            // 1. The inbound message, as onMessage sees it: a parsed JsonObject that still
            //    has to become a ControllerMessage before anything can dispatch on it.
            val inputJson = buildJsonObject { put("type", Msg.INPUT); put("action", "left") }
            measure("ControllerMessage.from(JsonObject)", 400) {
                ControllerMessage.from(inputJson)
            }
            measure("InputAction.fromWire", 400) { InputAction.fromWire("left") }

            // 2. The action channel + coroutine resume. Both the fastlane and the relay
            //    reach the coordinator through this, and it is on the input path twice
            //    over (inbound message, and the tick's ack) — worth pricing on its own.
            val channel = Channel<Int>(Channel.UNLIMITED)
            val drained = Channel<Int>(Channel.UNLIMITED)
            val consumer = launch(dispatcher) { for (v in channel) drained.trySend(v) }
            measureSuspend("Channel send -> consumer resume", 400) {
                channel.trySend(1)
                drained.receive()
            }
            consumer.cancel()

            // 3. A whole tick, for scale: what the 60 Hz loop costs beside all this.
            val batch = listOf(0 to InputAction.LEFT)
            withContext(dispatcher) {
                measureSuspend("bridge.frame(now, batch) [the tick]", 300) {
                    now += 16.667
                    bridge.frame(now, batch)
                }
            }
        }
        bridge.close()
        exec.shutdown()
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private fun header(text: String) = Log.i(TAG, "=== $text ===")

    private fun measure(label: String, iters: Int, body: () -> Unit) {
        repeat(iters / 4) { body() }
        val samples = ArrayList<Long>(iters)
        repeat(iters) {
            val t0 = System.nanoTime()
            body()
            samples.add(System.nanoTime() - t0)
        }
        report(label, samples)
    }

    private suspend fun measureSuspend(label: String, iters: Int, body: suspend () -> Unit) {
        repeat(iters / 4) { body() }
        val samples = ArrayList<Long>(iters)
        repeat(iters) {
            val t0 = System.nanoTime()
            body()
            samples.add(System.nanoTime() - t0)
        }
        report(label, samples)
    }

    private fun report(label: String, samples: List<Long>) {
        val s = samples.sorted()
        fun p(q: Double) = s[((s.size - 1) * q).roundToLong().toInt()] / 1000.0
        Log.i(
            TAG,
            String.format(
                "%-42s n=%-4d mean=%8.1fus  p50=%8.1f  p95=%8.1f",
                label, s.size, s.average() / 1000.0, p(0.5), p(0.95),
            ),
        )
    }

    private companion object {
        const val TAG = "HexPerf"
        const val SEED = 12345L
    }
}
