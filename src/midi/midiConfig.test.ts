import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MIDI_SONG_CONFIG,
  getMidiSongConfig,
  normalizeMidiSongConfig,
  parseMidiConfigsMap,
  removeMidiSongConfig,
  updateMidiSongConfig,
} from './midiConfig';

test('getMidiSongConfig returns defaults for unconfigured songs', () => {
  const cfg = getMidiSongConfig({}, 'song-a');
  assert.deepEqual(cfg, DEFAULT_MIDI_SONG_CONFIG);
  assert.equal(cfg.baseNote, 48); // C3
  assert.equal(cfg.autoFit48, false);
  assert.equal(cfg.speed, 1);
  assert.equal(cfg.transpose, 0);
  assert.equal(cfg.loop, false);
});

test('updateMidiSongConfig keeps separate configs per MIDI song ID', () => {
  let map = updateMidiSongConfig({}, 'song-a', { baseNote: 60, speed: 1.25 });
  map = updateMidiSongConfig(map, 'song-b', { baseNote: 36, transpose: -2, loop: true });

  const cfgA = getMidiSongConfig(map, 'song-a');
  const cfgB = getMidiSongConfig(map, 'song-b');

  assert.equal(cfgA.baseNote, 60);
  assert.equal(cfgA.speed, 1.25);
  assert.equal(cfgA.transpose, 0);
  assert.equal(cfgA.loop, false);

  assert.equal(cfgB.baseNote, 36);
  assert.equal(cfgB.speed, 1);
  assert.equal(cfgB.transpose, -2);
  assert.equal(cfgB.loop, true);
});

test('normalizeMidiSongConfig clamps out-of-range values safely', () => {
  const normalized = normalizeMidiSongConfig({
    baseNote: 150,
    speed: 9,
    transpose: -24,
    autoFit48: true,
    loop: true,
  });
  assert.equal(normalized.baseNote, 108);
  assert.equal(normalized.speed, 4);
  assert.equal(normalized.transpose, -12);
  assert.equal(normalized.autoFit48, true);
  assert.equal(normalized.loop, true);

  const low = normalizeMidiSongConfig({ baseNote: -5, speed: 0.05, transpose: 30 });
  assert.equal(low.baseNote, 0);
  assert.equal(low.speed, 0.25);
  assert.equal(low.transpose, 12);
});

test('parseMidiConfigsMap handles malformed JSON and preserves valid entries', () => {
  assert.deepEqual(parseMidiConfigsMap(null), {});
  assert.deepEqual(parseMidiConfigsMap('{bad json'), {});
  assert.deepEqual(parseMidiConfigsMap('[]'), {});

  const parsed = parseMidiConfigsMap(
    JSON.stringify({
      'song-1': { baseNote: 55, speed: 0.85, autoFit48: true },
      'song-2': 'invalid',
    })
  );
  assert.equal(Object.keys(parsed).length, 1);
  assert.equal(parsed['song-1'].baseNote, 55);
  assert.equal(parsed['song-1'].speed, 0.85);
  assert.equal(parsed['song-1'].autoFit48, true);
  assert.equal(parsed['song-1'].transpose, 0);
});

test('removeMidiSongConfig deletes only the specified song config', () => {
  let map = updateMidiSongConfig({}, 'song-a', { baseNote: 50 });
  map = updateMidiSongConfig(map, 'song-b', { baseNote: 62 });
  const after = removeMidiSongConfig(map, 'song-a');

  assert.equal('song-a' in after, false);
  assert.equal(getMidiSongConfig(after, 'song-b').baseNote, 62);
  assert.deepEqual(getMidiSongConfig(after, 'song-a'), DEFAULT_MIDI_SONG_CONFIG);
});
