import type { SoundItem } from '../types/sound';
import { extractWaveformPeaks } from '../utils/audioUtils';
import { synthesizeTruckBuffer } from './truckSynth';
import { getCustomSoundBlob } from '../storage/customSoundsDb';

interface ActiveVoice {
  voiceId: number;
  soundId: string;
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  startedAt: number;
  offsetSec: number;
  durationSec: number;
  rate: number;
  loop: boolean;
  isPrimary: boolean;
}

type AudioContextWithSink = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export interface EngineCallbacks {
  onTrackEnded?: (soundId: string, voiceId: number, wasPrimary: boolean) => void;
}

class CabDeckAudioEngine {
  private ctx: AudioContextWithSink | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private waveformCache = new Map<string, number[]>();
  private activeVoices = new Map<number, ActiveVoice>();
  private nextVoiceId = 1;
  private volume = 0.85;
  private muted = false;
  private outputDeviceId = 'default';
  private callbacks: EngineCallbacks = {};

  setCallbacks(callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureContext(): AudioContextWithSink {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx() as AudioContextWithSink;
      const master = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(analyser);
      analyser.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = master;
      this.analyser = analyser;

      if (this.outputDeviceId && this.outputDeviceId !== 'default' && ctx.setSinkId) {
        ctx.setSinkId(this.outputDeviceId).catch(() => {
          // Gracefully fall back to default output
        });
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const target = this.muted ? 0 : this.volume;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    }
  }

  supportsOutputSelection(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof AudioContext !== 'undefined' &&
      'setSinkId' in AudioContext.prototype
    );
  }

  async setOutputDevice(deviceId: string): Promise<boolean> {
    this.outputDeviceId = deviceId;
    if (!this.ctx || !this.ctx.setSinkId) {
      return false;
    }
    try {
      await this.ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
      return true;
    } catch {
      return false;
    }
  }

  async getBuffer(sound: SoundItem): Promise<AudioBuffer> {
    const cached = this.bufferCache.get(sound.id);
    if (cached) return cached;

    let buffer: AudioBuffer;
    if (sound.source === 'built-in' && sound.synthId) {
      buffer = await synthesizeTruckBuffer(sound.synthId, sound.durationSec);
    } else {
      const blob = await getCustomSoundBlob(sound.id);
      if (!blob) {
        throw new Error(`Audio file for "${sound.name}" could not be found in local storage.`);
      }
      const arrayBuf = await blob.arrayBuffer();
      const ctx = this.ensureContext();
      buffer = await ctx.decodeAudioData(arrayBuf.slice(0));
    }

    this.bufferCache.set(sound.id, buffer);
    this.waveformCache.set(sound.id, extractWaveformPeaks(buffer.getChannelData(0), 64));
    return buffer;
  }

  async decodeBlobDurationAndPeaks(
    blob: Blob,
    barCount = 64
  ): Promise<{ durationSec: number; peaks: number[] }> {
    const arrayBuf = await blob.arrayBuffer();
    const ctx = this.ensureContext();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    return {
      durationSec: Number(decoded.duration.toFixed(2)),
      peaks: extractWaveformPeaks(decoded.getChannelData(0), barCount),
    };
  }

  getCachedWaveform(soundId: string): number[] | null {
    return this.waveformCache.get(soundId) ?? null;
  }

  async primeWaveform(sound: SoundItem): Promise<number[]> {
    const existing = this.waveformCache.get(sound.id);
    if (existing) return existing;
    const buffer = await this.getBuffer(sound);
    const peaks = extractWaveformPeaks(buffer.getChannelData(0), 64);
    this.waveformCache.set(sound.id, peaks);
    return peaks;
  }

  removeCachedSound(soundId: string) {
    this.stopSound(soundId);
    this.bufferCache.delete(soundId);
    this.waveformCache.delete(soundId);
  }

