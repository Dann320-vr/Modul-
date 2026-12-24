export interface ParsedMobileMidi {
  id: string;
  name: string;
  fileName: string;
  bpm: number;
  durationSec: number;
  noteCount: number;
  minNote: number;
  maxNote: number;
  dataBase64: string;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readVarLen(bytes: Uint8Array, start: number, end: number): { value: number; nextOffset: number } {
  let value = 0;
  let offset = start;
  for (let i = 0; i < 4 && offset < end; i++) {
    const b = bytes[offset++];
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return { value, nextOffset: offset };
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function stripMidiExtension(fileName: string): string {
  const clean = (fileName || '').trim().replace(/^.*[\\/]/, '');
  const stripped = clean.replace(/\.(mid|midi)$/i, '').trim();
  return stripped || 'Mobile MIDI';
}

export function parseUploadedMidiBytes(fileName: string, bytes: Uint8Array): ParsedMobileMidi {
  if (!bytes || bytes.length < 14) {
    throw new Error('File is too small to be a valid MIDI file.');
  }
  const headerTag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (headerTag !== 'MThd') {
    throw new Error('Selected file is not a valid .mid / .midi file.');
  }

  const headerLen = readUint32BE(bytes, 4);
  const trackCount = readUint16BE(bytes, 10);
  const division = readUint16BE(bytes, 12);
  const tpqn = (division & 0x8000) === 0 && division > 0 ? division : 480;

  let offset = 8 + headerLen;
  let firstBpm: number | null = null;
  let currentTempoUsPerBeat = 500_000; // 120 BPM default
  let maxTrackSec = 0;
  let noteCount = 0;
  let minNote = 127;
  let maxNote = 0;

  for (let t = 0; t < trackCount && offset + 8 <= bytes.length; t++) {
    const chunkTag = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkLen = readUint32BE(bytes, offset + 4);
    const trackStart = offset + 8;
    const trackEnd = Math.min(bytes.length, trackStart + chunkLen);
    offset = trackEnd;

    if (chunkTag !== 'MTrk') continue;

    let pos = trackStart;
    let runningStatus = 0;
    let trackSec = 0;

    while (pos < trackEnd) {
      const delta = readVarLen(bytes, pos, trackEnd);
      pos = delta.nextOffset;
      trackSec += (delta.value * currentTempoUsPerBeat) / (tpqn * 1_000_000);

      if (pos >= trackEnd) break;
      let status = bytes[pos];
      if ((status & 0x80) !== 0) {
        pos++;
        if (status < 0xf0) {
          runningStatus = status;
        }
      } else {
        status = runningStatus;
      }

      if (status === 0xff) {
        if (pos >= trackEnd) break;
        const metaType = bytes[pos++];
        const lenInfo = readVarLen(bytes, pos, trackEnd);
        pos = lenInfo.nextOffset;
        if (metaType === 0x51 && lenInfo.value === 3 && pos + 3 <= trackEnd) {
          const usPerBeat = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2];
          if (usPerBeat > 0) {
            currentTempoUsPerBeat = usPerBeat;
            if (firstBpm === null) {
              firstBpm = Math.max(30, Math.min(320, Math.round(60_000_000 / usPerBeat)));
            }
          }
        }
        pos = Math.min(trackEnd, pos + lenInfo.value);
      } else if (status === 0xf0 || status === 0xf7) {
        const lenInfo = readVarLen(bytes, pos, trackEnd);
        pos = Math.min(trackEnd, lenInfo.nextOffset + lenInfo.value);
      } else if (status >= 0x80 && status <= 0xef) {
        const eventType = status & 0xf0;
        const dataBytes = eventType === 0xc0 || eventType === 0xd0 ? 1 : 2;
        if (pos + dataBytes > trackEnd) break;
        if (eventType === 0x90) {
          const note = bytes[pos];
          const vel = bytes[pos + 1];
          if (vel > 0) {
            noteCount++;
            if (note < minNote) minNote = note;
            if (note > maxNote) maxNote = note;
          }
        }
        pos += dataBytes;
      } else {
        break;
      }
    }

    if (trackSec > maxTrackSec) {
      maxTrackSec = trackSec;
    }
  }

  return {
    id: `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: stripMidiExtension(fileName),
    fileName: (fileName || 'mobile.mid').trim(),
    bpm: firstBpm ?? 120,
    durationSec: Math.max(1, Math.round(maxTrackSec)),
    noteCount,
    minNote: noteCount > 0 ? minNote : 48,
    maxNote: noteCount > 0 ? maxNote : 72,
    dataBase64: uint8ArrayToBase64(bytes),
  };
}
