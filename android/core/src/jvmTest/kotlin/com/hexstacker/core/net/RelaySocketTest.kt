package com.hexstacker.core.net

import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** Against a local server, with the test's thread as the one the host lives on. */
class RelaySocketTest {

    private val posted = LinkedBlockingQueue<() -> Unit>()
    private val heard = mutableListOf<String>()
    private val server = MockWebServer().apply { start() }
    private val socket = RelaySocket(
        post = posted::put,
        onOpen = { heard += "open" },
        onText = { heard += it },
        onClosed = { heard += "closed $it" },
    )

    /** The server's end of one connection. */
    private inner class Relay : WebSocketListener() {
        val opened = LinkedBlockingQueue<WebSocket>()
        val got = LinkedBlockingQueue<String>()
        init { server.enqueue(MockResponse.Builder().webSocketUpgrade(this).build()) }
        override fun onOpen(webSocket: WebSocket, response: Response) { opened.put(webSocket) }
        override fun onMessage(webSocket: WebSocket, text: String) { got.put(text) }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            got.put("closing $code")
            webSocket.close(code, null)
        }
        fun ws(): WebSocket = opened.poll(5, TimeUnit.SECONDS)!!.also { opened.put(it) }
        fun next(): String? = got.poll(5, TimeUnit.SECONDS)
    }

    private fun url() = server.url("/").toString()

    private fun runOne() = posted.poll(5, TimeUnit.SECONDS)!!()

    @AfterTest fun stop() = server.close()

    @Test
    fun reportsOpenTextsAndTheCloseCodeOnce() {
        val relay = Relay()
        socket.open(url())
        runOne()
        socket.send("hello")
        assertEquals("hello", relay.next())
        relay.ws().run { send("a"); send("b"); close(4001, "room closed") }
        repeat(3) { runOne() }
        assertEquals(listOf("open", "a", "b", "closed 4001"), heard)
        assertNull(posted.poll(300, TimeUnit.MILLISECONDS), "one close report per socket")
    }

    @Test
    fun aRefusedConnectionClosesWithoutACode() {
        server.enqueue(MockResponse(code = 503))
        socket.open(url())
        runOne()
        assertEquals(listOf("closed 0"), heard)
    }

    @Test
    fun aReplacedSocketSaysNothingAnyMore() {
        val old = Relay()
        socket.open(url())
        runOne()
        old.ws().send("late") // on its way when the engine asks for another socket
        val late = posted.poll(5, TimeUnit.SECONDS)!!
        val fresh = Relay()
        socket.open(url())
        late()
        assertEquals("closing 1000", old.next())
        runOne()
        fresh.ws().send("new")
        while (heard.size < 3) runOne()
        assertEquals(listOf("open", "open", "new"), heard)
    }

    @Test
    fun closingStillSendsWhatWasQueued() {
        val relay = Relay()
        socket.open(url())
        runOne()
        socket.send("""{"type":"close_room"}""")
        socket.close()
        assertEquals("""{"type":"close_room"}""", relay.next())
        assertEquals("closing 1000", relay.next())
        while (true) (posted.poll(300, TimeUnit.MILLISECONDS) ?: break)()
        assertEquals(listOf("open"), heard)
    }
}
