import {
  TELOLET_KEY_COUNT,
  computePlaybackRateForNote,
  foldNoteIntoRange,
  getMappedKeyIndex,
} from '../midi/midiParser';
import {
  DEFAULT_AUDIO_FX_SETTINGS,
  loadAudioEffectsFromStorage,
  synthesizeReverb2Impulses,
} from './dspMath';
import { planSpeedChange } from './schedulerUtils';
import { findInstantSliceStartSec, getReversedSegmentRange } from './slicerUtils';
import type {
  AudioEffectsSettings,
  HornSlice,
  MidiSong,
  SlicerSettings,
  TeloletVoiceMode,
} from '../types/sound';

const BUILT_IN_ROOT_NOTE = 60; // C4 (261.63 Hz)

interface PlayingNoteVoice {
  note: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
  chokeGain?: GainNode;
  scheduledStart?: number;
  scheduledEnd?: number;
  eventIndex?: number;
  generation?: number;
  manual: boolean;
  isPreview?: boolean;
  sliceIndex?: number;
}

type AudioContextWithSink = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export interface TeloletPlaybackSnapshot {
  isPlaying: boolean;
  isPaused: boolean;
  positionSec: number;
  durationSec: number;
  activeNotes: number[];
  activeSliceIndices: number[];
}

function createSaturationCurve(drive = 2.1): Float32Array<ArrayBuffer> {
  const samples = 512;
  const buf = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * drive);
  }
  return curve;
}

function buildReversedAudioBuffer(source: AudioBuffer, ctx: BaseAudioContext): AudioBuffer {
  const reversed = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const srcData = source.getChannelData(ch);
    const dstData = reversed.getChannelData(ch);
    for (let i = 0, len = srcData.length; i < len; i++) {
      dstData[i] = srcData[len - 1 - i];
    }
  }
  return reversed;
}

async function synthesizeSupersawBuffer(): Promise<AudioBuffer> {
  const sampleRate = 44100;
  const duration = 2.0;
  const offline = new OfflineAudioContext(2, Math.ceil(sampleRate * duration), sampleRate);

  const env = offline.createGain();
  env.gain.setValueAtTime(0.0005, 0);
  env.gain.linearRampToValueAtTime(0.75, 0.008);
  env.gain.setValueAtTime(0.7, duration - 0.16);
  env.gain.exponentialRampToValueAtTime(0.0005, duration);

  const highPolish = offline.createBiquadFilter();
  highPolish.type = 'lowpass';
  highPolish.frequency.value = 11500;
  highPolish.Q.value = 0.7;

  const baseFreq = 261.63; // C4
  const sawVoices: Array<[detuneCents: number, pan: number, gain: number]> = [
    [-36, -0.85, 0.2],
    [-21, -0.52, 0.25],
    [-9, -0.24, 0.29],
    [0, 0, 0.36],
    [9, 0.24, 0.29],
    [21, 0.52, 0.25],
    [36, 0.85, 0.2],
  ];

  for (const [detune, panVal, gainVal] of sawVoices) {
    const osc = offline.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = baseFreq;
    osc.detune.value = detune;

    const panner = offline.createStereoPanner();
    panner.pan.value = panVal;

    const g = offline.createGain();
    g.gain.value = gainVal;

    osc.connect(g);
    g.connect(panner);
    panner.connect(highPolish);

    osc.start(0);
    osc.stop(duration);
  }

  // Subtle sub-octave anchor for fullness
  const subOsc = offline.createOscillator();
  subOsc.type = 'triangle';
  subOsc.frequency.value = baseFreq * 0.5;
  const subGain = offline.createGain();
  subGain.gain.value = 0.18;
  subOsc.connect(subGain);
  subGain.connect(highPolish);
  subOsc.start(0);
  subOsc.stop(duration);

  highPolish.connect(env);
  env.connect(offline.destination);

  return offline.startRendering();
}

/**
 * Generates a realistic 48-note chromatic telolet horn sample strip (C3..B6)
 * so users can immediately test FL Studio-style slicing, dragging markers, and MIDI playback.
 */
async function synthesizeDemo48NoteStripBuffer(): Promise<AudioBuffer> {
  const sampleRate = 22050;
  const slotSec = 0.24; // 0.24s * 48 = 11.52s total
  const noteSec = 0.175; // 65ms silent pause between each horn note
  const totalSec = slotSec * TELOLET_KEY_COUNT;
  const offline = new OfflineAudioContext(1, Math.ceil(sampleRate * totalSec), sampleRate);

  const shaper = offline.createWaveShaper();
  shaper.curve = createSaturationCurve(1.8);
  const lp = offline.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3200;
  lp.Q.value = 1.4;
  shaper.connect(lp);
  lp.connect(offline.destination);

  for (let i = 0; i < TELOLET_KEY_COUNT; i++) {
    const midiNote = 48 + i; // C3..B6
    const freq = 440 * Math.pow(2, (midiNote - 69) / 12);
    const start = i * slotSec;
    const end = start + noteSec;

    const env = offline.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(0.62, start + 0.012);
    env.gain.setValueAtTime(0.56, end - 0.04);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    const oscA = offline.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = freq;
    oscA.detune.value = -4;

    const oscB = offline.createOscillator();
    oscB.type = 'square';
    oscB.frequency.value = freq;
    oscB.detune.value = 4;

    const gA = offline.createGain();
    gA.gain.value = 0.55;
    const gB = offline.createGain();
    gB.gain.value = 0.22;

    oscA.connect(gA);
    oscB.connect(gB);
    gA.connect(env);
    gB.connect(env);
    env.connect(shaper);

    oscA.start(start);
    oscB.start(start);
    oscA.stop(end + 0.01);
    oscB.stop(end + 0.01);
  }

  return offline.startRendering();
}

