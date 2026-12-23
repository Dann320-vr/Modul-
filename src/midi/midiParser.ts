import type { MidiNoteEvent, MidiSong } from '../types/sound';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const PIANO_MIN_NOTE = 0; // C-1
export const PIANO_MAX_NOTE = 108; // C8
export const TELOLET_KEY_COUNT = 48;
export const DEFAULT_TELOLET_BASE_NOTE = 48; // C3..B6 covers standard 48-note bus/truck horns cleanly
export const BASE_NOTE_OPTIONS = [
  { value: 36, label: 'C2 – B5 (Deep)' },
  { value: 48, label: 'C3 – B6 (Standard)' },
  { value: 60, label: 'C4 – B7 (Bright)' },
] as const;

export function midiNoteToName(note: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(note)));
  const name = NOTE_NAMES[clamped % 12];
  const octave = Math.floor(clamped / 12) - 1;
  return `${name}${octave}`;
}

export function isBlackKey(note: number): boolean {
  const pc = ((note % 12) + 12) % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

export function foldNoteIntoRange(
  note: number,
  minNote: number,
  count = TELOLET_KEY_COUNT
): number {
  const maxNote = minNote + count - 1;
  let adjusted = Math.round(note);
  while (adjusted < minNote) adjusted += 12;
  while (adjusted > maxNote) adjusted -= 12;
  return Math.max(minNote, Math.min(maxNote, adjusted));
}

export function getMappedKeyIndex(
  note: number,
  baseNote: number,
  keyCount: number
): number | null {
  if (keyCount <= 0) return null;
  const offset = Math.round(note) - Math.round(baseNote);
  if (offset < 0 || offset >= keyCount) return null;
  return offset;
}

export function computePlaybackRateForNote(targetNote: number, rootNote: number): number {
  const semitones = targetNote - rootNote;
  const raw = Math.pow(2, semitones / 12);
  // Keep browser playbackRate inside safe Web Audio bounds
  return Math.max(0.125, Math.min(8, raw));
}

interface RawTickEvent {
  tick: number;
  order: number;
  kind: 'noteOn' | 'noteOff' | 'tempo';
  note?: number;
  velocity?: number;
  channel?: number;
  microsecondsPerQuarter?: number;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]
  ) >>> 0;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

export function readVlq(bytes: Uint8Array, offset: number): { value: number; nextOffset: number } {
  let value = 0;
  let pos = offset;
  let count = 0;
  while (pos < bytes.length && count < 4) {
    const byte = bytes[pos++];
    value = ((value << 7) | (byte & 0x7f)) >>> 0;
    count++;
    if ((byte & 0x80) === 0) {
      return { value, nextOffset: pos };
    }
  }
  return { value, nextOffset: pos };
}

