import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePlaybackRateForNote,
  foldNoteIntoRange,
  getMappedKeyIndex,
  isBlackKey,
  midiNoteToName,
  parseMidiArrayBuffer,
  readVlq,
  validateMidiFile,
} from './midiParser';

function createSimpleMidiBytes(format: number, ppq: number, tempoMpq: number): ArrayBuffer {
  const header = [
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // length 6
    0x00, format,
    0x00, 0x01, // 1 track
    (ppq >> 8) & 0xff, ppq & 0xff,
  ];

  // Track: tempo 120 BPM (500000 mpq) -> Note On C4 (60) -> 480 ticks -> Note Off C4 (via vel 0 running status) -> Note On E4 (64) -> 240 ticks -> Note Off E4 -> End
  const trackData = [
    0x00, 0xff, 0x51, 0x03, (tempoMpq >> 16) & 0xff, (tempoMpq >> 8) & 0xff, tempoMpq & 0xff,
    0x00, 0x90, 60, 100,
    0x83, 0x60, 60, 0, // delta 480, running status Note On vel=0 => Note Off
    0x00, 64, 90,      // running status Note On E4
    0x81, 0x70, 0x80, 64, 0, // delta 240, explicit Note Off E4
    0x00, 0xff, 0x2f, 0x00, // End of track
  ];

  const len = trackData.length;
  const trackHeader = [
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff,
  ];

  return new Uint8Array([...header, ...trackHeader, ...trackData]).buffer;
}

test('readVlq decodes single and multi-byte MIDI variable-length quantities', () => {
  assert.deepEqual(readVlq(new Uint8Array([0x40]), 0), { value: 64, nextOffset: 1 });
  assert.deepEqual(readVlq(new Uint8Array([0x83, 0x60]), 0), { value: 480, nextOffset: 2 });
  assert.deepEqual(readVlq(new Uint8Array([0x81, 0x70]), 0), { value: 240, nextOffset: 2 });
});

test('parseMidiArrayBuffer parses running status, tempo, and note durations accurately', () => {
  const buf = createSimpleMidiBytes(0, 480, 500000); // 120 BPM => 0.5s per beat
  const song = parseMidiArrayBuffer(buf, 'Test Telolet');
  assert.equal(song.name, 'Test Telolet');
  assert.equal(song.bpm, 120);
  assert.equal(song.noteCount, 2);
  assert.equal(song.minNote, 60);
  assert.equal(song.maxNote, 64);
  assert.equal(song.notes[0].note, 60);
  assert.equal(song.notes[0].timeSec, 0);
  assert.equal(song.notes[0].durationSec, 0.5);
  assert.equal(song.notes[1].note, 64);
  assert.equal(song.notes[1].timeSec, 0.5);
  assert.equal(song.notes[1].durationSec, 0.25);
});

test('parseMidiArrayBuffer rejects non-MIDI bytes', () => {
  const bogus = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]).buffer;
  assert.throws(() => parseMidiArrayBuffer(bogus, 'Bad'), /not a valid Standard MIDI/);
});

test('midiNoteToName, isBlackKey, foldNoteIntoRange, and computePlaybackRateForNote', () => {
  assert.equal(midiNoteToName(48), 'C3');
  assert.equal(midiNoteToName(60), 'C4');
  assert.equal(midiNoteToName(61), 'C#4');
  assert.equal(isBlackKey(61), true);
  assert.equal(isBlackKey(60), false);

  // Folding into 48-note window C3 (48) .. B6 (95)
  assert.equal(foldNoteIntoRange(36, 48, 48), 48);
  assert.equal(foldNoteIntoRange(100, 48, 48), 88);
  assert.equal(foldNoteIntoRange(64, 48, 48), 64);

  // One octave up doubles playback rate, one octave down halves it
  assert.equal(computePlaybackRateForNote(60, 60), 1);
  assert.equal(computePlaybackRateForNote(72, 60), 2);
  assert.equal(computePlaybackRateForNote(48, 60), 0.5);
});

test('validateMidiFile validates extensions and sizes', () => {
  assert.equal(validateMidiFile(null).valid, false);
  assert.equal(validateMidiFile({ name: 'song.mp3', size: 500 }).valid, false);
  assert.equal(validateMidiFile({ name: 'empty.mid', size: 0 }).valid, false);
  assert.equal(validateMidiFile({ name: 'basuri_v4.mid', size: 4096 }).valid, true);
  assert.equal(validateMidiFile({ name: 'telolet.MIDI', size: 2048 }).valid, true);
});

test('getMappedKeyIndex strictly excludes notes below baseNote and past keyCount', () => {
  // Base note C3 (48) with 12 slices => active range 48..59
  assert.equal(getMappedKeyIndex(36, 48, 12), null); // C2 must not trigger slice 0
  assert.equal(getMappedKeyIndex(47, 48, 12), null); // B2 must not trigger slice 0
  assert.equal(getMappedKeyIndex(48, 48, 12), 0);    // C3 is slice 0
  assert.equal(getMappedKeyIndex(59, 48, 12), 11);   // B3 is slice 11
  assert.equal(getMappedKeyIndex(60, 48, 12), null); // C4 must not wrap to slice 0
  assert.equal(getMappedKeyIndex(48, 48, 0), null);  // empty slice list maps nothing
});

test('parseMidiArrayBuffer preserves 12+ simultaneous chord notes without limiting polyphony', () => {
  const header = [
    0x4d, 0x54, 0x68, 0x64,
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x00,
    0x00, 0x01,
    0x01, 0xe0, // 480 PPQ
  ];
  const chordNotes = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67];
  const trackData: number[] = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20];
  for (const n of chordNotes) {
    trackData.push(0x00, 0x90, n, 100);
  }
  // Release all 12 simultaneously after 480 ticks (0.5s)
  chordNotes.forEach((n, idx) => {
    if (idx === 0) trackData.push(0x83, 0x60, 0x80, n, 0);
    else trackData.push(0x00, 0x80, n, 0);
  });
  trackData.push(0x00, 0xff, 0x2f, 0x00);

  const len = trackData.length;
  const trackHeader = [
    0x4d, 0x54, 0x72, 0x6b,
    (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff,
  ];
  const song = parseMidiArrayBuffer(new Uint8Array([...header, ...trackHeader, ...trackData]).buffer, '12-Note Chord');
  assert.equal(song.noteCount, 12);
  assert.ok(song.notes.every((ev) => ev.timeSec === 0 && ev.durationSec === 0.5));
});
