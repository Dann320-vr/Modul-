import {
  DEFAULT_TELOLET_BASE_NOTE,
  PIANO_MAX_NOTE,
  PIANO_MIN_NOTE,
} from './midiParser';
import type { MidiSongConfig } from '../types/sound';

export const MIDI_CONFIGS_STORAGE_KEY = 'cabdeck:midiConfigs:v1';
export const LEGACY_BASE_NOTE_STORAGE_KEY = 'cabdeck:baseNote:v1';
export const LEGACY_AUTO_FIT_STORAGE_KEY = 'cabdeck:autoFit48:v1';

export const DEFAULT_MIDI_SONG_CONFIG: MidiSongConfig = {
  baseNote: DEFAULT_TELOLET_BASE_NOTE,
  autoFit48: false,
  speed: 1,
  transpose: 0,
  loop: false,
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function normalizeMidiSongConfig(
  raw: Partial<MidiSongConfig> | null | undefined,
  fallback: MidiSongConfig = DEFAULT_MIDI_SONG_CONFIG
): MidiSongConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  return {
    baseNote: Math.round(clampNumber(raw.baseNote, PIANO_MIN_NOTE, PIANO_MAX_NOTE, fallback.baseNote)),
    autoFit48: typeof raw.autoFit48 === 'boolean' ? raw.autoFit48 : fallback.autoFit48,
    speed: clampNumber(raw.speed, 0.25, 4, fallback.speed),
    transpose: Math.round(clampNumber(raw.transpose, -12, 12, fallback.transpose)),
    loop: typeof raw.loop === 'boolean' ? raw.loop : fallback.loop,
  };
}

export function parseMidiConfigsMap(rawJson: string | null): Record<string, MidiSongConfig> {
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, MidiSongConfig> = {};
    for (const [songId, cfg] of Object.entries(parsed as Record<string, unknown>)) {
      if (!songId || !cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
      out[songId] = normalizeMidiSongConfig(cfg as Partial<MidiSongConfig>);
    }
    return out;
  } catch {
    return {};
  }
}

export function getMidiSongConfig(
  configs: Record<string, MidiSongConfig>,
  songId: string
): MidiSongConfig {
  const saved = configs[songId];
  return saved ? normalizeMidiSongConfig(saved) : { ...DEFAULT_MIDI_SONG_CONFIG };
}

export function updateMidiSongConfig(
  configs: Record<string, MidiSongConfig>,
  songId: string,
  patch: Partial<MidiSongConfig>
): Record<string, MidiSongConfig> {
  const current = getMidiSongConfig(configs, songId);
  return {
    ...configs,
    [songId]: normalizeMidiSongConfig({ ...current, ...patch }),
  };
}

export function removeMidiSongConfig(
  configs: Record<string, MidiSongConfig>,
  songId: string
): Record<string, MidiSongConfig> {
  if (!(songId in configs)) return configs;
  const next = { ...configs };
  delete next[songId];
  return next;
}

export function isConfigDifferentFromDefault(config: MidiSongConfig): boolean {
  return (
    config.baseNote !== DEFAULT_MIDI_SONG_CONFIG.baseNote ||
    config.autoFit48 !== DEFAULT_MIDI_SONG_CONFIG.autoFit48 ||
    Math.abs(config.speed - DEFAULT_MIDI_SONG_CONFIG.speed) > 0.005 ||
    config.transpose !== DEFAULT_MIDI_SONG_CONFIG.transpose ||
    config.loop !== DEFAULT_MIDI_SONG_CONFIG.loop
  );
}

export function loadMidiConfigsFromStorage(
  initialSongId: string
): Record<string, MidiSongConfig> {
  try {
    const rawMap = window.localStorage.getItem(MIDI_CONFIGS_STORAGE_KEY);
    if (rawMap !== null) {
      return parseMidiConfigsMap(rawMap);
    }

    // One-time migration: preserve an existing global 1st-note/autoFit setting on the initial song only
    const legacyBaseRaw = window.localStorage.getItem(LEGACY_BASE_NOTE_STORAGE_KEY);
    const legacyAutoFitRaw = window.localStorage.getItem(LEGACY_AUTO_FIT_STORAGE_KEY);
    if (legacyBaseRaw !== null || legacyAutoFitRaw !== null) {
      const parsedBase =
        legacyBaseRaw !== null ? Number.parseInt(legacyBaseRaw, 10) : DEFAULT_TELOLET_BASE_NOTE;
      const migrated = normalizeMidiSongConfig({
        baseNote: Number.isFinite(parsedBase) ? parsedBase : DEFAULT_TELOLET_BASE_NOTE,
        autoFit48: legacyAutoFitRaw === '1',
      });
      return { [initialSongId]: migrated };
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

export function saveMidiConfigsToStorage(configs: Record<string, MidiSongConfig>): void {
  try {
    window.localStorage.setItem(MIDI_CONFIGS_STORAGE_KEY, JSON.stringify(configs));
  } catch {
    // Ignore storage errors
  }
}
