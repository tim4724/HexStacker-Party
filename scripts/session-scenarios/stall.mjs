// A host that stops for a while, and one that gets no frames.
export const scenarios = {
  // Half a minute asleep in a round. The display finds its own link dead first
  // and takes nobody for gone.
  'stall-in-round': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.play();
      await s.run(400);
      await s.stall(30000);
      await s.run(200);
      await s.rejoin([1, 2]);
      await s.set('echo', true);
      await s.ping(1, 2);
      await s.run(1500);
    },
  },
  'stall-in-lobby': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.run(3400); // past the timer that hides the cursor
      await s.stall(30000);
      await s.run(200);
      await s.rejoin([1]);
      await s.set('echo', true);
      await s.ping(1);
      await s.run(1500);
    },
  },
  // A digit late: it changes once and has its second from there.
  'stall-in-countdown': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.phase(200); // the beat at 37 is overdue before the digit
      await s.say(1, 'start_game');
      await s.run(300);
      await s.stall(1300);
      await s.set('echo', true);
      await s.ping(1);
      await s.run(3000);
    },
  },
  // Frames stop and the interval goes on: the boards stand still, the room lives.
  // Back in front, and after a short hiccup, they move on by one capped step.
  'hidden-in-round': {
    async run(s) {
      await s.open();
      await s.join(1, 'Ann');
      await s.join(2, 'Ben');
      await s.say(1, 'set_level', { level: 15 });
      await s.play();
      await s.say(1, 'set_color', { colorIndex: 5 });
      await s.set('hidden', true);
      for (let i = 0; i < 30; i++) {
        await s.tick();
        await s.run(198);
        if (i === 3) await s.quiet(1);
      }
      await s.set('hidden', false);
      await s.run(400);
      await s.phase(301);
      await s.stall(140);
      await s.set('echo', true);
      await s.ping(1, 2);
      await s.until(() => roomState === 'results', 20000); // nobody plays, gravity does it
      await s.run(50);
    },
  },
};
