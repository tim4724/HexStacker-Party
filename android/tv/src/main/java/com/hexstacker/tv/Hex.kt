package com.hexstacker.tv

import android.view.Surface
import java.nio.ByteBuffer

/**
 * The engine, libhexcore.so: native/abi/hex.h explains every call and
 * native/abi/hex_jni.cc registers them by name. Only [HexHost]'s game thread may call.
 * Strings cross as UTF-8 bytes.
 */
object Hex {
    init { System.loadLibrary("hexcore") }

    const val OUT = 1 shl 16
    const val PRESENTED = 1 shl 17
    const val REPLY_LENGTH = 0xFFFF // the mask for the length of a reply
    const val REPLY_CAPACITY = 4096

    const val SRC_RELAY = 0
    const val SRC_LANE = 1

    // Only the events an Android TV sends.
    const val EV_SOCKET_OPEN = 1
    const val EV_SOCKET_CLOSED = 2
    const val EV_LANE_RESET = 3
    const val EV_LANE_CLOSED = 4
    const val EV_START = 5
    const val EV_LOBBY = 6
    const val EV_PAUSE = 7
    const val EV_PLAY_PAUSE = 8
    const val EV_MUTE = 9
    const val EV_RECONNECT = 10
    const val EV_BACKGROUND = 11
    const val EV_FOREGROUND = 12
    const val EV_QUIT = 13
    const val EV_RETEXT = 17
    const val EV_REDUCED_MOTION = 18

    external fun boot(config: ByteArray): Boolean
    external fun surface(
        surface: Surface?, widthPx: Int, heightPx: Int, scale: Float,
        safeLeftPx: Float, safeTopPx: Float, safeRightPx: Float, safeBottomPx: Float,
    ): Boolean
    external fun asset(name: ByteArray, bytes: ByteArray): Boolean
    external fun frame(nowMs: Double): Int
    external fun input(src: Int, peer: Int, bytes: ByteArray, nowMs: Double, reply: ByteArray): Int
    external fun event(event: Int, arg: Int, nowMs: Double): Int
    external fun drain(): ByteArray

    /** [rgbaPremultiplied] is a direct buffer. */
    external fun text(id: Int, width: Int, height: Int, baseline: Int, rgbaPremultiplied: ByteBuffer)
    external fun fixture(scenario: ByteArray): Boolean
    external fun state(): ByteArray
    external fun perf(): ByteArray
    external fun error(): ByteArray
}
