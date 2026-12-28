export type SoundCategory =
  | 'horns'
  | 'engine'
  | 'air-brakes'
  | 'cab-road'
  | 'custom';

export type FilterCategory = 'all' | SoundCategory;

export type AppView = 'telolet' | 'settings';

export type PlaybackMode = 'single' | 'overlap';

export type BuiltInSynthId =
  | 'air-horn'
  | 'dual-highway-horn'
  | 'reverse-beeper'
  | 'diesel-idle'
  | 'jake-brake'
  | 'turbo-whoosh'
  | 'air-brake-hiss'
  | 'parking-brake-pop'
  | 'air-seat-release'
  | 'cb-squelch'
  | 'rumble-strips'
  | 'gear-shift';

export interface SoundItem {
  id: string;
  name: string;
  category: SoundCategory;
  source: 'built-in' | 'custom';
  synthId?: BuiltInSynthId;
  durationSec: number;
  shortcut?: string;
  description: string;
  fileName?: string;
  fileSize?: number;
  addedAt: number;
}

export interface PersistedPreferences {
  favorites: string[];
  volume: number;
  muted: boolean;
  playbackMode: PlaybackMode;
  loop: boolean;
  autoAdvance: boolean;
  playbackRate: number;
  outputDeviceId: string;
}

export interface ActiveTrackProgress {
  soundId: string;
  positionSec: number;
  durationSec: number;
  isPlaying: boolean;
}

export interface MidiNoteEvent {
  note: number; // 0..127
  velocity: number; // 0..1
  timeSec: number;
  durationSec: number;
  channel: number;
}

export interface MidiSong {
  id: string;
  name: string;
  source: 'built-in' | 'custom';
  durationSec: number;
  bpm: number;
  noteCount: number;
  minNote: number;
  maxNote: number;
  notes: MidiNoteEvent[];
  fileName?: string;
  fileSize?: number;
  addedAt: number;
}

export interface MidiSongConfig {
  baseNote: number; // First piano note (0..108)
  autoFit48: boolean; // Fold out-of-range MIDI notes to active keys
  speed: number; // Playback tempo multiplier (0.25..4)
  transpose: number; // Key shift in semitones (-12..12)
  loop: boolean;
  slicer1BaseNoteMode?: SlicerBaseNoteMode; // 'same' | 'custom' (defaults to 'same' -> follows baseNote)
  slicer1CustomBaseNote?: number; // Custom 1st MIDI note for Slicer 1 (0..108)
  slicer2BaseNoteMode?: SlicerBaseNoteMode; // 'same' | 'after-slicer1' | 'custom'
  slicer2CustomBaseNote?: number; // Custom 1st MIDI note for Slicer 2 (0..108)
}

export interface HornSampleMeta {
  id: string;
  fileName: string;
  fileSize: number;
  durationSec: number;
  rootNote: number; // MIDI note of the original sample (e.g., 60 = C4)
  targetNote?: number; // If defined, overrides this exact MIDI note
  addedAt: number;
}

export type TeloletVoiceMode = 'built-in' | 'slicer';

export interface HornSlice {
  id: string;
  startSec: number;
  endSec: number;
  gain: number; // 0..2
  pitchSemitones: number; // -12..12
  reverse: boolean;
}

export type SlicerBaseNoteMode = 'same' | 'after-slicer1' | 'custom';

export interface SlicerSettings {
  attackMs: number;
  releaseMs: number;
  gateMode: boolean; // true = cut slice when MIDI note ends, false = one-shot full slice
  cutOverlap?: boolean; // true = choke previous overlapping MIDI note when a new note starts
  sensitivity: number; // 0..100 for note/region detection
  slices: HornSlice[];
  enabled?: boolean; // default true; lets users mute/bypass Slicer 1 or Slicer 2
  mix?: number; // 0..1.5 layer volume multiplier (default 1)
  baseNoteMode?: SlicerBaseNoteMode; // Slicer 2 key mapping mode (default 'same')
  customBaseNote?: number; // Custom 1st MIDI note when baseNoteMode === 'custom'
}

export type EqBandType =
  | 'peaking'
  | 'lowshelf'
  | 'highshelf'
  | 'highpass'
  | 'lowpass'
  | 'bandpass'
  | 'notch';

export interface EqBandConfig {
  id: number; // 1..7
  enabled: boolean;
  type: EqBandType;
  freqHz: number; // 20..20000
  gainDb: number; // -18..18
  q: number; // 0.25..12
}

export interface ParametricEqSettings {
  enabled: boolean;
  masterLevelDb: number; // -12..12
  showHeatmap: boolean;
  bands: EqBandConfig[];
}

export interface Reverb2Settings {
  enabled: boolean;
  lowCutHz: number; // 20..3000 (20 = effectively off)
  highCutHz: number; // 1000..20000 (20000 = effectively off)
  preDelayMs: number; // 0..500
  sizePct: number; // 1..100
  diffusionPct: number; // 0..100
  decaySec: number; // 0.1..20
  dampingHz: number; // 500..20000 (20000 = off)
  modDepthPct: number; // 0..100
  modSpeedHz: number; // 0.1..5
  stereoSepPct: number; // -100..100
  dryPct: number; // 0..125
  erPct: number; // 0..100
  wetPct: number; // 0..150
}

export interface AudioEffectsSettings {
  eq: ParametricEqSettings;
  reverb: Reverb2Settings;
}
