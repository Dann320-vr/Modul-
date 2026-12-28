import type { MidiNoteEvent, MidiSong } from '../types/sound';
import { foldNoteIntoRange, getMappedKeyIndex } from './midiParser';

export interface MidiNoteMappingStatus {
  resolvedNote: number;
  inRange: boolean;
}

export interface MidiDetailedStats {
  pitchSpanSemitones: number;
  maxPolyphony: number;
  channels: number[];
  avgDurationSec: number;
  inRangeCount: number;
  outOfRangeCount: number;
  inRangePct: number;
}

export function getNoteMappingStatus(
  rawNote: number,
  baseNote: number,
  activeKeyCount: number,
  transpose: number,
  autoFit48: boolean
): MidiNoteMappingStatus {
  const transposed = Math.max(0, Math.min(127, Math.round(rawNote + transpose)));
  if (activeKeyCount <= 0) {
    return { resolvedNote: transposed, inRange: false };
  }
  const resolvedNote = autoFit48
    ? foldNoteIntoRange(transposed, baseNote, activeKeyCount)
    : transposed;
  const inRange = getMappedKeyIndex(resolvedNote, baseNote, activeKeyCount) !== null;
  return { resolvedNote, inRange };
}

export function computeMidiSongStats(
  song: MidiSong | null,
  baseNote: number,
  activeKeyCount: number,
  transpose: number,
  autoFit48: boolean
): MidiDetailedStats {
  if (!song || song.notes.length === 0) {
    return {
      pitchSpanSemitones: 0,
      maxPolyphony: 0,
      channels: [],
      avgDurationSec: 0,
      inRangeCount: 0,
      outOfRangeCount: 0,
      inRangePct: 0,
    };
  }

  const channelSet = new Set<number>();
  const endpoints: Array<{ t: number; delta: number }> = [];
  let totalDuration = 0;
  let inRangeCount = 0;

  for (const ev of song.notes) {
    channelSet.add((ev.channel ?? 0) + 1);
    totalDuration += ev.durationSec;
    endpoints.push({ t: ev.timeSec, delta: 1 });
    endpoints.push({ t: ev.timeSec + Math.max(0.01, ev.durationSec), delta: -1 });
    const status = getNoteMappingStatus(
      ev.note,
      baseNote,
      activeKeyCount,
      transpose,
      autoFit48
    );
    if (status.inRange) {
      inRangeCount++;
    }
  }

  // Sort note-offs (-1) before note-ons (+1) at identical timestamps
  endpoints.sort((a, b) => a.t - b.t || a.delta - b.delta);

  let currentVoices = 0;
  let maxPolyphony = 0;
  for (const point of endpoints) {
    currentVoices += point.delta;
    if (currentVoices > maxPolyphony) {
      maxPolyphony = currentVoices;
    }
  }

  const total = song.notes.length;
  const outOfRangeCount = Math.max(0, total - inRangeCount);
  const inRangePct = Math.round((inRangeCount / total) * 100);

  return {
    pitchSpanSemitones: Math.max(0, song.maxNote - song.minNote),
    maxPolyphony,
    channels: Array.from(channelSet).sort((a, b) => a - b),
    avgDurationSec: totalDuration / total,
    inRangeCount,
    outOfRangeCount,
    inRangePct,
  };
}

export function findNotesAtTime(
  song: MidiSong | null,
  timeSec: number,
  limit = 6
): MidiNoteEvent[] {
  if (!song || song.notes.length === 0 || !Number.isFinite(timeSec) || timeSec < 0) {
    return [];
  }
  const active: MidiNoteEvent[] = [];
  for (const ev of song.notes) {
    if (ev.timeSec > timeSec) break;
    if (ev.timeSec + ev.durationSec > timeSec) {
      active.push(ev);
      if (active.length >= limit) break;
    }
  }
  return active;
}