  async playSound(
    sound: SoundItem,
    options: {
      offsetSec?: number;
      rate?: number;
      loop?: boolean;
      stopOthers?: boolean;
      isPrimary?: boolean;
    } = {}
  ): Promise<number> {
    const ctx = this.ensureContext();
    if (!this.masterGain) {
      throw new Error('Audio output is not ready.');
    }

    if (options.stopOthers) {
      this.stopAll();
    }

    const buffer = await this.getBuffer(sound);
    const rate = options.rate ?? 1;
    const loop = Boolean(options.loop);
    const clampedOffset = Math.max(0, Math.min(options.offsetSec ?? 0, Math.max(0, buffer.duration - 0.02)));

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.loop = loop;

    const gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(1, ctx.currentTime);
    source.connect(gainNode);
    gainNode.connect(this.masterGain);

    const voiceId = this.nextVoiceId++;
    const voice: ActiveVoice = {
      voiceId,
      soundId: sound.id,
      source,
      gainNode,
      startedAt: ctx.currentTime,
      offsetSec: clampedOffset,
      durationSec: buffer.duration,
      rate,
      loop,
      isPrimary: options.isPrimary ?? true,
    };

    this.activeVoices.set(voiceId, voice);

    source.onended = () => {
      const stillActive = this.activeVoices.get(voiceId);
      if (stillActive) {
        this.activeVoices.delete(voiceId);
        this.callbacks.onTrackEnded?.(sound.id, voiceId, voice.isPrimary);
      }
    };

    source.start(0, clampedOffset);
    return voiceId;
  }

  updatePrimaryPlaybackRate(rate: number) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of this.activeVoices.values()) {
      if (voice.isPrimary) {
        const elapsed = (now - voice.startedAt) * voice.rate;
        voice.offsetSec = voice.loop
          ? (voice.offsetSec + elapsed) % Math.max(0.01, voice.durationSec)
          : Math.min(voice.durationSec, voice.offsetSec + elapsed);
        voice.startedAt = now;
        voice.rate = rate;
        voice.source.playbackRate.setValueAtTime(rate, now);
      }
    }
  }

  updatePrimaryLoop(loop: boolean) {
    for (const voice of this.activeVoices.values()) {
      if (voice.isPrimary) {
        voice.loop = loop;
        voice.source.loop = loop;
      }
    }
  }

  stopSound(soundId: string) {
    for (const [id, voice] of this.activeVoices.entries()) {
      if (voice.soundId === soundId) {
        this.activeVoices.delete(id);
        try {
          voice.source.onended = null;
          voice.source.stop();
          voice.source.disconnect();
          voice.gainNode.disconnect();
        } catch {
          // Already stopped
        }
      }
    }
  }

  stopAll() {
    for (const [id, voice] of this.activeVoices.entries()) {
      this.activeVoices.delete(id);
      try {
        voice.source.onended = null;
        voice.source.stop();
        voice.source.disconnect();
        voice.gainNode.disconnect();
      } catch {
        // Already stopped
      }
    }
  }

  getActiveSoundIds(): string[] {
    return Array.from(new Set(Array.from(this.activeVoices.values()).map((v) => v.soundId)));
  }

  getSoundProgress(soundId: string): { positionSec: number; durationSec: number } | null {
    if (!this.ctx) return null;
    let latest: ActiveVoice | null = null;
    for (const voice of this.activeVoices.values()) {
      if (voice.soundId === soundId) {
        if (!latest || voice.voiceId > latest.voiceId) {
          latest = voice;
        }
      }
    }
    if (!latest) return null;
    const elapsed = (this.ctx.currentTime - latest.startedAt) * latest.rate;
    const rawPos = latest.offsetSec + elapsed;
    const positionSec = latest.loop
      ? rawPos % Math.max(0.01, latest.durationSec)
      : Math.min(latest.durationSec, Math.max(0, rawPos));
    return { positionSec, durationSec: latest.durationSec };
  }

  getFrequencyLevels(barCount = 16): number[] {
    if (!this.analyser || this.activeVoices.size === 0 || this.muted) {
      return Array.from({ length: barCount }, () => 0);
    }
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    const step = Math.max(1, Math.floor(data.length / barCount));
    const levels: number[] = [];
    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) {
        sum += data[Math.min(data.length - 1, i * step + j)] ?? 0;
      }
      levels.push(sum / (step * 255));
    }
    return levels;
  }
}

export const audioEngine = new CabDeckAudioEngine();
