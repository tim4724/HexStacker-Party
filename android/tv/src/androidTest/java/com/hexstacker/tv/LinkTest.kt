package com.hexstacker.tv

import android.content.Intent
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.hexstacker.tv.ui.webLabel
import java.net.InetAddress
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Drive the real Activity and its native session through a loopback relay. */
@RunWith(AndroidJUnit4::class)
class LinkTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val context = instrumentation.targetContext

    private fun server() = MockWebServer().apply { start(InetAddress.getByName("127.0.0.1"), 0) }

    private fun launch(server: MockWebServer, shot: String? = null) = ActivityScenario.launch<MainActivity>(
        Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            .putExtra("hexShot", shot)
            .putExtra("hexTestRelayPort", server.port),
    )

    /** One connection. Only room commands and snapshots go in the test's queue. */
    private class Relay(server: MockWebServer, private val answerJoin: Boolean = true) : WebSocketListener() {
        private val frames = LinkedBlockingQueue<JSONObject>()
        lateinit var socket: WebSocket

        init {
            server.enqueue(MockResponse.Builder().webSocketUpgrade(this).build())
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            socket = webSocket
            val frame = JSONObject(text)
            when (frame.getString("type")) {
                "create" -> {
                    webSocket.send("""{"type":"created","room":"TEST42","instance":"eu1","index":0}""")
                    webSocket.send("""{"type":"peer_joined","index":1}""")
                    webSocket.send("""{"type":"message","from":1,"data":{"type":"hello","name":"Alex"}}""")
                }
                "join" -> if (answerJoin) {
                    webSocket.send("""{"type":"joined","room":"TEST42","peers":[1],"index":0}""")
                }
                "send" -> {
                    if (frame.getInt("to") == 0 && answerJoin) {
                        webSocket.send("""{"type":"message","from":0,"data":{"type":"_heartbeat"}}""")
                        webSocket.send("""{"type":"message","from":1,"data":{"type":"ping","t":1}}""")
                    }
                    return
                }
            }
            frames.add(frame)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            frames.add(JSONObject().put("type", "socket_closed"))
            webSocket.close(code, null)
        }

        fun next(type: String): JSONObject {
            val frame = frames.poll(15, TimeUnit.SECONDS) ?: error("No $type from the display")
            assertEquals(type, frame.getString("type"))
            return frame
        }

        fun snapshot(state: String, paused: Boolean = false) {
            val room = next("set_state").getJSONObject("data")
            assertEquals(state, room.getString("roomState"))
            assertEquals(paused, room.getBoolean("paused"))
            assertEquals("Alex", room.getJSONObject("players").getJSONObject("1").getString("name"))
        }

        fun lobby(): String {
            val client = next("create").getString("clientId")
            next("set_state") // placeholder before hello
            snapshot("lobby")
            return client
        }

        fun expectJoin(client: String) {
            val join = next("join")
            assertEquals("TEST42", join.getString("room"))
            assertEquals(client, join.getString("clientId"))
        }
    }

    @Test
    fun invalidShotExtrasStillOpenTheLobby() {
        server().use { server ->
            for (shot in listOf("removed-gallery-row", """{"scenario":""")) {
                val relay = Relay(server)
                launch(server, shot).use {
                    relay.lobby()
                    assertTrue(device.wait(Until.hasObject(By.text(context.getString(R.string.lobby_start))), 5000))
                }
            }
        }
    }

    @Test
    fun backgroundKeepsTheRoomAndFinishingClosesIt() {
        server().use { server ->
            val original = Relay(server)
            val restored = Relay(server)
            launch(server).use { activity ->
                val client = original.lobby()
                activity.moveToState(Lifecycle.State.CREATED)
                original.next("socket_closed") // no close_room when leaving temporarily
                activity.moveToState(Lifecycle.State.RESUMED)
                restored.expectJoin(client)
                restored.snapshot("lobby")
                assertTrue(device.wait(Until.hasObject(By.text(context.getString(R.string.lobby_start))), 5000))
                // Finish in the foreground. ActivityScenario.close() stops
                // the activity first, which exercises the background path.
                activity.onActivity { it.finish() }
                restored.next("close_room")
                restored.next("socket_closed")
            }
        }
    }

    @Test
    fun failedMachineHandshakeRetriesByRoomCode() {
        server().use { server ->
            val original = Relay(server)
            server.enqueue(MockResponse.Builder().code(503).build())
            val restored = Relay(server)
            launch(server).use {
                val client = original.lobby()
                original.socket.close(1001, "drop")
                restored.expectJoin(client)
                restored.snapshot("lobby")
                assertEquals("/", server.takeRequest().target)
                assertEquals("/TEST42?instance=eu1", server.takeRequest().target)
                assertEquals("/TEST42", server.takeRequest().target)
            }
        }
    }

    @Test
    fun unansweredJoinPreservesManualPause() {
        server().use { server ->
            val original = Relay(server)
            val silent = Relay(server, answerJoin = false)
            val restored = Relay(server)
            launch(server).use {
                val client = original.lobby()
                original.socket.send("""{"type":"message","from":1,"data":{"type":"start_game"}}""")
                original.snapshot("countdown")
                original.snapshot("playing")
                original.socket.send("""{"type":"message","from":1,"data":{"type":"pause_game"}}""")
                original.snapshot("playing", paused = true)
                val resume = By.text(context.getString(R.string.continue_btn))
                assertTrue(device.wait(Until.hasObject(resume), 5000))

                original.socket.close(1001, "drop")
                val overlay = By.text(context.resources.webLabel(R.string.reconnecting))
                assertTrue(device.wait(Until.hasObject(overlay), 5000))
                silent.expectJoin(client)
                // Back still reaches the game's pause handler under this overlay.
                device.pressBack()
                restored.expectJoin(client)
                restored.snapshot("playing", paused = true)
                assertTrue(device.wait(Until.gone(overlay), 5000))
                assertTrue(device.wait(Until.hasObject(By.focused(true).hasDescendant(resume)), 5000))
                device.pressDPadCenter()
                restored.snapshot("playing")
                assertTrue(device.wait(Until.gone(resume), 5000))
            }
        }
    }
}
