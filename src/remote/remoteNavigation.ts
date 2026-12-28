import type { RemoteSongSummary } from './remoteProtocol';

export const MIN_REMOTE_BPM = 30;
export const MAX_REMOTE_BPM = 320;
export const PIANO_MIN_NOTE = 0; // C-1
export const PIANO_MAX_NOTE = 108; // C8

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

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

export function getAdjacentSongId(
  songs: ReadonlyArray<Pick<RemoteSongSummary, 'id'>>,
  currentSongId: string | null,
  direction: -1 | 1
): string | null {
  if (songs.length === 0) return null;
  if (songs.length === 1) return songs[0].id;
  const currentIdx = currentSongId
    ? songs.findIndex((s) => s.id === currentSongId)
    : -1;
  if (currentIdx === -1) {
    return direction === 1 ? songs[0].id : songs[songs.length - 1].id;
  }
  const nextIdx = (currentIdx + direction + songs.length) % songs.length;
  return songs[nextIdx].id;
}

export function stepBpm(
  currentBpm: number,
  delta: number,
  min = MIN_REMOTE_BPM,
  max = MAX_REMOTE_BPM
): number {
  const safeCurrent = Number.isFinite(currentBpm) ? currentBpm : 120;
  const safeDelta = Number.isFinite(delta) ? delta : 0;
  return Math.max(min, Math.min(max, Math.round(safeCurrent + safeDelta)));
}

export function formatTimeMmSs(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export interface RemoteLaunchParams {
  isRemoteMode: boolean;
  initialPin: string;
}

export function parseRemoteLaunchParams(
  pathname: string,
  search: string
): RemoteLaunchParams {
  const params = new URLSearchParams(search || '');
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const remoteParam = params.get('remote');
  const isRemoteMode =
    remoteParam === '1' ||
    remoteParam === 'true' ||
    cleanPath === '/remote';
  const pinParam = (params.get('pin') || '').trim();
  const initialPin = /^\d{4,12}$/.test(pinParam) ? pinParam : '';
  return { isRemoteMode, initialPin };
}

export const DEFAULT_REMOTE_PORT = 3840;

export function normalizeRemoteHost(rawHost: string): string {
  const trimmed = (rawHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^wss?:\/\//i, '')
    .replace(/[/?#].*$/, '');
  if (!trimmed) return '';

  // Bracketed IPv6 e.g. [::1] or [::1]:3840
  if (trimmed.startsWith('[')) {
    const closeBracket = trimmed.indexOf(']');
    if (closeBracket === -1) return trimmed;
    const afterBracket = trimmed.slice(closeBracket + 1);
    return afterBracket.startsWith(':') && afterBracket.length > 1
      ? trimmed
      : `${trimmed}:${DEFAULT_REMOTE_PORT}`;
  }

  // Hostname or IPv4 with optional :port
  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx > 0 && /^\d+$/.test(trimmed.slice(colonIdx + 1))) {
    return trimmed;
  }
  return `${trimmed}:${DEFAULT_REMOTE_PORT}`;
}

// White-key starting notes from C1 (24) through C6 (84) so sliding never starts on a clipped black key
export const KEYBOARD_SLIDER_START_NOTES: ReadonlyArray<number> = (() => {
  const notes: number[] = [];
  for (let n = 24; n <= 84; n++) {
    if (!isBlackKey(n)) {
      notes.push(n);
    }
  }
  return notes;
})();

export function getDefaultKeyboardSliderIndex(baseNote = 48): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < KEYBOARD_SLIDER_START_NOTES.length; i++) {
    const dist = Math.abs(KEYBOARD_SLIDER_START_NOTES[i] - baseNote);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function getKeyboardStartNoteBySlider(sliderIndex: number): number {
  if (KEYBOARD_SLIDER_START_NOTES.length === 0) return 48;
  const clamped = Math.max(
    0,
    Math.min(KEYBOARD_SLIDER_START_NOTES.length - 1, Math.round(sliderIndex))
  );
  return KEYBOARD_SLIDER_START_NOTES[clamped];
}

export interface ActiveOnlyPianoLayout {
  notes: number[];
  whiteKeys: number[];
  blackKeys: Array<{ note: number; afterWhiteIndex: number }>;
  minNote: number | null;
  maxNote: number | null;
}

/**
 * Resolves the exact sorted, deduplicated list of active MIDI notes to display in
 * keyboard mode, excluding all inactive keys.
 */
export function resolvePlayableKeyboardNotes(
  isConnected: boolean,
  remoteState?: {
    playableNotes?: ReadonlyArray<number>;
    baseNote?: number;
    sliceCount?: number;
  } | null,
  fallbackBaseNote = 48,
  fallbackCount = 48
): number[] {
  if (isConnected && remoteState) {
    if (Array.isArray(remoteState.playableNotes)) {
      const unique = new Set<number>();
      for (const raw of remoteState.playableNotes) {
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          const clamped = Math.max(PIANO_MIN_NOTE, Math.min(PIANO_MAX_NOTE, Math.round(raw)));
          unique.add(clamped);
        }
      }
      return Array.from(unique).sort((a, b) => a - b);
    }

    const start = Math.max(
      PIANO_MIN_NOTE,
      Math.min(PIANO_MAX_NOTE, Math.round(remoteState.baseNote ?? fallbackBaseNote))
    );
    const count = Math.max(1, Math.round(remoteState.sliceCount ?? fallbackCount));
    const end = Math.min(PIANO_MAX_NOTE, start + count - 1);
    const notes: number[] = [];
    for (let n = start; n <= end; n++) {
      notes.push(n);
    }
    return notes;
  }

  const start = Math.max(PIANO_MIN_NOTE, Math.min(PIANO_MAX_NOTE, Math.round(fallbackBaseNote)));
  const end = Math.min(PIANO_MAX_NOTE, start + Math.max(1, Math.round(fallbackCount)) - 1);
  const notes: number[] = [];
  for (let n = start; n <= end; n++) {
    notes.push(n);
  }
  return notes;
}

/**
 * Converts a list of active MIDI notes into white keys + positioned black keys,
 * adding zero inactive keys.
 */
export function buildActiveOnlyPianoLayout(
  activeNotes: ReadonlyArray<number>
): ActiveOnlyPianoLayout {
  const unique = Array.from(
    new Set(
      activeNotes
        .filter((n) => typeof n === 'number' && Number.isFinite(n))
        .map((n) => Math.max(PIANO_MIN_NOTE, Math.min(PIANO_MAX_NOTE, Math.round(n))))
    )
  ).sort((a, b) => a - b);

  const whiteKeys: number[] = [];
  const blackKeys: Array<{ note: number; afterWhiteIndex: number }> = [];

  for (const n of unique) {
    if (isBlackKey(n)) {
      blackKeys.push({ note: n, afterWhiteIndex: whiteKeys.length - 1 });
    } else {
      whiteKeys.push(n);
    }
  }

  return {
    notes: unique,
    whiteKeys,
    blackKeys,
    minNote: unique.length > 0 ? unique[0] : null,
    maxNote: unique.length > 0 ? unique[unique.length - 1] : null,
  };
}



