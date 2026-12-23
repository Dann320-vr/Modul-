import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_SOUNDS,
  deriveNameFromFileName,
  extractWaveformPeaks,
  filterSounds,
  formatDurationCompact,
  formatFileSize,
  formatTime,
  getAdjacentTrackId,
  sanitizeShortcutKey,
  validateCustomSoundInput,
} from './audioUtils';

test('formatTime formats durations and guards invalid values', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(3.9), '0:03');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(125.4), '2:05');
  assert.equal(formatTime(-4), '0:00');
  assert.equal(formatTime(Number.NaN), '0:00');
});

test('formatDurationCompact includes tenths of a second', () => {
  assert.equal(formatDurationCompact(2.8), '0:02.8');
  assert.equal(formatDurationCompact(61.25), '1:01.2');
  assert.equal(formatDurationCompact(-1), '0:00.0');
});

test('formatFileSize handles bytes, KB, and MB', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
  assert.equal(formatFileSize(0), '');
});

test('extractWaveformPeaks normalizes samples and handles silent input', () => {
  const silent = new Float32Array(20);
  const silentPeaks = extractWaveformPeaks(silent, 5);
  assert.equal(silentPeaks.length, 5);
  assert.ok(silentPeaks.every((v) => v === 0.12));

  const signal = [0, 0.5, 0, -1, 0.25, 0.25, 0, 0.1];
  const peaks = extractWaveformPeaks(signal, 4);
  assert.equal(peaks.length, 4);
  assert.equal(peaks[0], 0.5);
  assert.equal(peaks[1], 1);
  assert.equal(peaks[2], 0.25);
  assert.equal(peaks[3], 0.1);
});

test('filterSounds filters by category, search query, and favorites view', () => {
  assert.equal(filterSounds(BUILT_IN_SOUNDS, 'all', '', [], 'soundboard').length, 12);
  assert.equal(filterSounds(BUILT_IN_SOUNDS, 'horns', '', [], 'soundboard').length, 3);
  assert.equal(filterSounds(BUILT_IN_SOUNDS, 'air-brakes', '', [], 'soundboard').length, 3);

  const searchDiesel = filterSounds(BUILT_IN_SOUNDS, 'all', 'diesel', [], 'soundboard');
  assert.equal(searchDiesel.length, 1);
  assert.equal(searchDiesel[0].id, 'engine-diesel-idle');

  const favs = filterSounds(
    BUILT_IN_SOUNDS,
    'all',
    '',
    ['engine-jake-brake', 'horn-air-blast'],
    'favorites'
  );
  assert.equal(favs.length, 2);
  assert.deepEqual(
    favs.map((s) => s.id),
    ['horn-air-blast', 'engine-jake-brake']
  );

  const favCategory = filterSounds(
    BUILT_IN_SOUNDS,
    'engine',
    '',
    ['engine-jake-brake', 'horn-air-blast'],
    'favorites'
  );
  assert.equal(favCategory.length, 1);
  assert.equal(favCategory[0].id, 'engine-jake-brake');
});

test('getAdjacentTrackId wraps around forward and backward', () => {
  const first = BUILT_IN_SOUNDS[0].id;
  const last = BUILT_IN_SOUNDS[BUILT_IN_SOUNDS.length - 1].id;
  assert.equal(getAdjacentTrackId(BUILT_IN_SOUNDS, last, 'next'), first);
  assert.equal(getAdjacentTrackId(BUILT_IN_SOUNDS, first, 'prev'), last);
  assert.equal(getAdjacentTrackId([], first, 'next'), null);
});

test('validateCustomSoundInput checks name, extension, and size', () => {
  assert.equal(validateCustomSoundInput('', null).valid, false);
  assert.equal(
    validateCustomSoundInput('My Horn', { name: 'notes.txt', type: 'text/plain', size: 1200 }).valid,
    false
  );
  assert.equal(
    validateCustomSoundInput('Huge Clip', { name: 'truck.mp3', type: 'audio/mpeg', size: 30 * 1024 * 1024 }).valid,
    false
  );
  assert.equal(
    validateCustomSoundInput('Empty Clip', { name: 'truck.wav', type: 'audio/wav', size: 0 }).valid,
    false
  );
  assert.equal(
    validateCustomSoundInput('Peterbilt Horn', { name: 'peterbilt_horn.mp3', type: 'audio/mpeg', size: 240000 }).valid,
    true
  );
});

test('deriveNameFromFileName and sanitizeShortcutKey clean user inputs', () => {
  assert.equal(deriveNameFromFileName('old_train-horn.mp3'), 'old train horn');
  assert.equal(sanitizeShortcutKey(' q '), 'Q');
  assert.equal(sanitizeShortcutKey(''), '');
});