export class TeloletHornEngine {
  private ctx: AudioContextWithSink | null = null;
  private masterGain: GainNode | null = null;
  private outputGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private eqBands: BiquadFilterNode[] = [];
  private eqMasterGain: GainNode | null = null;
  private revDryGain: GainNode | null = null;
  private revPreDelay: DelayNode | null = null;
  private revLowCut: BiquadFilterNode | null = null;
  private revHighCut: BiquadFilterNode | null = null;
  private revErConvolver: ConvolverNode | null = null;
  private revWetConvolver: ConvolverNode | null = null;
  private revTankDamp: BiquadFilterNode | null = null;
  private revModDelay: DelayNode | null = null;
  private revModLfo: OscillatorNode | null = null;
  private revModDepthGain: GainNode | null = null;
  private revErGain: GainNode | null = null;
  private revWetGain: GainNode | null = null;
  private revSepLL: GainNode | null = null;
  private revSepLR: GainNode | null = null;
  private revSepRL: GainNode | null = null;
  private revSepRR: GainNode | null = null;
  private lastIrKey = '';
  private irRebuildTimer: number | null = null;
  private fxSettings: AudioEffectsSettings =
    typeof window !== 'undefined' ? loadAudioEffectsFromStorage() : DEFAULT_AUDIO_FX_SETTINGS;

  private builtInBuffer: AudioBuffer | null = null;
  private primarySampleBuffer: AudioBuffer | null = null;
  private primarySampleReversedBuffer: AudioBuffer | null = null;
  private primarySampleRootNote = 60;
  private perNoteBuffers = new Map<number, AudioBuffer>();
  private voiceMode: TeloletVoiceMode = 'slicer';
  private volume = 0.85;
  private muted = false;
  private outputDeviceId = 'default';

  // Slicer settings
  private sliceInstantStartCache = new Map<number, number>();
  private slicerSettings: SlicerSettings = {
    attackMs: 1,
    releaseMs: 30,
    gateMode: true,
    cutOverlap: false,
    sensitivity: 55,
    slices: [],
  };

  // Playback / scheduler state
  private activeSong: MidiSong | null = null;
  private isPlaying = false;
  private isPaused = false;
  private loop = false;
  private speed = 1;
  private transpose = 0;
  private baseNote = 48;
  private autoFit48 = false;
  private songStartCtxTime = 0;
  private pausedOffsetSec = 0;
  private nextEventIndex = 0;
  private loopGeneration = 0;
  private schedulerTimer: number | null = null;
  private uiRafId = 0;
  private activeVoices = new Set<PlayingNoteVoice>();
  private noteRefCounts = new Map<number, number>();
  private sliceRefCounts = new Map<number, number>();
  private onUpdate: ((snapshot: TeloletPlaybackSnapshot) => void) | null = null;

  private ensureContext(): AudioContextWithSink {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      let ctx: AudioContextWithSink;
      try {
        ctx = new AudioCtx({ latencyHint: 'interactive' }) as AudioContextWithSink;
      } catch {
        ctx = new AudioCtx() as AudioContextWithSink;
      }

      // Voice summing bus (unity gain; volume/mute is applied post-FX)
      const master = ctx.createGain();
      master.gain.value = 1;

      // 1) FL Parametric EQ 2: 7 serial BiquadFilterNodes + master output trim
      const eqBands: BiquadFilterNode[] = [];
      let prevNode: AudioNode = master;
      for (let i = 0; i < 7; i++) {
        const filter = ctx.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = 1000;
        filter.Q.value = 1;
        filter.gain.value = 0;
        prevNode.connect(filter);
        prevNode = filter;
        eqBands.push(filter);
      }
      const eqMasterGain = ctx.createGain();
      eqMasterGain.gain.value = 1;
      prevNode.connect(eqMasterGain);

      // Gentle safety limiter before final volume/output
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      // 2) FL Fruity Reeverb 2 parallel stereo engine
      const revDryGain = ctx.createGain();
      revDryGain.gain.value = 1;
      eqMasterGain.connect(revDryGain);
      revDryGain.connect(limiter);

      const revPreDelay = ctx.createDelay(0.6);
      const revLowCut = ctx.createBiquadFilter();
      revLowCut.type = 'highpass';
      revLowCut.Q.value = 0.707;
      const revHighCut = ctx.createBiquadFilter();
      revHighCut.type = 'lowpass';
      revHighCut.Q.value = 0.707;

      eqMasterGain.connect(revPreDelay);
      revPreDelay.connect(revLowCut);
      revLowCut.connect(revHighCut);

      const revErConvolver = ctx.createConvolver();
      const revWetConvolver = ctx.createConvolver();
      const revTankDamp = ctx.createBiquadFilter();
      revTankDamp.type = 'lowpass';
      revTankDamp.Q.value = 0.707;

      const revModDelay = ctx.createDelay(0.05);
      revModDelay.delayTime.value = 0.008;
      const revModLfo = ctx.createOscillator();
      revModLfo.type = 'sine';
      revModLfo.frequency.value = 1.1;
      const revModDepthGain = ctx.createGain();
      revModDepthGain.gain.value = 0;
      revModLfo.connect(revModDepthGain);
      revModDepthGain.connect(revModDelay.delayTime);
      revModLfo.start();

      const revErGain = ctx.createGain();
      const revWetGain = ctx.createGain();
      const revReturnBus = ctx.createGain();

      revHighCut.connect(revErConvolver);
      revErConvolver.connect(revErGain);
      revErGain.connect(revReturnBus);

      revHighCut.connect(revWetConvolver);
      revWetConvolver.connect(revTankDamp);
      revTankDamp.connect(revModDelay);
      revModDelay.connect(revWetGain);
      revWetGain.connect(revReturnBus);

      // Stereo Separation Mid/Side matrix (-100% mono .. +100% extra wide)
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);
      const revSepLL = ctx.createGain();
      const revSepLR = ctx.createGain();
      const revSepRL = ctx.createGain();
      const revSepRR = ctx.createGain();

      revReturnBus.connect(splitter);
      splitter.connect(revSepLL, 0);
      splitter.connect(revSepRL, 0);
      splitter.connect(revSepLR, 1);
      splitter.connect(revSepRR, 1);
      revSepLL.connect(merger, 0, 0);
      revSepLR.connect(merger, 0, 0);
      revSepRL.connect(merger, 0, 1);
      revSepRR.connect(merger, 0, 1);
      merger.connect(limiter);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.78;
      analyser.minDecibels = -92;
      analyser.maxDecibels = -8;

      const outputGain = ctx.createGain();
      outputGain.gain.value = this.muted ? 0 : this.volume;

