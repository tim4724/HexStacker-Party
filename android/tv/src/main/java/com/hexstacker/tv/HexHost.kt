package com.hexstacker.tv

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.ConnectivityManager
import android.net.Network
import android.os.ConditionVariable
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.util.Log
import android.view.Choreographer
import android.view.Surface
import android.view.SurfaceHolder
import androidx.core.content.edit
import androidx.core.content.res.ResourcesCompat
import com.hexstacker.core.EngineJson
import com.hexstacker.core.UiModel
import com.hexstacker.core.net.RelayConfig
import com.hexstacker.core.net.RelaySocket
import com.hexstacker.tv.audio.MusicPlayer
import com.hexstacker.tv.net.WebRtcFastlane
import com.hexstacker.tv.ui.MAX_PLAYERS
import com.hexstacker.tv.ui.QrRenderer
import com.hexstacker.tv.ui.TV_OVERSCAN
import com.hexstacker.tv.ui.webLabel
import java.nio.ByteBuffer
import java.security.SecureRandom
import kotlin.math.ceil
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/**
 * The engine's host: brings it the time, the sockets, the surface and the remote, and
 * performs what it drains. The public calls come from the main thread and everything
 * else happens on one game thread, where no Compose frame is ever in the way.
 */
class HexHost(
    private val context: Context,
    private val music: MusicPlayer,
    reducedMotion: Boolean,
    private val shot: Shot?,
    relayUrl: String,
) : SurfaceHolder.Callback, Choreographer.FrameCallback {

    private val _chrome = MutableStateFlow(UiModel())
    val chrome: StateFlow<UiModel> get() = _chrome

    private val _presented = MutableStateFlow(false)
    /** The surface shows a picture. Until then it is black. */
    val presented: StateFlow<Boolean> get() = _presented

    private val main = Handler(Looper.getMainLooper())
    private val prefs = context.getSharedPreferences("hexstacker", Context.MODE_PRIVATE)
    private val choreographer by lazy { Choreographer.getInstance() } // the game thread's own
    private val advertiser = RoomAdvertiser(context)
    private val reply = ByteArray(Hex.REPLY_CAPACITY)
    private var pixels = ByteBuffer.allocateDirect(1 shl 16)

    private var pumping = false
    private var pending = false // outputs wait for the next frame
    private var idle = false // the last frame had nothing new to show
    private var presents = 0 // to this surface

    // adb shell setprop debug.hex.perf 1: a HexPerf line every second.
    private val logsPerf = debugProperty("debug.hex.perf")
    private var perfAt = 0L

    private val socket = RelaySocket(
        post = ::onGame,
        onOpen = { event(Hex.EV_SOCKET_OPEN) },
        onText = { text -> input(Hex.SRC_RELAY, 0, text.encodeToByteArray()) { relay(it.decodeToString()) } },
        onClosed = { code -> event(Hex.EV_SOCKET_CLOSED, code) },
    )

    private val fastlane = WebRtcFastlane(
        context,
        listOf(RelayConfig.STUN_URL),
        sendFrame = { frame -> onGame { relay(frame) } },
        onOpen = ::laneOpened,
        onPacket = ::lane,
        onClosed = { peer -> onGame { event(Hex.EV_LANE_CLOSED, peer) } },
    )

    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = onGame {
            when (_chrome.value.link.state) {
                "reconnecting", "gave_up" -> event(Hex.EV_RECONNECT)
                "connecting", "ok", "replaced" -> Unit
            }
        }
    }

    init {
        val config = buildJsonObject {
            put("platform", "androidtv")
            put("relayUrl", relayUrl)
            put("baseUrl", RelayConfig.controllerBaseUrl)
            put("entropy", ByteArray(32).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) })
            put("reducedMotion", reducedMotion)
            put("cacheDir", context.codeCacheDir.path)
            putJsonObject("stored") {
                put("highscores", prefs.getString(HIGHSCORES_KEY, ""))
                put("muted", prefs.getBoolean(MUTED_KEY, false))
            }
        }
        game.post {
            // A finishing Activity is destroyed only after its successor started.
            live?.end()
            live = this
            check(Hex.boot(config.toString().encodeToByteArray())) { Hex.error().decodeToString() }
            stage() // before the first drain, or a socket opens
        }
        connectivity.registerDefaultNetworkCallback(networkCallback)
    }

    // ---- What the Activity says ----

    /** In front, at launch too: frames from here on. */
    fun foreground() = onGame {
        if (!pumping) choreographer.postFrameCallback(this)
        pumping = true
        event(Hex.EV_FOREGROUND)
    }

    /** No frame follows, so what the engine answers goes out at once. */
    fun background() = onGame {
        stopPump()
        event(Hex.EV_BACKGROUND)
    }

    /** The display ends for good. Only the first call counts. */
    fun quit() = onGame(::end)

    fun startMatch() = onGame { event(Hex.EV_START) }
    fun returnToLobby() = onGame { event(Hex.EV_LOBBY) }
    fun togglePause() = onGame { event(Hex.EV_PAUSE) }
    fun playPause() = onGame { event(Hex.EV_PLAY_PAUSE) }
    fun setMuted(muted: Boolean) = onGame { event(Hex.EV_MUTE, if (muted) 1 else 0) }
    fun reconnect() = onGame { event(Hex.EV_RECONNECT) }
    fun setReducedMotion(reduced: Boolean) = onGame { event(Hex.EV_REDUCED_MOTION, if (reduced) 1 else 0) }

    /** The language changed. */
    fun retext() = onGame { event(Hex.EV_RETEXT) }

    // ---- The surface ----

    override fun surfaceCreated(holder: SurfaceHolder) {}

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (width == SURFACE_W && height == SURFACE_H) onGame { attach(holder.surface) } // not yet the fixed size
    }

    /** The surface must not go before the engine has let go of it. */
    override fun surfaceDestroyed(holder: SurfaceHolder) {
        val gone = ConditionVariable()
        game.post {
            if (live === this) attach(null)
            gone.open()
        }
        gone.block()
    }

    private fun attach(surface: Surface?) {
        val x = SURFACE_W * TV_OVERSCAN
        val y = SURFACE_H * TV_OVERSCAN
        presents = 0
        _presented.value = false
        if (!Hex.surface(surface, SURFACE_W, SURFACE_H, 1f, x, y, x, y)) return warn("surface")
        if (surface != null) stage() // an effect under way is drawn only with a surface there
    }

    // ---- A screen of the gallery or the benchmark instead of a room ----

    private var awaited = shot // until the picture stands

    internal fun showTourFrame(fixture: JsonObject) = onGame {
        if (shot != null && !Hex.fixture(fixture.toString().encodeToByteArray())) warn("tour")
    }

    private fun stage(replay: Boolean = false) {
        val fixture = shot?.fixture ?: return
        val scene = if (replay) JsonObject(fixture + ("replay" to JsonPrimitive(true))) else fixture
        if (!Hex.fixture(scene.toString().encodeToByteArray())) warn("fixture")
    }

    private fun announce(shot: Shot) {
        val state = EngineJson.parseToJsonElement(Hex.state().decodeToString()).jsonObject
        if (!state.getValue("ready").jsonPrimitive.boolean) return
        awaited = null
        Log.i("HexShot", "ready ${shot.name}")
        if (shot.clip) game.postDelayed({
            if (live !== this) return@postDelayed
            Log.i("HexShot", "replay ${shot.name}")
            stage(replay = true)
        }, CLIP_LEAD_MS)
    }

    // ---- The game thread ----

    /** Nothing from a host that has ended, or was replaced, reaches the engine. */
    private fun onGame(block: () -> Unit) {
        game.post { if (live === this) block() }
    }

    private fun now() = System.nanoTime() / 1e6 // the clock of the Choreographer

    override fun doFrame(frameTimeNanos: Long) {
        choreographer.postFrameCallback(this)
        frame(frameTimeNanos / 1e6)
        awaited?.let(::announce)
        if (logsPerf && frameTimeNanos - perfAt >= 1_000_000_000) {
            perfAt = frameTimeNanos
            Log.i("HexPerf", Hex.perf().decodeToString())
        }
    }

    private fun frame(nowMs: Double) {
        val flags = Hex.frame(nowMs)
        idle = flags and Hex.PRESENTED == 0
        // Handed over is not yet shown: the driver still compiles its programs, and the
        // surface is black for as long. Filament takes no third frame before the first is done.
        if (!idle && ++presents == 3) _presented.value = true
        if (flags and Hex.OUT != 0 || pending) drain()
    }

    internal fun laneOpened(peer: Int) = onGame { event(Hex.EV_LANE_RESET, peer) }

    internal fun lane(peer: Int, packet: ByteArray, answer: (ByteArray) -> Unit) = onGame {
        input(Hex.SRC_LANE, peer, packet, answer)
        // Not at the next vsync: no frame of ours is waiting, and this one makes the
        // composition before (InputToDisplayLatencyTest).
        if (idle && pumping) frame(now())
    }

    private fun event(event: Int, arg: Int = 0) = called(Hex.event(event, arg, now()))

    private fun input(src: Int, peer: Int, bytes: ByteArray, answer: (ByteArray) -> Unit) {
        val result = Hex.input(src, peer, bytes, now(), reply)
        val length = result and Hex.REPLY_LENGTH
        if (length > 0) answer(reply.copyOf(length))
        called(result)
    }

    private fun called(flags: Int) {
        if (flags and Hex.OUT == 0) return
        pending = true
        if (!pumping) drain()
    }

    private fun relay(frame: String) {
        socket.send(frame)
    }

    private fun stopPump() {
        pumping = false
        choreographer.removeFrameCallback(this)
    }

    private fun end() {
        stopPump()
        event(Hex.EV_QUIT)
        attach(null)
        live = null
        socket.close()
        fastlane.dispose()
        advertiser.withdraw()
        connectivity.unregisterNetworkCallback(networkCallback)
    }

    private fun warn(call: String) {
        Log.w(TAG, "$call: ${Hex.error().decodeToString()}")
    }

    // ---- Performing a drain, in the order of native/session/hex/outputs.h ----

    private fun drain() {
        pending = false
        val out = EngineJson.parseToJsonElement(Hex.drain().decodeToString()).jsonObject
        out["send"]?.jsonArray?.forEach { relay(it.jsonPrimitive.content) }
        out["link"]?.jsonArray?.forEach {
            val link = it.jsonObject
            when (link.string("op")) {
                "open" -> socket.open(link.string("url"))
                "close" -> socket.close()
            }
        }
        out["rtc"]?.jsonArray?.forEach {
            val rtc = it.jsonObject
            val peer = rtc.getValue("peer").jsonPrimitive.int
            if ("close" in rtc) fastlane.close(peer) else fastlane.handleSignal(peer, rtc.getValue("signal").jsonObject)
        }
        out["audio"]?.jsonArray?.forEach { cue(it.jsonPrimitive.content) }
        out["asset"]?.jsonArray?.forEach {
            val name = it.jsonPrimitive.content
            val png = context.assets.open("$name.png").use { file -> file.readBytes() }
            if (!Hex.asset(name.encodeToByteArray(), png)) warn("asset $name")
        }
        out["text"]?.jsonArray?.forEach { text(it.jsonObject) }
        out["store"]?.jsonObject?.let { store ->
            prefs.edit {
                store["highscores"]?.let { putString(HIGHSCORES_KEY, it.jsonPrimitive.content) }
                store["muted"]?.let { putBoolean(MUTED_KEY, it.jsonPrimitive.boolean) }
            }
        }
        out["chrome"]?.let { show(EngineJson.decodeFromJsonElement(it)) }
    }

    /** On main, where the Activity's own commands to the player come from. */
    private fun cue(name: String) {
        main.post {
            when (name) {
                "beep" -> music.playCountdownBeep()
                "go" -> music.playGoTone()
                "music_start" -> music.start()
                "music_pause" -> music.pause()
                "music_resume" -> music.resume()
                "music_stop" -> music.stop()
            }
        }
    }

    private fun show(model: UiModel) {
        _chrome.value = model
        main.post { music.setMuted(model.muted) }
        // A launcher cannot see that a room is full, so the record is there exactly
        // while somebody can join (contract §8).
        val code = model.room?.code?.takeIf { model.link.state == "ok" && model.players.size < MAX_PLAYERS }
        if (code != null) advertiser.advertise(code) else advertiser.withdraw()
    }

    private fun text(request: JsonObject) {
        val qr = request["qr"]?.jsonPrimitive?.content
        val raster = if (qr != null) {
            Raster(qrBitmap(qr, request.getValue("px").jsonPrimitive.int), 0)
        } else {
            rasterise(context, request)
        }
        val bitmap = raster.bitmap
        if (pixels.capacity() < bitmap.byteCount) pixels = ByteBuffer.allocateDirect(bitmap.byteCount)
        pixels.rewind()
        bitmap.copyPixelsToBuffer(pixels) // RGBA in memory, premultiplied
        Hex.text(request.getValue("id").jsonPrimitive.int, bitmap.width, bitmap.height, raster.baseline, pixels)
        bitmap.recycle()
    }

    private companion object {
        const val TAG = "HexHost"

        /** The web display's localStorage key, so both name the board the same. */
        const val HIGHSCORES_KEY = "stacker_highscores"
        const val MUTED_KEY = "muted"

        /** How long a clip stands still first: the recorder has to be running by then. */
        const val CLIP_LEAD_MS = 5_000L

        // The engine is one per process, so its thread outlives every Activity.
        val game = Handler(HandlerThread("hex-game", Process.THREAD_PRIORITY_DISPLAY).apply { start() }.looper)

        /** The host whose session the engine runs. */
        var live: HexHost? = null
    }
}

