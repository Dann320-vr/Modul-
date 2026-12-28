import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActiveOnlyPianoLayout,
  formatTimeMmSs,
  getAdjacentSongId,
  getDefaultKeyboardSliderIndex,
  getKeyboardStartNoteBySlider,
  isBlackKey,
  KEYBOARD_SLIDER_START_NOTES,
  midiNoteToName,
  normalizeRemoteHost,
  parseRemoteLaunchParams,
  resolvePlayableKeyboardNotes,
  stepBpm,
} from './remoteNavigation';

test('getAdjacentSongId cycles cleanly for next (1+) and previous (1-)', () => {
  const songs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(getAdjacentSongId(songs, 'a', 1), 'b');
  assert.equal(getAdjacentSongId(songs, 'c', 1), 'a');
  assert.equal(getAdjacentSongId(songs, 'a', -1), 'c');
  assert.equal(getAdjacentSongId(songs, 'b', -1), 'a');
  assert.equal(getAdjacentSongId(songs, 'missing', 1), 'a');
  assert.equal(getAdjacentSongId(songs, null, -1), 'c');
  assert.equal(getAdjacentSongId([{ id: 'only' }], 'only', 1), 'only');
  assert.equal(getAdjacentSongId([], null, 1), null);
});

test('stepBpm increments, decrements, and clamps within 30..320', () => {
  assert.equal(stepBpm(120, 1), 121);
  assert.equal(stepBpm(120, -1), 119);
  assert.equal(stepBpm(30, -5), 30);
  assert.equal(stepBpm(320, 5), 320);
  assert.equal(stepBpm(Number.NaN, 1), 121);
});

test('formatTimeMmSs formats playback seconds accurately', () => {
  assert.equal(formatTimeMmSs(0), '0:00');
  assert.equal(formatTimeMmSs(9.8), '0:09');
  assert.equal(formatTimeMmSs(65), '1:05');
  assert.equal(formatTimeMmSs(-2), '0:00');
});

test('midiNoteToName and isBlackKey map standard piano notes accurately', () => {
  assert.equal(midiNoteToName(48), 'C3');
  assert.equal(midiNoteToName(60), 'C4');
  assert.equal(isBlackKey(61), true);
  assert.equal(isBlackKey(60), false);
});

test('parseRemoteLaunchParams detects /remote path, ?remote=1, and valid PIN query', () => {
  assert.deepEqual(parseRemoteLaunchParams('/remote', '?pin=482910'), {
    isRemoteMode: true,
    initialPin: '482910',
  });
  assert.deepEqual(parseRemoteLaunchParams('/', '?remote=1&pin=123456'), {
    isRemoteMode: true,
    initialPin: '123456',
  });
  assert.deepEqual(parseRemoteLaunchParams('/', ''), {
    isRemoteMode: false,
    initialPin: '',
  });
  assert.deepEqual(parseRemoteLaunchParams('/remote/', '?pin=bad'), {
    isRemoteMode: true,
    initialPin: '',
  });
});

test('normalizeRemoteHost appends default port 3840 and strips URL prefixes/paths', () => {
  assert.equal(normalizeRemoteHost('192.168.1.105'), '192.168.1.105:3840');
  assert.equal(normalizeRemoteHost('http://192.168.1.105:3840/remote?pin=123456'), '192.168.1.105:3840');
  assert.equal(normalizeRemoteHost('ws://192.168.1.105:3840/ws/remote'), '192.168.1.105:3840');
  assert.equal(normalizeRemoteHost('10.0.0.2:4000'), '10.0.0.2:4000');
  assert.equal(normalizeRemoteHost('   '), '');
});

test('keyboard slider helpers resolve white-key starting notes cleanly', () => {
  const defaultIdx = getDefaultKeyboardSliderIndex(48);
  assert.equal(getKeyboardStartNoteBySlider(defaultIdx), 48);
  assert.equal(getKeyboardStartNoteBySlider(-5), KEYBOARD_SLIDER_START_NOTES[0]);
  assert.equal(
    getKeyboardStartNoteBySlider(999),
    KEYBOARD_SLIDER_START_NOTES[KEYBOARD_SLIDER_START_NOTES.length - 1]
  );
  assert.equal(isBlackKey(getKeyboardStartNoteBySlider(defaultIdx + 1)), false);
});

test('resolvePlayableKeyboardNotes and buildActiveOnlyPianoLayout include only active keys', () => {
  // Connected to PC with split active keys (12 keys C3..B3 + 4 keys C5..D#5)
  const splitActive = [
    48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59,
    72, 73, 74, 75,
  ];
  const resolved = resolvePlayableKeyboardNotes(true, { playableNotes: splitActive });
  assert.deepEqual(resolved, splitActive);

  const layout = buildActiveOnlyPianoLayout(resolved);
  assert.equal(layout.notes.length, 16);
  // C3..B3 has 7 white + 5 black; C5..D#5 has 2 white (C5,D5) + 2 black (C#5,D#5)
  assert.equal(layout.whiteKeys.length, 9);
  assert.equal(layout.blackKeys.length, 7);
  assert.equal(layout.minNote, 48);
  assert.equal(layout.maxNote, 75);

  // Explicit empty active list from PC yields zero keys (no inactive keys added)
  assert.deepEqual(resolvePlayableKeyboardNotes(true, { playableNotes: [] }), []);

  // Leading black key still preserved cleanly
  const leadBlack = buildActiveOnlyPianoLayout([49, 50, 52]);
  assert.deepEqual(leadBlack.whiteKeys, [50, 52]);
  assert.deepEqual(leadBlack.blackKeys, [{ note: 49, afterWhiteIndex: -1 }]);

  // Offline fallback provides default 48 active keys C3..B6
  const offline = resolvePlayableKeyboardNotes(false, null);
  assert.equal(offline.length, 48);
  assert.equal(offline[0], 48);
  assert.equal(offline[47], 95);
});