      limiter.connect(analyser);
      analyser.connect(outputGain);
      outputGain.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.outputGain = outputGain;
      this.analyser = analyser;
      this.eqBands = eqBands;
      this.eqMasterGain = eqMasterGain;
      this.revDryGain = revDryGain;
      this.revPreDelay = revPreDelay;
      this.revLowCut = revLowCut;
      this.revHighCut = revHighCut;
      this.revErConvolver = revErConvolver;
      this.revWetConvolver = revWetConvolver;
      this.revTankDamp = revTankDamp;
      this.revModDelay = revModDelay;
      this.revModLfo = revModLfo;
      this.revModDepthGain = revModDepthGain;
      this.revErGain = revErGain;
      this.revWetGain = revWetGain;
      this.revSepLL = revSepLL;
      this.revSepLR = revSepLR;
      this.revSepRL = revSepRL;
      this.revSepRR = revSepRR;

      this.applyFxToGraph(true);

      if (this.outputDeviceId && this.outputDeviceId !== 'default' && ctx.setSinkId) {
        ctx.setSinkId(this.outputDeviceId).catch(() => {});
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private applyReverbImpulseBuffers() {
    if (!this.ctx || !this.revErConvolver || !this.revWetConvolver) return;
    const rev = this.fxSettings.reverb;
    const key = `${Math.round(rev.sizePct)}-${Math.round(rev.diffusionPct)}-${rev.decaySec.toFixed(2)}-${Math.round(rev.dampingHz)}`;
    if (key === this.lastIrKey) return;
    this.lastIrKey = key;

    const sr = this.ctx.sampleRate;
    const ir = synthesizeReverb2Impulses(rev, sr);

    const erBuf = this.ctx.createBuffer(2, ir.earlyLeft.length, sr);
    erBuf.getChannelData(0).set(ir.earlyLeft);
    erBuf.getChannelData(1).set(ir.earlyRight);
    this.revErConvolver.buffer = erBuf;

    const wetBuf = this.ctx.createBuffer(2, ir.wetLeft.length, sr);
    wetBuf.getChannelData(0).set(ir.wetLeft);
    wetBuf.getChannelData(1).set(ir.wetRight);
    this.revWetConvolver.buffer = wetBuf;
  }

  private applyFxToGraph(immediateIr = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const { eq, reverb } = this.fxSettings;

    // Update 7 Parametric EQ bands
    for (let i = 0; i < this.eqBands.length; i++) {
      const node = this.eqBands[i];
      const cfg = eq.bands[i];
      if (!node || !cfg) continue;

      if (!eq.enabled || !cfg.enabled) {
        node.type = 'peaking';
        node.frequency.setTargetAtTime(cfg.freqHz, now, 0.012);
        node.Q.setTargetAtTime(1, now, 0.012);
        node.gain.setTargetAtTime(0, now, 0.012);
      } else {
        node.type = cfg.type;
        node.frequency.setTargetAtTime(
          Math.max(20, Math.min(this.ctx.sampleRate * 0.45, cfg.freqHz)),
          now,
          0.012
        );
        node.Q.setTargetAtTime(Math.max(0.25, Math.min(12, cfg.q)), now, 0.012);
        node.gain.setTargetAtTime(Math.max(-18, Math.min(18, cfg.gainDb)), now, 0.012);
      }
    }

    if (this.eqMasterGain) {
      const trim = eq.enabled ? Math.pow(10, eq.masterLevelDb / 20) : 1;
      this.eqMasterGain.gain.setTargetAtTime(trim, now, 0.015);
    }

    // Update Fruity Reeverb 2 nodes
    if (
      this.revDryGain &&
      this.revPreDelay &&
      this.revLowCut &&
      this.revHighCut &&
      this.revTankDamp &&
      this.revModLfo &&
      this.revModDepthGain &&
      this.revErGain &&
      this.revWetGain &&
      this.revSepLL &&
      this.revSepLR &&
      this.revSepRL &&
      this.revSepRR
    ) {
      if (!reverb.enabled) {
        this.revDryGain.gain.setTargetAtTime(1, now, 0.015);
        this.revErGain.gain.setTargetAtTime(0, now, 0.015);
        this.revWetGain.gain.setTargetAtTime(0, now, 0.015);
      } else {
        this.revDryGain.gain.setTargetAtTime(reverb.dryPct / 100, now, 0.015);
        this.revErGain.gain.setTargetAtTime((reverb.erPct / 100) * 0.9, now, 0.015);
        this.revWetGain.gain.setTargetAtTime((reverb.wetPct / 100) * 1.1, now, 0.015);
        this.revPreDelay.delayTime.setTargetAtTime(reverb.preDelayMs / 1000, now, 0.02);

        const lcHz = reverb.lowCutHz <= 22 ? 12 : reverb.lowCutHz;
        const hcHz = reverb.highCutHz >= 19500 ? 20000 : reverb.highCutHz;
        this.revLowCut.frequency.setTargetAtTime(lcHz, now, 0.02);
        this.revHighCut.frequency.setTargetAtTime(
          Math.min(this.ctx.sampleRate * 0.45, hcHz),
          now,
          0.02
        );

        const dampHz = reverb.dampingHz >= 19500 ? 20000 : reverb.dampingHz;
        this.revTankDamp.frequency.setTargetAtTime(
          Math.min(this.ctx.sampleRate * 0.45, dampHz),
          now,
          0.02
        );

        this.revModLfo.frequency.setTargetAtTime(reverb.modSpeedHz, now, 0.03);
        this.revModDepthGain.gain.setTargetAtTime(
          (reverb.modDepthPct / 100) * 0.0025,
          now,
          0.03
        );

        const sep = Math.max(-1, Math.min(1, reverb.stereoSepPct / 100));
        const crossSame = sep <= 0 ? 1 + 0.5 * sep : 1 + 0.35 * sep;
        const crossOther = sep <= 0 ? -0.5 * sep : -0.35 * sep;
        this.revSepLL.gain.setTargetAtTime(crossSame, now, 0.02);
        this.revSepRR.gain.setTargetAtTime(crossSame, now, 0.02);
        this.revSepLR.gain.setTargetAtTime(crossOther, now, 0.02);
        this.revSepRL.gain.setTargetAtTime(crossOther, now, 0.02);

        if (immediateIr || !this.lastIrKey) {
          this.applyReverbImpulseBuffers();
        } else {
          if (this.irRebuildTimer !== null) {
            window.clearTimeout(this.irRebuildTimer);
          }
          this.irRebuildTimer = window.setTimeout(() => {
            this.irRebuildTimer = null;
            this.applyReverbImpulseBuffers();
          }, 110);
        }
      }
    }
  }

  setAudioEffectsSettings(settings: AudioEffectsSettings) {
    this.fxSettings = settings;
    if (this.ctx) {
      this.applyFxToGraph(false);
    }
  }

  getMasterSpectrumData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  getSampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  async triggerTestHornBurst(): Promise<void> {
    const ctx = this.ensureContext();
    await this.ensureBuiltInBuffer();
    if (!this.masterGain) return;
    const notes = [this.baseNote + 7, this.baseNote + 12, this.baseNote + 16];
    const now = ctx.currentTime;
    notes.forEach((n, idx) => {
      const start = now + idx * 0.09;
      this.scheduleNote(n, start, 0.38, 0.9);
    });
  }

  setOnUpdate(cb: ((snapshot: TeloletPlaybackSnapshot) => void) | null) {
    this.onUpdate = cb;
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    if (this.outputGain && this.ctx) {
      this.outputGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
  }

  async setOutputDevice(deviceId: string) {
    this.outputDeviceId = deviceId;
    if (this.ctx && this.ctx.setSinkId) {
      await this.ctx.setSinkId(deviceId === 'default' ? '' : deviceId).catch(() => {});
    }
  }

  setVoiceMode(mode: TeloletVoiceMode) {
    this.voiceMode = mode;
  }

  setPrimarySampleRootNote(rootNote: number) {
    this.primarySampleRootNote = rootNote;
  }

  setSlicerSettings(settings: SlicerSettings) {
    if (settings.slices !== this.slicerSettings.slices) {
      this.sliceInstantStartCache.clear();
    }
    this.slicerSettings = settings;
  }

  setRangeSettings(baseNote: number, autoFit48: boolean) {
    this.baseNote = baseNote;
    this.autoFit48 = autoFit48;
  }

  setTranspose(semitones: number) {
    this.transpose = Math.max(-12, Math.min(12, Math.round(semitones)));
  }

  setLoop(loop: boolean) {
    this.loop = loop;
  }

  setSpeed(nextSpeed: number) {
    const clamped = Math.max(0.25, Math.min(4, nextSpeed));
    if (Math.abs(clamped - this.speed) < 0.0001) return;

    if (this.isPlaying && this.ctx && this.activeSong) {
      const nowCtx = this.ctx.currentTime;
      const voices = Array.from(this.activeVoices);
      const plan = planSpeedChange({
        voices: voices.map((v) => ({
          eventIndex: v.eventIndex ?? 0,
          scheduledStart: v.scheduledStart ?? 0,
          manual: v.manual,
          generation: v.generation ?? -1,
        })),
        nowCtxTime: nowCtx,
        songStartCtxTime: this.songStartCtxTime,
        oldSpeed: this.speed,
        newSpeed: clamped,
        currentNextEventIndex: this.nextEventIndex,
        currentGeneration: this.loopGeneration,
      });

      // Cancel ONLY future voices that have not begun playing yet so sounding notes never stutter
      for (const idx of plan.cancelIndices) {
        const voice = voices[idx];
        this.activeVoices.delete(voice);
        try {
          voice.source.onended = null;
          voice.gain.gain.cancelScheduledValues(nowCtx);
          voice.gain.gain.setValueAtTime(0.0001, nowCtx);
          voice.source.stop(nowCtx);
          voice.source.disconnect();
          voice.gain.disconnect();
          voice.chokeGain?.disconnect();
        } catch {
          // Already stopped or never started
        }
      }

      this.speed = clamped;
      this.songStartCtxTime = plan.newSongStartCtxTime;
      this.nextEventIndex = plan.nextEventIndex;
      // Immediately reschedule upcoming notes at the new tempo instead of waiting for the next 20ms tick
      this.scheduleAhead();
    } else {
      this.speed = clamped;
    }
  }

  async decodeSampleBlob(blob: Blob): Promise<{ buffer: AudioBuffer; durationSec: number }> {
    const ctx = this.ensureContext();
    const arrayBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    return {
      buffer: decoded,
      durationSec: Number(decoded.duration.toFixed(2)),
    };
  }

  async loadPrimarySampleFromBlob(
    blob: Blob,
    rootNote: number,
    switchMode: TeloletVoiceMode = 'slicer'
  ): Promise<number> {
    const ctx = this.ensureContext();
    const { buffer, durationSec } = await this.decodeSampleBlob(blob);
    this.primarySampleBuffer = buffer;
    this.primarySampleReversedBuffer = buildReversedAudioBuffer(buffer, ctx);
    this.primarySampleRootNote = rootNote;
    this.voiceMode = switchMode;
    this.sliceInstantStartCache.clear();
    return durationSec;
  }

  async loadDemo48NoteStrip(): Promise<{ durationSec: number; sampleRate: number }> {
    const ctx = this.ensureContext();
    const buffer = await synthesizeDemo48NoteStripBuffer();
    this.primarySampleBuffer = buffer;
    this.primarySampleReversedBuffer = buildReversedAudioBuffer(buffer, ctx);
    this.primarySampleRootNote = 60;
    this.voiceMode = 'slicer';
    this.sliceInstantStartCache.clear();
    return {
      durationSec: Number(buffer.duration.toFixed(2)),
      sampleRate: buffer.sampleRate,
    };
  }

  getPrimarySampleInfo(): {
    durationSec: number;
    sampleRate: number;
    samples: Float32Array;
  } | null {
    if (!this.primarySampleBuffer) return null;
    return {
      durationSec: this.primarySampleBuffer.duration,
      sampleRate: this.primarySampleBuffer.sampleRate,
      samples: this.primarySampleBuffer.getChannelData(0),
    };
  }

  hasPrimarySample(): boolean {
    return this.primarySampleBuffer !== null;
  }

  clearPrimarySample() {
    this.primarySampleBuffer = null;
    this.primarySampleReversedBuffer = null;
    this.sliceInstantStartCache.clear();
    this.voiceMode = 'built-in';
  }

  async loadPerNoteSampleFromBlob(note: number, blob: Blob): Promise<number> {
    const { buffer, durationSec } = await this.decodeSampleBlob(blob);
    this.perNoteBuffers.set(note, buffer);
    return durationSec;
  }

  removePerNoteSample(note: number) {
    this.perNoteBuffers.delete(note);
  }

  private async ensureBuiltInBuffer(): Promise<AudioBuffer> {
    if (!this.builtInBuffer) {
      this.builtInBuffer = await synthesizeSupersawBuffer();
    }
    return this.builtInBuffer;
  }

  private getActiveRangeCount(): number {
    if (
      this.voiceMode === 'slicer' &&
      this.primarySampleBuffer &&
      this.slicerSettings.slices.length > 0
    ) {
      return this.slicerSettings.slices.length;
    }
    return TELOLET_KEY_COUNT;
  }

  private isNotePlayable(note: number): boolean {
    if (this.perNoteBuffers.has(note)) return true;
    return getMappedKeyIndex(note, this.baseNote, this.getActiveRangeCount()) !== null;
  }

  private resolveNoteForPlayback(rawNote: number): number {
    const transposed = Math.max(0, Math.min(127, rawNote + this.transpose));
    if (this.autoFit48) {
      return foldNoteIntoRange(transposed, this.baseNote, this.getActiveRangeCount());
    }
    return transposed;
  }

  private getSliceIndexForNote(note: number): number | null {
    return getMappedKeyIndex(note, this.baseNote, this.slicerSettings.slices.length);
  }

  private getSlicePlaybackConfig(sliceIndex: number): {
    buffer: AudioBuffer;
    offset: number;
    duration: number;
    rate: number;
    gain: number;
  } | null {
    const slices = this.slicerSettings.slices;
    const slice: HornSlice | undefined = slices[sliceIndex];
    if (!slice || !this.primarySampleBuffer) return null;

    const totalDur = this.primarySampleBuffer.duration;
    const rate = Math.max(0.125, Math.min(4, Math.pow(2, slice.pitchSemitones / 12)));

    if (slice.reverse && this.primarySampleReversedBuffer) {
      const mapped = getReversedSegmentRange(totalDur, slice.startSec, slice.endSec);
      return {
        buffer: this.primarySampleReversedBuffer,
        offset: mapped.startOffset,
        duration: mapped.playDuration,
        rate,
        gain: slice.gain,
      };
    }

    const start = Math.max(0, Math.min(totalDur - 0.01, slice.startSec));
    const end = Math.max(start + 0.01, Math.min(totalDur, slice.endSec));
    let instantStart = this.sliceInstantStartCache.get(sliceIndex);
    if (instantStart === undefined) {
      const samples = this.primarySampleBuffer.getChannelData(0);
      instantStart = findInstantSliceStartSec(
        samples,
        this.primarySampleBuffer.sampleRate,
        start,
        end
      );
      this.sliceInstantStartCache.set(sliceIndex, instantStart);
    }
    const safeOffset = Math.max(start, Math.min(end - 0.01, instantStart));
    return {
      buffer: this.primarySampleBuffer,
      offset: safeOffset,
      duration: Math.max(0.01, end - safeOffset),
      rate,
      gain: slice.gain,
    };
  }

  private getBufferAndRate(note: number): { buffer: AudioBuffer; rate: number } | null {
    const specific = this.perNoteBuffers.get(note);
    if (specific) {
      return { buffer: specific, rate: 1 };
    }

    if (this.builtInBuffer) {
      return {
        buffer: this.builtInBuffer,
        rate: computePlaybackRateForNote(note, BUILT_IN_ROOT_NOTE),
      };
    }

    return null;
  }

  private addVisual(note: number, sliceIndex?: number) {
    this.noteRefCounts.set(note, (this.noteRefCounts.get(note) ?? 0) + 1);
    if (typeof sliceIndex === 'number') {
      this.sliceRefCounts.set(sliceIndex, (this.sliceRefCounts.get(sliceIndex) ?? 0) + 1);
    }
  }

  private removeVisual(note: number, sliceIndex?: number) {
    const nextNote = (this.noteRefCounts.get(note) ?? 1) - 1;
    if (nextNote <= 0) this.noteRefCounts.delete(note);
    else this.noteRefCounts.set(note, nextNote);

    if (typeof sliceIndex === 'number') {
      const nextSlice = (this.sliceRefCounts.get(sliceIndex) ?? 1) - 1;
      if (nextSlice <= 0) this.sliceRefCounts.delete(sliceIndex);
      else this.sliceRefCounts.set(sliceIndex, nextSlice);
    }
  }

  private emitSnapshot() {
    this.onUpdate?.({
      isPlaying: this.isPlaying,
      isPaused: this.isPaused,
      positionSec: this.getCurrentPositionSec(),
      durationSec: this.activeSong?.durationSec ?? 0,
      activeNotes: Array.from(this.noteRefCounts.keys()).sort((a, b) => a - b),
      activeSliceIndices: Array.from(this.sliceRefCounts.keys()).sort((a, b) => a - b),
    });
  }

  stopPreviewSlices(): void {
    let changed = false;
    const now = this.ctx?.currentTime ?? 0;
    const relSec = Math.max(0.008, Math.min(0.04, this.slicerSettings.releaseMs / 1000));

    for (const voice of Array.from(this.activeVoices)) {
      if (!voice.isPreview) continue;
      this.activeVoices.delete(voice);
      this.removeVisual(voice.note, voice.sliceIndex);
      changed = true;
      try {
        voice.source.onended = null;
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
        voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + relSec);
        voice.source.stop(now + relSec + 0.008);
      } catch {
        // Already stopped
      }
    }

    if (changed) {
      this.emitSnapshot();
    }
  }

  async previewSlice(
    sliceIndex: number,
    shouldCancel?: () => boolean
  ): Promise<PlayingNoteVoice | null> {
    const ctx = this.ensureContext();
    this.stopPreviewSlices();
    if (shouldCancel?.()) return null;

    const cfg = this.getSlicePlaybackConfig(sliceIndex);
    if (!cfg || !this.masterGain) return null;

    const now = ctx.currentTime;
    const playLen = Math.max(0.015, cfg.duration / cfg.rate);
    const attackSec = this.getAttackSec(playLen * 0.45);
    const releaseSec = Math.max(0.004, Math.min(playLen * 0.4, this.slicerSettings.releaseMs / 1000));
    const endAt = now + playLen;

    const source = ctx.createBufferSource();
    source.buffer = cfg.buffer;
    source.playbackRate.value = cfg.rate;

    const gain = ctx.createGain();
    const peak = Math.max(0.05, Math.min(1.5, 0.8 * cfg.gain));
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + attackSec);
    gain.gain.setValueAtTime(peak, Math.max(now + attackSec, endAt - releaseSec));
    gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

    source.connect(gain);
    gain.connect(this.masterGain);

    const mappedNote = this.baseNote + sliceIndex;
    const voice: PlayingNoteVoice = {
      note: mappedNote,
      source,
      gain,
      manual: true,
      isPreview: true,
      sliceIndex,
    };
    this.activeVoices.add(voice);
    this.addVisual(mappedNote, sliceIndex);
    this.emitSnapshot();

    source.onended = () => {
      if (this.activeVoices.has(voice)) {
        this.activeVoices.delete(voice);
        this.removeVisual(mappedNote, sliceIndex);
        this.emitSnapshot();
      }
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };

    source.start(now, cfg.offset, cfg.duration);
    try {
      source.stop(endAt + 0.006);
    } catch {
      // Already ends sooner via duration argument
    }
    return voice;
  }

