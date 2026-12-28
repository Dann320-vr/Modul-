import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEqualSlices,
  detectTransientSlices,
  findInstantSliceStartSec,
  getCombinedSlicerRange,
  getReversedSegmentRange,
  moveSliceBoundary,
  moveSliceEnd,
  moveSliceSharedBoundary,
  moveSliceStart,
  moveSliceWindow,
  removeSliceAtIndex,
  reorderSlice,
  resolveSlicerSlotBaseNote,
  splitSliceAtTime,
} from './slicerUtils';

test('createEqualSlices divides duration cleanly into 48 slices', () => {
  const slices = createEqualSlices(12, 48);
  assert.equal(slices.length, 48);
  assert.equal(slices[0].startSec, 0);
  assert.equal(slices[0].endSec, 0.25);
  assert.equal(slices[47].endSec, 12);
});

test('detectTransientSlices trims silent pauses and returns exact start/end per horn note', () => {
  const sr = 10000;
  const total = sr * 2; // 2 seconds, 4 horn notes with clear silent gaps
  const samples = new Float32Array(total);
  const noteWindows: Array<[number, number]> = [
    [0.12, 0.34],
    [0.58, 0.80],
    [1.05, 1.28],
    [1.56, 1.80],
  ];
  for (const [startSec, endSec] of noteWindows) {
    const start = Math.floor(startSec * sr);
    const end = Math.floor(endSec * sr);
    const len = end - start;
    for (let i = 0; i < len && start + i < total; i++) {
      // Sustain horn body with quick fade in/out
      const t = i / len;
      const env = t < 0.05 ? t / 0.05 : t > 0.85 ? Math.max(0, (1 - t) / 0.15) : 0.85;
      samples[start + i] = Math.sin((2 * Math.PI * 300 * i) / sr) * env;
    }
  }

  const slices = detectTransientSlices(samples, sr, 55, 48);
  assert.equal(slices.length, 4, `Expected exactly 4 note slices, got ${slices.length}`);

  for (let i = 0; i < noteWindows.length; i++) {
    const [expectedStart, expectedEnd] = noteWindows[i];
    assert.ok(
      Math.abs(slices[i].startSec - expectedStart) < 0.03,
      `Slice ${i} start ${slices[i].startSec} should be close to ${expectedStart}`
    );
    assert.ok(
      Math.abs(slices[i].endSec - expectedEnd) < 0.04,
      `Slice ${i} end ${slices[i].endSec} should be close to ${expectedEnd}`
    );
    if (i > 0) {
      assert.ok(
        slices[i].startSec - slices[i - 1].endSec > 0.12,
        `Silent gap between slice ${i - 1} and ${i} must be skipped`
      );
    }
  }
});

test('detectTransientSlices keeps one sustained horn note with vibrato/flutter as a single slice', () => {
  const sr = 10000;
  const total = sr * 1.2;
  const samples = new Float32Array(total);
  const start = Math.floor(0.15 * sr);
  const end = Math.floor(0.95 * sr);
  for (let i = start; i < end; i++) {
    const t = (i - start) / sr;
    // Heavy 7 Hz air-horn modulation dipping down to 30% amplitude repeatedly
    const flutter = 0.65 + 0.35 * Math.sin(2 * Math.PI * 7 * t);
    samples[i] = Math.sin(2 * Math.PI * 440 * t) * flutter * 0.8;
  }

  const slices = detectTransientSlices(samples, sr, 55, 48);
  assert.equal(slices.length, 1, `Expected 1 slice for one horn note, got ${slices.length}`);
  assert.ok(slices[0].startSec >= 0.12 && slices[0].startSec <= 0.17);
  assert.ok(slices[0].endSec >= 0.93 && slices[0].endSec <= 0.99);
});

test('detectTransientSlices ignores quiet background hiss in pauses', () => {
  const sr = 10000;
  const total = sr * 1.5;
  const samples = new Float32Array(total);
  let seed = 1337;
  for (let i = 0; i < total; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    // Low hiss (~0.015) across the whole recording
    samples[i] = ((seed / 0xffffffff) * 2 - 1) * 0.015;
  }
  const windows: Array<[number, number]> = [
    [0.15, 0.42],
    [0.65, 0.92],
    [1.12, 1.38],
  ];
  for (const [s, e] of windows) {
    for (let i = Math.floor(s * sr); i < Math.floor(e * sr); i++) {
      samples[i] += Math.sin((2 * Math.PI * 350 * i) / sr) * 0.75;
    }
  }

  const slices = detectTransientSlices(samples, sr, 55, 48);
  assert.equal(slices.length, 3, `Expected 3 clean slices ignoring hiss, got ${slices.length}`);
  assert.ok(slices[1].startSec - slices[0].endSec > 0.15);
});

