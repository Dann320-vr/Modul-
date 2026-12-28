import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileAudio,
  FolderUp,
  Music,
  Pause,
  Play,
  Repeat,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BUILT_IN_MIDI_SONGS,
  PIANO_MAX_NOTE,
  PIANO_MIN_NOTE,
  TELOLET_KEY_COUNT,
  isBlackKey,
  midiNoteToName,
  parseMidiArrayBuffer,
  validateMidiFile,
} from '../midi/midiParser';
import {
  DEFAULT_MIDI_SONG_CONFIG,
  getMidiSongConfig,
  isConfigDifferentFromDefault,
  loadMidiConfigsFromStorage,
  loadSelectedMidiIdFromStorage,
  removeMidiSongConfig,
  saveMidiConfigsToStorage,
  saveSelectedMidiIdToStorage,
  updateMidiSongConfig,
} from '../midi/midiConfig';
import { teloletEngine, type TeloletPlaybackSnapshot } from '../audio/teloletEngine';
import { remoteBridgeClient } from '../remote/remoteClient';
import type { RemoteCommand, RemoteStatePayload } from '../remote/remoteProtocol';
import { AttackKnob } from './AttackKnob';
import { HornSlicerPanel } from './HornSlicerPanel';
import { MidiRollWindow } from './MidiRollWindow';
import {
  MAX_SLICES,
  createEqualSlices,
  detectTransientSlices,
  getCombinedSlicerRange,
  resolveSlicerSlotBaseNote,
} from '../audio/slicerUtils';
import {
  deleteHornSampleRecord,
  deleteMidiRecord,
  getAllHornSampleRecords,
  getAllMidiRecords,
  saveHornSampleRecord,
  saveMidiRecord,
} from '../storage/customSoundsDb';
import type {
  AudioEffectsSettings,
  HornSampleMeta,
  MidiSong,
  MidiSongConfig,
  SlicerSettings,
  TeloletVoiceMode,
} from '../types/sound';
import { deriveNameFromFileName, formatDurationCompact } from '../utils/audioUtils';

const SLICER_STORAGE_KEY = 'cabdeck:slicer:v3';
const SLICER2_STORAGE_KEY = 'cabdeck:slicer2:v1';
const PREV_SLICER_STORAGE_KEY = 'cabdeck:slicer:v2';
const LEGACY_SLICER_STORAGE_KEY = 'cabdeck:slicer:v1';

const FULL_PIANO_NOTES: number[] = Array.from(
  { length: PIANO_MAX_NOTE - PIANO_MIN_NOTE + 1 },
  (_, i) => PIANO_MIN_NOTE + i
);
const OCTAVE_JUMP_NOTES = [0, 12, 24, 36, 48, 60, 72, 84, 96, 108] as const;

const DEFAULT_SLICER_SETTINGS: SlicerSettings = {
  attackMs: 1,
  releaseMs: 30,
  gateMode: true,
  cutOverlap: false,
  sensitivity: 55,
  slices: [],
  enabled: true,
  mix: 1,
  baseNoteMode: 'same',
  customBaseNote: 48,
};

const DEFAULT_SLICER2_SETTINGS: SlicerSettings = {
  attackMs: 1,
  releaseMs: 30,
  gateMode: true,
  cutOverlap: false,
  sensitivity: 55,
  slices: [],
  enabled: true,
  mix: 1,
  baseNoteMode: 'same',
  customBaseNote: 48,
};

function loadSlicerSettings(): SlicerSettings {
  try {
    const raw = window.localStorage.getItem(SLICER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SlicerSettings>;
      return {
        attackMs: typeof parsed.attackMs === 'number' ? parsed.attackMs : 1,
        releaseMs: typeof parsed.releaseMs === 'number' ? parsed.releaseMs : 30,
        gateMode: typeof parsed.gateMode === 'boolean' ? parsed.gateMode : true,
        cutOverlap: typeof parsed.cutOverlap === 'boolean' ? parsed.cutOverlap : false,
        sensitivity: typeof parsed.sensitivity === 'number' ? parsed.sensitivity : 55,
        slices: Array.isArray(parsed.slices) ? parsed.slices : [],
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
        mix: typeof parsed.mix === 'number' ? parsed.mix : 1,
        baseNoteMode: parsed.baseNoteMode === 'custom' ? 'custom' : 'same',
        customBaseNote: typeof parsed.customBaseNote === 'number' ? parsed.customBaseNote : 48,
      };
    }

    // Migrate saved slices from v2 while unlocking full simultaneous MIDI polyphony by default
    const prevRaw = window.localStorage.getItem(PREV_SLICER_STORAGE_KEY);
    if (prevRaw) {
      const prev = JSON.parse(prevRaw) as Partial<SlicerSettings>;
      return {
        attackMs: typeof prev.attackMs === 'number' ? prev.attackMs : 1,
        releaseMs: typeof prev.releaseMs === 'number' ? prev.releaseMs : 30,
        gateMode: typeof prev.gateMode === 'boolean' ? prev.gateMode : true,
        cutOverlap: false,
        sensitivity: typeof prev.sensitivity === 'number' ? prev.sensitivity : 55,
        slices: Array.isArray(prev.slices) ? prev.slices : [],
        enabled: true,
        mix: 1,
        baseNoteMode: 'same',
        customBaseNote: 48,
      };
    }

    // Migrate saved slices from v1 while keeping note-gated + full polyphony defaults
    const legacyRaw = window.localStorage.getItem(LEGACY_SLICER_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<SlicerSettings>;
      return {
        attackMs: typeof legacy.attackMs === 'number' ? legacy.attackMs : 1,
        releaseMs: typeof legacy.releaseMs === 'number' ? Math.min(40, legacy.releaseMs) : 30,
        gateMode: true,
        cutOverlap: false,
        sensitivity: typeof legacy.sensitivity === 'number' ? legacy.sensitivity : 55,
        slices: Array.isArray(legacy.slices) ? legacy.slices : [],
        enabled: true,
        mix: 1,
        baseNoteMode: 'same',
        customBaseNote: 48,
      };
    }

    return DEFAULT_SLICER_SETTINGS;
  } catch {
    return DEFAULT_SLICER_SETTINGS;
  }
}

function loadSlicer2Settings(): SlicerSettings {
  try {
    const raw = window.localStorage.getItem(SLICER2_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SlicerSettings>;
      return {
        attackMs: typeof parsed.attackMs === 'number' ? parsed.attackMs : 1,
        releaseMs: typeof parsed.releaseMs === 'number' ? parsed.releaseMs : 30,
        gateMode: typeof parsed.gateMode === 'boolean' ? parsed.gateMode : true,
        cutOverlap: typeof parsed.cutOverlap === 'boolean' ? parsed.cutOverlap : false,
        sensitivity: typeof parsed.sensitivity === 'number' ? parsed.sensitivity : 55,
        slices: Array.isArray(parsed.slices) ? parsed.slices : [],
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
        mix: typeof parsed.mix === 'number' ? parsed.mix : 1,
        baseNoteMode:
          parsed.baseNoteMode === 'after-slicer1' || parsed.baseNoteMode === 'custom'
            ? parsed.baseNoteMode
            : 'same',
        customBaseNote: typeof parsed.customBaseNote === 'number' ? parsed.customBaseNote : 48,
      };
    }
    return DEFAULT_SLICER2_SETTINGS;
  } catch {
    return DEFAULT_SLICER2_SETTINGS;
  }
}

