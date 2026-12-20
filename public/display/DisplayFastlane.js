'use strict';

// =====================================================================
// Display Fastlane: the receiving end of the controllers' DataChannels. The
// handshake is the kit's (PartyFastlane.js), the packets are the core's, which
// also acks them.
// Not part of the AirConsole bundle, which has no WebRTC.
// =====================================================================

class DisplayFastlane extends PartyFastlane {
  _wireChannel(peer, peerIdx, channel) {
    super._wireChannel(peer, peerIdx, channel);
    channel.onmessage = (e) => {
      this._resetWatchdog(peer, peerIdx);
      const ack = DisplayCore.lane(peerIdx, e.data);
      if (ack && channel.readyState === 'open') channel.send(ack);
    };
  }

  // A channel reports its end late. By then the peer may have a new one, which
  // the kit would take down in its place.
  _teardownPeer(peerIdx) {
    const channel = this.peers.get(peerIdx)?.channel;
    if (channel) channel.onopen = channel.onmessage = channel.onclose = null;
    super._teardownPeer(peerIdx);
  }
}

// ?fastlane=0 leaves the relay as the only path, to compare the two. The
// controllers honour it too.
const fastlane = urlParams.get('fastlane') === '0' ? null : new DisplayFastlane({
  // The controllers use the same server: both ends need it to meet across networks.
  iceServers: [{ urls: STUN_URL }],
  selfIndex: 0,
  // Straight to the relay: the core would only hand our own signals back.
  sendSignal: (to, data) => DisplaySocket.send(JSON.stringify({ type: 'send', to, data })),
  onPeerReady: (peer) => DisplayCore.event(HEX_EV.LANE_RESET, peer),
  onPeerClosed: (peer) => DisplayCore.event(HEX_EV.LANE_CLOSED, peer)
});