test('detectTransientSlices detects all 48 notes in a demo strip with silent gaps', () => {
  const sr = 10000;
  const slotSec = 0.24;
  const noteSec = 0.18;
  const total = Math.ceil(slotSec * 48 * sr);
  const samples = new Float32Array(total);
  for (let n = 0; n < 48; n++) {
    const start = Math.floor(n * slotSec * sr);
    const len = Math.floor(noteSec * sr);
    const freq = 220 * Math.pow(2, n / 24);
    for (let i = 0; i < len && start + i < total; i++) {
      const t = i / len;
      const env = t < 0.06 ? t / 0.06 : t > 0.8 ? Math.max(0, (1 - t) / 0.2) : 0.8;
      samples[start + i] = Math.sin((2 * Math.PI * freq * i) / sr) * env;
    }
  }

  const slices = detectTransientSlices(samples, sr, 55, 48);
  assert.equal(slices.length, 48, `Expected 48 slices, got ${slices.length}`);
  assert.ok(slices[1].startSec > slices[0].endSec + 0.02, 'Silent gap between demo notes should be skipped');
});

test('splitSliceAtTime, moveSliceBoundary, and removeSliceAtIndex maintain contiguous non-overlapping bounds', () => {
  let slices = createEqualSlices(2, 2); // [0..1], [1..2]
  slices = splitSliceAtTime(slices, 0.4, 2);
  assert.equal(slices.length, 3);
  assert.equal(slices[0].endSec, 0.4);
  assert.equal(slices[1].startSec, 0.4);
  assert.equal(slices[1].endSec, 1);

  slices = moveSliceBoundary(slices, 1, 0.65);
  assert.equal(slices[0].endSec, 0.65);
  assert.equal(slices[1].startSec, 0.65);

  // Moving past neighbor clamps cleanly
  slices = moveSliceBoundary(slices, 1, 0.99);
  assert.ok(slices[0].endSec <= 0.97);

  slices = removeSliceAtIndex(slices, 1);
  assert.equal(slices.length, 2);
  assert.equal(slices[0].endSec, 1);
  assert.equal(slices[1].startSec, 1);
});

test('moveSliceStart, moveSliceEnd, and removeSliceAtIndex preserve silent gaps for non-contiguous slices', () => {
  let slices = [
    { id: 'a', startSec: 0.1, endSec: 0.4, gain: 1, pitchSemitones: 0, reverse: false },
    { id: 'b', startSec: 0.6, endSec: 0.9, gain: 1, pitchSemitones: 0, reverse: false },
    { id: 'c', startSec: 1.1, endSec: 1.4, gain: 1, pitchSemitones: 0, reverse: false },
  ];

  slices = moveSliceStart(slices, 1, 0.52);
  assert.equal(slices[1].startSec, 0.52);
  assert.equal(slices[0].endSec, 0.4);

  // Cannot cross previous slice end
  slices = moveSliceStart(slices, 1, 0.2);
  assert.equal(slices[1].startSec, 0.4);

  slices = moveSliceEnd(slices, 1, 0.98, 2);
  assert.equal(slices[1].endSec, 0.98);
  assert.equal(slices[2].startSec, 1.1);

  // Deleting a separated slice drops it instead of absorbing silence
  slices = removeSliceAtIndex(slices, 1);
  assert.equal(slices.length, 2);
  assert.equal(slices[0].endSec, 0.4);
  assert.equal(slices[1].startSec, 1.1);
});

test('getReversedSegmentRange maps slice offsets accurately inside reversed buffer', () => {
  const mapped = getReversedSegmentRange(10, 2, 3.5);
  assert.equal(mapped.startOffset, 6.5);
  assert.equal(mapped.playDuration, 1.5);
});

test('findInstantSliceStartSec skips leading silence and soft ramp-in without trimming instant hits', () => {
  const sr = 10000;
  // Case 1: 35ms of silence + soft ramp-in before horn hit
  const delayed = new Float32Array(sr * 0.25);
  for (let i = Math.floor(0.035 * sr); i < delayed.length; i++) {
    const t = (i - 0.035 * sr) / (0.015 * sr);
    const env = t < 1 ? t : 1;
    delayed[i] = Math.sin((2 * Math.PI * 300 * i) / sr) * env * 0.9;
  }
  const instant = findInstantSliceStartSec(delayed, sr, 0, 0.25);
  assert.ok(
    instant >= 0.032 && instant <= 0.044,
    `Expected instant start near 0.035-0.04s, got ${instant}`
  );

  // Case 2: Loud hit starts immediately on sample 0
  const immediate = new Float32Array(sr * 0.2);
  for (let i = 0; i < immediate.length; i++) {
    immediate[i] = Math.cos((2 * Math.PI * 350 * i) / sr) * 0.9;
  }
  const instantImmediate = findInstantSliceStartSec(immediate, sr, 0, 0.2);
  assert.equal(instantImmediate, 0);
});

