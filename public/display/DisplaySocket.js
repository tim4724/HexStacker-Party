'use strict';

// =====================================================================
// Display Socket: the relay socket the core asks for. What goes over it and
// when to try again is the core's business.
// On AirConsole there is none: display-airconsole.js puts its own in place.
// =====================================================================

const DisplaySocket = {
  ws: null,

  // In place of the socket we have.
  open(url) {
    this.close();
    const ws = this.ws = new WebSocket(url);
    ws.onopen = () => DisplayCore.event(HEX_EV.SOCKET_OPEN);
    ws.onmessage = (e) => DisplayCore.relay(e.data);
    ws.onclose = (e) => {
      this.ws = null;
      DisplayCore.event(HEX_EV.SOCKET_CLOSED, e.code);
    };
  },

  send(frame) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(frame);
  },

  // Nothing the old socket still says may reach the core.
  close() {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
  }
};
