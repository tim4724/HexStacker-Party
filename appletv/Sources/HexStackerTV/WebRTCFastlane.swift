import Foundation
import LiveKitWebRTC

/// The transport of the input fastlane: one RTCPeerConnection per controller,
/// the tvOS half of partyplug/PartyFastlane.js. What a packet says, its ack and the
/// silence watchdog are the shared core's, which also owns the peers: it asks for a
/// close in its drain, this class never drops a connection by itself.
///
/// tvOS ships no system WebRTC, so this links LiveKit's tvOS-capable distribution
/// (https://github.com/livekit/webrtc-xcframework, symbols prefixed `LK`).
///
/// The display is always relay slot 0 and the RECEIVER. Controllers create the
/// unreliable/unordered DataChannel and send the offer on join; the display only
/// answers and trickles ICE, so perfect-negotiation glare can't arise on this side.
/// WebRTC's callbacks hop to main; only the send of an ack runs on its own queue.
final class WebRTCFastlane: NSObject {

    /// A peer's DataChannel opened: a new one, its sequence numbers start over.
    var onOpen: ((Int) -> Void)?
    var onPacket: ((Int, Data) -> Void)?
    var onClose: ((Int) -> Void)?

    private final class PeerConn {
        let pc: LKRTCPeerConnection
        let observer: PeerObserver
        var channel: LKRTCDataChannel?
        var pendingCandidates: [LKRTCIceCandidate] = []
        init(pc: LKRTCPeerConnection, observer: PeerObserver) { self.pc = pc; self.observer = observer }
    }

    private let acknowledgments = DispatchQueue(label: "com.hexstacker.rtc.acks", qos: .userInitiated)
    private let sendFrame: (String) -> Void
    private let config = LKRTCConfiguration()
    private let factory: LKRTCPeerConnectionFactory
    private var peers: [Int: PeerConn] = [:]

    // libwebrtc must initialize SSL exactly once per process.
    private static let sslOnce: Void = { LKRTCInitializeSSL() }()

    /// `sendFrame` takes a complete relay frame.
    init(stunURL: String, sendFrame: @escaping (String) -> Void) {
        _ = WebRTCFastlane.sslOnce
        self.sendFrame = sendFrame
        factory = LKRTCPeerConnectionFactory()
        config.iceServers = [LKRTCIceServer(urlStrings: [stunURL])]
        config.sdpSemantics = .unifiedPlan
        super.init()
    }

    func send(_ packet: Data, to peer: Int) {
        guard let channel = peers[peer]?.channel else { return }
        // Sending can wait for WebRTC's signaling thread. Keep that wait off the
        // display thread, and never redirect an old channel's ack to a new
        // connection occupying the same slot.
        acknowledgments.async { [weak channel] in
            channel?.sendData(LKRTCDataBuffer(data: packet, isBinary: false))
        }
    }

    func handleSignal(_ data: [String: Any], from: Int) {
        switch data["__rtc"] as? String {
        case "offer":  if let sdp = data["sdp"] as? [String: Any] { handleOffer(from: from, sdp: sdp) }
        case "ice":    if let cand = data["candidate"] as? [String: Any] { handleIce(from: from, candidate: cand) }
        default: break
        }
    }

    func close(_ peer: Int) {
        guard let conn = peers.removeValue(forKey: peer) else { return }
        conn.channel?.close()
        conn.pc.close()
    }

    // MARK: Signaling

    private func ensurePeer(_ peerIdx: Int) -> PeerConn? {
        if let existing = peers[peerIdx] { return existing }
        let observer = PeerObserver(owner: self, peerIdx: peerIdx)
        let constraints = LKRTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let pc = factory.peerConnection(with: config, constraints: constraints, delegate: observer) else {
            return nil
        }
        let conn = PeerConn(pc: pc, observer: observer)
        peers[peerIdx] = conn
        return conn
    }

    private func handleOffer(from: Int, sdp: [String: Any]) {
        guard let conn = ensurePeer(from), let sdpStr = sdp["sdp"] as? String else { return }
        let remote = LKRTCSessionDescription(type: .offer, sdp: sdpStr)
        conn.pc.setRemoteDescription(remote) { [weak self] err in
            DispatchQueue.main.async {
                guard let self, err == nil, let conn = self.peers[from] else { return }
                self.drainPendingCandidates(conn)
                let constraints = LKRTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
                conn.pc.answer(for: constraints) { answer, _ in
                    DispatchQueue.main.async {
                        guard let answer, let conn = self.peers[from] else { return }
                        conn.pc.setLocalDescription(answer) { _ in
                            DispatchQueue.main.async {
                                self.signal(from, ["__rtc": "answer",
                                                   "sdp": ["type": "answer", "sdp": answer.sdp]])
                            }
                        }
                    }
                }
            }
        }
    }

    private func handleIce(from: Int, candidate: [String: Any]) {
        guard let conn = ensurePeer(from), let cand = candidate["candidate"] as? String else { return }
        let mLineIndex = (candidate["sdpMLineIndex"] as? NSNumber)?.int32Value ?? 0
        let ice = LKRTCIceCandidate(sdp: cand, sdpMLineIndex: mLineIndex,
                                    sdpMid: candidate["sdpMid"] as? String)
        // Candidates can arrive before the remote description; queue until it's set.
        // Capped: a peer spamming ICE frames without ever completing an offer
        // must not grow the queue unbounded (a real session sends a handful).
        if conn.pc.remoteDescription == nil {
            if conn.pendingCandidates.count < 32 { conn.pendingCandidates.append(ice) }
        } else {
            conn.pc.add(ice) { _ in }
        }
    }

