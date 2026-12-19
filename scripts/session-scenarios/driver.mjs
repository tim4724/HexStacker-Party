// The node half of the session recorder: one Session drives one page through a
// scenario. Every input lands on an odd millisecond of its own: frames come at
// multiples of 16 and every timer period is even, so no deadline can tie with one.

export class Session {
  constructor(page) {
    this.page = page;
    this.now = 0;
  }

  async run(ms) {
    await this.page.clock.runFor(ms);
    this.now += ms;
  }

  // Up to this millisecond of a second.
  phase(ms) { return this.run((ms - this.now % 1000 + 1000) % 1000); }

  async input(method, ...args) {
    await this.run(this.now % 2 ? 2 : 1);
    await this.page.evaluate(([name, list]) => window.__rec[name](...list), [method, args]);
  }

  // Run until `condition` holds in the page, for `ms` at most.
  until(condition, ms, arg) { return this.repeat(() => this.run(16), condition, ms, arg); }

  // The same with a step of the scenario's own, which gets its number.
  async repeat(step, condition, ms, arg) {
    const end = this.now + ms;
    for (let i = 0; this.now < end; i++) {
      if (await this.page.evaluate(condition, arg)) return;
      await step(i);
    }
    throw new Error('never came true: ' + condition);
  }

  event(name, arg = 0) { return this.input('event', name, arg); }
  relay(frame) { return this.input('relay', frame); }
  tick() { return this.input('tick'); }
  say(peer, type, fields) { return this.relay({ type: 'message', from: peer, data: { type, ...fields } }); }

  // A lane packet, its events newest first.
  lane(peer, ps, ...events) {
    return this.input('lane', peer, JSON.stringify({ ps, t: this.now, h: events }));
  }

  // The host stalls: no frame, no timer, no input for `ms`. The relay's echo and
  // the controllers' pings stop with it.
  async stall(ms) {
    await this.page.evaluate((gap) => window.__rec.stall(gap), ms);
    await this.page.clock.fastForward(ms);
    this.now += ms;
  }

  set(field, value) { return this.page.evaluate(([f, v]) => { window.__rec[f] = v; }, [field, value]); }
  ping(...peers) { return this.page.evaluate((ids) => ids.forEach((id) => window.__rec.ping(id)), peers); }
  // No ping from these any more, or from nobody.
  quiet(...peers) {
    return this.page.evaluate((ids) => (ids.length ? ids.forEach((id) => window.__rec.quiet(id)) : window.__rec.quiet()), peers);
  }

  // The socket opens and the relay makes the room.
  async open(room = 'ABCD', instance = 'eu1') {
    await this.run(14);
    await this.event('socket_open');
    await this.run(14);
    await this.created(room, instance);
  }
  created(room, instance) {
    return this.relay({ type: 'created', room, index: 0, instance, region: instance && 'fra' });
  }
  // After a drop: the socket is back and the relay answers the join.
  async rejoin(peers, room = 'ABCD') {
    await this.event('socket_open');
    await this.run(20);
    await this.relay({ type: 'joined', room, index: 0, peers });
  }

  // A controller connects, introduces itself and stays alive.
  async join(peer, name, fields) {
    await this.run(30);
    await this.relay({ type: 'peer_joined', index: peer });
    await this.run(20);
    await this.say(peer, 'hello', { name, autoName: false, colorIndex: null, ...fields });
    await this.run(6); // no ping is due together with the throttle the hello has started
    await this.ping(peer);
  }
  async leave(...peers) {
    for (const peer of peers) {
      await this.quiet(peer);
      await this.relay({ type: 'peer_left', index: peer });
    }
  }
  // The phones stop talking and the liveness sweep flags them.
  async silence(...peers) {
    await this.quiet(...peers);
    await this.until((ids) => ids.every((id) => roomCore.isDisconnected(id)), 6000, peers);
    await this.run(30);
  }

  // From the lobby into the round.
  async play(host = 1) {
    await this.say(host, 'start_game');
    await this.run(3600);
  }

  // Placement players for these seats; `giveUpAt` is the frame from which every
  // piece is dropped where it spawns, 0 for a player who only wants to lose.
  bots(peers, giveUpAt = 0) {
    return this.page.evaluate(([ids, frame]) => {
      for (const id of ids) {
        window.__rec.bots.set(id, window.__ai.createPlayer(id, {
          weights: window.__ai.STEADY, think: 2, step: 1, drops: ['hard', 'softHard'], speeds: [5, null],
          hold: 0.1, noise: 0, giveUpAt: frame,
        }, id));
      }
    }, [peers, giveUpAt]);
  }
  async toResults(...losers) {
    await this.bots(losers);
    await this.until(() => roomState === 'results', 60000);
  }
}
