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
