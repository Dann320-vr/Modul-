import assert from 'node:assert/strict';
import test from 'node:test';
import { planSpeedChange } from './schedulerUtils';

test('planSpeedChange keeps sounding voices and cancels only future unstarted voices', () => {
  const plan = planSpeedChange({
    voices: [
      { eventIndex: 0, scheduledStart: 9.8, manual: false, generation: 1 }, // already playing
      { eventIndex: 1, scheduledStart: 10.002, manual: false, generation: 1 }, // inside audio quantum
      { eventIndex: 2, scheduledStart: 10.05, manual: false, generation: 1 }, // future -> cancel
      { eventIndex: 3, scheduledStart: 10.05, manual: false, generation: 1 }, // simultaneous chord -> cancel
      { eventIndex: 4, scheduledStart: 10.18, manual: false, generation: 1 }, // future -> cancel
      { eventIndex: 0, scheduledStart: 10.2, manual: true, generation: 1 }, // manual key -> keep
    ],
    nowCtxTime: 10,
    songStartCtxTime: 9,
    oldSpeed: 1,
    newSpeed: 1.5,
    currentNextEventIndex: 5,
    currentGeneration: 1,
  });

  assert.equal(plan.currentPosSec, 1);
  assert.ok(Math.abs(plan.newSongStartCtxTime - (10 - 1 / 1.5)) < 1e-9);
  assert.deepEqual(plan.cancelIndices, [2, 3, 4]);
  assert.equal(plan.nextEventIndex, 2);
});

test('planSpeedChange preserves currentNextEventIndex when no future voices are queued', () => {
  const plan = planSpeedChange({
    voices: [
      { eventIndex: 3, scheduledStart: 9.95, manual: false, generation: 2 },
    ],
    nowCtxTime: 10,
    songStartCtxTime: 8,
    oldSpeed: 1,
    newSpeed: 0.75,
    currentNextEventIndex: 4,
    currentGeneration: 2,
  });

  assert.equal(plan.currentPosSec, 2);
  assert.deepEqual(plan.cancelIndices, []);
  assert.equal(plan.nextEventIndex, 4);
});

test('planSpeedChange ignores stale loop generation when picking nextEventIndex', () => {
  const plan = planSpeedChange({
    voices: [
      { eventIndex: 14, scheduledStart: 10.08, manual: false, generation: 1 }, // stale loop tail
      { eventIndex: 1, scheduledStart: 10.1, manual: false, generation: 2 }, // current loop
    ],
    nowCtxTime: 10,
    songStartCtxTime: 9.5,
    oldSpeed: 1,
    newSpeed: 2,
    currentNextEventIndex: 2,
    currentGeneration: 2,
  });

  assert.deepEqual(plan.cancelIndices, [0, 1]);
  assert.equal(plan.nextEventIndex, 1);
});