  async triggerManualNoteDown(
    note: number,
    shouldCancel?: () => boolean
  ): Promise<PlayingNoteVoice | null> {
    const ctx = this.ensureContext();
    if (!this.masterGain) return null;
    if (shouldCancel?.()) return null;

    // Slicer mode plays the exact slice mapped to this key while held
    if (this.voiceMode === 'slicer' && this.primarySampleBuffer && this.slicerSettings.slices.length > 0 && !this.perNoteBuffers.has(note)) {
      const sliceIndex = this.getSliceIndexForNote(note);
      if (sliceIndex === null) return null;
      const cfg = this.getSlicePlaybackConfig(sliceIndex);
      if (!cfg) return null;

      const now = ctx.currentTime;
      const playLen = Math.max(0.015, cfg.duration / cfg.rate);
      const attackSec = this.getAttackSec(playLen * 0.45);

      const source = ctx.createBufferSource();
      source.buffer = cfg.buffer;
      source.playbackRate.value = cfg.rate;

      const gain = ctx.createGain();
      const peak = Math.max(0.05, Math.min(1.5, 0.8 * cfg.gain));
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + attackSec);

      source.connect(gain);
      gain.connect(this.masterGain);

      const voice: PlayingNoteVoice = { note, source, gain, manual: true, sliceIndex };
      this.activeVoices.add(voice);
      this.addVisual(note, sliceIndex);
      this.emitSnapshot();

      source.onended = () => {
        if (this.activeVoices.has(voice)) {
          this.activeVoices.delete(voice);
          this.removeVisual(note, sliceIndex);
          this.emitSnapshot();
        }
      };

      source.start(now, cfg.offset, cfg.duration);
      return voice;
    }