    private func drainPendingCandidates(_ conn: PeerConn) {
        for ice in conn.pendingCandidates { conn.pc.add(ice) { _ in } }
        conn.pendingCandidates.removeAll()
    }

    /// The core has no part in our half of the signaling, so the relay envelope is
    /// written here.
    private func signal(_ peer: Int, _ data: [String: Any]) {
        guard let frame = try? JSONSerialization.data(withJSONObject: ["type": "send", "to": peer, "data": data])
        else { return }
        sendFrame(String(decoding: frame, as: UTF8.self))
    }

    // MARK: Delegate callbacks (forwarded from PeerObserver, already on main)

    // Each checks that it comes from the connection or channel in use: what a
    // replaced one still has queued must not end, restart or feed the new one.

    fileprivate func onIceCandidate(_ observer: PeerObserver, _ candidate: LKRTCIceCandidate) {
        guard peers[observer.peerIdx]?.observer === observer else { return }
        signal(observer.peerIdx, ["__rtc": "ice", "candidate": [
            "candidate": candidate.sdp,
            "sdpMid": candidate.sdpMid ?? NSNull() as Any,
            "sdpMLineIndex": Int(candidate.sdpMLineIndex),
        ]])
    }

    fileprivate func onDataChannel(_ observer: PeerObserver, _ channel: LKRTCDataChannel) {
        guard let conn = peers[observer.peerIdx], conn.observer === observer else { return }
        // Detach the channel we're replacing, but don't close() it: an orphan from a
        // rolled-back offer shares the SCTP stream id, and closing would tear down
        // the adopted channel remotely (as PartyFastlane._wireChannel).
        if let previous = conn.channel, previous !== channel { previous.delegate = nil }
        conn.channel = channel
        channel.delegate = observer
        // It may have opened before we adopted it.
        if channel.readyState == .open { onOpen?(observer.peerIdx) }
    }

    fileprivate func onChannelState(_ peer: Int, _ channel: LKRTCDataChannel, _ state: LKRTCDataChannelState) {
        guard peers[peer]?.channel === channel else { return }
        if state == .open { onOpen?(peer) }
        if state == .closed { onClose?(peer) }
    }

    fileprivate func onChannelMessage(_ peer: Int, _ channel: LKRTCDataChannel, _ buffer: LKRTCDataBuffer) {
        guard peers[peer]?.channel === channel else { return }
        onPacket?(peer, buffer.data)
    }

    fileprivate func onConnectionState(_ observer: PeerObserver, _ state: LKRTCPeerConnectionState) {
        guard peers[observer.peerIdx]?.observer === observer, state == .failed || state == .closed else { return }
        onClose?(observer.peerIdx)
    }
}

// MARK: - Per-peer delegate

/// One observer per RTCPeerConnection so the peer index travels with the callbacks
/// (the WebRTC delegate API only hands back the connection). Hops every callback to
/// main before touching `WebRTCFastlane`.
private final class PeerObserver: NSObject, LKRTCPeerConnectionDelegate, LKRTCDataChannelDelegate {
    weak var owner: WebRTCFastlane?
    let peerIdx: Int
    init(owner: WebRTCFastlane, peerIdx: Int) { self.owner = owner; self.peerIdx = peerIdx }

    func peerConnection(_ pc: LKRTCPeerConnection, didGenerate candidate: LKRTCIceCandidate) {
        DispatchQueue.main.async { self.owner?.onIceCandidate(self, candidate) }
    }
    func peerConnection(_ pc: LKRTCPeerConnection, didOpen dataChannel: LKRTCDataChannel) {
        DispatchQueue.main.async { self.owner?.onDataChannel(self, dataChannel) }
    }
    func peerConnection(_ pc: LKRTCPeerConnection, didChange newState: LKRTCPeerConnectionState) {
        DispatchQueue.main.async { self.owner?.onConnectionState(self, newState) }
    }

    func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {
        // Read the state here and carry the channel across the hop: by the time this
        // runs on main, readyState may have moved on and the channel may have been
        // replaced (see onChannelState's identity guard).
        let state = dataChannel.readyState
        DispatchQueue.main.async { self.owner?.onChannelState(self.peerIdx, dataChannel, state) }
    }
    func dataChannel(_ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer) {
        DispatchQueue.main.async { self.owner?.onChannelMessage(self.peerIdx, dataChannel, buffer) }
    }

    // Unused delegate requirements (data-channel-only peer; no media, no streams).
    func peerConnection(_ pc: LKRTCPeerConnection, didChange stateChanged: LKRTCSignalingState) {}
    func peerConnection(_ pc: LKRTCPeerConnection, didAdd stream: LKRTCMediaStream) {}
    func peerConnection(_ pc: LKRTCPeerConnection, didRemove stream: LKRTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ pc: LKRTCPeerConnection) {}
    func peerConnection(_ pc: LKRTCPeerConnection, didChange newState: LKRTCIceConnectionState) {}
    func peerConnection(_ pc: LKRTCPeerConnection, didChange newState: LKRTCIceGatheringState) {}
    func peerConnection(_ pc: LKRTCPeerConnection, didRemove candidates: [LKRTCIceCandidate]) {}
}
