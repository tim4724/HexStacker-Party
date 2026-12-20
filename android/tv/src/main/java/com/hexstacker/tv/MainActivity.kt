package com.hexstacker.tv

import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.SurfaceView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.hexstacker.core.UiModel
import com.hexstacker.core.net.RelayConfig
import com.hexstacker.tv.audio.MusicPlayer
import com.hexstacker.tv.ui.AboutScreen
import com.hexstacker.tv.ui.ConnectionOverlay
import com.hexstacker.tv.ui.CountdownOverlay
import com.hexstacker.tv.ui.LicenseTextScreen
import com.hexstacker.tv.ui.LicensesScreen
import com.hexstacker.tv.ui.LobbyScreen
import com.hexstacker.tv.ui.LocalReduceMotion
import com.hexstacker.tv.ui.PauseOverlay
import com.hexstacker.tv.ui.ResultsScreen
import com.hexstacker.tv.ui.Tokens
import com.hexstacker.tv.ui.rememberLicenseEntries
import com.hexstacker.tv.ui.systemAnimationsRemoved
import kotlinx.coroutines.android.awaitFrame
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Android TV entry point: the engine's surface under the Compose chrome, the remote's
 * keys and the lifecycle, all of it handed to [HexHost].
 */
class MainActivity : ComponentActivity() {

    private lateinit var picture: SurfaceView
    private lateinit var music: MusicPlayer
    internal lateinit var host: HexHost
        private set

