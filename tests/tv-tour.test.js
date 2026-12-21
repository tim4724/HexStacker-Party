'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadHexCore } = require('./helpers/hexcore-node');
const { scenarios, tour } = require('../scripts/gallery/scenarios.json');

// A recording can still play after a gallery row disappears or the next
// step cuts the attack short. Run the timeline against the current engine.
test('the offline TV tour plays every scene and lets the garbage land', async () => {
  const display = await loadHexCore();
  display.boot({ platform: 'tvos' });
  const rows = new Map(scenarios.map(row => [row.key, row.fixture]));
  const linkStates = {
    reconnecting: 'reconnecting', disconnected: 'gave_up',
    'create-error-retry': 'reconnecting', 'create-error': 'gave_up'
  };
  const attack = [];
  const finish = [];
  assert.equal(tour.steps[0].at, 0);
  for (const [i, step] of tour.steps.entries()) {
    const end = tour.steps[i + 1]?.at ?? tour.durationMs;
    assert.ok(step.at < end, 'tour times must increase');
    // Both apps open this detail page from the licenses list.
    const fixture = step.fixture ?? rows.get(step.shot === 'license-text' ? 'licenses' : step.shot);
    assert.ok(fixture, 'missing tour shot ' + step.shot);
    display.fixture(fixture);
    // Both the in-game disconnect and the failed create must give way to a
    // settled room, even when the next scene stays on the same screen.
    assert.equal(display.state().link.state, linkStates[fixture.scenario] ?? 'ok',
      `${step.at}ms ${step.shot ?? fixture.scenario}`);
    for (let t = step.at; t < end; t += 20) {
      if (display.frame(t)) assert.equal(display.drain().link, undefined, 'tour opened a relay socket');
      // Start each transition with the boards still visible. A cut straight
      // to the results still leaves a blank screen during the entrance fade.
      if (fixture.scenario === 'results-transition' && [900, 1100].includes(t - step.at)) {
        const { roomState, snapshot } = display.state();
        finish.push([roomState, snapshot.results?.length ?? snapshot.participants.length]);
      }
      if (fixture.scenario !== 'garbage-attack' || !fixture.replay || ![600, 4100, 5800].includes(t - step.at)) continue;
      const [sender, receiver] = display.state().seats;
      attack.push([sender.lines, receiver.queue.length, receiver.readyLines]);
    }
  }
  assert.deepEqual(attack, [[3, 1, 0], [5, 1, 3], [5, 0, 0]]);
  assert.deepEqual(finish, [2, 8, 4].flatMap(n => [['playing', n], ['results', n]]));
});