/**
 * What the `hexShot` launch extra asks for: a row of scripts/gallery/scenarios.json by its
 * key, or a fixture as JSON (native/session/hex/fixtures.h). Also in a release build, which
 * is the one to measure, and harmless there: such a session never goes online.
 */
class Shot(val name: String, val fixture: JsonObject, val clip: Boolean)

fun readShot(context: Context, extra: String): Shot {
    if (extra.startsWith("{")) return Shot(extra, EngineJson.parseToJsonElement(extra).jsonObject, clip = false)
    val gallery = context.assets.open("scenarios.json").use { it.readBytes() }.decodeToString()
    val row = EngineJson.parseToJsonElement(gallery).jsonObject.getValue("scenarios").jsonArray
        .map { it.jsonObject }.first { it.string("key") == extra }
    return Shot(extra, row.getValue("fixture").jsonObject, "clip" in row)
}

/** Both TV apps play the same timed gallery rows and live fixtures. */
internal data class TourStep(val at: Long, val page: LobbyPage, val fixture: JsonObject)

internal fun readTour(context: Context): List<TourStep> {
    val gallery = context.assets.open("scenarios.json").use { EngineJson.parseToJsonElement(it.reader().readText()).jsonObject }
    val rows = gallery.getValue("scenarios").jsonArray.associate {
        it.jsonObject.string("key") to it.jsonObject.getValue("fixture").jsonObject
    }
    return gallery.getValue("tour").jsonObject.getValue("steps").jsonArray.map {
        val step = it.jsonObject
        val key = step["shot"]?.jsonPrimitive?.content
        val page = when (key) {
            "about" -> LobbyPage.About
            "licenses" -> LobbyPage.Licenses
            "license-text" -> LobbyPage.LicenseText(0)
            else -> LobbyPage.Lobby
        }
        val fixture = step["fixture"]?.jsonObject ?: rows.getValue(if (key == "license-text") "licenses" else checkNotNull(key))
        TourStep(step.getValue("at").jsonPrimitive.int.toLong(), page, fixture)
    }
}

