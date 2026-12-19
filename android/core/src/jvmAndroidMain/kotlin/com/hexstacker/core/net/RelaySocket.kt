package com.hexstacker.core.net

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/**
 * One WebSocket at a time and nothing else: what to open, send and make of a close
 * code is the engine's business.
 *
 * Every call comes from one thread, and [post] brings the callbacks there. A socket
 * that [open] or [close] has taken out of use says nothing any more, not even what
 * was already on its way.
 */
class RelaySocket(
    private val post: (() -> Unit) -> Unit,
    private val onOpen: () -> Unit,
    private val onText: (String) -> Unit,
    /** The WebSocket close code, 0 when there was none. */
    private val onClosed: (Int) -> Unit,
) {
    private val client = OkHttpClient()
    private var socket: WebSocket? = null

    fun open(url: String) {
        close()
        socket = client.newWebSocket(Request.Builder().url(url).build(), Listener())
    }

    fun send(text: String) {
        socket?.send(text)
    }

    /** What was sent before still goes out: the `close_room` of a display that ends. */
    fun close() {
        socket?.close(1000, null)
        socket = null
    }

    private inner class Listener : WebSocketListener() {
        private fun from(ws: WebSocket, block: () -> Unit) = post { if (ws === socket) block() }

        private fun ended(ws: WebSocket, code: Int) = from(ws) {
            socket = null
            onClosed(code)
        }

        override fun onOpen(webSocket: WebSocket, response: Response) = from(webSocket, onOpen)

        override fun onMessage(webSocket: WebSocket, text: String) = from(webSocket) { onText(text) }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null) // or the connection lingers until TCP gives up
            ended(webSocket, code)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = ended(webSocket, 0)
    }
}
