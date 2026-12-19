package com.hexstacker.tv.net

import android.content.Context
import android.util.Log
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * The transport of the WebRTC fast lane ([org.webrtc]). The display is the answerer:
 * controllers create the DataChannel and offer, we accept. What is in a packet, what
 * answers it and when a silent lane is given up is the engine's business.
 *
 * All peer state lives on one serial [exec]: its native calls block, some for 100 ms.
 * The callbacks come from there and from WebRTC's own threads, in order per peer.
 */
class WebRtcFastlane(
    context: Context,
    private val iceUrls: List<String>,
    /** A complete relay frame: our half of the signaling. */
    private val sendFrame: (String) -> Unit,
    /** A new DataChannel of that peer, which starts counting from one again. */
    private val onOpen: (peer: Int) -> Unit,
    /** One packet. `answer` goes back on the same channel. */
    private val onPacket: (peer: Int, packet: ByteArray, answer: (ByteArray) -> Unit) -> Unit,
    /** Gone without [close]. */
    private val onClosed: (peer: Int) -> Unit,
) {
    private val appContext = context.applicationContext
    private val exec = Executors.newSingleThreadExecutor { r -> Thread(r, "fastlane") }
    private val peers = HashMap<Int, Peer>()
    private var factory: PeerConnectionFactory? = null

    private class Peer(val pc: PeerConnection) {
        var channel: DataChannel? = null
        val pending = ArrayList<IceCandidate>()
        var remoteSet = false
    }

    init {
        // Factory init loads the libwebrtc native library (~100-300ms on TV-class CPUs),
        // so it runs on the serial executor instead of the constructing (main) thread —
        // constructing this in Activity.onCreate must not delay the first frame. No
        // ordering race: every use of `factory` (signals, dispose) is post()ed onto the
        // same serial executor, and this task is queued first.
        post {
            ensureFactoryInit(appContext)
            factory = PeerConnectionFactory.builder().createPeerConnectionFactory()
            Log.i(TAG, "factory ready, iceServers=$iceUrls")
        }
    }

    /** An `__rtc` envelope (offer / ice) from a controller. */
    fun handleSignal(peer: Int, signal: JsonObject) = post { onSignal(peer, signal) }

    fun close(peer: Int) = post { teardown(peer) }

    fun dispose() {
        post {
            peers.keys.toList().forEach { teardown(it) }
            factory?.dispose(); factory = null
        }
        exec.shutdown()
    }

    /**
     * Post to the serial executor, swallowing RejectedExecutionException so a late WebRTC
     * native-thread callback that fires after [dispose] shut the executor down is a no-op
     * instead of crashing the process during teardown.
     */
    private fun post(block: () -> Unit) {
        try {
            exec.execute(block)
        } catch (e: RejectedExecutionException) {
            // executor already shut down during teardown; drop the late callback.
        }
    }

    // ── Signaling (answerer) ──────────────────────────────────────────────────

    private fun onSignal(from: Int, data: JsonObject) {
        val kind = (data[RTC_KEY] as? JsonPrimitive)?.contentOrNull ?: return
        val peer = ensurePeer(from) ?: run { Log.w(TAG, "peer $from: no factory, dropping $kind"); return }
        when (kind) {
            "offer" -> {
                Log.i(TAG, "peer $from: offer received")
                val sdp = (data["sdp"] as? JsonObject)?.get("sdp")?.let { (it as? JsonPrimitive)?.contentOrNull } ?: return
                peer.pc.setRemoteDescription(
                    setObserver {
                        peer.remoteSet = true
                        peer.pending.forEach { runCatching { peer.pc.addIceCandidate(it) } }
                        if (peer.pending.isNotEmpty()) Log.i(TAG, "peer $from: flushed ${peer.pending.size} buffered ICE")
                        peer.pending.clear()
                        createAnswer(from, peer)
                    },
                    SessionDescription(SessionDescription.Type.OFFER, sdp),
                )
            }
            "ice" -> {
                val c = data["candidate"] as? JsonObject ?: return
                val cand = IceCandidate(
                    (c["sdpMid"] as? JsonPrimitive)?.contentOrNull,
                    (c["sdpMLineIndex"] as? JsonPrimitive)?.intOrNull ?: 0,
                    (c["candidate"] as? JsonPrimitive)?.contentOrNull ?: return,
                )
                Log.i(TAG, "peer $from: remote ICE ${summarizeCand(cand.sdp)} (buffered=${!peer.remoteSet})")
                if (peer.remoteSet) runCatching { peer.pc.addIceCandidate(cand) } else peer.pending.add(cand)
            }
            // The display never offers, so it should never receive an answer.
        }
    }

    private fun createAnswer(from: Int, peer: Peer) {
        peer.pc.createAnswer(
            object : SdpAdapter() {
                override fun onCreateSuccess(desc: SessionDescription) {
                    peer.pc.setLocalDescription(
                        setObserver {
                            Log.i(TAG, "peer $from: answer sent")
                            sendSignal(
                                from,
                                buildJsonObject {
                                    put(RTC_KEY, "answer")
                                    putJsonObject("sdp") { put("type", "answer"); put("sdp", desc.description) }
                                },
                            )
                        },
                        desc,
                    )
                }
            },
            MediaConstraints(),
        )
    }

    // ── Peer + channel ────────────────────────────────────────────────────────

    private fun ensurePeer(from: Int): Peer? {
        peers[from]?.let { return it }
        val f = factory ?: return null
        val cfg = PeerConnection.RTCConfiguration(
            iceUrls.map { PeerConnection.IceServer.builder(it).createIceServer() },
        ).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }

        val pc = f.createPeerConnection(cfg, ObserverAdapter(from)) ?: return null
        val peer = Peer(pc)
        peers[from] = peer
        return peer
    }

    private fun sendSignal(to: Int, signal: JsonObject) = sendFrame("""{"type":"send","to":$to,"data":$signal}""")

    private fun answer(from: Int, dc: DataChannel, bytes: ByteArray) = post {
        // A disposed channel would throw, so only the one still in use.
        if (peers[from]?.channel === dc) dc.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), false))
    }

    /** It ended by itself, so the engine does not know yet. */
    private fun lost(from: Int) {
        if (from !in peers) return
        teardown(from)
        onClosed(from)
    }

    private fun teardown(from: Int) {
        val peer = peers.remove(from) ?: return
        Log.i(TAG, "peer $from: teardown (had channel=${peer.channel != null})")
        // dispose() only releases the DataChannel ref — it does NOT free the observer
        // registered in onDataChannel, so skipping this leaks the native observer plus
        // the Kotlin object graph it pins (the anonymous Observer captures this fastlane)
        // on every controller reconnect.
        runCatching { peer.channel?.unregisterObserver() }
        runCatching { peer.channel?.dispose() }
        runCatching { peer.pc.dispose() }
    }

    // ── Observers ─────────────────────────────────────────────────────────────

    /** SdpObserver that runs [onSet] (on the serial exec) when set succeeds; no-ops otherwise. */
    private fun setObserver(onSet: () -> Unit): SdpObserver = object : SdpAdapter() {
        override fun onSetSuccess() { post(onSet) }
    }

    private inner class ObserverAdapter(private val from: Int) : PeerConnection.Observer {
        override fun onIceCandidate(candidate: IceCandidate) {
            Log.i(TAG, "peer $from: local ICE ${summarizeCand(candidate.sdp)}")
            post {
                sendSignal(
                    from,
                    buildJsonObject {
                        put(RTC_KEY, "ice")
                        putJsonObject("candidate") {
                            put("candidate", candidate.sdp)
                            put("sdpMid", candidate.sdpMid)
                            put("sdpMLineIndex", candidate.sdpMLineIndex)
                        }
                    },
                )
            }
        }

        override fun onDataChannel(dc: DataChannel) {
            Log.i(TAG, "peer $from: data channel received (label=${dc.label()})")
            post { peers[from]?.channel = dc }
            onOpen(from)
            // Registered here and not on the executor, or the first packets are lost.
            dc.registerObserver(object : DataChannel.Observer {
                override fun onMessage(buffer: DataChannel.Buffer) {
                    val bytes = ByteArray(buffer.data.remaining())
                    buffer.data.get(bytes) // must copy here: the buffer is reused after return
                    onPacket(from, bytes) { answer(from, dc, it) }
                }

                // A closed channel tears the peer down, so a controller that offers
                // again gets a fresh peer. Read the state here (valid on the WebRTC
                // thread), act on the serial executor.
                override fun onStateChange() {
                    val state = runCatching { dc.state() }.getOrNull()
                    if (state != DataChannel.State.CLOSED) return
                    post { if (peers[from]?.channel === dc) lost(from) }
                }

                override fun onBufferedAmountChange(previousAmount: Long) {}
            })
        }

        override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
            Log.i(TAG, "peer $from: connectionState=$newState")
            if (newState == PeerConnection.PeerConnectionState.FAILED ||
                newState == PeerConnection.PeerConnectionState.CLOSED
            ) {
                post { lost(from) }
            }
        }

        // ICE state is the key P2P-reachability signal: CONNECTED = a candidate pair
        // works (P2P up); FAILED = no pair worked (e.g. STUN-only through a symmetric
        // NAT, or an emulator's SLIRP network) — the controller then falls back to relay.
        override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState) {
            Log.i(TAG, "peer $from: iceConnectionState=$newState")
        }

        override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState) {
            Log.i(TAG, "peer $from: iceGatheringState=$newState")
        }

        // Unused observer surface (data-only, answerer).
        override fun onSignalingChange(newState: PeerConnection.SignalingState) {}
        override fun onIceConnectionReceivingChange(receiving: Boolean) {}
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) {}
        override fun onAddStream(stream: MediaStream) {}
        override fun onRemoveStream(stream: MediaStream) {}
        override fun onRenegotiationNeeded() {}
        override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) {}
    }

    private abstract class SdpAdapter : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription) {}
        override fun onSetSuccess() {}
        // A failed create/set means this peer never gets a data channel and silently
        // stays on the relay fallback — log it so a no-P2P device leaves a trail
        // (PartyFastlane.js warns on the same failures).
        override fun onCreateFailure(error: String?) { Log.w(TAG, "sdp create failed: $error") }
        override fun onSetFailure(error: String?) { Log.w(TAG, "sdp set failed: $error") }
    }

    companion object {
        private const val TAG = "Fastlane"

        /** The envelope key that marks a relay message as signaling (PartyFastlane.js). */
        private const val RTC_KEY = "__rtc"

        /** Condense an ICE candidate line to "type addr:port [mdns]" for logging. */
        private fun summarizeCand(sdp: String): String {
            val p = sdp.substringAfter("candidate:", sdp).split(" ")
            val typ = p.getOrNull(6)?.let { if (it == "typ") p.getOrNull(7) else null } ?: "?"
            val addr = p.getOrNull(4) ?: "?"
            val port = p.getOrNull(5) ?: "?"
            return "$typ $addr:$port" + if (addr.endsWith(".local")) " [mdns]" else ""
        }

        @Volatile private var factoryInitialized = false

        /** PeerConnectionFactory.initialize must run once per process. */
        @Synchronized
        private fun ensureFactoryInit(context: Context) {
            if (factoryInitialized) return
            PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(context)
                    .createInitializationOptions(),
            )
            factoryInitialized = true
        }
    }
}