    // The system "Remove animations" accessibility state, feeding LocalReduceMotion.
    // Compose state so a toggle picked up on resume recomposes the chrome.
    private var reduceMotion by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Debug-only QR retarget, for testing a branch preview of the controller:
        //   adb shell am start -S -n com.couchgames.stacker/com.hexstacker.tv.MainActivity \
        //     --es hexHost preview-<branch>.hexstacker.com
        // Must happen before the engine boots, which takes the origin.
        // Unset => production, so a launcher start is always
        // production. Debuggable builds only: any app on the device can send an extra,
        // and a release build must never let one repoint the QR.
        // Build-time origin first (`-PhexControllerHost=...`), so a RELEASE build can point
        // at a branch deploy: the launch extra below is debuggable-only on purpose, which
        // makes it unavailable in exactly the build you want for testing with R8 and
        // CheckJNI-off in play. Empty resource => production.
        val buildHost = getString(R.string.controller_host_override)
        if (buildHost.isNotEmpty()) RelayConfig.setControllerBase(buildHost)
        // Debug launches can still override it, which is the faster loop while developing.
        var relayUrl = RelayConfig.RELAY_URL
        var tour = emptyList<TourStep>()
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            RelayConfig.setControllerBase(intent?.getStringExtra("hexHost"))
            // LinkTest runs its relay on this emulator. Never take a host from the intent.
            val port = intent.getIntExtra("hexTestRelayPort", 0)
            if (port in 1..65535) relayUrl = "ws://127.0.0.1:$port"
            if (intent.getBooleanExtra("hexTour", false)) tour = readTour(this)
        }
        RelayConfig.controllerBaseUrl.let {
            if (it != RelayConfig.DEFAULT_CONTROLLER_BASE_URL) Log.i("MainActivity", "controller base: $it")
        }
        // Hold the screensaver off for the whole session, lobby included. A lobby
        // that screensavers over hides the QR and the room code, and on the TV it is
        // worse than cosmetic: nothing here gets remote input during a match, and a
        // covered app stops rendering, which stalls the engine. Mirrors tvOS's
        // isIdleTimerDisabled and the web wake lock, which hold for the same span.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        reduceMotion = systemAnimationsRemoved(this)
        music = MusicPlayer(this)
        // adb shell am start -S -n com.couchgames.stacker/com.hexstacker.tv.MainActivity --es hexShot game-8p
        val shot = tour.firstOrNull()?.let { Shot("tour", it.fixture, false) }
            ?: intent.getStringExtra("hexShot")?.let { readShot(this, it) }
        host = HexHost(this, music, reduceMotion, shot, relayUrl)
        picture = SurfaceView(this).apply {
            // It must NOT grab D-pad focus, or the Compose buttons never receive it
            // and the remote appears dead.
            isFocusable = false
            isFocusableInTouchMode = false
            holder.setFixedSize(SURFACE_W, SURFACE_H)
            holder.addCallback(host)
        }

        requestLowLatencyDisplayMode()

        setContent {
            // Pin fontScale: the chrome is a fixed proportional canvas (every dimension
            // is viewport x constant, see ui/Dimens.kt's Vp), so text that scales
            // independently of it has nowhere to go: the one overflow guard
            // (LobbyScreen's rowW) is Vp arithmetic and measures no text. The TV
            // accessibility answer is the OS zoom, which magnifies the whole canvas and
            // works over a fixed layout. tvOS is pinned the same way (App.swift), where
            // the platform ships no text-size control to begin with.
            CompositionLocalProvider(
                LocalDensity provides Density(LocalDensity.current.density, fontScale = 1f),
                LocalReduceMotion provides reduceMotion,
            ) {
                HexStackerApp(host, picture, inFront = inFront, returned = returned, tour = tour)
            }
        }

        // A room may stay empty indefinitely. Only prepare the decoder once there
        // is someone to play, with the whole countdown still in hand before GO.
        lifecycleScope.launch {
            host.chrome.first { !it.muted && it.players.isNotEmpty() }
            music.warmUp()
        }

        // TTFD for Play's startup metrics + cloud-profile aggregation: the launch is
        // "fully drawn" once the real room's lobby (QR + join code) has rendered, not
        // at the first frame of the waiting lobby.
        lifecycleScope.launch {
            host.chrome.first { it.room != null }
            awaitFrame()
            reportFullyDrawn()
        }
    }

    // What dims the QR (see [HexStackerApp]): [inFront] is false from onPause to
    // onResume, [returned] stays true once the app has been in the background.
    private var inFront by mutableStateOf(true)
    private var returned by mutableStateOf(false)

    /**
     * Ask the display to switch into its low-latency mode (HDMI ALLM / "game mode"):
     * drop motion interpolation, noise reduction and the rest of the picture pipeline,
     * which on a TV sits between our buffer and the photons.
     *
     * This is very likely the largest single latency term left in the product, and it is
     * not in our code: TV post-processing typically costs 10-40 ms, against the ~7 ms of
     * app time the whole input path now takes. It is also the cheapest thing on the list,
     * which is why it goes first.
     *
     * Set once, for the whole Activity, rather than per screen: the flag makes the display
     * renegotiate, and a TV that flashes or re-syncs on every lobby↔game transition would
     * be far worse than the milliseconds it saves. A party is a game session end to end.
     *
     * Nothing to verify from adb — whether a panel honours it, and what it is worth, needs
     * a camera or a latency tester on the real TV. The request is free either way: a
     * display that does not support it ignores it, which is why there is no fallback path.
     */
    private fun requestLowLatencyDisplayMode() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return // API 30
        // Log what the panel claims, so a "did this do anything?" question has an answer
        // in logcat rather than needing a rebuild to find out.
        val supported = runCatching { display?.isMinimalPostProcessingSupported }.getOrNull()
        window.setPreferMinimalPostProcessing(true)
        Log.i("MainActivity", "requested minimal post-processing (ALLM); display reports supported=$supported")
    }

    /** Frames drawn between here and onStop feed the system's task snapshot, the
     *  image shown during the whole return transition. Dim the QR now, while frames
     *  still render, so a possibly stale room code never presents as live on resume.
     *
     *  A finishing display says goodbye here already: [onDestroy] can be ten seconds
     *  away, and Android has cut the hidden app off the network by then. */
    override fun onPause() {
        super.onPause()
        if (isFinishing) host.quit() else inFront = false
    }

    override fun onResume() {
        super.onResume()
        inFront = true
        // The accessibility "Remove animations" toggle lives outside the app;
        // re-read it on every return to the foreground.
        val reduce = systemAnimationsRemoved(this)
        if (reduce != reduceMotion) host.setReducedMotion(reduce)
        reduceMotion = reduce
    }

    /** Backgrounding is recoverable (Home and back), so the party survives it: the
     *  engine closes the socket, which the controllers see at once, and rejoins in
     *  [onStart]. */
    override fun onStop() {
        super.onStop()
        music.pauseForBackground()
        returned = true
        host.background()
    }

    override fun onStart() {
        super.onStart()
        // Every foreground entry (launch included): hold the audio output out of
        // standby so the countdown "3" — the first real sound of a session — doesn't
        // play over the output path's cold start (audible as a distorted first tick).
        // onStop undoes this via music.pauseForBackground().
        music.resumeFromBackground()
        host.foreground()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        host.retext()
    }

    /**
     * The single remote/keyboard context-key path: keys the focused Compose node
     * doesn't consume bubble up here, and during GAME (board + overlays only)
     * nothing is focused, so they arrive directly. Play/Pause is the context action
     * (start / pause / continue / play-again); P mirrors it for keyboards; Menu
     * pauses during a game. D-pad navigation + Select are left to Compose focus
     * on the lobby/results.
     *
     * BACK is intentionally NOT handled here: consuming it in onKeyDown would
     * suppress the OnBackPressedDispatcher (which fires the app's game-pause
     * BackHandler during GAME and the default finish() elsewhere). Routing BACK
     * through the dispatcher is what stops it from BOTH pausing the game AND
     * exiting the app; see the BackHandler in [HexStackerApp].
     */
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        when (keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_MEDIA_PLAY,
            KeyEvent.KEYCODE_MEDIA_PAUSE,
            KeyEvent.KEYCODE_BUTTON_START,
            KeyEvent.KEYCODE_P,
            -> {
                // repeatCount == 0: act on the first press only; a held key auto-repeats
                // KeyDown, which would otherwise toggle pause/start over and over.
                if (event.repeatCount == 0 && !host.chrome.value.link.down) host.playPause()
                return true
            }
            KeyEvent.KEYCODE_MENU -> {
                if (host.chrome.value.screen == "game") {
                    if (event.repeatCount == 0) host.togglePause()
                    return true
                }
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onDestroy() {
        super.onDestroy()
        host.quit()
        music.release()
    }
}

// The one fade token for every screen, page, and overlay change (tvOS parity:
// its single 300ms token, shared with the board layer's fades).
private const val FADE_MS = 300

// The one screen/page transition (see DisplayChrome): a plain cross-fade, safe
// because every full-screen surface shares the plum backdrop. sizeTransform is
// OFF: every screen is fullscreen, and the GAME branch composes nothing, so the
// default SizeTransform would shrink-clip the outgoing screen toward 0x0.
private fun screenCrossfade(): ContentTransform =
    ContentTransform(
        targetContentEnter = fadeIn(tween(FADE_MS)),
        initialContentExit = fadeOut(tween(FADE_MS)),
        sizeTransform = null,
    )

/** Lobby-local page stack: About opens from the lobby ⓘ, Licenses drills in from
 *  About, and a Licenses row pushes that license's full text as its own page. */
internal sealed interface LobbyPage {
    data object Lobby : LobbyPage
    data object About : LobbyPage
    data object Licenses : LobbyPage
    data class LicenseText(val index: Int) : LobbyPage
}

@Composable
private fun HexStackerApp(host: HexHost, picture: SurfaceView, inFront: Boolean, returned: Boolean, tour: List<TourStep>) {
    val model by host.chrome.collectAsStateWithLifecycle()
    val presented by host.presented.collectAsStateWithLifecycle()
    // About + Open Source Licenses are lobby-only local pages (not engine screens).
    // Force back to the lobby whenever the game leaves it so none of them lingers
    // over a countdown/results.
    var page by remember { mutableStateOf<LobbyPage>(LobbyPage.Lobby) }
    if (tour.isNotEmpty()) LaunchedEffect(host) {
        host.presented.first { it }
        delay(5000) // recorder lead-in
        val start = SystemClock.uptimeMillis()
        Log.i("HexTour", "start")
        for (step in tour) {
            delay(start + step.at - SystemClock.uptimeMillis())
            host.showTourFrame(step.fixture)
            page = step.page
        }
        Log.i("HexTour", "last")
    }
    LaunchedEffect(model.screen) {
        if (model.screen != "lobby") page = LobbyPage.Lobby
    }
    // Back steps back one level (license text -> Licenses -> About -> Lobby) via
    // the OnBackPressedDispatcher, which consumes the press. A manual Compose Back
    // key handler instead let one Back both close the page (on KeyDown) AND finish
    // the Activity (the dispatcher fires on KeyUp), a double-back to the launcher.
    BackHandler(enabled = page != LobbyPage.Lobby) {
        page = when (page) {
            is LobbyPage.LicenseText -> LobbyPage.Licenses
            LobbyPage.Licenses -> LobbyPage.About
            else -> LobbyPage.Lobby
        }
    }
    // During a game (COUNTDOWN + PLAYING) Back toggles pause instead of exiting.
    // Going through the dispatcher (not onKeyDown) is what keeps a single Back
    // from BOTH pausing and finishing the Activity. Disabled on the lobby/results,
    // so Back there falls through to the default finish() and exits to the
    // launcher (Android TV: Back must eventually reach the home screen).
    BackHandler(enabled = model.screen == "game") { host.togglePause() }

    DisplayChrome(
        model = model,
        picture = {
            AndroidView(factory = { picture }, modifier = Modifier.fillMaxSize())
            if (!presented) Box(Modifier.fillMaxSize().background(Tokens.bgPrimary))
        },
        // Back from the background, the room may have died meanwhile; until the rejoin
        // is confirmed the code may lead nowhere.
        qrPending = !inFront || (returned && model.link.state != "ok"),
        onStart = { if (!model.link.down) host.startMatch() },
        onNewGame = { if (!model.link.down) host.returnToLobby() },
        onContinue = host::togglePause,
        onToggleMusic = { host.setMuted(!model.muted) },
        onReconnect = host::reconnect,
        page = page,
        onOpenAbout = { page = LobbyPage.About },
        onOpenLicenses = { page = LobbyPage.Licenses },
        onOpenLicense = { index -> page = LobbyPage.LicenseText(index) },
    )
}

/**
 * The display's full visual tree for a given [UiModel], in z-order: the engine's
 * picture (boards, lobby ambient), the countdown scrim directly above it (beneath the
 * screens, so screen fades reveal already-dimmed boards), the active screen (lobby /
 * results; the game shows only the picture), and the additive overlays (pause and the
 * relay-link connection overlay) on top.
 *
 * Shared by the live app ([HexStackerApp]) and the screenshot gallery
 * ([ComposeScreenshotTest]), which has no engine and passes the bare background as
 * [picture], so the gallery shots render the real layering and the real derived logic.
 */
@Composable
internal fun DisplayChrome(
    model: UiModel,
    picture: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    qrPending: Boolean = false,
    onStart: () -> Unit = {},
    onNewGame: () -> Unit = {},
    onContinue: () -> Unit = {},
    onToggleMusic: () -> Unit = {},
    onReconnect: () -> Unit = {},
    // Lobby-local page (About / Licenses / license text). Hoisted so the host owns
    // Back handling + focus; the screenshot test drives it via the same parameter.
    page: LobbyPage = LobbyPage.Lobby,
    onOpenAbout: () -> Unit = {},
    onOpenLicenses: () -> Unit = {},
    onOpenLicense: (Int) -> Unit = {},
) {
    Box(modifier.fillMaxSize()) {
        picture()

        // Countdown 3-2-1-GO, INSERTED COMPLETE (no enter fade) BENEATH the
        // screen layer: match start reads as a fade-through — the outgoing
        // lobby/results fades out above the already-dimmed boards, so they
        // never show undimmed (tvOS parity: the countdown composite sits under
        // the exiting screen on a static z-order). The exit still fades: the
        // scrim lifts off the running boards. Hold the last non-null value so
        // that exit keeps rendering it.
        var lastCountdown by remember { mutableStateOf(model.countdown) }
        model.countdown?.let { lastCountdown = it }
        AnimatedVisibility(
            visible = model.countdown != null,
            enter = EnterTransition.None,
            exit = fadeOut(tween(FADE_MS)),
        ) {
            lastCountdown?.let { CountdownOverlay(it) }
        }

        // The results leave the model with their screen, which still has to fade.
        var lastResults by remember { mutableStateOf(model.results) }
        model.results?.let { lastResults = it }

        // One dissolve for every screen/page swap: lobby, game, results and the
        // window background all share the plum backdrop, so a uniform cross-fade
        // reads clean everywhere (the web's per-screen timings are not mirrored).
        // The lobby replays its own entrance stagger whenever it re-enters.
        AnimatedContent(
            targetState = model.screen,
            // Always fullscreen: the game branch composes nothing, so the
            // container size must not follow the content (see also the disabled
            // sizeTransform in screenCrossfade).
            modifier = Modifier.fillMaxSize(),
            transitionSpec = { screenCrossfade() },
            label = "screen",
        ) { screen ->
            when (screen) {
                // About / Licenses / license text each replace the lobby chrome (rather
                // than layering over it) so D-pad focus can't escape back to the buttons
                // underneath.
                "lobby" -> AnimatedContent(
                    targetState = page,
                    modifier = Modifier.fillMaxSize(),
                    transitionSpec = { screenCrossfade() },
                    label = "lobbyPage",
                ) { p ->
                    when (p) {
                        is LobbyPage.LicenseText ->
                            LicenseTextScreen(entries = rememberLicenseEntries(), index = p.index)
                        LobbyPage.Licenses ->
                            LicensesScreen(entries = rememberLicenseEntries(), onOpenLicense = onOpenLicense)
                        LobbyPage.About -> AboutScreen(onOpenLicenses = onOpenLicenses)
                        LobbyPage.Lobby ->
                            LobbyScreen(
                                model = model,
                                onStart = onStart,
                                qrPending = qrPending,
                                onOpenAbout = onOpenAbout,
                            )
                    }
                }
                "results" -> lastResults?.let {
                    ResultsScreen(
                        results = it,
                        hostColor = model.hostColor,
                        onPlayAgain = onStart,
                        onNewGame = onNewGame,
                    )
                }
            }
        }

        // Additive overlays on top of any screen. Content keeps rendering through
        // the exit fade: the fields they read stay valid.
        // Callbacks are gated on visibility (the web's .closing pointer-events
        // guard): a fading-out overlay keeps D-pad focus for the exit fade, and an
        // un-gated CONTINUE would re-pause the game it just resumed on a double press.
        val pauseVisible = model.pause?.overlay == true
        AnimatedVisibility(
            visible = pauseVisible,
            enter = fadeIn(tween(FADE_MS)),
            exit = fadeOut(tween(FADE_MS)),
        ) {
            PauseOverlay(
                hostColor = model.hostColor,
                musicOn = !model.muted,
                onToggleMusic = { if (pauseVisible) onToggleMusic() },
                onContinue = { if (pauseVisible) onContinue() },
                onNewGame = { if (pauseVisible) onNewGame() },
            )
        }

        // Topmost: the display's own relay-link overlay (covers everything when our
        // connection to the relay drops). Hold the last overlay-worthy state so the
        // exiting overlay keeps its content through the fade-out instead of
        // recomposing to nothing when the link reopens.
        val linkVisible = model.link.down
        var lastLink by remember { mutableStateOf(model.link) }
        if (linkVisible) lastLink = model.link
        AnimatedVisibility(
            visible = linkVisible,
            enter = fadeIn(tween(FADE_MS)),
            exit = fadeOut(tween(FADE_MS)),
        ) {
            ConnectionOverlay(
                link = lastLink,
                hostColor = model.hostColor,
                // Gated like the pause callbacks: RECONNECT stays focusable through
                // the exit fade, and firing it against the just-recovered link would
                // open another socket.
                onReconnect = { if (linkVisible) onReconnect() },
            )
        }
    }
}