/** Only adb can set one. */
@SuppressLint("PrivateApi")
private fun debugProperty(name: String): Boolean = runCatching {
    Class.forName("android.os.SystemProperties").getMethod("get", String::class.java).invoke(null, name) == "1"
}.getOrDefault(false)

/** The buffer of the engine's surface; the TV scales it to its panel. */
const val SURFACE_W = 1920
const val SURFACE_H = 1080

private fun JsonObject.string(key: String) = getValue(key).jsonPrimitive.content

// ---- The strings of the game screen, on demand (native/scene/hex/text_slots.h) ----

internal class Raster(val bitmap: Bitmap, val baseline: Int)

private const val BG_BOARD = 0xFF090F20.toInt() // theme.js color.bg.board

internal fun rasterise(context: Context, request: JsonObject): Raster {
    val text = request.getValue("parts").jsonArray.joinToString("") { it.jsonObject.let { part -> resolve(context, part) } }
    val outline = request.getValue("outline").jsonPrimitive.float
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
        typeface = ResourcesCompat.getFont(
            context,
            when (request.getValue("weight").jsonPrimitive.int) {
                550 -> R.font.outfit_550
                650 -> R.font.outfit_650
                800 -> R.font.outfit_800
                else -> R.font.outfit_900
            },
        )
        textSize = request.getValue("px").jsonPrimitive.float
        letterSpacing = request.getValue("spacing").jsonPrimitive.float
    }
    val margin = 2 + ceil(outline).toInt()
    val baseline = margin + ceil(-paint.fontMetrics.ascent).toInt()
    val bitmap = Bitmap.createBitmap(
        ceil(paint.measureText(text)).toInt() + 2 * margin,
        baseline + ceil(paint.fontMetrics.descent).toInt() + margin,
        Bitmap.Config.ARGB_8888,
    )
    val canvas = Canvas(bitmap)
    if (outline > 0) {
        paint.style = Paint.Style.STROKE
        paint.strokeJoin = Paint.Join.ROUND
        paint.strokeWidth = 2 * outline
        paint.color = BG_BOARD
        canvas.drawText(text, margin.toFloat(), baseline.toFloat(), paint)
    }
    paint.style = Paint.Style.FILL
    paint.color = Color.parseColor(request.string("color"))
    canvas.drawText(text, margin.toFloat(), baseline.toFloat(), paint)
    return Raster(bitmap, baseline)
}