    if (!this.isNotePlayable(note)) return null;

    await this.ensureBuiltInBuffer();
    if (shouldCancel?.()) return null;
    const resolved = this.getBufferAndRate(note);
    if (!resolved) return null;

    const source = ctx.createBufferSource();
    source.buffer = resolved.buffer;
    source.playbackRate.value = resolved.rate;
    if (resolved.buffer === this.builtInBuffer) {
      source.loop = true;
      source.loopStart = 0.08;
      source.loopEnd = Math.max(0.25, resolved.buffer.duration - 0.2);
    }

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const attackSec = this.getAttackSec(0.25);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.75, now + attackSec);

    source.connect(gain);
    gain.connect(this.masterGain);

    const voice: PlayingNoteVoice = { note, source, gain, manual: true };
    this.activeVoices.add(voice);
    this.addVisual(note);
    this.emitSnapshot();

    source.onended = () => {
      if (this.activeVoices.has(voice)) {
        this.activeVoices.delete(voice);
        this.removeVisual(note);
        this.emitSnapshot();
      }
    };

    source.start(now);
    return voice;
  }

  releaseManualNote(voice: PlayingNoteVoice | null) {
    if (!voice || !this.ctx || !this.activeVoices.has(voice)) return;
    const now = this.ctx.currentTime;
    const relSec = Math.max(0.008, Math.min(0.08, this.slicerSettings.releaseMs / 1000));
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(0.001, voice.gain.gain.value), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + relSec);
      voice.source.stop(now + relSec + 0.012);
    } catch {
      // Already stopped
    }
  }

  private getAttackSec(maxAllowedSec: number): number {
    // 0ms maps to a tiny 0.3ms anti-click micro-ramp so rapid zigzag horns trigger instantaneously
    const raw = Math.max(0.0003, Math.min(0.2, this.slicerSettings.attackMs / 1000));
    return Math.min(Math.max(0.0003, maxAllowedSec), raw);
  }

  private chokeOverlappingMidiVoices(safeStart: number) {
    const nowCtx = this.ctx?.currentTime ?? 0;
    const cutFadeSec = 0.002;

    for (const prev of this.activeVoices) {
      if (prev.manual) continue;
      // Prune voices whose scheduled end already elapsed so fast zigzag patterns stay light
      if (typeof prev.scheduledEnd === 'number' && prev.scheduledEnd < nowCtx - 0.04) {
        this.activeVoices.delete(prev);
        try {
          prev.source.disconnect();
          prev.gain.disconnect();
          prev.chokeGain?.disconnect();
        } catch {
          // Ignore
        }
        continue;
      }

      if (!this.slicerSettings.cutOverlap || !prev.chokeGain) continue;
      const pStart = prev.scheduledStart ?? 0;
      const pEnd = prev.scheduledEnd ?? Number.POSITIVE_INFINITY;
      // Only cut notes that began strictly earlier (preserves simultaneous chord hits)
      if (pStart < safeStart - 0.002 && pEnd > safeStart) {
        const cutAt = Math.max(nowCtx + 0.0003, pStart + 0.001, safeStart - cutFadeSec);
        const fadeEnd = Math.max(cutAt + 0.0015, safeStart + 0.001);
        try {
          prev.chokeGain.gain.cancelScheduledValues(cutAt);
          prev.chokeGain.gain.setValueAtTime(1, cutAt);
          prev.chokeGain.gain.linearRampToValueAtTime(0.0001, fadeEnd);
          prev.source.stop(fadeEnd + 0.002);
          prev.scheduledEnd = fadeEnd;
        } catch {
          // Already stopped or scheduled past end
        }
      }
    }
  }

  private scheduleNote(
    note: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    eventIndex?: number,
    generation?: number
  ) {
    if (!this.ctx || !this.masterGain) return;
    // Ignore out-of-range / unused notes completely without choking active voices
    if (!this.isNotePlayable(note)) return;
    const safeStart = Math.max(this.ctx.currentTime, startTime);

    // Prevent overlapping MIDI notes from stacking on top of each other
    this.chokeOverlappingMidiVoices(safeStart);

    // Slicer mode
    if (
      this.voiceMode === 'slicer' &&
      this.primarySampleBuffer &&
      this.slicerSettings.slices.length > 0 &&
      !this.perNoteBuffers.has(note)
    ) {
      const sliceIndex = this.getSliceIndexForNote(note);
      if (sliceIndex === null) return;
      const cfg = this.getSlicePlaybackConfig(sliceIndex);
      if (!cfg) return;

      const source = this.ctx.createBufferSource();
      source.buffer = cfg.buffer;
      source.playbackRate.value = cfg.rate;

      const midiDur = Math.max(0.015, durationSec / this.speed);
      const naturalDur = cfg.duration / cfg.rate;
      const playLen = this.slicerSettings.gateMode ? Math.min(midiDur, naturalDur) : naturalDur;

      const attackSec = this.getAttackSec(playLen * 0.45);
      const releaseSec = Math.max(0.004, Math.min(playLen * 0.4, this.slicerSettings.releaseMs / 1000));
      const endAt = safeStart + playLen;

      const gain = this.ctx.createGain();
      const chokeGain = this.ctx.createGain();
      chokeGain.gain.setValueAtTime(1, safeStart);

      const peak = Math.max(0.08, Math.min(1.4, velocity * 0.72 * cfg.gain));
      gain.gain.setValueAtTime(0.0001, safeStart);
      gain.gain.linearRampToValueAtTime(peak, safeStart + attackSec);
      gain.gain.setValueAtTime(peak, Math.max(safeStart + attackSec, endAt - releaseSec));
      gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

      source.connect(gain);
      gain.connect(chokeGain);
      chokeGain.connect(this.masterGain);

      const voice: PlayingNoteVoice = {
        note,
        source,
        gain,
        chokeGain,
        scheduledStart: safeStart,
        scheduledEnd: endAt,
        eventIndex,
        generation,
        manual: false,
        sliceIndex,
      };
      this.activeVoices.add(voice);
      source.onended = () => {
        this.activeVoices.delete(voice);
        try {
          source.disconnect();
          gain.disconnect();
          chokeGain.disconnect();
        } catch {
          // Ignore
        }
      };

      const sourceSliceDur = Math.max(0.01, Math.min(cfg.duration, playLen * cfg.rate));
      source.start(safeStart, cfg.offset, sourceSliceDur);
      try {
        source.stop(endAt + 0.004);
      } catch {
        // Ignore if offset+duration already finishes sooner
      }
      return;
    }

    const resolved = this.getBufferAndRate(note);
    if (!resolved) return;

    const source = this.ctx.createBufferSource();
    source.buffer = resolved.buffer;
    source.playbackRate.value = resolved.rate;

    const noteDur = Math.max(0.015, durationSec / this.speed);
    if (resolved.buffer === this.builtInBuffer && noteDur > resolved.buffer.duration - 0.15) {
      source.loop = true;
      source.loopStart = 0.08;
      source.loopEnd = Math.max(0.25, resolved.buffer.duration - 0.2);
    }

    const gain = this.ctx.createGain();
    const chokeGain = this.ctx.createGain();
    chokeGain.gain.setValueAtTime(1, safeStart);

    const peak = Math.max(0.18, Math.min(0.85, velocity * 0.62));
    const attackSec = this.getAttackSec(noteDur * 0.45);
    const releaseSec = Math.max(0.004, Math.min(noteDur * 0.4, this.slicerSettings.releaseMs / 1000));
    const endAt = safeStart + noteDur;

    gain.gain.setValueAtTime(0.0001, safeStart);
    gain.gain.linearRampToValueAtTime(peak, safeStart + attackSec);
    gain.gain.setValueAtTime(peak, Math.max(safeStart + attackSec, endAt - releaseSec));
    gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

    source.connect(gain);
    gain.connect(chokeGain);
    chokeGain.connect(this.masterGain);

    const voice: PlayingNoteVoice = {
      note,
      source,
      gain,
      chokeGain,
      scheduledStart: safeStart,
      scheduledEnd: endAt,
      eventIndex,
      generation,
      manual: false,
    };
    this.activeVoices.add(voice);

    source.onended = () => {
      this.activeVoices.delete(voice);
      try {
        source.disconnect();
        gain.disconnect();
        chokeGain.disconnect();
      } catch {
        // Ignore
      }
    };

    source.start(safeStart);
    source.stop(endAt + 0.006);
  }

  private findNextEventIndex(posSec: number): number {
    if (!this.activeSong) return 0;
    const idx = this.activeSong.notes.findIndex((n) => n.timeSec >= posSec - 0.01);
    return idx === -1 ? this.activeSong.notes.length : idx;
  }

  getCurrentPositionSec(): number {
    if (!this.activeSong) return 0;
    if (!this.isPlaying || !this.ctx) {
      return Math.max(0, Math.min(this.activeSong.durationSec, this.pausedOffsetSec));
    }
    const elapsed = (this.ctx.currentTime - this.songStartCtxTime) * this.speed;
    return Math.max(0, Math.min(this.activeSong.durationSec, elapsed));
  }

  async playSong(song: MidiSong, startOffsetSec = 0) {
    const ctx = this.ensureContext();
    await this.ensureBuiltInBuffer();

    this.stopSong(false);
    this.activeSong = song;
    this.loopGeneration += 1;
    const clampedOffset = Math.max(0, Math.min(song.durationSec, startOffsetSec));
    this.pausedOffsetSec = clampedOffset;
    this.isPlaying = true;
    this.isPaused = false;
    this.songStartCtxTime = ctx.currentTime - clampedOffset / this.speed;
    this.nextEventIndex = this.findNextEventIndex(clampedOffset);

    this.scheduleAhead();
    this.runScheduler();
    this.startUiLoop();
    this.emitSnapshot();
  }

  pauseSong() {
    if (!this.isPlaying) return;
    this.pausedOffsetSec = this.getCurrentPositionSec();
    this.isPlaying = false;
    this.isPaused = true;
    this.stopTimers();
    this.cancelScheduledVoices();
    this.noteRefCounts.clear();
    this.sliceRefCounts.clear();
    this.emitSnapshot();
  }

  stopSong(resetOffset = true) {
    this.isPlaying = false;
    this.isPaused = false;
    this.stopTimers();
    this.cancelScheduledVoices();
    this.noteRefCounts.clear();
    this.sliceRefCounts.clear();
    if (resetOffset) {
      this.pausedOffsetSec = 0;
    }
    this.emitSnapshot();
  }

  seekTo(offsetSec: number) {
    if (!this.activeSong) return;
    const clamped = Math.max(0, Math.min(this.activeSong.durationSec, offsetSec));
    if (this.isPlaying && this.ctx) {
      this.cancelScheduledVoices();
      this.loopGeneration += 1;
      this.pausedOffsetSec = clamped;
      this.songStartCtxTime = this.ctx.currentTime - clamped / this.speed;
      this.nextEventIndex = this.findNextEventIndex(clamped);
      this.scheduleAhead();
    } else {
      this.pausedOffsetSec = clamped;
    }
    this.emitSnapshot();
  }

  private cancelScheduledVoices() {
    const now = this.ctx?.currentTime ?? 0;
    const fadeSec = 0.006;
    for (const voice of Array.from(this.activeVoices)) {
      if (!voice.manual) {
        this.activeVoices.delete(voice);
        try {
          voice.source.onended = null;
          voice.gain.gain.cancelScheduledValues(now);
          voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
          voice.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
          voice.source.stop(now + fadeSec + 0.004);
          window.setTimeout(() => {
            try {
              voice.source.disconnect();
              voice.gain.disconnect();
              voice.chokeGain?.disconnect();
            } catch {
              // Ignore
            }
          }, 25);
        } catch {
          // Already stopped
        }
      }
    }
  }

  private stopTimers() {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.uiRafId) {
      window.cancelAnimationFrame(this.uiRafId);
      this.uiRafId = 0;
    }
  }

  private scheduleAhead() {
    if (!this.isPlaying || !this.ctx || !this.activeSong) return;
    const lookaheadSec = 0.14;
    const nowCtx = this.ctx.currentTime;
    const currentSongSec = (nowCtx - this.songStartCtxTime) * this.speed;
    const horizonSongSec = currentSongSec + lookaheadSec * this.speed;
    const gen = this.loopGeneration;

    while (
      this.nextEventIndex < this.activeSong.notes.length &&
      this.activeSong.notes[this.nextEventIndex].timeSec <= horizonSongSec
    ) {
      const eventIndex = this.nextEventIndex++;
      const ev = this.activeSong.notes[eventIndex];
      const targetCtxTime = this.songStartCtxTime + ev.timeSec / this.speed;
      const playbackNote = this.resolveNoteForPlayback(ev.note);
      this.scheduleNote(
        playbackNote,
        targetCtxTime,
        ev.durationSec,
        ev.velocity,
        eventIndex,
        gen
      );
    }

    if (currentSongSec >= this.activeSong.durationSec + 0.08) {
      if (this.loop) {
        this.loopGeneration += 1;
        this.pausedOffsetSec = 0;
        this.songStartCtxTime = this.ctx.currentTime;
        this.nextEventIndex = 0;
      } else {
        this.stopSong(true);
      }
    }
  }

  private runScheduler() {
    this.schedulerTimer = window.setInterval(() => {
      this.scheduleAhead();
    }, 20);
  }

  private startUiLoop() {
    let lastPosEmitMs = 0;
    let lastNotesKey = '';
    let lastSlicesKey = '';

    const tick = (nowMs: number) => {
      if (!this.isPlaying || !this.activeSong) return;
      const pos = this.getCurrentPositionSec();
      const activeNotes = new Set<number>();
      const activeSlices = new Set<number>();

      for (const voice of this.activeVoices) {
        if (voice.manual) {
          activeNotes.add(voice.note);
          if (typeof voice.sliceIndex === 'number') activeSlices.add(voice.sliceIndex);
        }
      }

      const notes = this.activeSong.notes;
      for (let i = 0; i < notes.length; i++) {
        const ev = notes[i];
        if (ev.timeSec > pos) break; // Notes are sorted by timeSec
        if (ev.timeSec + ev.durationSec >= pos) {
          const resolvedNote = this.resolveNoteForPlayback(ev.note);
          if (this.isNotePlayable(resolvedNote)) {
            activeNotes.add(resolvedNote);
            if (this.voiceMode === 'slicer') {
              const sliceIdx = this.getSliceIndexForNote(resolvedNote);
              if (sliceIdx !== null) activeSlices.add(sliceIdx);
            }
          }
        }
      }

      const sortedNotes = Array.from(activeNotes).sort((a, b) => a - b);
      const sortedSlices = Array.from(activeSlices).sort((a, b) => a - b);
      const notesKey = sortedNotes.join(',');
      const slicesKey = sortedSlices.join(',');
      const stateChanged = notesKey !== lastNotesKey || slicesKey !== lastSlicesKey;

      // Hard-cap UI updates to ~30 FPS even during rapid zigzag trills so React never stalls audio
      if (nowMs - lastPosEmitMs >= 33 && (stateChanged || nowMs - lastPosEmitMs >= 50)) {
        lastPosEmitMs = nowMs;
        lastNotesKey = notesKey;
        lastSlicesKey = slicesKey;
        this.onUpdate?.({
          isPlaying: true,
          isPaused: false,
          positionSec: pos,
          durationSec: this.activeSong.durationSec,
          activeNotes: sortedNotes,
          activeSliceIndices: sortedSlices,
        });
      }
      this.uiRafId = window.requestAnimationFrame(tick);
    };
    this.uiRafId = window.requestAnimationFrame(tick);
  }
}

export const teloletEngine = new TeloletHornEngine();
