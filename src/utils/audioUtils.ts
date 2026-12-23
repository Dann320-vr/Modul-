import type {
  AppView,
  FilterCategory,
  PersistedPreferences,
  SoundCategory,
  SoundItem,
} from '../types/sound';

export const MAX_CUSTOM_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export const SUPPORTED_AUDIO_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.aac',
  '.flac',
  '.webm',
];

export const CATEGORY_LABELS: Record<FilterCategory, string> = {
  all: 'All Sounds',
  horns: 'Horns',
  engine: 'Engine',
  'air-brakes': 'Air & Brakes',
  'cab-road': 'Cab & Road',
  custom: 'Custom',
};

export const SOUND_CATEGORY_OPTIONS: { value: SoundCategory; label: string }[] = [
  { value: 'horns', label: 'Horns' },
  { value: 'engine', label: 'Engine' },
  { value: 'air-brakes', label: 'Air & Brakes' },
  { value: 'cab-road', label: 'Cab & Road' },
  { value: 'custom', label: 'Custom' },
];

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5] as const;

export const DEFAULT_PREFERENCES: PersistedPreferences = {
  favorites: ['horn-air-blast'],
  volume: 0.85,
  muted: false,
  playbackMode: 'single',
  loop: false,
  autoAdvance: false,
  playbackRate: 1,
  outputDeviceId: 'default',
};