test('resolveSlicerSlotBaseNote resolves same, after-slicer1, custom, and independent Slicer 1 offset', () => {
  assert.equal(resolveSlicerSlotBaseNote(48, 24, 'same', 60), 48);
  assert.equal(resolveSlicerSlotBaseNote(48, 24, 'after-slicer1', 60), 72);
  assert.equal(resolveSlicerSlotBaseNote(48, 24, 'after-slicer1', 60, 36), 60);
  assert.equal(resolveSlicerSlotBaseNote(48, 24, 'custom', 60), 60);
  assert.equal(resolveSlicerSlotBaseNote(90, 30, 'after-slicer1', 60), 108);

  // Combined range when Slicer 1 has a custom 1st note (C2=36) and Slicer 2 starts at C5=72
  const independent = getCombinedSlicerRange(
    { active: true, baseNote: 36, count: 16 },
    { active: true, baseNote: 72, count: 16 },
    48,
    48
  );
  assert.equal(independent.minNote, 36);
  assert.equal(independent.maxNote, 87);
  assert.equal(independent.keyCount, 52);

  // Combined range when Slicer 2 continues after Slicer 1
  const split = getCombinedSlicerRange(
    { active: true, baseNote: 48, count: 24 },
    { active: true, baseNote: 72, count: 24 },
    48,
    48
  );
  assert.equal(split.minNote, 48);
  assert.equal(split.maxNote, 95);
  assert.equal(split.keyCount, 48);

  // Combined range when only Slicer 2 is active
  const onlyTwo = getCombinedSlicerRange(
    { active: false, baseNote: 48, count: 0 },
    { active: true, baseNote: 60, count: 16 },
    48,
    48
  );
  assert.equal(onlyTwo.minNote, 60);
  assert.equal(onlyTwo.maxNote, 75);
  assert.equal(onlyTwo.keyCount, 16);
});

test('reorderSlice moves whole section (e.g. section 12 to 10) and preserves time-safe editing', () => {
  const initial = createEqualSlices(12, 12).map((s, idx) =>
    idx === 11 ? { ...s, reverse: true, pitchSemitones: 3, gain: 1.25 } : s
  );
  const section12Id = initial[11].id;
  const section10Id = initial[9].id;
  const section11Id = initial[10].id;

  // Move section #12 (index 11) into slot #10 (index 9)
  const reordered = reorderSlice(initial, 11, 9);
  assert.equal(reordered.length, 12);
  assert.equal(reordered[9].id, section12Id);
  assert.equal(reordered[9].startSec, 11);
  assert.equal(reordered[9].endSec, 12);
  assert.equal(reordered[9].reverse, true);
  assert.equal(reordered[9].pitchSemitones, 3);
  assert.equal(reordered[9].gain, 1.25);
  assert.equal(reordered[10].id, section10Id);
  assert.equal(reordered[11].id, section11Id);

  // Moving start of moved section #10 (time 11..12) clamps against its TIME neighbor (section11 ends at 11)
  const trimmed = moveSliceStart(reordered, 9, 10.2);
  assert.equal(trimmed[9].startSec, 11);
  const trimmedInward = moveSliceStart(reordered, 9, 11.15);
  assert.equal(trimmedInward[9].startSec, 11.15);

  // Moving shared boundary between time-adjacent section11 (index 11, 10..11) and moved section (index 9, 11..12)
  const movedShared = moveSliceSharedBoundary(reordered, 11, 9, 11.2);
  assert.equal(movedShared[11].endSec, 11.2);
  assert.equal(movedShared[9].startSec, 11.2);
});

test('moveSliceWindow shifts whole slice region while preserving exact width and neighbor gaps', () => {
  const slices = [
    { id: 's1', startSec: 0.1, endSec: 0.3, gain: 1, pitchSemitones: 0, reverse: false },
    { id: 's2', startSec: 0.5, endSec: 0.7, gain: 1, pitchSemitones: 0, reverse: false },
    { id: 's3', startSec: 0.9, endSec: 1.1, gain: 1, pitchSemitones: 0, reverse: false },
  ];

  // Slide middle slice right by +50ms -> [0.55..0.75]
  const right = moveSliceWindow(slices, 1, 0.05, 1.5);
  assert.equal(right[1].startSec, 0.55);
  assert.equal(right[1].endSec, 0.75);

  // Slide middle slice past right neighbor -> clamps flush at 0.70..0.90
  const clampedRight = moveSliceWindow(slices, 1, 0.5, 1.5);
  assert.equal(clampedRight[1].startSec, 0.7);
  assert.equal(clampedRight[1].endSec, 0.9);

  // Slide left past first slice -> clamps flush at 0.30..0.50
  const clampedLeft = moveSliceWindow(slices, 1, -0.5, 1.5);
  assert.equal(clampedLeft[1].startSec, 0.3);
  assert.equal(clampedLeft[1].endSec, 0.5);
});


