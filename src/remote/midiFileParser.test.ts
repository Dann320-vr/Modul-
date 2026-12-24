import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUploadedMidiBytes, stripMidiExtension } from './midiFileParser';

function buildMinimalMidi(bpm = 136): Uint8Array {
  const usPerBeat = Math.round(60_000_000 / bpm);
  const trackBytes = [
    // Tempo meta event at delta 0
    0x00, 0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff,
    // Note On C4 (60) vel 100 at delta 0
    0x00, 0x90, 60, 100,
    // Note Off C4 after 960 ticks (2 beats at 480 TPQN)
    0x87, 0x40, 0x80, 60, 0x00,
    // End of track
    0x00, 0xff, 0x2f, 0x00,
  ];
  const header = [
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // len = 6
    0x00, 0x00, // format 0
    0x00, 0x01, // 1 track
    0x01, 0xe0, // 480 TPQN
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    0x00, 0x00, 0x00, trackBytes.length,
    ...trackBytes,
  ];
  return new Uint8Array(header);
}

test('stripMidiExtension strips .mid/.midi and folders cleanly', () => {
  assert.equal(stripMidiExtension('Basuri_V3.mid'), 'Basuri_V3');
  assert.equal(stripMidiExtension('/sdcard/Download/Pantura.MIDI'), 'Pantura');
  assert.equal(stripMidiExtension(''), 'Mobile MIDI');
});

test('parseUploadedMidiBytes extracts BPM, notes, duration, and base64 from valid .mid bytes', () => {
  const bytes = buildMinimalMidi(140);
  const parsed = parseUploadedMidiBytes('Test_Horn.mid', bytes);
  assert.equal(parsed.name, 'Test_Horn');
  assert.equal(parsed.fileName, 'Test_Horn.mid');
  assert.equal(parsed.bpm, 140);
  assert.equal(parsed.noteCount, 1);
  assert.equal(parsed.minNote, 60);
  assert.equal(parsed.maxNote, 60);
  assert.ok(parsed.durationSec >= 1);
  assert.ok(parsed.dataBase64.length > 0);
});

test('parseUploadedMidiBytes rejects non-MIDI buffers', () => {
  assert.throws(
    () => parseUploadedMidiBytes('bad.txt', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])),
    /valid \.mid/i
  );
});