export const BUILT_IN_SOUNDS: SoundItem[] = [
  {
    id: 'horn-air-blast',
    name: 'Air Horn Blast',
    category: 'horns',
    source: 'built-in',
    synthId: 'air-horn',
    durationSec: 2.8,
    shortcut: '1',
    description: 'Deep triple-chime semi air horn blast with brief air decay.',
    addedAt: 1,
  },
  {
    id: 'horn-dual-highway',
    name: 'Dual Highway Horn',
    category: 'horns',
    source: 'built-in',
    synthId: 'dual-highway-horn',
    durationSec: 1.9,
    shortcut: '2',
    description: 'Two-tone highway double honk with punchy brass harmonics.',
    addedAt: 2,
  },
  {
    id: 'horn-reverse-beep',
    name: 'Reverse Beeper',
    category: 'horns',
    source: 'built-in',
    synthId: 'reverse-beeper',
    durationSec: 3.6,
    shortcut: '3',
    description: 'Standard heavy truck backup warning cadence.',
    addedAt: 3,
  },
  {
    id: 'engine-diesel-idle',
    name: 'Diesel Idle',
    category: 'engine',
    source: 'built-in',
    synthId: 'diesel-idle',
    durationSec: 5.0,
    shortcut: '4',
    description: 'Low-RPM heavy diesel chug suited for looping.',
    addedAt: 4,
  },
  {
    id: 'engine-jake-brake',
    name: 'Jake Brake',
    category: 'engine',
    source: 'built-in',
    synthId: 'jake-brake',
    durationSec: 3.4,
    shortcut: '5',
    description: 'Throaty downhill engine compression braking rattle.',
    addedAt: 5,
  },
  {
    id: 'engine-turbo-whoosh',
    name: 'Turbo Whoosh',
    category: 'engine',
    source: 'built-in',
    synthId: 'turbo-whoosh',
    durationSec: 2.4,
    shortcut: '6',
    description: 'High-pressure turbocharger spool and flutter release.',
    addedAt: 6,
  },
  {
    id: 'air-brake-hiss',
    name: 'Air Brake Hiss',
    category: 'air-brakes',
    source: 'built-in',
    synthId: 'air-brake-hiss',
    durationSec: 2.2,
    shortcut: '7',
    description: 'Sharp compressed air exhaust after full stop.',
    addedAt: 7,
  },
  {
    id: 'air-parking-pop',
    name: 'Parking Brake Pop',
    category: 'air-brakes',
    source: 'built-in',
    synthId: 'parking-brake-pop',
    durationSec: 1.5,
    shortcut: '8',
    description: 'Spring brake knob pull with pneumatic valve snap.',
    addedAt: 8,
  },
  {
    id: 'air-seat-release',
    name: 'Air Seat Release',
    category: 'air-brakes',
    source: 'built-in',
    synthId: 'air-seat-release',
    durationSec: 1.7,
    shortcut: '9',
    description: 'Short cab air-ride suspension vent puff.',
    addedAt: 9,
  },
  {
    id: 'cab-cb-squelch',
    name: 'CB Radio Squelch',
    category: 'cab-road',
    source: 'built-in',
    synthId: 'cb-squelch',
    durationSec: 1.4,
    shortcut: '0',
    description: 'Classic radio key-click burst and static tail.',
    addedAt: 10,
  },
  {
    id: 'cab-rumble-strips',
    name: 'Rumble Strips',
    category: 'cab-road',
    source: 'built-in',
    synthId: 'rumble-strips',
    durationSec: 2.6,
    shortcut: '-',
    description: 'Fast low-end tire vibration across shoulder grooves.',
    addedAt: 11,
  },
  {
    id: 'cab-gear-shift',
    name: 'Gear Shift Clunk',
    category: 'cab-road',
    source: 'built-in',
    synthId: 'gear-shift',
    durationSec: 1.6,
    shortcut: '=',
    description: 'Heavy manual transmission mechanical clunk and rev match.',
    addedAt: 12,
  },
];

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const rounded = Math.floor(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatDurationCompact(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00.0';
  }
  const totalTenths = Math.floor(Math.max(0, seconds) * 10 + 1e-6);
  const mins = Math.floor(totalTenths / 600);
  const secs = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) {
    return '';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function extractWaveformPeaks(
  samples: ArrayLike<number>,
  barCount: number
): number[] {
  const safeBars = Math.max(1, Math.floor(barCount));
  if (!samples || samples.length === 0) {
    return Array.from({ length: safeBars }, () => 0.12);
  }

  const blockSize = Math.max(1, Math.floor(samples.length / safeBars));
  const peaks: number[] = [];
  let maxPeak = 0;

  for (let i = 0; i < safeBars; i++) {
    const start = i * blockSize;
    const end = i === safeBars - 1 ? samples.length : Math.min(samples.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const val = Math.abs(samples[j] ?? 0);
      if (val > peak) peak = val;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  if (maxPeak === 0) {
    return Array.from({ length: safeBars }, () => 0.12);
  }

  return peaks.map((p) => {
    const normalized = p / maxPeak;
    return Number(Math.max(0.1, Math.min(1, normalized)).toFixed(3));
  });
}

export function generateFallbackPeaks(seed: string, barCount = 28): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const peaks: number[] = [];
  for (let i = 0; i < barCount; i++) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const rand = (Math.abs(hash) % 1000) / 1000;
    const envelope = Math.sin(((i + 0.5) / barCount) * Math.PI);
    peaks.push(Number(Math.max(0.14, Math.min(1, 0.18 + rand * 0.65 * (0.45 + 0.55 * envelope))).toFixed(3)));
  }
  return peaks;
}

export function filterSounds(
  sounds: SoundItem[],
  category: FilterCategory,
  query: string,
  favoriteIds: string[],
  view: AppView | 'all' | 'soundboard' | 'playlist' | 'favorites'
): SoundItem[] {
  const favSet = new Set(favoriteIds);
  const normalizedQuery = query.trim().toLowerCase();

  return sounds.filter((sound) => {
    if (view === 'favorites' && !favSet.has(sound.id)) {
      return false;
    }
    if (category !== 'all' && sound.category !== category) {
      return false;
    }
    if (normalizedQuery) {
      const catLabel = CATEGORY_LABELS[sound.category].toLowerCase();
      const haystack = `${sound.name} ${sound.description} ${catLabel} ${sound.fileName ?? ''}`.toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });
}

export function getAdjacentTrackId(
  sounds: SoundItem[],
  currentId: string | null,
  direction: 'next' | 'prev'
): string | null {
  if (sounds.length === 0) return null;
  if (!currentId) return sounds[0].id;
  const idx = sounds.findIndex((s) => s.id === currentId);
  if (idx === -1) return sounds[0].id;
  if (direction === 'next') {
    return sounds[(idx + 1) % sounds.length].id;
  }
  return sounds[(idx - 1 + sounds.length) % sounds.length].id;
}

export function sanitizeShortcutKey(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return '';
  return trimmed.slice(0, 1);
}

export function getFileExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot === -1) return '';
  return fileName.slice(lastDot).toLowerCase();
}