interface TeloletViewProps {
  volume: number;
  muted: boolean;
  outputDeviceId: string;
  fxSettings: AudioEffectsSettings;
  onUpdateFx: (updater: (prev: AudioEffectsSettings) => AudioEffectsSettings) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onSetMuted: (muted: boolean) => void;
  onStopSoundboard: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;
const MIN_BPM = 30;
const MAX_BPM = 320;
const DEFAULT_CONFIG_KEY = '__default__';

export function TeloletView({
  volume,
  muted,
  outputDeviceId,
  fxSettings,
  onUpdateFx,
  onVolumeChange,
  onToggleMute,
  onSetMuted,
  onStopSoundboard,
}: TeloletViewProps) {
  const [customMidis, setCustomMidis] = useState<MidiSong[]>([]);
  const [selectedSongId, setSelectedSongId] = useState<string | null>(
    BUILT_IN_MIDI_SONGS[0]?.id ?? null
  );
  const [voiceMode, setVoiceMode] = useState<TeloletVoiceMode>('slicer');
  const [primarySample, setPrimarySample] = useState<HornSampleMeta | null>(null);
  const [perNoteSamples, setPerNoteSamples] = useState<Record<number, HornSampleMeta>>({});
  const [assignMode, setAssignMode] = useState(false);
  const [pickingFirstNoteTarget, setPickingFirstNoteTarget] = useState<
    null | 'song' | 'slicer1' | 'slicer2'
  >(null);
  const pickingFirstNote = pickingFirstNoteTarget !== null;
  const initialConfigId = BUILT_IN_MIDI_SONGS[0]?.id ?? DEFAULT_CONFIG_KEY;
  const [midiConfigs, setMidiConfigs] = useState<Record<string, MidiSongConfig>>(() =>
    loadMidiConfigsFromStorage(initialConfigId)
  );
  const [selectedKeyForAssign, setSelectedKeyForAssign] = useState<number>(
    () => getMidiSongConfig(loadMidiConfigsFromStorage(initialConfigId), initialConfigId).baseNote
  );
  const [notice, setNotice] = useState<{ type: 'error' | 'info'; message: string } | null>(null);
  const [slicerSettings, setSlicerSettings] = useState<SlicerSettings>(() => loadSlicerSettings());
  const [slicerSampleData, setSlicerSampleData] = useState<{
    name: string | null;
    durationSec: number;
    sampleRate: number;
    samples: Float32Array | null;
  }>({ name: null, durationSec: 0, sampleRate: 44100, samples: null });
  const [slicer2Sample, setSlicer2Sample] = useState<HornSampleMeta | null>(null);
  const [slicer2Settings, setSlicer2Settings] = useState<SlicerSettings>(() => loadSlicer2Settings());
  const [slicer2SampleData, setSlicer2SampleData] = useState<{
    name: string | null;
    durationSec: number;
    sampleRate: number;
    samples: Float32Array | null;
  }>({ name: null, durationSec: 0, sampleRate: 44100, samples: null });
  const [snapshot, setSnapshot] = useState<TeloletPlaybackSnapshot>({
    isPlaying: false,
    isPaused: false,
    positionSec: 0,
    durationSec: BUILT_IN_MIDI_SONGS[0]?.durationSec ?? 0,
    activeNotes: [],
    activeSliceIndices: [],
    activeSliceIndices2: [],
  });

  const midiInputRef = useRef<HTMLInputElement | null>(null);
  const primarySampleInputRef = useRef<HTMLInputElement | null>(null);
  const slicer2SampleInputRef = useRef<HTMLInputElement | null>(null);
  const noteSampleInputRef = useRef<HTMLInputElement | null>(null);
  const batchInputRef = useRef<HTMLInputElement | null>(null);
  const pianoScrollRef = useRef<HTMLDivElement | null>(null);
  const heldVoicesRef = useRef(
    new Map<number, Awaited<ReturnType<typeof teloletEngine.triggerManualNoteDown>>>()
  );
  const remoteHeldVoicesRef = useRef(
    new Map<number, Awaited<ReturnType<typeof teloletEngine.triggerManualNoteDown>>>()
  );
  const remoteTriggerTimersRef = useRef(new Map<number, number>());
  const pressedKeysRef = useRef(new Set<number>());
  const previewHeldRef = useRef(false);
  const preview2HeldRef = useRef(false);

  const allSongs = useMemo(() => [...BUILT_IN_MIDI_SONGS, ...customMidis], [customMidis]);
  const selectedSong = useMemo<MidiSong | null>(
    () => allSongs.find((s) => s.id === selectedSongId) ?? allSongs[0] ?? null,
    [allSongs, selectedSongId]
  );

  const activeConfigId = selectedSong?.id ?? DEFAULT_CONFIG_KEY;
  const activeConfig = useMemo(
    () => getMidiSongConfig(midiConfigs, activeConfigId),
    [midiConfigs, activeConfigId]
  );
  const { baseNote, autoFit48, loop, speed, transpose } = activeConfig;

  const midiConfigsRef = useRef(midiConfigs);
  midiConfigsRef.current = midiConfigs;
  const slicerSettingsRef = useRef(slicerSettings);
  slicerSettingsRef.current = slicerSettings;
  const slicer2SettingsRef = useRef(slicer2Settings);
  slicer2SettingsRef.current = slicer2Settings;

  const updateActiveSongConfig = useCallback(
    (patch: Partial<MidiSongConfig>) => {
      setMidiConfigs((prev) => {
        const next = updateMidiSongConfig(prev, activeConfigId, patch);
        saveMidiConfigsToStorage(next);
        return next;
      });
    },
    [activeConfigId]
  );

  const effectiveBpm = useMemo(() => {
    const base = Math.max(20, selectedSong?.bpm ?? 120);
    return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(base * speed)));
  }, [selectedSong, speed]);

  const handleSetBpm = useCallback(
    (nextBpm: number) => {
      if (!Number.isFinite(nextBpm)) return;
      const base = Math.max(20, selectedSong?.bpm ?? 120);
      const clampedBpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(nextBpm)));
      const nextSpeed = Math.max(0.25, Math.min(4, clampedBpm / base));
      teloletEngine.setSpeed(nextSpeed);
      updateActiveSongConfig({ speed: nextSpeed });
    },
    [selectedSong, updateActiveSongConfig]
  );

  const [bpmDraft, setBpmDraft] = useState<string>(() =>
    String(BUILT_IN_MIDI_SONGS[0]?.bpm ?? 120)
  );
  const [editingBpm, setEditingBpm] = useState(false);

  const isCustomSpeed = Math.abs(speed - 1) > 0.005;
  const effectiveDurationSec = selectedSong ? selectedSong.durationSec / Math.max(0.25, speed) : 0;

  const effectiveSlicer1Settings = useMemo<SlicerSettings>(
    () => ({
      ...slicerSettings,
      baseNoteMode: activeConfig.slicer1BaseNoteMode === 'custom' ? 'custom' : 'same',
      customBaseNote: activeConfig.slicer1CustomBaseNote ?? baseNote,
    }),
    [slicerSettings, activeConfig.slicer1BaseNoteMode, activeConfig.slicer1CustomBaseNote, baseNote]
  );
  const effectiveSlicer2Settings = useMemo<SlicerSettings>(
    () => ({
      ...slicer2Settings,
      baseNoteMode: activeConfig.slicer2BaseNoteMode ?? 'same',
      customBaseNote: activeConfig.slicer2CustomBaseNote ?? baseNote,
    }),
    [slicer2Settings, activeConfig.slicer2BaseNoteMode, activeConfig.slicer2CustomBaseNote, baseNote]
  );

  const activeNoteSet = useMemo(() => new Set(snapshot.activeNotes), [snapshot.activeNotes]);
  const slicer1BaseNote = useMemo(
    () =>
      resolveSlicerSlotBaseNote(
        baseNote,
        0,
        effectiveSlicer1Settings.baseNoteMode === 'custom' ? 'custom' : 'same',
        effectiveSlicer1Settings.customBaseNote ?? baseNote
      ),
    [baseNote, effectiveSlicer1Settings.baseNoteMode, effectiveSlicer1Settings.customBaseNote]
  );
  const slicer2BaseNote = useMemo(
    () =>
      resolveSlicerSlotBaseNote(
        baseNote,
        effectiveSlicer1Settings.slices.length,
        effectiveSlicer2Settings.baseNoteMode ?? 'same',
        effectiveSlicer2Settings.customBaseNote ?? baseNote,
        slicer1BaseNote
      ),
    [
      baseNote,
      effectiveSlicer1Settings.slices.length,
      effectiveSlicer2Settings.baseNoteMode,
      effectiveSlicer2Settings.customBaseNote,
      slicer1BaseNote,
    ]
  );
  const slicer1SlotActive =
    voiceMode === 'slicer' &&
    slicerSampleData.samples !== null &&
    slicerSettings.slices.length > 0 &&
    slicerSettings.enabled !== false;
  const slicer2SlotActive =
    voiceMode === 'slicer' &&
    slicer2SampleData.samples !== null &&
    slicer2Settings.slices.length > 0 &&
    slicer2Settings.enabled !== false;
  const combinedSlicerRange = useMemo(
    () =>
      getCombinedSlicerRange(
        { active: slicer1SlotActive, baseNote: slicer1BaseNote, count: slicerSettings.slices.length },
        { active: slicer2SlotActive, baseNote: slicer2BaseNote, count: slicer2Settings.slices.length },
        baseNote,
        TELOLET_KEY_COUNT
      ),
    [
      slicer1SlotActive,
      slicer1BaseNote,
      slicerSettings.slices.length,
      slicer2SlotActive,
      slicer2BaseNote,
      slicer2Settings.slices.length,
      baseNote,
    ]
  );
  const activeKeyCount =
    slicer1SlotActive || slicer2SlotActive
      ? combinedSlicerRange.keyCount
      : TELOLET_KEY_COUNT;

  const showNotice = useCallback((message: string, type: 'error' | 'info' = 'info') => {
    setNotice({ type, message });
  }, []);

  // Sync audio controls into telolet engine
  useEffect(() => {
    teloletEngine.setVolume(volume, muted);
  }, [volume, muted]);

  useEffect(() => {
    teloletEngine.setOutputDevice(outputDeviceId);
  }, [outputDeviceId]);

  useEffect(() => {
    teloletEngine.setRangeSettings(baseNote, autoFit48);
  }, [baseNote, autoFit48]);

  // Keep per-MIDI configuration map persisted in localStorage
  useEffect(() => {
    saveMidiConfigsToStorage(midiConfigs);
  }, [midiConfigs]);

  useEffect(() => {
    teloletEngine.setTranspose(transpose);
  }, [transpose]);

  useEffect(() => {
    teloletEngine.setLoop(loop);
  }, [loop]);

  useEffect(() => {
    teloletEngine.setSpeed(speed);
  }, [speed]);

  useEffect(() => {
    teloletEngine.setVoiceMode(voiceMode);
  }, [voiceMode]);

  useEffect(() => {
    teloletEngine.setSlicerSettings(effectiveSlicer1Settings, 0);
  }, [effectiveSlicer1Settings]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(SLICER_STORAGE_KEY, JSON.stringify(slicerSettings));
      } catch {
        // Ignore storage errors
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [slicerSettings]);

  useEffect(() => {
    teloletEngine.setSlicerSettings(effectiveSlicer2Settings, 1);
  }, [effectiveSlicer2Settings]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(SLICER2_STORAGE_KEY, JSON.stringify(slicer2Settings));
      } catch {
        // Ignore storage errors
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [slicer2Settings]);

  useEffect(() => {
    teloletEngine.setOnUpdate((next) => setSnapshot(next));
    return () => {
      teloletEngine.setOnUpdate(null);
    };
  }, []);

  // Load saved MIDI files and horn samples from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;

    getAllMidiRecords().then((records) => {
      if (cancelled || records.length === 0) return;
      const songs = records
        .map((r) => r.song)
        .sort((a, b) => a.addedAt - b.addedAt);
      setCustomMidis(songs);
      const savedId = loadSelectedMidiIdFromStorage();
      const restoredSong =
        (savedId ? songs.find((s) => s.id === savedId) : undefined) ?? songs[0] ?? null;
      if (restoredSong) {
        setSelectedSongId((prev) => {
          const targetId = prev && songs.some((s) => s.id === prev) ? prev : restoredSong.id;
          const targetSong = songs.find((s) => s.id === targetId) ?? restoredSong;
          const targetCfg = getMidiSongConfig(midiConfigsRef.current, targetSong.id);
          saveSelectedMidiIdToStorage(targetSong.id);
          setSelectedKeyForAssign(targetCfg.baseNote);
          setSnapshot((snap) => ({
            ...snap,
            durationSec: targetSong.durationSec,
          }));
          teloletEngine.setRangeSettings(targetCfg.baseNote, targetCfg.autoFit48);
          teloletEngine.setTranspose(targetCfg.transpose);
          teloletEngine.setLoop(targetCfg.loop);
          teloletEngine.setSpeed(targetCfg.speed);
          const focusNote =
            targetCfg.slicer1BaseNoteMode === 'custom'
              ? (targetCfg.slicer1CustomBaseNote ?? targetCfg.baseNote)
              : targetCfg.baseNote;
          requestAnimationFrame(() => scrollToNote(focusNote, 'auto'));
          return targetSong.id;
        });
      }
    });

    getAllHornSampleRecords().then(async (records) => {
      if (cancelled || records.length === 0) return;
      const noteMap: Record<number, HornSampleMeta> = {};
      for (const rec of records) {
        if (rec.meta.id === 'primary') {
          try {
            await teloletEngine.loadPrimarySampleFromBlob(rec.blob, rec.meta.rootNote, 'slicer');
            const info = teloletEngine.getPrimarySampleInfo();
            if (!cancelled) {
              setPrimarySample(rec.meta);
              if (info) {
                setSlicerSampleData({
                  name: rec.meta.fileName,
                  durationSec: info.durationSec,
                  sampleRate: info.sampleRate,
                  samples: info.samples,
                });
                setSlicerSettings((prev) =>
                  prev.slices.length > 0
                    ? prev
                    : {
                        ...prev,
                        slices: detectTransientSlices(
                          info.samples,
                          info.sampleRate,
                          prev.sensitivity,
                          MAX_SLICES
                        ),
                      }
                );
              }
            }
          } catch {
            // Skip unreadable legacy blob
          }
        } else if (rec.meta.id === 'slicer-2') {
          try {
            await teloletEngine.loadSampleToSlot(1, rec.blob, rec.meta.rootNote, 'slicer');
            const info = teloletEngine.getSlicerSampleInfo(1);
            if (!cancelled) {
              setSlicer2Sample(rec.meta);
              if (info) {
                setSlicer2SampleData({
                  name: rec.meta.fileName,
                  durationSec: info.durationSec,
                  sampleRate: info.sampleRate,
                  samples: info.samples,
                });
                setSlicer2Settings((prev) =>
                  prev.slices.length > 0
                    ? prev
                    : {
                        ...prev,
                        slices: detectTransientSlices(
                          info.samples,
                          info.sampleRate,
                          prev.sensitivity,
                          MAX_SLICES
                        ),
                      }
                );
              }
            }
          } catch {
            // Skip unreadable Slicer 2 blob
          }
        } else if (typeof rec.meta.targetNote === 'number') {
          try {
            await teloletEngine.loadPerNoteSampleFromBlob(rec.meta.targetNote, rec.blob);
            noteMap[rec.meta.targetNote] = rec.meta;
          } catch {
            // Skip unreadable blob
          }
        }
      }
      if (!cancelled) {
        setPerNoteSamples(noteMap);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Build full chromatic piano roll C-1 (0) to C8 (108) — 109 keys (64 white, 45 black)
  const keyboardLayout = useMemo(() => {
    const whiteKeys: number[] = [];
    const whiteIndexByNote = new Map<number, number>();
    const blackKeys: Array<{ note: number; afterWhiteIndex: number }> = [];
    for (let n = PIANO_MIN_NOTE; n <= PIANO_MAX_NOTE; n++) {
      if (isBlackKey(n)) {
        blackKeys.push({ note: n, afterWhiteIndex: whiteKeys.length - 1 });
      } else {
        whiteIndexByNote.set(n, whiteKeys.length);
        whiteKeys.push(n);
      }
    }
    return { whiteKeys, blackKeys, whiteIndexByNote, notes: FULL_PIANO_NOTES };
  }, []);

  const scrollToNote = useCallback(
    (note: number, behavior: ScrollBehavior = 'smooth') => {
      const container = pianoScrollRef.current;
      if (!container) return;
      const clamped = Math.max(PIANO_MIN_NOTE, Math.min(PIANO_MAX_NOTE, note));
      const nearestWhite = isBlackKey(clamped) ? clamped - 1 : clamped;
      const whiteIdx = keyboardLayout.whiteIndexByNote.get(nearestWhite) ?? 0;
      const totalWhite = keyboardLayout.whiteKeys.length;
      const ratio = whiteIdx / Math.max(1, totalWhite);
      const targetX =
        ratio * container.scrollWidth - container.clientWidth * 0.28;
      container.scrollTo({
        left: Math.max(0, Math.min(container.scrollWidth - container.clientWidth, targetX)),
        behavior,
      });
    },
    [keyboardLayout]
  );

  // Center the initial first piano note on mount
  useEffect(() => {
    scrollToNote(baseNote, 'auto');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyConfigToEngine = useCallback((cfg: MidiSongConfig) => {
    teloletEngine.setRangeSettings(cfg.baseNote, cfg.autoFit48);
    teloletEngine.setTranspose(cfg.transpose);
    teloletEngine.setLoop(cfg.loop);
    teloletEngine.setSpeed(cfg.speed);
    teloletEngine.setSlicerSettings(
      {
        ...slicerSettingsRef.current,
        baseNoteMode: cfg.slicer1BaseNoteMode === 'custom' ? 'custom' : 'same',
        customBaseNote: cfg.slicer1CustomBaseNote ?? cfg.baseNote,
      },
      0
    );
    teloletEngine.setSlicerSettings(
      {
        ...slicer2SettingsRef.current,
        baseNoteMode: cfg.slicer2BaseNoteMode ?? 'same',
        customBaseNote: cfg.slicer2CustomBaseNote ?? cfg.baseNote,
      },
      1
    );
  }, []);

  const handleChangeBaseNote = useCallback(
    (nextNote: number) => {
      const clamped = Math.max(PIANO_MIN_NOTE, Math.min(PIANO_MAX_NOTE, nextNote));
      updateActiveSongConfig({
        baseNote: clamped,
        ...(!slicer2SlotActive ? { slicer1BaseNoteMode: 'same' } : {}),
      });
      setSelectedKeyForAssign(clamped);
      setPickingFirstNoteTarget(null);
      scrollToNote(clamped, 'smooth');
    },
    [scrollToNote, slicer2SlotActive, updateActiveSongConfig]
  );

  const handleChangeSlicer1Settings = useCallback(
    (next: SlicerSettings) => {
      const nextMode = next.baseNoteMode === 'custom' ? 'custom' : 'same';
      const nextCustom = next.customBaseNote ?? baseNote;
      const curMode = activeConfig.slicer1BaseNoteMode === 'custom' ? 'custom' : 'same';
      const curCustom = activeConfig.slicer1CustomBaseNote ?? baseNote;
      if (nextMode !== curMode || (nextMode === 'custom' && nextCustom !== curCustom)) {
        updateActiveSongConfig({
          slicer1BaseNoteMode: nextMode,
          slicer1CustomBaseNote: nextCustom,
          ...(!slicer2SlotActive && nextMode === 'custom' ? { baseNote: nextCustom } : {}),
        });
      }
      setSlicerSettings(next);
    },
    [
      activeConfig.slicer1BaseNoteMode,
      activeConfig.slicer1CustomBaseNote,
      baseNote,
      slicer2SlotActive,
      updateActiveSongConfig,
    ]
  );

  const handleChangeSlicer2Settings = useCallback(
    (next: SlicerSettings) => {
      const nextMode = next.baseNoteMode ?? 'same';
      const nextCustom = next.customBaseNote ?? baseNote;
      const curMode = activeConfig.slicer2BaseNoteMode ?? 'same';
      const curCustom = activeConfig.slicer2CustomBaseNote ?? baseNote;
      if (nextMode !== curMode || (nextMode === 'custom' && nextCustom !== curCustom)) {
        updateActiveSongConfig({
          slicer2BaseNoteMode: nextMode,
          slicer2CustomBaseNote: nextCustom,
        });
      }
      setSlicer2Settings(next);
    },
    [
      activeConfig.slicer2BaseNoteMode,
      activeConfig.slicer2CustomBaseNote,
      baseNote,
      updateActiveSongConfig,
    ]
  );

  const handlePlayPause = async () => {
    if (!selectedSong) return;
    if (snapshot.isPlaying) {
      teloletEngine.pauseSong();
    } else {
      onStopSoundboard();
      const offset =
        snapshot.positionSec > 0 && snapshot.positionSec < selectedSong.durationSec - 0.1
          ? snapshot.positionSec
          : 0;
      await teloletEngine.playSong(selectedSong, offset);
    }
  };

  const handlePlayStop = async () => {
    if (!selectedSong) return;
    if (snapshot.isPlaying || snapshot.isPaused) {
      teloletEngine.stopSong(true);
    } else {
      onStopSoundboard();
      const offset =
        snapshot.positionSec > 0 && snapshot.positionSec < selectedSong.durationSec - 0.1
          ? snapshot.positionSec
          : 0;
      await teloletEngine.playSong(selectedSong, offset);
    }
  };

  const handlePause = async () => {
    if (!selectedSong) return;
    if (snapshot.isPlaying) {
      teloletEngine.pauseSong();
    } else if (snapshot.isPaused) {
      onStopSoundboard();
      const offset =
        snapshot.positionSec > 0 && snapshot.positionSec < selectedSong.durationSec - 0.1
          ? snapshot.positionSec
          : 0;
      await teloletEngine.playSong(selectedSong, offset);
    }
  };

  const handleSelectSong = (song: MidiSong) => {
    teloletEngine.stopSong(true);
    const nextCfg = getMidiSongConfig(midiConfigsRef.current, song.id);
    applyConfigToEngine(nextCfg);
    saveSelectedMidiIdToStorage(song.id);
    setEditingBpm(false);
    setPickingFirstNoteTarget(null);
    setSelectedKeyForAssign(nextCfg.baseNote);
    setSelectedSongId(song.id);
    const focusNote =
      nextCfg.slicer1BaseNoteMode === 'custom'
        ? (nextCfg.slicer1CustomBaseNote ?? nextCfg.baseNote)
        : nextCfg.baseNote;
    scrollToNote(focusNote, 'smooth');
    setSnapshot({
      isPlaying: false,
      isPaused: false,
      positionSec: 0,
      durationSec: song.durationSec,
      activeNotes: [],
      activeSliceIndices: [],
      activeSliceIndices2: [],
    });
  };

  const handleUploadMidi = async (file: File | null) => {
    if (!file) return;
    const check = validateMidiFile(file);
    if (!check.valid) {
      showNotice(check.error ?? 'Invalid MIDI file.', 'error');
      return;
    }

    try {
      const bytes = await file.arrayBuffer();
      const parsed = parseMidiArrayBuffer(bytes, deriveNameFromFileName(file.name));
      const newSong: MidiSong = {
        ...parsed,
        id: `midi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        source: 'custom',
        fileName: file.name,
        fileSize: file.size,
        addedAt: Date.now(),
      };
      await saveMidiRecord({ song: newSong, bytes });
      teloletEngine.stopSong(true);
      const isFirstSong = allSongs.length === 0;
      const defaultCfg = midiConfigsRef.current[DEFAULT_CONFIG_KEY];
      let nextCfg = getMidiSongConfig(midiConfigsRef.current, newSong.id);
      if (isFirstSong && defaultCfg && isConfigDifferentFromDefault(defaultCfg)) {
        nextCfg = { ...defaultCfg };
        setMidiConfigs((prev) => {
          const updated = updateMidiSongConfig(prev, newSong.id, defaultCfg);
          saveMidiConfigsToStorage(updated);
          return updated;
        });
      }
      applyConfigToEngine(nextCfg);
      saveSelectedMidiIdToStorage(newSong.id);
      setEditingBpm(false);
      setPickingFirstNoteTarget(null);
      setSelectedKeyForAssign(nextCfg.baseNote);
      setCustomMidis((prev) => [...prev, newSong]);
      setSelectedSongId(newSong.id);
      const focusNote =
        nextCfg.slicer1BaseNoteMode === 'custom'
          ? (nextCfg.slicer1CustomBaseNote ?? nextCfg.baseNote)
          : nextCfg.baseNote;
      scrollToNote(focusNote, 'smooth');
      setSnapshot({
        isPlaying: false,
        isPaused: false,
        positionSec: 0,
        durationSec: newSong.durationSec,
        activeNotes: [],
        activeSliceIndices: [],
        activeSliceIndices2: [],
      });
      showNotice(`Loaded MIDI "${newSong.name}" (${newSong.noteCount} notes).`);
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Could not read this MIDI file.',
        'error'
      );
    }
  };

  const handleDeleteMidi = async (song: MidiSong) => {
    try {
      await deleteMidiRecord(song.id);
      const remainingCustom = customMidis.filter((s) => s.id !== song.id);
      setCustomMidis(remainingCustom);
      const nextConfigs = removeMidiSongConfig(midiConfigsRef.current, song.id);
      setMidiConfigs(nextConfigs);
      saveMidiConfigsToStorage(nextConfigs);
      if (selectedSongId === song.id) {
        teloletEngine.stopSong(true);
        const fallbackSong = BUILT_IN_MIDI_SONGS[0] ?? remainingCustom[0] ?? null;
        const fallbackCfg = getMidiSongConfig(
          nextConfigs,
          fallbackSong?.id ?? DEFAULT_CONFIG_KEY
        );
        applyConfigToEngine(fallbackCfg);
        saveSelectedMidiIdToStorage(fallbackSong?.id ?? null);
        setEditingBpm(false);
        setPickingFirstNoteTarget(null);
        setSelectedKeyForAssign(fallbackCfg.baseNote);
        setSelectedSongId(fallbackSong?.id ?? null);
        setSnapshot({
          isPlaying: false,
          isPaused: false,
          positionSec: 0,
          durationSec: fallbackSong?.durationSec ?? 0,
          activeNotes: [],
          activeSliceIndices: [],
          activeSliceIndices2: [],
        });
        scrollToNote(fallbackCfg.baseNote, 'smooth');
      }
      showNotice(`Removed "${song.name}".`);
    } catch {
      showNotice('Could not delete MIDI file.', 'error');
    }
  };

  const handleUploadPrimarySample = async (file: File | null) => {
    if (!file) return;
    try {
      const durationSec = await teloletEngine.loadPrimarySampleFromBlob(file, 60, 'slicer');
      const meta: HornSampleMeta = {
        id: 'primary',
        fileName: file.name,
        fileSize: file.size,
        durationSec,
        rootNote: 60,
        addedAt: Date.now(),
      };
      await saveHornSampleRecord({ meta, blob: file });
      const info = teloletEngine.getPrimarySampleInfo();
      setPrimarySample(meta);
      setVoiceMode('slicer');
      let newSliceCount = 0;
      if (info) {
        setSlicerSampleData({
          name: file.name,
          durationSec: info.durationSec,
          sampleRate: info.sampleRate,
          samples: info.samples,
        });
        const detected = detectTransientSlices(
          info.samples,
          info.sampleRate,
          slicerSettings.sensitivity,
          MAX_SLICES
        );
        const autoSlices =
          detected.length >= 1
            ? detected
            : createEqualSlices(info.durationSec, 1);
        newSliceCount = autoSlices.length;
        setSlicerSettings((prev) => ({ ...prev, slices: autoSlices }));
      }
      showNotice(
        `Detected ${newSliceCount} horn ${newSliceCount === 1 ? 'note' : 'notes'} (silent pauses skipped). Drag markers to fine-tune.`
      );
    } catch {
      showNotice('Could not decode this audio sample. Try an MP3, WAV, OGG, or M4A file.', 'error');
    }
  };

  const handleLoadDemoStrip = async () => {
    try {
      await teloletEngine.loadDemo48NoteStrip();
      const info = teloletEngine.getPrimarySampleInfo();
      if (!info) return;
      const detected = detectTransientSlices(
        info.samples,
        info.sampleRate,
        slicerSettings.sensitivity,
        MAX_SLICES
      );
      setVoiceMode('slicer');
      setSlicerSampleData({
        name: 'Demo 48-Note Telolet Strip',
        durationSec: info.durationSec,
        sampleRate: info.sampleRate,
        samples: info.samples,
      });
      setSlicerSettings((prev) => ({ ...prev, slices: detected }));
      showNotice(`Loaded demo strip with ${detected.length} trimmed horn notes (silent pauses skipped).`);
    } catch {
      showNotice('Could not generate the demo 48-note horn strip.', 'error');
    }
  };

  const handleClearPrimarySample = async () => {
    teloletEngine.clearSlicerSample(0);
    setPrimarySample(null);
    setSlicerSampleData({ name: null, durationSec: 0, sampleRate: 44100, samples: null });
    setSlicerSettings((prev) => ({ ...prev, slices: [] }));
    await deleteHornSampleRecord('primary').catch(() => {});
    if (!teloletEngine.hasSlicerSample(1)) {
      setVoiceMode('built-in');
      showNotice('Switched back to built-in Supersaw.');
    } else {
      showNotice('Removed Slicer 1 strip. Slicer 2 remains active.');
    }
  };

  const handleUploadSlicer2Sample = async (file: File | null) => {
    if (!file) return;
    try {
      const durationSec = await teloletEngine.loadSampleToSlot(1, file, 60, 'slicer');
      const meta: HornSampleMeta = {
        id: 'slicer-2',
        fileName: file.name,
        fileSize: file.size,
        durationSec,
        rootNote: 60,
        addedAt: Date.now(),
      };
      await saveHornSampleRecord({ meta, blob: file });
      const info = teloletEngine.getSlicerSampleInfo(1);
      setSlicer2Sample(meta);
      setVoiceMode('slicer');
      let newSliceCount = 0;
      if (info) {
        setSlicer2SampleData({
          name: file.name,
          durationSec: info.durationSec,
          sampleRate: info.sampleRate,
          samples: info.samples,
        });
        const detected = detectTransientSlices(
          info.samples,
          info.sampleRate,
          slicer2Settings.sensitivity,
          MAX_SLICES
        );
        const autoSlices =
          detected.length >= 1 ? detected : createEqualSlices(info.durationSec, 1);
        newSliceCount = autoSlices.length;
        setSlicer2Settings((prev) => ({ ...prev, enabled: true, slices: autoSlices }));
      }
      showNotice(
        `Slicer 2: detected ${newSliceCount} horn ${newSliceCount === 1 ? 'note' : 'notes'} (silent pauses skipped).`
      );
    } catch {
      showNotice('Could not decode this audio sample for Slicer 2. Try MP3, WAV, OGG, or M4A.', 'error');
    }
  };

  const handleLoadDemoStrip2 = async () => {
    try {
      await teloletEngine.loadDemo48NoteStrip(1);
      const info = teloletEngine.getSlicerSampleInfo(1);
      if (!info) return;
      const detected = detectTransientSlices(
        info.samples,
        info.sampleRate,
        slicer2Settings.sensitivity,
        MAX_SLICES
      );
      setVoiceMode('slicer');
      setSlicer2SampleData({
        name: 'Demo 48-Note Telolet Strip 2',
        durationSec: info.durationSec,
        sampleRate: info.sampleRate,
        samples: info.samples,
      });
      setSlicer2Settings((prev) => ({ ...prev, enabled: true, slices: detected }));
      showNotice(`Loaded Demo Strip 2 with ${detected.length} trimmed horn notes.`);
    } catch {
      showNotice('Could not generate the demo horn strip for Slicer 2.', 'error');
    }
  };

  const handleClearSlicer2Sample = async () => {
    teloletEngine.clearSlicerSample(1);
    setSlicer2Sample(null);
    setSlicer2SampleData({ name: null, durationSec: 0, sampleRate: 44100, samples: null });
    setSlicer2Settings((prev) => ({ ...prev, slices: [] }));
    await deleteHornSampleRecord('slicer-2').catch(() => {});
    if (!teloletEngine.hasSlicerSample(0)) {
      setVoiceMode('built-in');
      showNotice('Removed Slicer 2 and switched back to built-in Supersaw.');
    } else {
      showNotice('Removed Slicer 2 strip.');
    }
  };

  const handleUploadSingleNoteSample = async (note: number, file: File | null) => {
    if (!file) return;
    try {
      const durationSec = await teloletEngine.loadPerNoteSampleFromBlob(note, file);
      const meta: HornSampleMeta = {
        id: `note-${note}`,
        fileName: file.name,
        fileSize: file.size,
        durationSec,
        rootNote: note,
        targetNote: note,
        addedAt: Date.now(),
      };
      await saveHornSampleRecord({ meta, blob: file });
      setPerNoteSamples((prev) => ({ ...prev, [note]: meta }));
      showNotice(`Assigned "${file.name}" to key ${midiNoteToName(note)}.`);
    } catch {
      showNotice(`Could not decode "${file.name}".`, 'error');
    }
  };

  const handleBatchUploadNoteSamples = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const sorted = Array.from(fileList)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .slice(0, TELOLET_KEY_COUNT);

    let loaded = 0;
    const additions: Record<number, HornSampleMeta> = {};

    for (let i = 0; i < sorted.length; i++) {
      const file = sorted[i];
      const targetNote = baseNote + i;
      try {
        const durationSec = await teloletEngine.loadPerNoteSampleFromBlob(targetNote, file);
        const meta: HornSampleMeta = {
          id: `note-${targetNote}`,
          fileName: file.name,
          fileSize: file.size,
          durationSec,
          rootNote: targetNote,
          targetNote,
          addedAt: Date.now(),
        };
        await saveHornSampleRecord({ meta, blob: file });
        additions[targetNote] = meta;
        loaded++;
      } catch {
        // Skip unreadable file
      }
    }

    if (loaded > 0) {
      setPerNoteSamples((prev) => ({ ...prev, ...additions }));
      showNotice(
        `Mapped ${loaded} horn ${loaded === 1 ? 'sample' : 'samples'} from ${midiNoteToName(baseNote)} to ${midiNoteToName(baseNote + loaded - 1)}.`
      );
    } else {
      showNotice('None of the selected files could be decoded as audio.', 'error');
    }
  };

  const handleClearSingleNoteSample = async (note: number) => {
    teloletEngine.removePerNoteSample(note);
    setPerNoteSamples((prev) => {
      const next = { ...prev };
      delete next[note];
      return next;
    });
    await deleteHornSampleRecord(`note-${note}`).catch(() => {});
  };

  const handleKeyDownPress = async (note: number, isPlayable: boolean) => {
    if (pickingFirstNoteTarget) {
      if (pickingFirstNoteTarget === 'slicer1') {
        updateActiveSongConfig({
          slicer1BaseNoteMode: 'custom',
          slicer1CustomBaseNote: note,
          ...(!slicer2SlotActive ? { baseNote: note } : {}),
        });
        setSelectedKeyForAssign(note);
        setPickingFirstNoteTarget(null);
        scrollToNote(note, 'smooth');
        showNotice(`Slicer 1 first note set to ${midiNoteToName(note)}${selectedSong ? ` for "${selectedSong.name}"` : ''}.`);
      } else if (pickingFirstNoteTarget === 'slicer2') {
        updateActiveSongConfig({
          slicer2BaseNoteMode: 'custom',
          slicer2CustomBaseNote: note,
        });
        setPickingFirstNoteTarget(null);
        scrollToNote(note, 'smooth');
        showNotice(`Slicer 2 first note set to ${midiNoteToName(note)}${selectedSong ? ` for "${selectedSong.name}"` : ''}.`);
      } else {
        handleChangeBaseNote(note);
        showNotice(`First piano note set to ${midiNoteToName(note)}${selectedSong ? ` for "${selectedSong.name}"` : ''}.`);
      }
      return;
    }
    if (assignMode) {
      setSelectedKeyForAssign(note);
    }
    if (!isPlayable) return;
    if (pressedKeysRef.current.has(note)) return;
    pressedKeysRef.current.add(note);

    const voice = await teloletEngine.triggerManualNoteDown(
      note,
      () => !pressedKeysRef.current.has(note)
    );
    if (!voice) return;
    if (!pressedKeysRef.current.has(note)) {
      teloletEngine.releaseManualNote(voice);
      return;
    }
    heldVoicesRef.current.set(note, voice);
  };

  const handleKeyUpRelease = useCallback((note: number) => {
    pressedKeysRef.current.delete(note);
    const voice = heldVoicesRef.current.get(note);
    if (voice !== undefined) {
      heldVoicesRef.current.delete(note);
      teloletEngine.releaseManualNote(voice);
    }
  }, []);

  const releaseAllHeldKeys = useCallback(() => {
    pressedKeysRef.current.clear();
    for (const [, voice] of heldVoicesRef.current.entries()) {
      teloletEngine.releaseManualNote(voice);
    }
    heldVoicesRef.current.clear();
  }, []);

  useEffect(() => {
    window.addEventListener('pointerup', releaseAllHeldKeys);
    window.addEventListener('pointercancel', releaseAllHeldKeys);
    window.addEventListener('blur', releaseAllHeldKeys);
    return () => {
      window.removeEventListener('pointerup', releaseAllHeldKeys);
      window.removeEventListener('pointercancel', releaseAllHeldKeys);
      window.removeEventListener('blur', releaseAllHeldKeys);
      releaseAllHeldKeys();
      for (const timer of remoteTriggerTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      remoteTriggerTimersRef.current.clear();
      for (const voice of remoteHeldVoicesRef.current.values()) {
        teloletEngine.releaseManualNote(voice);
      }
      remoteHeldVoicesRef.current.clear();
    };
  }, [releaseAllHeldKeys]);

  const playableNotes = useMemo<number[]>(() => {
    const notes: number[] = [];
    const activeS1Base = slicer1SlotActive ? slicer1BaseNote : baseNote;
    const s1End = Math.min(
      PIANO_MAX_NOTE,
      activeS1Base + (slicer1SlotActive ? slicerSettings.slices.length : TELOLET_KEY_COUNT) - 1
    );
    const s2End = Math.min(
      PIANO_MAX_NOTE,
      slicer2BaseNote + Math.max(1, slicer2Settings.slices.length) - 1
    );
    for (let note = 0; note <= PIANO_MAX_NOTE; note++) {
      const hasCustom = Boolean(perNoteSamples[note]);
      const inSlicer1 = slicer1SlotActive
        ? note >= slicer1BaseNote && note <= s1End
        : !slicer2SlotActive && note >= baseNote && note <= s1End;
      const inSlicer2 = slicer2SlotActive && note >= slicer2BaseNote && note <= s2End;
      if (inSlicer1 || inSlicer2 || hasCustom) {
        notes.push(note);
      }
    }
    return notes;
  }, [
    slicer1SlotActive,
    slicer1BaseNote,
    slicerSettings.slices.length,
    slicer2SlotActive,
    slicer2BaseNote,
    slicer2Settings.slices.length,
    baseNote,
    perNoteSamples,
  ]);

  const remoteStatePayload = useMemo<RemoteStatePayload>(
    () => ({
      selectedSongId: selectedSong?.id ?? null,
      songName: selectedSong?.name ?? null,
      isPlaying: snapshot.isPlaying,
      isPaused: snapshot.isPaused,
      positionSec: snapshot.positionSec,
      durationSec: snapshot.durationSec,
      bpm: effectiveBpm,
      baseBpm: selectedSong?.bpm ?? 120,
      speed,
      transpose,
      loop,
      baseNote,
      autoFit48,
      voiceMode,
      volume,
      muted,
      activeNotes: snapshot.activeNotes,
      playableNotes,
      sliceCount: activeKeyCount,
      hasSlicerSample: slicerSampleData.samples !== null || slicer2SampleData.samples !== null,
      songs: allSongs.map((s) => ({
        id: s.id,
        name: s.name,
        bpm: s.bpm,
        durationSec: s.durationSec,
        noteCount: s.noteCount,
        minNote: s.minNote,
        maxNote: s.maxNote,
      })),
      eq: {
        enabled: fxSettings.eq.enabled,
        masterLevelDb: fxSettings.eq.masterLevelDb,
      },
      reverb: {
        enabled: fxSettings.reverb.enabled,
        wetPct: fxSettings.reverb.wetPct,
        decaySec: fxSettings.reverb.decaySec,
      },
    }),
    [
      selectedSong,
      snapshot.isPlaying,
      snapshot.isPaused,
      snapshot.positionSec,
      snapshot.durationSec,
      snapshot.activeNotes,
      playableNotes,
      effectiveBpm,
      speed,
      transpose,
      loop,
      baseNote,
      autoFit48,
      voiceMode,
      volume,
      muted,
      activeKeyCount,
      slicerSampleData.samples,
      slicer2SampleData.samples,
      allSongs,
      fxSettings.eq.enabled,
      fxSettings.eq.masterLevelDb,
      fxSettings.reverb.enabled,
      fxSettings.reverb.wetPct,
      fxSettings.reverb.decaySec,
    ]
  );

  useEffect(() => {
    remoteBridgeClient.sendState(remoteStatePayload);
  }, [remoteStatePayload]);

  const remoteCommandHandlerRef = useRef<(cmd: RemoteCommand) => void>(() => {});
  remoteCommandHandlerRef.current = (cmd: RemoteCommand) => {
    const releaseRemoteNote = (note: number) => {
      const existingTimer = remoteTriggerTimersRef.current.get(note);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        remoteTriggerTimersRef.current.delete(note);
      }
      const held = remoteHeldVoicesRef.current.get(note);
      if (held !== undefined) {
        remoteHeldVoicesRef.current.delete(note);
        teloletEngine.releaseManualNote(held);
      }
    };

    const pressRemoteNote = async (note: number, durationMs?: number) => {
      releaseRemoteNote(note);
      let released = false;
      const voice = await teloletEngine.triggerManualNoteDown(note, () => released);
      if (!voice) return;
      remoteHeldVoicesRef.current.set(note, voice);
      if (durationMs !== undefined) {
        const timer = window.setTimeout(() => {
          released = true;
          releaseRemoteNote(note);
        }, durationMs);
        remoteTriggerTimersRef.current.set(note, timer);
      }
    };

    switch (cmd.action) {
      case 'getState':
        remoteBridgeClient.sendState(remoteStatePayload);
        break;
      case 'play': {
        if (!selectedSong) break;
        if (!snapshot.isPlaying) {
          onStopSoundboard();
          const offset =
            snapshot.positionSec > 0 && snapshot.positionSec < selectedSong.durationSec - 0.1
              ? snapshot.positionSec
              : 0;
          void teloletEngine.playSong(selectedSong, offset);
        }
        break;
      }
      case 'pause':
        if (snapshot.isPlaying) {
          teloletEngine.pauseSong();
        }
        break;
      case 'stop':
        teloletEngine.stopSong(true);
        break;
      case 'playStop':
        void handlePlayStop();
        break;
      case 'seek':
        if (selectedSong) {
          teloletEngine.seekTo(cmd.positionSec);
        }
        break;
      case 'setLoop':
        updateActiveSongConfig({ loop: cmd.loop });
        break;
      case 'selectSong': {
        const target = allSongs.find((s) => s.id === cmd.songId);
        if (target) {
          handleSelectSong(target);
        }
        break;
      }
      case 'setBpm':
        handleSetBpm(cmd.bpm);
        break;
      case 'setSpeed':
        teloletEngine.setSpeed(cmd.speed);
        updateActiveSongConfig({ speed: cmd.speed });
        break;
      case 'setTranspose':
        updateActiveSongConfig({ transpose: cmd.transpose });
        break;
      case 'setBaseNote':
        handleChangeBaseNote(cmd.baseNote);
        break;
      case 'setAutoFit48':
        updateActiveSongConfig({ autoFit48: cmd.autoFit48 });
        break;
      case 'setVoiceMode':
        setVoiceMode(cmd.voiceMode);
        break;
      case 'setVolume':
        onVolumeChange(cmd.volume);
        break;
      case 'setMuted':
        onSetMuted(cmd.muted);
        break;
      case 'toggleMute':
        onToggleMute();
        break;
      case 'setEqEnabled':
        onUpdateFx((prev) => ({ ...prev, eq: { ...prev.eq, enabled: cmd.enabled } }));
        break;
      case 'setReverbEnabled':
        onUpdateFx((prev) => ({ ...prev, reverb: { ...prev.reverb, enabled: cmd.enabled } }));
        break;
      case 'setReverbMix':
        onUpdateFx((prev) => ({
          ...prev,
          reverb: {
            ...prev.reverb,
            wetPct: cmd.wetPct,
            ...(cmd.decaySec !== undefined ? { decaySec: cmd.decaySec } : {}),
          },
        }));
        break;
      case 'noteOn':
        void pressRemoteNote(cmd.note);
        break;
      case 'noteOff':
        releaseRemoteNote(cmd.note);
        break;
      case 'triggerKey':
        void pressRemoteNote(cmd.note, cmd.durationMs ?? 320);
        break;
      case 'uploadMidi': {
        void (async () => {
          try {
            const binary = window.atob(cmd.dataBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            const arrayBuffer = bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength
            );
            const songTitle =
              cmd.name.trim() || deriveNameFromFileName(cmd.fileName || 'mobile.mid');
            const parsed = parseMidiArrayBuffer(arrayBuffer, songTitle);
            const newSong: MidiSong = {
              ...parsed,
              id: `midi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              source: 'custom',
              fileName: cmd.fileName || `${songTitle}.mid`,
              fileSize: bytes.byteLength,
              addedAt: Date.now(),
            };
            await saveMidiRecord({ song: newSong, bytes: arrayBuffer });
            teloletEngine.stopSong(true);
            const isFirstSong = allSongs.length === 0;
            const defaultCfg = midiConfigsRef.current[DEFAULT_CONFIG_KEY];
            let nextCfg = getMidiSongConfig(midiConfigsRef.current, newSong.id);
            if (isFirstSong && defaultCfg && isConfigDifferentFromDefault(defaultCfg)) {
              nextCfg = { ...defaultCfg };
              setMidiConfigs((prev) => {
                const updated = updateMidiSongConfig(prev, newSong.id, defaultCfg);
                saveMidiConfigsToStorage(updated);
                return updated;
              });
            }
            applyConfigToEngine(nextCfg);
            saveSelectedMidiIdToStorage(newSong.id);
            setEditingBpm(false);
            setPickingFirstNoteTarget(null);
            setSelectedKeyForAssign(nextCfg.baseNote);
            setCustomMidis((prev) => [...prev, newSong]);
            setSelectedSongId(newSong.id);
            scrollToNote(
              nextCfg.slicer1BaseNoteMode === 'custom'
                ? (nextCfg.slicer1CustomBaseNote ?? nextCfg.baseNote)
                : nextCfg.baseNote,
              'smooth'
            );
            setSnapshot({
              isPlaying: false,
              isPaused: false,
              positionSec: 0,
              durationSec: newSong.durationSec,
              activeNotes: [],
              activeSliceIndices: [],
              activeSliceIndices2: [],
            });
            showNotice(`Loaded mobile MIDI "${newSong.name}" (${newSong.noteCount} notes).`);
          } catch (err) {
            showNotice(
              err instanceof Error ? err.message : 'Could not import mobile MIDI file.',
              'error'
            );
          }
        })();
        break;
      }
    }
  };

  useEffect(() => {
    return remoteBridgeClient.subscribeCommands((cmd) => {
      remoteCommandHandlerRef.current(cmd);
    });
  }, []);

  const customKeyCount = Object.keys(perNoteSamples).length;

  return (
    <div className="space-y-5">
      {/* Hidden file inputs */}
      <input
        ref={midiInputRef}
        type="file"
        accept=".mid,.midi,audio/midi,audio/x-midi"
        onChange={(e) => {
          handleUploadMidi(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
        className="sr-only"
      />
      <input
        ref={primarySampleInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm"
        onChange={(e) => {
          handleUploadPrimarySample(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
        className="sr-only"
      />
      <input
        ref={slicer2SampleInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm"
        onChange={(e) => {
          handleUploadSlicer2Sample(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
        className="sr-only"
      />
      <input
        ref={noteSampleInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm"
        onChange={(e) => {
          handleUploadSingleNoteSample(selectedKeyForAssign, e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
        className="sr-only"
      />
      <input
        ref={batchInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm"
        onChange={(e) => {
          handleBatchUploadNoteSamples(e.target.files);
          e.target.value = '';
        }}
        className="sr-only"
      />

      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-sm ${
            notice.type === 'error'
              ? 'border-red-500/40 bg-red-500/10 text-red-200'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-100'
          }`}
        >
          <span>{notice.message}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-medium underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* MIDI Player Deck */}
      <section
        aria-label="Telolet MIDI player"
        className="rounded-xl border border-white/[0.08] bg-[#16191E] p-4 sm:p-6"
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <h1 className="font-display truncate text-2xl font-bold tracking-tight text-[#F4F5F7] sm:text-3xl">
              {selectedSong ? selectedSong.name : 'No MIDI Loaded'}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9CA3AF] sm:text-sm tabular-nums">
              {selectedSong ? (
                <>
                  <span>
                    {effectiveBpm} BPM
                    {isCustomSpeed && (
                      <span className="ml-1 text-[#6B7280]">(orig {selectedSong.bpm})</span>
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedSong.noteCount} notes</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Range {midiNoteToName(selectedSong.minNote)}–{midiNoteToName(selectedSong.maxNote)}
                  </span>
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  <span className="hidden sm:inline">Local MIDI</span>
                </>
              ) : (
                <span>Upload a .mid or .midi file to play through the 48-note keyboard and FX chain.</span>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => midiInputRef.current?.click()}
            className={`inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
              selectedSong
                ? 'border border-amber-500/40 bg-amber-500/10 font-medium text-amber-300 hover:bg-amber-500/20'
                : 'bg-amber-500 font-semibold text-[#0E1013] hover:bg-amber-400'
            }`}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Upload MIDI</span>
          </button>
        </div>

        {/* Detailed MIDI Piano Roll & Inspector Window */}
        <MidiRollWindow
          song={selectedSong}
          positionSec={snapshot.positionSec}
          isPlaying={snapshot.isPlaying}
          isPaused={snapshot.isPaused}
          activeNotes={snapshot.activeNotes}
          baseNote={slicer1SlotActive || slicer2SlotActive ? combinedSlicerRange.minNote : baseNote}
          activeKeyCount={activeKeyCount}
          transpose={transpose}
          autoFit48={autoFit48}
          speed={speed}
          effectiveBpm={effectiveBpm}
          effectiveDurationSec={effectiveDurationSec}
          onSeek={(timeSec) => teloletEngine.seekTo(timeSec)}
        />

        {/* Transport Controls Row */}
        <div className="mt-3 flex flex-col gap-3 border-t border-white/[0.06] pt-4 lg:flex-row lg:flex-nowrap lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
            <button
              type="button"
              onClick={handlePlayStop}
              disabled={!selectedSong}
              className={`inline-flex h-10 min-w-[108px] items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
                !selectedSong
                  ? 'bg-[#1D2128] text-[#4B5563] cursor-not-allowed'
                  : snapshot.isPlaying || snapshot.isPaused
                    ? 'border border-red-500/40 bg-red-500/15 text-red-200 hover:bg-red-500/25 focus-visible:outline-red-400'
                    : 'bg-amber-500 text-[#0E1013] hover:bg-amber-400 focus-visible:outline-amber-400'
              }`}
            >
              {snapshot.isPlaying || snapshot.isPaused ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Play MIDI</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePause}
              disabled={!snapshot.isPlaying && !snapshot.isPaused}
              aria-pressed={snapshot.isPaused}
              className={`inline-flex h-10 min-w-[96px] items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
                snapshot.isPaused
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  : snapshot.isPlaying
                    ? 'border-white/[0.08] bg-[#1D2128] text-[#E5E7EB] hover:border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-200'
                    : 'border-white/[0.06] bg-[#16191E] text-[#4B5563] cursor-not-allowed'
              }`}
            >
              {snapshot.isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>Pause</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => updateActiveSongConfig({ loop: !loop })}
              aria-pressed={loop}
              className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
                loop
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
              }`}
            >
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Loop</span>
            </button>

            <div className="flex items-center gap-1" role="group" aria-label="Adjustable BPM">
              <button
                type="button"
                onClick={() => {
                  setEditingBpm(false);
                  teloletEngine.setSpeed(1);
                  updateActiveSongConfig({ speed: 1 });
                }}
                title="Reset to original MIDI BPM"
                className={`text-xs whitespace-nowrap pr-1 transition-colors hover:text-amber-300 ${
                  isCustomSpeed ? 'text-amber-300' : 'text-[#9CA3AF]'
                }`}
              >
                BPM
              </button>
              <button
                type="button"
                aria-label="Decrease BPM"
                onClick={(e) => handleSetBpm(effectiveBpm - (e.shiftKey ? 10 : 1))}
                className="inline-flex h-10 w-8 items-center justify-center rounded-l-lg border border-white/[0.08] bg-[#1D2128] font-mono text-sm text-[#E5E7EB] transition-colors hover:bg-[#262B34] focus-visible:outline-2 focus-visible:outline-amber-500"
              >
                −
              </button>
              <input
                id="midi-bpm"
                type="number"
                aria-label="MIDI BPM"
                min={MIN_BPM}
                max={MAX_BPM}
                step={1}
                value={editingBpm ? bpmDraft : String(effectiveBpm)}
                onFocus={(e) => {
                  setEditingBpm(true);
                  setBpmDraft(String(effectiveBpm));
                  e.currentTarget.select();
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setBpmDraft(val);
                  const num = Number(val);
                  if (val !== '' && Number.isFinite(num) && num >= MIN_BPM && num <= MAX_BPM) {
                    handleSetBpm(num);
                  }
                }}
                onBlur={() => {
                  const num = Number(bpmDraft);
                  if (bpmDraft !== '' && Number.isFinite(num)) {
                    handleSetBpm(num);
                  }
                  setEditingBpm(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    setEditingBpm(false);
                    e.currentTarget.blur();
                  }
                }}
                onDoubleClick={() => {
                  setEditingBpm(false);
                  teloletEngine.setSpeed(1);
                  updateActiveSongConfig({ speed: 1 });
                }}
                title="Type BPM (30–320), use −/+, or double-click to reset"
                className="h-10 w-14 border-y border-white/[0.08] bg-[#0E1013] px-1 text-center font-mono text-xs text-[#F4F5F7] tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus-visible:outline-2 focus-visible:outline-amber-500"
              />
              <button
                type="button"
                aria-label="Increase BPM"
                onClick={(e) => handleSetBpm(effectiveBpm + (e.shiftKey ? 10 : 1))}
                className="inline-flex h-10 w-8 items-center justify-center rounded-r-lg border border-white/[0.08] bg-[#1D2128] font-mono text-sm text-[#E5E7EB] transition-colors hover:bg-[#262B34] focus-visible:outline-2 focus-visible:outline-amber-500"
              >
                +
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <label htmlFor="midi-speed" className="text-xs text-[#9CA3AF] whitespace-nowrap">
                Speed
              </label>
              <select
                id="midi-speed"
                value={SPEED_OPTIONS.includes(speed as (typeof SPEED_OPTIONS)[number]) ? speed : 'custom'}
                onChange={(e) => {
                  if (e.target.value !== 'custom') {
                    const nextSpeed = Number(e.target.value);
                    teloletEngine.setSpeed(nextSpeed);
                    updateActiveSongConfig({ speed: nextSpeed });
                  }
                }}
                className="h-10 rounded-lg border border-white/[0.08] bg-[#0E1013] px-2 font-mono text-xs text-[#F4F5F7] tabular-nums focus-visible:outline-2 focus-visible:outline-amber-500"
              >
                {SPEED_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}×
                  </option>
                ))}
                {!SPEED_OPTIONS.includes(speed as (typeof SPEED_OPTIONS)[number]) && (
                  <option value="custom">{speed.toFixed(2)}×</option>
                )}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <label htmlFor="midi-transpose" className="text-xs text-[#9CA3AF] whitespace-nowrap">
                Key
              </label>
              <select
                id="midi-transpose"
                value={transpose}
                onChange={(e) => updateActiveSongConfig({ transpose: Number(e.target.value) })}
                className="h-10 rounded-lg border border-white/[0.08] bg-[#0E1013] px-2 font-mono text-xs text-[#F4F5F7] tabular-nums focus-visible:outline-2 focus-visible:outline-amber-500"
              >
                {[-12, -7, -5, -3, -2, -1, 0, 1, 2, 3, 5, 7, 12].map((st) => (
                  <option key={st} value={st}>
                    {st > 0 ? `+${st}` : st} st
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1D2128] text-[#E5E7EB] transition-colors hover:bg-[#262B34]"
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-red-400" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <input
              type="range"
              aria-label="Master volume"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              className="deck-slider w-24 sm:w-28"
            />
            <span className="w-9 text-right font-mono text-xs text-[#9CA3AF] tabular-nums">
              {muted ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
          </div>
        </div>
      </section>

      {/* 48-Note Supersaw & Slicer Voice Controls */}
      <section
        aria-label="48-note voice and keyboard"
        className="rounded-xl border border-white/[0.08] bg-[#16191E] p-4 sm:p-5"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#F4F5F7]">
              48-Note Supersaw &amp; Slicer Voice
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Play the built-in stereo Supersaw synth or slice your own horn/audio strip across all 48 keys.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <AttackKnob
              value={slicerSettings.attackMs}
              min={0}
              max={200}
              defaultValue={1}
              label="Attack"
              onChange={(attackMs) => setSlicerSettings((prev) => ({ ...prev, attackMs }))}
            />

            <div
              role="group"
              aria-label="Voice source"
              className="inline-flex self-start rounded-lg border border-white/[0.08] bg-[#0E1013] p-1 sm:self-center"
            >
              <button
                type="button"
                onClick={() => setVoiceMode('built-in')}
                aria-pressed={voiceMode === 'built-in'}
                className={`h-8 rounded-md px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  voiceMode === 'built-in'
                    ? 'bg-[#262B34] text-[#F4F5F7]'
                    : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                Supersaw
              </button>
              <button
                type="button"
                onClick={() => setVoiceMode('slicer')}
                aria-pressed={voiceMode === 'slicer'}
                className={`h-8 rounded-md px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  voiceMode === 'slicer'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                Slicer
              </button>
            </div>
          </div>
        </div>

        {voiceMode === 'slicer' && (
          <div className="space-y-4">
            <HornSlicerPanel
              slotNumber={1}
              title="Slicer 1"
              accentColor="amber"
              sampleName={slicerSampleData.name}
              durationSec={slicerSampleData.durationSec}
              samples={slicerSampleData.samples}
              sampleRate={slicerSampleData.sampleRate}
              baseNote={slicer1BaseNote}
              songBaseNote={baseNote}
              isPickingFirstNote={pickingFirstNoteTarget === 'slicer1'}
              onTogglePickFirstNote={() => {
                setAssignMode(false);
                setPickingFirstNoteTarget((prev) => {
                  const next = prev === 'slicer1' ? null : 'slicer1';
                  if (next) pianoScrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  return next;
                });
              }}
              settings={effectiveSlicer1Settings}
              activeSliceIndices={snapshot.activeSliceIndices}
              onChangeSettings={handleChangeSlicer1Settings}
              onPreviewSliceStart={(idx) => {
                previewHeldRef.current = true;
                teloletEngine.previewSlice(idx, () => !previewHeldRef.current, 0);
              }}
              onPreviewSliceStop={() => {
                previewHeldRef.current = false;
                teloletEngine.stopPreviewSlices();
              }}
              onUploadSample={() => primarySampleInputRef.current?.click()}
              onLoadDemoStrip={handleLoadDemoStrip}
              onClearSample={slicerSampleData.samples ? handleClearPrimarySample : undefined}
            />

            <HornSlicerPanel
              slotNumber={2}
              title="Slicer 2"
              accentColor="sky"
              sampleName={slicer2SampleData.name}
              durationSec={slicer2SampleData.durationSec}
              samples={slicer2SampleData.samples}
              sampleRate={slicer2SampleData.sampleRate}
              baseNote={slicer2BaseNote}
              songBaseNote={baseNote}
              slicer1BaseNote={slicer1BaseNote}
              slicer1Count={slicerSettings.slices.length}
              settings={effectiveSlicer2Settings}
              activeSliceIndices={snapshot.activeSliceIndices2}
              showAttackSlider
              isPickingFirstNote={pickingFirstNoteTarget === 'slicer2'}
              onTogglePickFirstNote={() => {
                setAssignMode(false);
                setPickingFirstNoteTarget((prev) => {
                  const next = prev === 'slicer2' ? null : 'slicer2';
                  if (next) pianoScrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  return next;
                });
              }}
              onChangeSettings={handleChangeSlicer2Settings}
              onPreviewSliceStart={(idx) => {
                preview2HeldRef.current = true;
                teloletEngine.previewSlice(idx, () => !preview2HeldRef.current, 1);
              }}
              onPreviewSliceStop={() => {
                preview2HeldRef.current = false;
                teloletEngine.stopPreviewSlices();
              }}
              onUploadSample={() => slicer2SampleInputRef.current?.click()}
              onLoadDemoStrip={handleLoadDemoStrip2}
              onClearSample={slicer2SampleData.samples ? handleClearSlicer2Sample : undefined}
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-4">
          <button
            type="button"
            onClick={() => primarySampleInputRef.current?.click()}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1D2128] px-3.5 text-xs font-medium text-[#F4F5F7] transition-colors hover:bg-[#262B34]"
          >
            <FileAudio className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>{primarySample ? 'Replace Slicer 1' : 'Load Slicer 1'}</span>
          </button>

          {primarySample && (
            <>
              <span className="max-w-[160px] truncate text-xs text-[#D1D5DB]">
                {primarySample.fileName}
              </span>
              <button
                type="button"
                onClick={handleClearPrimarySample}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/[0.08] px-2.5 text-xs text-[#9CA3AF] hover:border-red-500/40 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Remove</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => slicer2SampleInputRef.current?.click()}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-sky-500/30 bg-[#1D2128] px-3.5 text-xs font-medium text-sky-200 transition-colors hover:bg-[#262B34]"
          >
            <FileAudio className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <span>{slicer2Sample || slicer2SampleData.samples ? 'Replace Slicer 2' : 'Load Slicer 2'}</span>
          </button>

          {slicer2Sample && (
            <span className="max-w-[160px] truncate text-xs text-sky-200/80">
              {slicer2Sample.fileName}
            </span>
          )}

          <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
            <div className="flex items-center gap-1.5">
              <label htmlFor="telolet-range" className="text-xs text-[#9CA3AF] whitespace-nowrap">
                First Piano Note
              </label>
              <select
                id="telolet-range"
                value={baseNote}
                onChange={(e) => handleChangeBaseNote(Number(e.target.value))}
                className="h-9 rounded-lg border border-white/[0.08] bg-[#0E1013] px-2 font-mono text-xs text-[#F4F5F7]"
              >
                {FULL_PIANO_NOTES.map((n) => (
                  <option key={n} value={n}>
                    {midiNoteToName(n)} (MIDI {n})
                  </option>
                ))}
              </select>
            </div>

            <label
              className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#D1D5DB]"
              title="When off, MIDI notes outside your active keys stay silent instead of playing your first note"
            >
              <input
                type="checkbox"
                checked={autoFit48}
                onChange={(e) => updateActiveSongConfig({ autoFit48: e.target.checked })}
                className="h-4 w-4 accent-amber-500"
              />
              <span>Fold MIDI to active keys</span>
            </label>

            <button
              type="button"
              onClick={() => {
                setAssignMode((v) => {
                  const next = !v;
                  if (next) setPickingFirstNoteTarget(null);
                  return next;
                });
              }}
              aria-pressed={assignMode}
              className={`inline-flex h-9 items-center rounded-lg border px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                assignMode
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
              }`}
            >
              Map Individual Keys{customKeyCount > 0 ? ` (${customKeyCount})` : ''}
            </button>

            <button
              type="button"
              onClick={() => batchInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1D2128] px-3 text-xs font-medium text-[#D1D5DB] hover:bg-[#262B34]"
              title="Select up to 48 sorted audio files to map straight across your keyboard"
            >
              <FolderUp className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>Batch 48 Files</span>
            </button>
          </div>
        </div>

        {/* Optional single-key sample assignment bar */}
        {assignMode && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-amber-300">
                Selected Key: {midiNoteToName(selectedKeyForAssign)}
              </span>
              <span aria-hidden="true" className="text-[#6B7280]">·</span>
              <span className="text-[#D1D5DB]">
                {perNoteSamples[selectedKeyForAssign]
                  ? perNoteSamples[selectedKeyForAssign].fileName
                  : 'Using main horn voice (tap any key below to select)'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  handleChangeBaseNote(selectedKeyForAssign);
                  showNotice(`First piano note set to ${midiNoteToName(selectedKeyForAssign)}.`);
                }}
                className="inline-flex h-8 items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-3 font-medium text-amber-200 hover:bg-amber-500/25"
              >
                Set {midiNoteToName(selectedKeyForAssign)} as 1st Note
              </button>
              <button
                type="button"
                onClick={() => noteSampleInputRef.current?.click()}
                className="inline-flex h-8 items-center rounded-md bg-amber-500 px-3 font-semibold text-[#0E1013] hover:bg-amber-400"
              >
                Assign File to {midiNoteToName(selectedKeyForAssign)}
              </button>
              {perNoteSamples[selectedKeyForAssign] && (
                <button
                  type="button"
                  onClick={() => handleClearSingleNoteSample(selectedKeyForAssign)}
                  className="inline-flex h-8 items-center rounded-md border border-white/[0.12] px-2.5 text-[#D1D5DB] hover:border-red-500/40 hover:text-red-300"
                >
                  Clear Key
                </button>
              )}
            </div>
          </div>
        )}

        {/* Interactive Full Piano Roll C-1 to C8 */}
        {(() => {
          const activeS1Base = slicer1SlotActive ? slicer1BaseNote : baseNote;
          const slicer1EndNote = Math.min(
            PIANO_MAX_NOTE,
            activeS1Base + (slicer1SlotActive ? slicerSettings.slices.length : TELOLET_KEY_COUNT) - 1
          );
          const slicer2EndNote = Math.min(
            PIANO_MAX_NOTE,
            slicer2BaseNote + Math.max(1, slicer2Settings.slices.length) - 1
          );
          const mappedStartNote =
            slicer1SlotActive || slicer2SlotActive ? combinedSlicerRange.minNote : baseNote;
          const mappedEndNote =
            slicer1SlotActive || slicer2SlotActive ? combinedSlicerRange.maxNote : slicer1EndNote;
          const displayedActiveKeys = Math.max(0, mappedEndNote - mappedStartNote + 1);
          const pickingSlicer2 = pickingFirstNoteTarget === 'slicer2';

          return (
            <div className="mt-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Jump to octave"
                  className="flex flex-wrap items-center gap-1"
                >
                  {OCTAVE_JUMP_NOTES.map((octNote) => (
                    <button
                      key={octNote}
                      type="button"
                      onClick={() => scrollToNote(octNote)}
                      className="h-7 rounded-md border border-white/[0.08] bg-[#0E1013] px-2 font-mono text-[11px] text-[#9CA3AF] transition-colors hover:border-white/20 hover:text-[#F4F5F7]"
                    >
                      {midiNoteToName(octNote)}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-pressed={pickingFirstNoteTarget === 'song'}
                  onClick={() => {
                    setPickingFirstNoteTarget((prev) => {
                      const next = prev === 'song' ? null : 'song';
                      if (!next) return null;
                      setAssignMode(false);
                      return 'song';
                    });
                  }}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
                    pickingFirstNoteTarget === 'song'
                      ? 'border-amber-400 bg-amber-500 text-[#0E1013] font-semibold hover:bg-amber-400'
                      : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  <span>
                    {pickingFirstNoteTarget === 'song'
                      ? 'Picking 1st Note · Cancel'
                      : `1st Note (${midiNoteToName(baseNote)})`}
                  </span>
                </button>
              </div>

              {pickingFirstNote && (
                <div
                  role="status"
                  className={`flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs ${
                    pickingSlicer2
                      ? 'border-sky-400/40 bg-sky-500/10 text-sky-200'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  <span>
                    {pickingFirstNoteTarget === 'slicer1'
                      ? 'Click any piano key (C-1 to C8) to set Slicer 1’s first note.'
                      : pickingFirstNoteTarget === 'slicer2'
                        ? 'Click any piano key (C-1 to C8) to set Slicer 2’s first note.'
                        : 'Click any piano key (C-1 to C8) to set the first key your sample plays from.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickingFirstNoteTarget(null)}
                    className="font-semibold underline-offset-2 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <div ref={pianoScrollRef} className="overflow-x-auto pb-2">
                <div
                  role="group"
                  aria-label="Full piano keyboard C-1 to C8"
                  className={`relative h-36 min-w-[2176px] select-none rounded-lg border bg-[#0E1013] p-1.5 ${
                    pickingSlicer2
                      ? 'border-sky-400/60'
                      : pickingFirstNote
                        ? 'border-amber-400/60'
                        : 'border-white/[0.08]'
                  }`}
                >
                  <div className="relative flex h-full w-full gap-[2px]">
                    {keyboardLayout.whiteKeys.map((note) => {
                      const isActive = activeNoteSet.has(note);
                      const hasCustom = Boolean(perNoteSamples[note]);
                      const isSelectedAssign = assignMode && selectedKeyForAssign === note;
                      const isFirstNote = slicer1SlotActive ? note === slicer1BaseNote : note === baseNote;
                      const isSlicer2Start =
                        slicer2SlotActive &&
                        note === slicer2BaseNote &&
                        (!slicer1SlotActive || note !== slicer1BaseNote);
                      const inSlicer1Span = slicer1SlotActive
                        ? note >= slicer1BaseNote && note <= slicer1EndNote
                        : !slicer2SlotActive && note >= baseNote && note <= slicer1EndNote;
                      const inSlicer2Span = slicer2SlotActive && note >= slicer2BaseNote && note <= slicer2EndNote;
                      const inSampleSpan = inSlicer1Span || inSlicer2Span;
                      const isPlayable = inSampleSpan || hasCustom;
                      const isDisabledKey = !isPlayable && !pickingFirstNote && !assignMode;
                      const label =
                        note % 12 === 0 || isFirstNote || isSlicer2Start ? midiNoteToName(note) : '';
                      const spanTopBorder =
                        inSlicer1Span && inSlicer2Span
                          ? 'border-t-[3px] border-t-amber-400'
                          : inSlicer1Span
                            ? 'border-t-[3px] border-t-amber-400'
                            : inSlicer2Span
                              ? 'border-t-[3px] border-t-sky-400'
                              : '';
                      return (
                        <button
                          key={note}
                          type="button"
                          disabled={isDisabledKey}
                          aria-disabled={isDisabledKey ? true : undefined}
                          aria-label={
                            pickingFirstNote
                              ? `Set ${midiNoteToName(note)} as first note`
                              : isPlayable
                                ? `Play note ${midiNoteToName(note)}`
                                : `Unused note ${midiNoteToName(note)}`
                          }
                          onPointerDown={() => handleKeyDownPress(note, isPlayable)}
                          onPointerUp={() => handleKeyUpRelease(note)}
                          onPointerLeave={() => handleKeyUpRelease(note)}
                          onPointerCancel={() => handleKeyUpRelease(note)}
                          className={`relative flex flex-1 flex-col items-center justify-end rounded-b-[5px] rounded-t-[2px] pb-2 text-[10px] font-mono transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${spanTopBorder} ${
                            isActive && isPlayable
                              ? inSlicer2Span && !inSlicer1Span
                                ? 'bg-sky-400 text-[#0E1013] font-semibold'
                                : 'bg-amber-400 text-[#0E1013] font-semibold'
                              : isSelectedAssign
                                ? 'bg-amber-100 text-[#0E1013]'
                                : isFirstNote
                                  ? 'bg-amber-200/90 text-[#0E1013] font-semibold'
                                  : isSlicer2Start
                                    ? 'bg-sky-200/90 text-[#0E1013] font-semibold'
                                    : isPlayable
                                      ? pickingFirstNote
                                        ? 'bg-[#E5E7EB] text-[#4B5563] hover:bg-amber-200 cursor-pointer'
                                        : 'bg-[#E5E7EB] text-[#4B5563] hover:bg-white'
                                      : pickingFirstNote
                                        ? 'bg-[#2C313A] text-[#9CA3AF] hover:bg-amber-300/80 hover:text-[#0E1013] cursor-pointer'
                                        : assignMode
                                          ? 'bg-[#262B33] text-[#6B7280] hover:bg-[#333944]'
                                          : 'bg-[#1D2026] text-[#4B5563] opacity-60 cursor-not-allowed'
                          }`}
                        >
                          {isFirstNote && (
                            <span
                              aria-hidden="true"
                              className="mb-auto mt-1 rounded bg-amber-500 px-1 text-[9px] font-bold leading-tight text-[#0E1013]"
                            >
                              {slicer1SlotActive && slicer1BaseNote !== baseNote ? 'S1' : '1'}
                            </span>
                          )}
                          {isSlicer2Start && (
                            <span
                              aria-hidden="true"
                              className="mb-auto mt-1 rounded bg-sky-500 px-1 text-[9px] font-bold leading-tight text-[#0E1013]"
                            >
                              S2
                            </span>
                          )}
                          {hasCustom && (
                            <span
                              aria-label="Custom sample assigned"
                              className="mb-1 h-1.5 w-1.5 rounded-full bg-amber-600"
                            />
                          )}
                          <span className="truncate">{label}</span>
                        </button>
                      );
                    })}

                    {/* Black keys positioned accurately above white key boundaries */}
                    {keyboardLayout.blackKeys.map(({ note, afterWhiteIndex }) => {
                      const isActive = activeNoteSet.has(note);
                      const hasCustom = Boolean(perNoteSamples[note]);
                      const isSelectedAssign = assignMode && selectedKeyForAssign === note;
                      const isFirstNote = slicer1SlotActive ? note === slicer1BaseNote : note === baseNote;
                      const isSlicer2Start =
                        slicer2SlotActive &&
                        note === slicer2BaseNote &&
                        (!slicer1SlotActive || note !== slicer1BaseNote);
                      const inSlicer1Span = slicer1SlotActive
                        ? note >= slicer1BaseNote && note <= slicer1EndNote
                        : !slicer2SlotActive && note >= baseNote && note <= slicer1EndNote;
                      const inSlicer2Span = slicer2SlotActive && note >= slicer2BaseNote && note <= slicer2EndNote;
                      const inSampleSpan = inSlicer1Span || inSlicer2Span;
                      const isPlayable = inSampleSpan || hasCustom;
                      const isDisabledKey = !isPlayable && !pickingFirstNote && !assignMode;
                      const whiteWidthPct = 100 / keyboardLayout.whiteKeys.length;
                      const leftPct =
                        (afterWhiteIndex + 1) * whiteWidthPct - whiteWidthPct * 0.34;
                      const widthPct = whiteWidthPct * 0.68;
                      const spanTopBorder = inSlicer1Span
                        ? 'border-t-[3px] border-t-amber-400'
                        : inSlicer2Span
                          ? 'border-t-[3px] border-t-sky-400'
                          : '';

                      return (
                        <button
                          key={note}
                          type="button"
                          disabled={isDisabledKey}
                          aria-disabled={isDisabledKey ? true : undefined}
                          aria-label={
                            pickingFirstNote
                              ? `Set ${midiNoteToName(note)} as first note`
                              : isPlayable
                                ? `Play note ${midiNoteToName(note)}`
                                : `Unused note ${midiNoteToName(note)}`
                          }
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            handleKeyDownPress(note, isPlayable);
                          }}
                          onPointerUp={(e) => {
                            e.stopPropagation();
                            handleKeyUpRelease(note);
                          }}
                          onPointerLeave={() => handleKeyUpRelease(note)}
                          onPointerCancel={() => handleKeyUpRelease(note)}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          className={`absolute top-0 z-10 flex h-[60%] flex-col items-center justify-end rounded-b-[4px] border pb-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${spanTopBorder} ${
                            isActive && isPlayable
                              ? inSlicer2Span && !inSlicer1Span
                                ? 'bg-sky-500 border-sky-300'
                                : 'bg-amber-500 border-amber-300'
                              : isSelectedAssign
                                ? 'bg-amber-700 border-amber-400'
                                : isFirstNote
                                  ? 'bg-amber-600 border-amber-300'
                                  : isSlicer2Start
                                    ? 'bg-sky-600 border-sky-300'
                                    : isPlayable
                                      ? pickingFirstNote
                                        ? 'bg-[#111317] border-black hover:bg-amber-500 cursor-pointer'
                                        : 'bg-[#111317] border-black hover:bg-[#1F242D]'
                                      : pickingFirstNote
                                        ? 'bg-[#1C1F26] border-[#2B303A] hover:bg-amber-500 cursor-pointer'
                                        : assignMode
                                          ? 'bg-[#171A20] border-[#252A33] hover:bg-[#232832]'
                                          : 'bg-[#121418] border-[#1B1E24] opacity-55 cursor-not-allowed'
                          }`}
                        >
                          {isFirstNote && (
                            <span
                              aria-hidden="true"
                              className="mb-auto mt-1 rounded bg-amber-300 px-1 text-[8px] font-bold leading-tight text-[#0E1013]"
                            >
                              {slicer1SlotActive && slicer1BaseNote !== baseNote ? 'S1' : '1'}
                            </span>
                          )}
                          {isSlicer2Start && (
                            <span
                              aria-hidden="true"
                              className="mb-auto mt-1 rounded bg-sky-300 px-1 text-[8px] font-bold leading-tight text-[#0E1013]"
                            >
                              S2
                            </span>
                          )}
                          {hasCustom && (
                            <span
                              aria-label="Custom sample assigned"
                              className="h-1.5 w-1.5 rounded-full bg-amber-400"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <p className="text-xs text-[#6B7280] tabular-nums">
                Full piano C-1–C8 (109 keys) · Active keys: {midiNoteToName(mappedStartNote)}–{midiNoteToName(mappedEndNote)} ({displayedActiveKeys} {displayedActiveKeys === 1 ? 'key' : 'keys'}){slicer1SlotActive ? ` · S1: ${midiNoteToName(slicer1BaseNote)}–${midiNoteToName(slicer1EndNote)}` : ''}{slicer2SlotActive ? ` · S2: ${midiNoteToName(slicer2BaseNote)}–${midiNoteToName(slicer2EndNote)}` : ''}.{selectedSong ? ` Saved for “${selectedSong.name}”.` : ''} Greyed-out keys are unused and silent.
              </p>
            </div>
          );
        })()}
      </section>

      {/* MIDI Melody Library */}
      <section aria-label="MIDI melodies" className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#E5E7EB]">MIDI Melodies</h2>
          <span className="text-xs text-[#9CA3AF] tabular-nums">
            {allSongs.length} {allSongs.length === 1 ? 'file' : 'files'}
          </span>
        </div>

        {allSongs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.1] bg-[#16191E] px-6 py-8 text-center">
            <Music className="h-6 w-6 text-[#6B7280]" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-[#E5E7EB]">No MIDI files uploaded yet</p>
            <p className="mt-1 text-xs text-[#9CA3AF]">
              Upload any <span className="font-mono text-[#D1D5DB]">.mid</span> or{' '}
              <span className="font-mono text-[#D1D5DB]">.midi</span> file to save it here with its own BPM and 1st-note layout.
            </p>
            <button
              type="button"
              onClick={() => midiInputRef.current?.click()}
              className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg bg-amber-500 px-3.5 text-xs font-semibold text-[#0E1013] transition-colors hover:bg-amber-400"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload MIDI</span>
            </button>
          </div>
        ) : (
        <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#16191E]">
          <table className="w-full min-w-[520px] border-collapse text-left">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#9CA3AF]">
                <th className="w-14 py-3 pl-4 pr-2 font-medium">#</th>
                <th className="py-3 px-3 font-medium">Melody</th>
                <th className="py-3 px-3 font-medium">Source</th>
                <th className="py-3 px-3 text-right font-medium">Notes</th>
                <th className="py-3 px-3 text-right font-medium">Tempo</th>
                <th className="py-3 px-3 text-right font-medium">Length</th>
                <th className="w-16 py-3 pl-2 pr-4 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {allSongs.map((song) => {
                const isSelected = selectedSong ? song.id === selectedSong.id : false;
                const isThisPlaying = isSelected && snapshot.isPlaying;
                const songCfg = getMidiSongConfig(midiConfigs, song.id);
                const songHasCustomSpeed = Math.abs(songCfg.speed - 1) > 0.005;
                const songEffectiveBpm = Math.max(
                  MIN_BPM,
                  Math.min(MAX_BPM, Math.round(Math.max(20, song.bpm) * songCfg.speed))
                );
                const songS1Note = resolveSlicerSlotBaseNote(
                  songCfg.baseNote,
                  0,
                  songCfg.slicer1BaseNoteMode === 'custom' ? 'custom' : 'same',
                  songCfg.slicer1CustomBaseNote ?? songCfg.baseNote
                );
                const displayedFirstNote = slicer1SlotActive ? songS1Note : songCfg.baseNote;
                const songS2Note = resolveSlicerSlotBaseNote(
                  songCfg.baseNote,
                  slicerSettings.slices.length,
                  songCfg.slicer2BaseNoteMode ?? 'same',
                  songCfg.slicer2CustomBaseNote ?? songCfg.baseNote,
                  songS1Note
                );
                const hasCustomBase =
                  displayedFirstNote !== DEFAULT_MIDI_SONG_CONFIG.baseNote ||
                  (slicer2SlotActive && (songCfg.slicer2BaseNoteMode ?? 'same') !== 'same');
                return (
                  <tr
                    key={song.id}
                    className={`transition-colors ${
                      isThisPlaying
                        ? 'bg-amber-500/[0.08]'
                        : isSelected
                          ? 'bg-white/[0.04]'
                          : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-2 pl-4 pr-2">
                      <button
                        type="button"
                        onClick={() => (isSelected ? handlePlayPause() : handleSelectSong(song))}
                        aria-label={isThisPlaying ? `Pause ${song.name}` : `Play ${song.name}`}
                        className={`inline-flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                          isThisPlaying
                            ? 'bg-amber-500 text-[#0E1013]'
                            : 'text-[#9CA3AF] hover:bg-white/[0.08] hover:text-[#F4F5F7]'
                        }`}
                      >
                        {isThisPlaying ? (
                          <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                        ) : (
                          <Music className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => handleSelectSong(song)}
                        className="text-left focus-visible:outline-2 focus-visible:outline-amber-500"
                      >
                        <span
                          className={`block font-medium ${
                            isThisPlaying ? 'text-amber-300' : 'text-[#F4F5F7]'
                          }`}
                        >
                          {song.name}
                        </span>
                        <span className="text-xs text-[#9CA3AF] font-mono tabular-nums">
                          {midiNoteToName(song.minNote)}–{midiNoteToName(song.maxNote)}
                          <span aria-hidden="true" className="mx-1.5 text-[#4B5563]">·</span>
                          <span className={hasCustomBase ? 'text-amber-300/90' : 'text-[#6B7280]'}>
                            1st: {midiNoteToName(displayedFirstNote)}
                            {slicer2SlotActive && (songCfg.slicer2BaseNoteMode ?? 'same') !== 'same'
                              ? ` · S2: ${midiNoteToName(songS2Note)}`
                              : ''}
                          </span>
                          {songCfg.transpose !== 0 && (
                            <>
                              <span aria-hidden="true" className="mx-1.5 text-[#4B5563]">·</span>
                              <span className="text-amber-300/90">
                                {songCfg.transpose > 0 ? `+${songCfg.transpose}` : songCfg.transpose} st
                              </span>
                            </>
                          )}
                        </span>
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-xs text-[#9CA3AF]">Local MIDI</td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-[#9CA3AF] tabular-nums">
                      {song.noteCount}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono text-xs tabular-nums ${
                        songHasCustomSpeed ? 'text-amber-300/90' : 'text-[#9CA3AF]'
                      }`}
                    >
                      {songEffectiveBpm} BPM
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-[#9CA3AF] tabular-nums">
                      {formatDurationCompact(song.durationSec / Math.max(0.25, songCfg.speed))}
                    </td>
                    <td className="py-2 pl-2 pr-4 text-right">
                      {song.source === 'custom' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteMidi(song)}
                          aria-label={`Delete MIDI ${song.name}`}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#6B7280] hover:bg-red-500/10 hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
      </section>
    </div>
  );
}