private fun resolve(context: Context, part: JsonObject): String {
    part["lit"]?.let { return it.jsonPrimitive.content }
    fun n() = part.getValue("n").jsonPrimitive.int
    return when (val key = part.string("key")) {
        "hud_hold" -> context.getString(R.string.hud_hold)
        "hud_next" -> context.getString(R.string.hud_next)
        "hud_empty" -> context.getString(R.string.hud_empty)
        "hud_level" -> context.getString(R.string.hud_level, n())
        "n_lines" -> context.resources.getQuantityString(R.plurals.n_lines, n(), n())
        "ko" -> context.getString(R.string.ko)
        "double" -> context.getString(R.string.double_clear)
        "triple" -> context.getString(R.string.triple_clear)
        "disconnected" -> context.resources.webLabel(R.string.disconnected)
        "scan_to_rejoin" -> context.resources.webLabel(R.string.scan_to_rejoin)
        else -> error("no text for $key")
    }
}

/** Exactly [px] square: whole pixels per module, the rest is more quiet zone. */
internal fun qrBitmap(content: String, px: Int): Bitmap {
    val modules = QrRenderer.render(content, px)
    val bitmap = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
    bitmap.eraseColor(Color.WHITE)
    Canvas(bitmap).drawBitmap(modules, (px - modules.width) / 2f, (px - modules.height) / 2f, null)
    return bitmap
}
