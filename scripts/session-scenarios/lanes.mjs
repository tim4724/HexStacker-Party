// The fastlane: the host forwards what the relay signals, opens and closes
// channels, and brings every packet in.
const offer = { __rtc: 'offer', sdp: { type: 'offer', sdp: 'v=0' } };

async function openLane(s, peer) {
  await s.relay({ type: 'message', from: peer, data: offer });
  await s.relay({ type: 'message', from: peer, data: { __rtc: 'ice', candidate: { candidate: 'c' + peer } } });
  await s.run(40);
  await s.event('lane_reset', peer);
}
const left = { type: 'input', action: 'left' };
const drop = { type: 'input', action: 'hard_drop' };

export const scenarios = {
  lanes: {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await openLane(s, 1);
      await openLane(s, 2);
      await s.lane(1, 0); // a heartbeat
      await s.lane(1, 1, drop);
      await s.lane(1, 1, drop); // sent again
      await s.run(200);
      await s.lane(1, 3, left, drop, drop); // two new ones, newest first
      await s.run(200);
      await s.lane(1, 2, left, drop); // late
      await s.lane(1, 9, drop); // a gap
      await s.run(200);
      await s.lane(1, 14, drop, { type: 'input' }, null, left, left);
      for (const text of ['', 'null', '7', '{}', '{"ps":"15","h":[],"t":1}', '{"ps":15,"t":1}', '{"ps":15,"h":7}', '{"pa":3,"t":1}']) {
        await s.input('lane', 1, text);
      }
      await s.lane(1, 15, { type: 'ping', t: 5 }, left);
      await s.lane(1, 16, { type: 'pause_game' });
      await s.lane(1, 17, { type: 'resume_game' });
      await s.lane(1, 19, { type: 'resume_game' }, { type: 'pause_game' }); // the older one counts first
      await s.lane(1, 20, { type: 'ping', t: 6 });
      await s.lane(1, 20, { type: 'ping', t: 6 }); // sent again, answered once
      await s.run(400);
      await s.event('lane_closed', 2);
      await s.run(200);
      await openLane(s, 2);
      await s.lane(2, 1, drop); // counts from one again
      await s.run(3100); // both fall silent
      await openLane(s, 1);
      await s.lane(1, 1, { type: 'set_color', colorIndex: 6 });
      await s.run(100);
      await s.leave(1);
      await s.run(100);
    },
  },
  // A lane that opens and never carries a packet is closed all the same.
  'silent-lane': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await openLane(s, 1);
      await s.run(3200);
    },
  },
  // A lane's packets prove a controller alive whose relay pings are gone, and a
  // reset closes every lane.
  'lane-keeps-alive': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await openLane(s, 1);
      await openLane(s, 2);
      await s.quiet(1);
      for (let ps = 1; ps <= 9; ps++) {
        await s.run(500);
        await s.lane(1, ps, left);
        await s.lane(2, 0);
      }
      // Empty packets keep the lane, not the controller.
      for (let i = 0; i < 9; i++) {
        await s.run(500);
        await s.lane(1, 9);
      }
      await s.lane(1, 10, left);
      await s.run(100);
      await s.quiet();
      await s.event('socket_closed', 4001);
      await s.run(100);
    },
  },
  // The whole match over the lanes, with the link down for the display's relay
  // frames but not for them.
  'lane-in-a-drop': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.play();
      await openLane(s, 1);
      await s.quiet();
      await s.event('socket_closed', 1006);
      await s.lane(1, 1, drop); // frozen
      await s.run(1100);
      await s.lane(1, 2, drop);
      await s.rejoin([1]);
      await s.ping(1);
      await s.repeat(async (i) => {
        await s.lane(1, 3 + 2 * i, drop, left);
        await s.run(170);
      }, () => roomState === 'results', 60000);
      await s.run(100);
    },
  },
  // 5 came while the display was out and never says hello. It has no seat, but its
  // lane closes with it, not with the watchdog.
  'lane-without-seat': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.event('socket_closed', 1006);
      await s.run(1100);
      await s.rejoin([1, 5]);
      await openLane(s, 5);
      await s.run(200);
      await s.leave(5);
      await s.run(100);
    },
  },
};