export interface CustomSoundValidationResult {
  valid: boolean;
  error?: string;
}

export function validateCustomSoundInput(
  name: string,
  file: { name: string; type?: string; size: number } | null
): CustomSoundValidationResult {
  const trimmedName = name.trim();
  if (!trimmedName) {
    return { valid: false, error: 'Enter a sound name before saving.' };
  }
  if (trimmedName.length > 48) {
    return { valid: false, error: 'Sound name must be 48 characters or fewer.' };
  }
  if (!file) {
    return { valid: false, error: 'Choose an audio file (MP3, WAV, OGG, M4A, or FLAC).' };
  }
  const ext = getFileExtension(file.name);
  const hasAudioMime = Boolean(file.type && file.type.startsWith('audio/'));
  const hasSupportedExt = SUPPORTED_AUDIO_EXTENSIONS.includes(ext);
  if (!hasAudioMime && !hasSupportedExt) {
    return {
      valid: false,
      error: 'Unsupported file type. Select an MP3, WAV, OGG, M4A, AAC, FLAC, or WebM audio file.',
    };
  }
  if (file.size <= 0) {
    return { valid: false, error: 'The selected audio file appears to be empty.' };
  }
  if (file.size > MAX_CUSTOM_FILE_BYTES) {
    return {
      valid: false,
      error: 'File is larger than 25 MB. Choose a shorter sound effect clip.',
    };
  }
  return { valid: true };
}

export function deriveNameFromFileName(fileName: string): string {
  const ext = getFileExtension(fileName);
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  return base
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

export function loadPreferencesFromStorage(): PersistedPreferences {
  try {
    const raw = window.localStorage.getItem('cabdeck:preferences:v1');
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<PersistedPreferences>;
    return {
      favorites: Array.isArray(parsed.favorites)
        ? parsed.favorites.filter((id): id is string => typeof id === 'string')
        : [...DEFAULT_PREFERENCES.favorites],
      volume:
        typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1
          ? parsed.volume
          : DEFAULT_PREFERENCES.volume,
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : DEFAULT_PREFERENCES.muted,
      playbackMode:
        parsed.playbackMode === 'overlap' || parsed.playbackMode === 'single'
          ? parsed.playbackMode
          : DEFAULT_PREFERENCES.playbackMode,
      loop: typeof parsed.loop === 'boolean' ? parsed.loop : DEFAULT_PREFERENCES.loop,
      autoAdvance:
        typeof parsed.autoAdvance === 'boolean'
          ? parsed.autoAdvance
          : DEFAULT_PREFERENCES.autoAdvance,
      playbackRate: PLAYBACK_RATES.includes(parsed.playbackRate as (typeof PLAYBACK_RATES)[number])
        ? (parsed.playbackRate as number)
        : DEFAULT_PREFERENCES.playbackRate,
      outputDeviceId:
        typeof parsed.outputDeviceId === 'string'
          ? parsed.outputDeviceId
          : DEFAULT_PREFERENCES.outputDeviceId,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferencesToStorage(prefs: PersistedPreferences): void {
  try {
    window.localStorage.setItem('cabdeck:preferences:v1', JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private browsing write errors
  }
}
