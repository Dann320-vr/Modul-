export type TeloletVoiceMode = 'built-in' | 'slicer';

export interface RemoteSongSummary {
  id: string;
  name: string;
  bpm: number;
  durationSec: number;
  noteCount: number;
  minNote: number;
  maxNote: number;
}

export interface RemoteStatePayload {
  selectedSongId: string | null;
  songName: string | null;
  isPlaying: boolean;
  isPaused: boolean;
  positionSec: number;
  durationSec: number;
  bpm: number;
  baseBpm: number;
  speed: number;
  transpose: number;
  loop: boolean;
  baseNote: number;
  autoFit48: boolean;
  voiceMode: TeloletVoiceMode;
  volume: number;
  muted: boolean;
  activeNotes: number[];
  playableNotes?: number[];
  sliceCount: number;
  hasSlicerSample: boolean;
  songs: RemoteSongSummary[];
  eq: {
    enabled: boolean;
    masterLevelDb: number;
  };
  reverb: {
    enabled: boolean;
    wetPct: number;
    decaySec: number;
  };
}

export type RemoteCommand =
  | { action: 'getState' }
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'stop' }
  | { action: 'playStop' }
  | { action: 'seek'; positionSec: number }
  | { action: 'setLoop'; loop: boolean }
  | { action: 'selectSong'; songId: string }
  | { action: 'setBpm'; bpm: number }
  | { action: 'setSpeed'; speed: number }
  | { action: 'setTranspose'; transpose: number }
  | { action: 'setBaseNote'; baseNote: number }
  | { action: 'setAutoFit48'; autoFit48: boolean }
  | { action: 'setVoiceMode'; voiceMode: TeloletVoiceMode }
  | { action: 'setVolume'; volume: number }
  | { action: 'setMuted'; muted: boolean }
  | { action: 'toggleMute' }
  | { action: 'setEqEnabled'; enabled: boolean }
  | { action: 'setReverbEnabled'; enabled: boolean }
  | { action: 'setReverbMix'; wetPct: number; decaySec?: number }
  | { action: 'noteOn'; note: number; velocity?: number }
  | { action: 'noteOff'; note: number }
  | { action: 'triggerKey'; note: number; durationMs?: number }
  | {
      action: 'uploadMidi';
      name: string;
      fileName: string;
      dataBase64: string;
      bpm?: number;
      durationSec?: number;
    };

export interface RemoteBridgeStatus {
  available: boolean;
  connectedToBridge: boolean;
  androidClients: number;
  pin: string;
  lanUrls: string[];
  port: number | null;
  wsPath: string;
}

function clampNumber(val: unknown, min: number, max: number): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return Math.max(min, Math.min(max, val));
}