export function parseMidiArrayBuffer(
  buffer: ArrayBuffer,
  fallbackName = 'Untitled MIDI'
): Omit<MidiSong, 'id' | 'source' | 'addedAt' | 'fileName' | 'fileSize'> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 14 || readAscii(bytes, 0, 4) !== 'MThd') {
    throw new Error('This file is not a valid Standard MIDI (.mid) file.');
  }

  const headerLength = readUint32BE(bytes, 4);
  if (headerLength < 6 || 8 + headerLength > bytes.length) {
    throw new Error('The MIDI header appears damaged or truncated.');
  }

  const trackCount = readUint16BE(bytes, 10);
  const division = readUint16BE(bytes, 12);

  // SMPTE time division vs standard PPQ (ticks per quarter note)
  let ticksPerQuarter = 480;
  let smpteTicksPerSecond: number | null = null;
  if ((division & 0x8000) !== 0) {
    const fpsByte = (division >> 8) & 0x7f;
    const fps = fpsByte === 29 ? 29.97 : 128 - fpsByte;
    const ticksPerFrame = division & 0xff;
    smpteTicksPerSecond = Math.max(1, fps * ticksPerFrame);
  } else {
    ticksPerQuarter = Math.max(1, division);
  }

  const rawEvents: RawTickEvent[] = [];
  let offset = 8 + headerLength;
  let eventOrder = 0;
  let discoveredTitle = '';

  for (let t = 0; t < trackCount && offset + 8 <= bytes.length; t++) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkLength = readUint32BE(bytes, offset + 4);
    offset += 8;
    const trackEnd = Math.min(bytes.length, offset + chunkLength);

    if (chunkId !== 'MTrk') {
      offset = trackEnd;
      continue;
    }

    let pos = offset;
    let absTick = 0;
    let runningStatus = 0;

    while (pos < trackEnd) {
      const delta = readVlq(bytes, pos);
      absTick += delta.value;
      pos = delta.nextOffset;
      if (pos >= trackEnd) break;

      let status = bytes[pos];
      if (status < 0x80) {
        if (runningStatus === 0) {
          pos++;
          continue;
        }
        status = runningStatus;
      } else {
        pos++;
        if (status < 0xf0) {
          runningStatus = status;
        }
      }

      if (status === 0xff) {
        // Meta event
        if (pos >= trackEnd) break;
        const metaType = bytes[pos++];
        const metaLen = readVlq(bytes, pos);
        pos = metaLen.nextOffset;
        const dataEnd = Math.min(trackEnd, pos + metaLen.value);

        if (metaType === 0x51 && metaLen.value === 3 && pos + 3 <= trackEnd) {
          const mpq = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2];
          if (mpq > 0) {
            rawEvents.push({
              tick: absTick,
              order: eventOrder++,
              kind: 'tempo',
              microsecondsPerQuarter: mpq,
            });
          }
        } else if (metaType === 0x03 && !discoveredTitle && dataEnd > pos) {
          const candidate = readAscii(bytes, pos, dataEnd - pos)
            .replace(/[^\x20-\x7E]/g, '')
            .trim();
          if (candidate.length >= 2) {
            discoveredTitle = candidate.slice(0, 48);
          }
        } else if (metaType === 0x2f) {
          pos = trackEnd;
          break;
        }

        pos = dataEnd;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        // SysEx event
        const syxLen = readVlq(bytes, pos);
        pos = Math.min(trackEnd, syxLen.nextOffset + syxLen.value);
        continue;
      }

      const type = status & 0xf0;
      const channel = status & 0x0f;

      if (type === 0x80 || type === 0x90) {
        if (pos + 2 > trackEnd) break;
        const note = bytes[pos++];
        const vel = bytes[pos++];
        if (type === 0x90 && vel > 0) {
          rawEvents.push({
            tick: absTick,
            order: eventOrder++,
            kind: 'noteOn',
            note,
            velocity: vel / 127,
            channel,
          });
        } else {
          rawEvents.push({
            tick: absTick,
            order: eventOrder++,
            kind: 'noteOff',
            note,
            channel,
          });
        }
      } else if (type === 0xa0 || type === 0xb0 || type === 0xe0) {
        pos = Math.min(trackEnd, pos + 2);
      } else if (type === 0xc0 || type === 0xd0) {
        pos = Math.min(trackEnd, pos + 1);
      } else {
        break;
      }
    }

    offset = trackEnd;
  }

  rawEvents.sort((a, b) => a.tick - b.tick || a.order - b.order);

  // Convert ticks to exact seconds using tempo map
  let lastTick = 0;
  let currentTime = 0;
  let microsecondsPerQuarter = 500000; // Default 120 BPM
  let initialBpm = 120;
  let sawTempo = false;

  const activeNotes = new Map<string, { note: number; velocity: number; timeSec: number; channel: number }[]>();
  const notes: MidiNoteEvent[] = [];

  const advanceTime = (toTick: number) => {
    const dt = Math.max(0, toTick - lastTick);
    if (dt === 0) return;
    if (smpteTicksPerSecond !== null) {
      currentTime += dt / smpteTicksPerSecond;
    } else {
      currentTime += (dt * microsecondsPerQuarter) / (ticksPerQuarter * 1_000_000);
    }
    lastTick = toTick;
  };

  for (const ev of rawEvents) {
    advanceTime(ev.tick);

    if (ev.kind === 'tempo' && ev.microsecondsPerQuarter) {
      microsecondsPerQuarter = ev.microsecondsPerQuarter;
      if (!sawTempo) {
        initialBpm = Math.round(60_000_000 / microsecondsPerQuarter);
        sawTempo = true;
      }
    } else if (ev.kind === 'noteOn' && ev.note !== undefined && ev.channel !== undefined) {
      const key = `${ev.channel}:${ev.note}`;
      const list = activeNotes.get(key) ?? [];
      list.push({
        note: ev.note,
        velocity: Math.max(0.15, Math.min(1, ev.velocity ?? 0.85)),
        timeSec: currentTime,
        channel: ev.channel,
      });
      activeNotes.set(key, list);
    } else if (ev.kind === 'noteOff' && ev.note !== undefined && ev.channel !== undefined) {
      const key = `${ev.channel}:${ev.note}`;
      const list = activeNotes.get(key);
      const started = list?.shift();
      if (started) {
        notes.push({
          note: started.note,
          velocity: started.velocity,
          timeSec: Number(started.timeSec.toFixed(4)),
          durationSec: Number(Math.max(0.06, currentTime - started.timeSec).toFixed(4)),
          channel: started.channel,
        });
      }
    }
  }

  // Close any lingering Note On events gracefully
  for (const list of activeNotes.values()) {
    for (const started of list) {
      notes.push({
        note: started.note,
        velocity: started.velocity,
        timeSec: Number(started.timeSec.toFixed(4)),
        durationSec: Number(Math.max(0.12, currentTime - started.timeSec + 0.15).toFixed(4)),
        channel: started.channel,
      });
    }
  }

  if (notes.length === 0) {
    throw new Error('No playable notes were found in this MIDI file.');
  }

  notes.sort((a, b) => a.timeSec - b.timeSec || a.note - b.note);

  let minNote = 127;
  let maxNote = 0;
  let durationSec = 0;
  for (const n of notes) {
    if (n.note < minNote) minNote = n.note;
    if (n.note > maxNote) maxNote = n.note;
    const end = n.timeSec + n.durationSec;
    if (end > durationSec) durationSec = end;
  }

  return {
    name: fallbackName || discoveredTitle || 'Untitled MIDI',
    bpm: Math.max(20, Math.min(400, initialBpm)),
    noteCount: notes.length,
    minNote,
    maxNote,
    durationSec: Number(durationSec.toFixed(2)),
    notes,
  };
}

export const BUILT_IN_MIDI_SONGS: MidiSong[] = [];

export function validateMidiFile(file: { name: string; size: number } | null): {
  valid: boolean;
  error?: string;
} {
  if (!file) {
    return { valid: false, error: 'Choose a .mid or .midi file first.' };
  }
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.mid') && !lower.endsWith('.midi')) {
    return { valid: false, error: 'Unsupported file type. Select a .mid or .midi file.' };
  }
  if (file.size <= 0) {
    return { valid: false, error: 'The selected MIDI file is empty.' };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { valid: false, error: 'MIDI file is larger than 5 MB.' };
  }
  return { valid: true };
}
