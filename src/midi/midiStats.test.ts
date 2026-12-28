import assert from 'node:assert/strict';
import test from 'node:test';
import type { MidiSong } from '../types/sound';
import { computeMidiSongStats, findNotesAtTime, getNoteMappingStatus } from './midiStats';

const SAMPLE_SONG: MidiSong = {
  id: 'test-song',
  name: 'Test Song',
  source: 'custom',
  bpm: 120,
  durationSec: 2.0,
  noteCount: 4,
  minNote: 40, // E2 (below C3=48)
  maxNote: 67, // G4
  addedAt: 1,
  notes: [
    { note: 40, velocity: 0.8, timeSec: 0, durationSec: 0.5, channel: 0 },
    { note: 48, velocity: 0.9, timeSec: 0, durationSec: 0.8, channel: 0 },
    { note: 52, velocity: 0.7, timeSec: 0.25, durationSec: 0.5, channel: 1 },
    { note: 67, velocity: 0.85, timeSec: 1.0, durationSec: 0.5, channel: 0 },
  ],
};

test('computeMidiSongStats calculates polyphony, channels, span, and key coverage accurately', () => {
  const stats = computeMidiSongStats(SAMPLE_SONG, 48, 48, 0, false);
  assert.equal(stats.pitchSpanSemitones, 27);
  assert.equal(stats.maxPolyphony, 3);
  assert.deepEqual(stats.channels, [1, 2]);
  assert.equal(stats.inRangeCount, 3);
  assert.equal(stats.outOfRangeCount, 1);
  assert.equal(stats.inRangePct, 75);
});

test('computeMidiSongStats counts folded notes as in-range when autoFit48 is enabled', () => {
  const stats = computeMidiSongStats(SAMPLE_SONG, 48, 48, 0, true);
  assert.equal(stats.inRangeCount, 4);
  assert.equal(stats.outOfRangeCount, 0);
  assert.equal(stats.inRangePct, 100);
});

test('getNoteMappingStatus applies transpose before evaluating active window bounds', () => {
  const shifted = getNoteMappingStatus(40, 48, 48, 12, false);
  assert.equal(shifted.resolvedNote, 52);
  assert.equal(shifted.inRange, true);
});

test('findNotesAtTime returns notes currently sounding at a given timestamp', () => {
  const active = findNotesAtTime(SAMPLE_SONG, 0.3);
  assert.deepEqual(
    active.map((n) => n.note),
    [40, 48, 52]
  );
  assert.deepEqual(findNotesAtTime(SAMPLE_SONG, 1.8), []);
});
