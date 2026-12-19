'use strict';

// The engine conformance corpus (tests/fixtures/engine/) against the engine in
// server/: every committed trace must replay byte for byte. Recording, the count
// and block-coverage gates and the mutation run live in
// scripts/gen-engine-corpus.mjs and scripts/mutate-engine.mjs.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = Promise.all([
  import('../scripts/gen-engine-corpus.mjs'),
  import('../scripts/lib/engine-state.mjs'),
]);

// Every scripted scenario, the vectors, the fuzz and one AI match: about a third
// of the replay time. The whole corpus is replayed by --check and by
// mutate-engine.
test('the committed corpus replays against the engine', async () => {
  const [corpus] = await load;
  const files = corpus.committedFiles();
  for (const name of files.keys()) if (name.startsWith('ai-') && name !== 'ai-4p.jsonl') files.delete(name);
  assert.equal(corpus.replayAll(corpus.loadEngine(), files), null);
});

// The state is complete: a match moved into a newly built game through
// dumpState and loadState, again and again, goes on exactly as recorded.
test('a match carried over by its dumped state continues identically', async () => {
  const [corpus] = await load;
  const engine = corpus.loadEngine();
  const files = corpus.committedFiles();
  for (const name of ['golden-frames', 'soft-drop', 'rekey', 'garbage-attack', 'fuzz', 'ai-4p']) {
    const bad = corpus.replay(engine, files.get(name + '.jsonl'), (index, trace) => {
      if (index % 7 === 0) trace.transplant();
    });
    assert.equal(bad, null, name);
  }
});

test('the state dump is canonical JSON with a pinned shape', async () => {
  const [corpus, { dumpState, canonicalStringify, fnv1a }] = await load;
  const { Game } = corpus.loadEngine().Game;
  const game = new Game(new Map([[7, { startLevel: 3 }], [2, { startLevel: 1 }]]), { onEvent() {}, onGameEnd() {} }, 42);
  game.init();
  game.processInput(7, 'hold');
  game.garbageManager.queues.get(2).push({ lines: 2, gapColumn: 5, senderId: 7, msLeft: 3580 });
  game.garbageManager._pendingTotals.set(2, 2);
  game.boards.get(2).addPendingGarbage(1, 8);
  game.update(16.667);

  const state = dumpState(game);
  const text = JSON.stringify(state);
  assert.equal(text, canonicalStringify(state), 'dumpState writes its keys in sorted order');
  assert.deepEqual(Object.keys(state), ['aliveCount', 'boards', 'elapsed', 'ended', 'paused']);
  assert.deepEqual(Object.keys(state.boards[0]), [
    'alive', 'bag', 'clearingCells', 'clearingTimer', 'cooldown', 'gravityCounter', 'grid', 'hold', 'holdUsed',
    'id', 'koEmitted', 'level', 'lines', 'lockResets', 'lockTimer', 'next', 'pending', 'piece', 'queue',
    'rotatedSinceLastDrop', 'softDropDeadlineMs', 'softDropSpeed', 'softDropping', 'startLevel',
  ]);
  assert.equal(text,
    '{"aliveCount":2,"boards":[{"alive":true,"bag":[],"clearingCells":null,"clearingTimer":null,"cooldown":0,' +
    '"gravityCounter":1.0000200000000001,"grid":"' + '0'.repeat(171) + '","hold":"o","holdUsed":true,"id":7,' +
    '"koEmitted":false,"level":3,"lines":0,"lockResets":0,"lockTimer":null,"next":["b","d","I3","V3"],' +
    '"pending":[],"piece":{"anchorCol":4,"anchorRow":3,"anchorY":6,"rot":0,"type":"T3"},"queue":[],' +
    '"rotatedSinceLastDrop":false,"softDropDeadlineMs":0,"softDropSpeed":20,"softDropping":false,"startLevel":3},' +
    '{"alive":true,"bag":["V3"],"clearingCells":null,"clearingTimer":null,"cooldown":0,' +
    '"gravityCounter":1.0000200000000001,"grid":"' + '0'.repeat(171) + '","hold":null,"holdUsed":false,"id":2,' +
    '"koEmitted":false,"level":1,"lines":0,"lockResets":0,"lockTimer":null,"next":["T3","b","d","I3"],' +
    '"pending":[{"gap":8,"lines":1}],"piece":{"anchorCol":4,"anchorRow":3,"anchorY":6,"rot":0,"type":"o"},' +
    '"queue":[{"gap":5,"lines":2,"msLeft":3563.333,"senderId":7}],"rotatedSinceLastDrop":false,' +
    '"softDropDeadlineMs":0,"softDropSpeed":20,"softDropping":false,"startLevel":1}],"elapsed":16.667,' +
    '"ended":false,"paused":false}');
  assert.equal(fnv1a(text), '4cf609a1');
});

test('fnv1a hashes UTF-8 bytes', async () => {
  const [, { fnv1a }] = await load;
  assert.equal(fnv1a(''), '811c9dc5');
  assert.equal(fnv1a('a'), 'e40c292c');
  assert.equal(fnv1a('foobar'), 'bf9cf968');
  assert.equal(fnv1a('\u00e9'), '1e9de8c1');
});