export function parseRemoteCommand(raw: unknown): RemoteCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as Record<string, unknown>;
  const action = msg.action;
  if (typeof action !== 'string') return null;

  switch (action) {
    case 'getState':
    case 'play':
    case 'pause':
    case 'stop':
    case 'playStop':
    case 'toggleMute':
      return { action };

    case 'seek': {
      const positionSec = clampNumber(msg.positionSec, 0, 36000);
      return positionSec !== null ? { action, positionSec } : null;
    }

    case 'setLoop':
      return typeof msg.loop === 'boolean' ? { action, loop: msg.loop } : null;

    case 'selectSong':
      return typeof msg.songId === 'string' && msg.songId.trim().length > 0 && msg.songId.length <= 160
        ? { action, songId: msg.songId.trim() }
        : null;

    case 'setBpm': {
      const bpm = clampNumber(msg.bpm, 20, 400);
      return bpm !== null ? { action, bpm: Math.round(bpm) } : null;
    }

    case 'setSpeed': {
      const speed = clampNumber(msg.speed, 0.25, 4);
      return speed !== null ? { action, speed } : null;
    }

    case 'setTranspose': {
      const transpose = clampNumber(msg.transpose, -12, 12);
      return transpose !== null ? { action, transpose: Math.round(transpose) } : null;
    }

    case 'setBaseNote': {
      const baseNote = clampNumber(msg.baseNote, 0, 108);
      return baseNote !== null ? { action, baseNote: Math.round(baseNote) } : null;
    }

    case 'setAutoFit48':
      return typeof msg.autoFit48 === 'boolean' ? { action, autoFit48: msg.autoFit48 } : null;

    case 'setVoiceMode':
      return msg.voiceMode === 'slicer' || msg.voiceMode === 'built-in'
        ? { action, voiceMode: msg.voiceMode }
        : null;

    case 'setVolume': {
      const volume = clampNumber(msg.volume, 0, 1);
      return volume !== null ? { action, volume } : null;
    }

    case 'setMuted':
      return typeof msg.muted === 'boolean' ? { action, muted: msg.muted } : null;

    case 'setEqEnabled':
      return typeof msg.enabled === 'boolean' ? { action, enabled: msg.enabled } : null;

    case 'setReverbEnabled':
      return typeof msg.enabled === 'boolean' ? { action, enabled: msg.enabled } : null;

    case 'setReverbMix': {
      const wetPct = clampNumber(msg.wetPct, 0, 150);
      if (wetPct === null) return null;
      const decaySec =
        msg.decaySec !== undefined ? clampNumber(msg.decaySec, 0.1, 20) ?? undefined : undefined;
      return { action, wetPct, decaySec };
    }

    case 'noteOn': {
      const note = clampNumber(msg.note, 0, 127);
      if (note === null) return null;
      const velocity = clampNumber(msg.velocity, 0.05, 1) ?? 0.9;
      return { action, note: Math.round(note), velocity };
    }

    case 'noteOff': {
      const note = clampNumber(msg.note, 0, 127);
      return note !== null ? { action, note: Math.round(note) } : null;
    }

    case 'triggerKey': {
      const note = clampNumber(msg.note, 0, 127);
      if (note === null) return null;
      const durationMs = clampNumber(msg.durationMs, 40, 5000) ?? 320;
      return { action, note: Math.round(note), durationMs: Math.round(durationMs) };
    }

    case 'uploadMidi': {
      if (
        typeof msg.name !== 'string' ||
        typeof msg.fileName !== 'string' ||
        typeof msg.dataBase64 !== 'string' ||
        msg.name.trim().length === 0 ||
        msg.dataBase64.length === 0 ||
        msg.dataBase64.length > 2_000_000
      ) {
        return null;
      }
      const bpm = msg.bpm !== undefined ? clampNumber(msg.bpm, 20, 400) ?? undefined : undefined;
      const durationSec =
        msg.durationSec !== undefined ? clampNumber(msg.durationSec, 0, 36000) ?? undefined : undefined;
      return {
        action,
        name: msg.name.trim().slice(0, 120),
        fileName: msg.fileName.trim().slice(0, 160),
        dataBase64: msg.dataBase64,
        bpm: bpm !== undefined ? Math.round(bpm) : undefined,
        durationSec,
      };
    }

    default:
      return null;
  }
}

export const ANDROID_PROTOCOL_DOC = {
  transport: 'WebSocket (RFC 6455) + HTTP REST fallback',
  connectQuery: 'ws://<PC_IP>:3840/ws/remote?pin=<6_DIGIT_PIN>',
  alternateAuthMessage: { type: 'auth', pin: '<6_DIGIT_PIN>' },
  httpCommandEndpoint: 'POST http://<PC_IP>:3840/api/remote/command (Header: X-CabDeck-Pin: <6_DIGIT_PIN>)',
  commands: [
    { type: 'command', action: 'play' },
    { type: 'command', action: 'pause' },
    { type: 'command', action: 'stop' },
    { type: 'command', action: 'playStop' },
    { type: 'command', action: 'seek', positionSec: 4.5 },
    { type: 'command', action: 'selectSong', songId: '<id-from-state.songs>' },
    { type: 'command', action: 'setBpm', bpm: 135 },
    { type: 'command', action: 'setTranspose', transpose: 2 },
    { type: 'command', action: 'setBaseNote', baseNote: 48 },
    { type: 'command', action: 'setLoop', loop: true },
    { type: 'command', action: 'setVoiceMode', voiceMode: 'slicer' },
    { type: 'command', action: 'setVolume', volume: 0.85 },
    { type: 'command', action: 'setMuted', muted: false },
    { type: 'command', action: 'setEqEnabled', enabled: true },
    { type: 'command', action: 'setReverbEnabled', enabled: true },
    { type: 'command', action: 'setReverbMix', wetPct: 35, decaySec: 2.0 },
    { type: 'command', action: 'noteOn', note: 48, velocity: 0.9 },
    { type: 'command', action: 'noteOff', note: 48 },
    { type: 'command', action: 'triggerKey', note: 48, durationMs: 320 },
  ],
} as const;
