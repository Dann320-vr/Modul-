import type {
  AudioEffectsSettings,
  EqBandConfig,
  EqBandType,
  ParametricEqSettings,
  Reverb2Settings,
} from '../types/sound';

export const FX_STORAGE_KEY = 'cabdeck:fx:v1';

export const MIN_FREQ_HZ = 20;
export const MAX_FREQ_HZ = 20000;
export const MIN_GAIN_DB = -18;
export const MAX_GAIN_DB = 18;

/** Signature FL Studio Fruity Parametric EQ 2 band colors (1..7) */
export const EQ_BAND_COLORS: readonly string[] = [
  '#EC4899', // 1: Sub / Low Cut (Pink-Magenta)
  '#F97316', // 2: Bass (Orange)
  '#F59E0B', // 3: Low Mid (Amber)
  '#84CC16', // 4: Mid (Lime)
  '#22C55E', // 5: High Mid (Green)
  '#06B6D4', // 6: Presence (Cyan)
  '#818CF8', // 7: Treble / Air (Indigo)
];

export const EQ_BAND_LABELS: readonly string[] = [
  'Sub',
  'Bass',
  'Low Mid',
  'Mid',
  'High Mid',
  'Presence',
  'Treble',
];

export const EQ_FILTER_TYPES: readonly { value: EqBandType; label: string; short: string }[] = [
  { value: 'peaking', label: 'Peaking', short: 'Peak' },
  { value: 'lowshelf', label: 'Low Shelf', short: 'LS' },
  { value: 'highshelf', label: 'High Shelf', short: 'HS' },
  { value: 'highpass', label: 'High Pass', short: 'HP' },
  { value: 'lowpass', label: 'Low Pass', short: 'LP' },
  { value: 'bandpass', label: 'Band Pass', short: 'BP' },
  { value: 'notch', label: 'Notch', short: 'Notch' },
];

export function createDefaultEqBands(): EqBandConfig[] {
  return [
    { id: 1, enabled: true, type: 'lowshelf', freqHz: 45, gainDb: 0, q: 0.71 },
    { id: 2, enabled: true, type: 'peaking', freqHz: 110, gainDb: 0, q: 1.0 },
    { id: 3, enabled: true, type: 'peaking', freqHz: 280, gainDb: 0, q: 1.0 },
    { id: 4, enabled: true, type: 'peaking', freqHz: 800, gainDb: 0, q: 1.0 },
    { id: 5, enabled: true, type: 'peaking', freqHz: 2200, gainDb: 0, q: 1.0 },
    { id: 6, enabled: true, type: 'peaking', freqHz: 5800, gainDb: 0, q: 1.0 },
    { id: 7, enabled: true, type: 'highshelf', freqHz: 13500, gainDb: 0, q: 0.71 },
  ];
}

export const DEFAULT_EQ_SETTINGS: ParametricEqSettings = {
  enabled: true,
  masterLevelDb: 0,
  showHeatmap: true,
  bands: createDefaultEqBands(),
};

export const DEFAULT_REVERB2_SETTINGS: Reverb2Settings = {
  enabled: false,
  lowCutHz: 120,
  highCutHz: 8500,
  preDelayMs: 18,
  sizePct: 55,
  diffusionPct: 78,
  decaySec: 1.8,
  dampingHz: 6200,
  modDepthPct: 24,
  modSpeedHz: 1.1,
  stereoSepPct: 45,
  dryPct: 100,
  erPct: 25,
  wetPct: 38,
};

export const DEFAULT_AUDIO_FX_SETTINGS: AudioEffectsSettings = {
  eq: DEFAULT_EQ_SETTINGS,
  reverb: DEFAULT_REVERB2_SETTINGS,
};

export interface EqPreset {
  id: string;
  name: string;
  masterLevelDb: number;
  bands: Array<Pick<EqBandConfig, 'type' | 'freqHz' | 'gainDb' | 'q' | 'enabled'>>;
}

export const EQ_PRESETS: readonly EqPreset[] = [
  {
    id: 'flat',
    name: 'Flat',
    masterLevelDb: 0,
    bands: createDefaultEqBands(),
  },
  {
    id: 'telolet-punch',
    name: 'Telolet Punch',
    masterLevelDb: 0,
    bands: [
      { enabled: true, type: 'highpass', freqHz: 48, gainDb: 0, q: 0.75 },
      { enabled: true, type: 'peaking', freqHz: 120, gainDb: 3.5, q: 1.1 },
      { enabled: true, type: 'peaking', freqHz: 340, gainDb: -2.2, q: 1.4 },
      { enabled: true, type: 'peaking', freqHz: 1100, gainDb: 2.5, q: 1.1 },
      { enabled: true, type: 'peaking', freqHz: 2900, gainDb: 4.5, q: 1.2 },
      { enabled: true, type: 'peaking', freqHz: 6400, gainDb: 2.8, q: 1.0 },
      { enabled: true, type: 'highshelf', freqHz: 12500, gainDb: 1.5, q: 0.71 },
    ],
  },
  {
    id: 'brass-cut',
    name: 'Highway Horn Cut',
    masterLevelDb: 0,
    bands: [
      { enabled: true, type: 'highpass', freqHz: 65, gainDb: 0, q: 0.71 },
      { enabled: true, type: 'peaking', freqHz: 150, gainDb: 1.5, q: 1.0 },
      { enabled: true, type: 'peaking', freqHz: 420, gainDb: -3.0, q: 1.3 },
      { enabled: true, type: 'peaking', freqHz: 1450, gainDb: 4.2, q: 1.3 },
      { enabled: true, type: 'peaking', freqHz: 3200, gainDb: 5.5, q: 1.4 },
      { enabled: true, type: 'peaking', freqHz: 7500, gainDb: 1.8, q: 0.9 },
      { enabled: true, type: 'lowpass', freqHz: 15500, gainDb: 0, q: 0.71 },
    ],
  },
  {
    id: 'deep-bass',
    name: 'Sub & Bass Boost',
    masterLevelDb: -1,
    bands: [
      { enabled: true, type: 'lowshelf', freqHz: 60, gainDb: 5.5, q: 0.75 },
      { enabled: true, type: 'peaking', freqHz: 135, gainDb: 3.8, q: 1.1 },
      { enabled: true, type: 'peaking', freqHz: 360, gainDb: -1.8, q: 1.2 },
      { enabled: true, type: 'peaking', freqHz: 900, gainDb: 0, q: 1.0 },
      { enabled: true, type: 'peaking', freqHz: 2400, gainDb: 1.5, q: 1.0 },
      { enabled: true, type: 'peaking', freqHz: 6000, gainDb: 2.0, q: 0.9 },
      { enabled: true, type: 'highshelf', freqHz: 13000, gainDb: 1.5, q: 0.71 },
    ],
  },
  {
    id: 'warm-cab',
    name: 'Warm Cab',
    masterLevelDb: 0,
    bands: [
      { enabled: true, type: 'lowshelf', freqHz: 85, gainDb: 3.0, q: 0.71 },
      { enabled: true, type: 'peaking', freqHz: 180, gainDb: 2.2, q: 0.95 },
      { enabled: true, type: 'peaking', freqHz: 520, gainDb: 1.0, q: 1.0 },
      { enabled: true, type: 'peaking', freqHz: 1600, gainDb: -1.5, q: 1.1 },
      { enabled: true, type: 'peaking', freqHz: 3800, gainDb: -3.2, q: 1.1 },
      { enabled: true, type: 'peaking', freqHz: 7200, gainDb: -4.0, q: 0.8 },
      { enabled: true, type: 'highshelf', freqHz: 12000, gainDb: -3.5, q: 0.71 },
    ],
  },
];

export interface Reverb2Preset {
  id: string;
  name: string;
  settings: Omit<Reverb2Settings, 'enabled'>;
}

export const REVERB2_PRESETS: readonly Reverb2Preset[] = [
  {
    id: 'venue',
    name: 'Venue',
    settings: {
      lowCutHz: 130,
      highCutHz: 9200,
      preDelayMs: 22,
      sizePct: 58,
      diffusionPct: 82,
      decaySec: 1.9,
      dampingHz: 6500,
      modDepthPct: 26,
      modSpeedHz: 1.2,
      stereoSepPct: 52,
      dryPct: 100,
      erPct: 28,
      wetPct: 40,
    },
  },
  {
    id: 'highway-tunnel',
    name: 'Highway Tunnel',
    settings: {
      lowCutHz: 95,
      highCutHz: 7600,
      preDelayMs: 36,
      sizePct: 78,
      diffusionPct: 72,
      decaySec: 3.4,
      dampingHz: 4800,
      modDepthPct: 32,
      modSpeedHz: 0.9,
      stereoSepPct: 68,
      dryPct: 100,
      erPct: 36,
      wetPct: 56,
    },
  },
  {
    id: 'large-hall',
    name: 'Large Hall',
    settings: {
      lowCutHz: 160,
      highCutHz: 8400,
      preDelayMs: 42,
      sizePct: 88,
      diffusionPct: 90,
      decaySec: 4.6,
      dampingHz: 5200,
      modDepthPct: 38,
      modSpeedHz: 0.8,
      stereoSepPct: 75,
      dryPct: 100,
      erPct: 24,
      wetPct: 52,
    },
  },
  {
    id: 'cathedral',
    name: 'Cathedral',
    settings: {
      lowCutHz: 180,
      highCutHz: 6800,
      preDelayMs: 65,
      sizePct: 100,
      diffusionPct: 96,
      decaySec: 8.5,
      dampingHz: 3900,
      modDepthPct: 44,
      modSpeedHz: 0.7,
      stereoSepPct: 86,
      dryPct: 95,
      erPct: 22,
      wetPct: 68,
    },
  },
  {
    id: 'tight-cab',
    name: 'Small Room',
    settings: {
      lowCutHz: 180,
      highCutHz: 10500,
      preDelayMs: 8,
      sizePct: 24,
      diffusionPct: 65,
      decaySec: 0.65,
      dampingHz: 7800,
      modDepthPct: 12,
      modSpeedHz: 1.6,
      stereoSepPct: 28,
      dryPct: 100,
      erPct: 32,
      wetPct: 24,
    },
  },
];

export function freqToNormX(freqHz: number): number {
  const clamped = Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, freqHz));
  const minLog = Math.log10(MIN_FREQ_HZ);
  const maxLog = Math.log10(MAX_FREQ_HZ);
  return (Math.log10(clamped) - minLog) / (maxLog - minLog);
}

export function normXToFreq(normX: number): number {
  const clamped = Math.max(0, Math.min(1, normX));
  const minLog = Math.log10(MIN_FREQ_HZ);
  const maxLog = Math.log10(MAX_FREQ_HZ);
  return Math.pow(10, minLog + clamped * (maxLog - minLog));
}

export function dbToNormY(db: number): number {
  const clamped = Math.max(MIN_GAIN_DB, Math.min(MAX_GAIN_DB, db));
  return 1 - (clamped - MIN_GAIN_DB) / (MAX_GAIN_DB - MIN_GAIN_DB);
}

export function normYToDb(normY: number): number {
  const clamped = Math.max(0, Math.min(1, normY));
  return MIN_GAIN_DB + (1 - clamped) * (MAX_GAIN_DB - MIN_GAIN_DB);
}

export function formatFreqLabel(freqHz: number): string {
  if (freqHz >= 1000) {
    const k = freqHz / 1000;
    return k >= 10 ? `${k.toFixed(1)} kHz` : `${k.toFixed(2)} kHz`;
  }
  return `${Math.round(freqHz)} Hz`;
}

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a0: number;
  a1: number;
  a2: number;
}

/**
 * Computes W3C Web Audio / RBJ Audio EQ Cookbook biquad coefficients so the
 * canvas frequency-response curve matches BiquadFilterNode output accurately.
 */
export function computeBiquadCoefficients(
  type: EqBandType,
  freqHz: number,
  gainDb: number,
  q: number,
  sampleRate = 48000
): BiquadCoefficients {
  const nyquist = sampleRate * 0.495;
  const f0 = Math.max(10, Math.min(nyquist, freqHz));
  const safeQ = Math.max(0.1, Math.min(20, q));
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * safeQ);
  const A = Math.pow(10, gainDb / 40);

  switch (type) {
    case 'peaking': {
      return {
        b0: 1 + alpha * A,
        b1: -2 * cosW0,
        b2: 1 - alpha * A,
        a0: 1 + alpha / A,
        a1: -2 * cosW0,
        a2: 1 - alpha / A,
      };
    }
    case 'lowshelf': {
      // Web Audio BiquadFilterNode uses S = 1 (shelf slope) for lowshelf/highshelf
      const alphaS = (sinW0 / 2) * Math.SQRT2;
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * alphaS;
      return {
        b0: A * (A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha),
        b1: 2 * A * (A - 1 - (A + 1) * cosW0),
        b2: A * (A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha),
        a0: A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha,
        a1: -2 * (A - 1 + (A + 1) * cosW0),
        a2: A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha,
      };
    }
    case 'highshelf': {
      const alphaS = (sinW0 / 2) * Math.SQRT2;
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * alphaS;
      return {
        b0: A * (A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha),
        b1: -2 * A * (A - 1 + (A + 1) * cosW0),
        b2: A * (A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha),
        a0: A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha,
        a1: 2 * (A - 1 - (A + 1) * cosW0),
        a2: A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha,
      };
    }
    case 'highpass': {
      return {
        b0: (1 + cosW0) / 2,
        b1: -(1 + cosW0),
        b2: (1 + cosW0) / 2,
        a0: 1 + alpha,
        a1: -2 * cosW0,
        a2: 1 - alpha,
      };
    }
    case 'lowpass': {
      return {
        b0: (1 - cosW0) / 2,
        b1: 1 - cosW0,
        b2: (1 - cosW0) / 2,
        a0: 1 + alpha,
        a1: -2 * cosW0,
        a2: 1 - alpha,
      };
    }
    case 'bandpass': {
      return {
        b0: alpha,
        b1: 0,
        b2: -alpha,
        a0: 1 + alpha,
        a1: -2 * cosW0,
        a2: 1 - alpha,
      };
    }
    case 'notch': {
      return {
        b0: 1,
        b1: -2 * cosW0,
        b2: 1,
        a0: 1 + alpha,
        a1: -2 * cosW0,
        a2: 1 - alpha,
      };
    }
  }
}

export function evaluateBiquadMagnitudeDb(
  coeffs: BiquadCoefficients,
  freqHz: number,
  sampleRate = 48000
): number {
  const w = (2 * Math.PI * freqHz) / sampleRate;
  const cos1 = Math.cos(-w);
  const sin1 = Math.sin(-w);
  const cos2 = Math.cos(-2 * w);
  const sin2 = Math.sin(-2 * w);

  const numRe = coeffs.b0 + coeffs.b1 * cos1 + coeffs.b2 * cos2;
  const numIm = coeffs.b1 * sin1 + coeffs.b2 * sin2;
  const denRe = coeffs.a0 + coeffs.a1 * cos1 + coeffs.a2 * cos2;
  const denIm = coeffs.a1 * sin1 + coeffs.a2 * sin2;

  const numMagSq = numRe * numRe + numIm * numIm;
  const denMagSq = Math.max(1e-24, denRe * denRe + denIm * denIm);
  const mag = Math.sqrt(numMagSq / denMagSq);
  return 20 * Math.log10(Math.max(1e-5, mag));
}

export function evaluateCompositeEqDb(
  eq: ParametricEqSettings,
  freqHz: number,
  sampleRate = 48000
): number {
  if (!eq.enabled) return 0;
  let totalDb = eq.masterLevelDb;
  for (const band of eq.bands) {
    if (!band.enabled) continue;
    const coeffs = computeBiquadCoefficients(
      band.type,
      band.freqHz,
      band.gainDb,
      band.q,
      sampleRate
    );
    totalDb += evaluateBiquadMagnitudeDb(coeffs, freqHz, sampleRate);
  }
  return Math.max(-36, Math.min(36, totalDb));
}

/**
 * Generates stereo Early Reflections and Late Dense Tank impulse responses
 * modeling FL Studio Fruity Reeverb 2's Size, Diffusion, Decay, and HF Damping.
 */
export function synthesizeReverb2Impulses(
  params: Pick<Reverb2Settings, 'sizePct' | 'diffusionPct' | 'decaySec' | 'dampingHz'>,
  sampleRate: number
): {
  earlyLeft: Float32Array;
  earlyRight: Float32Array;
  wetLeft: Float32Array;
  wetRight: Float32Array;
} {
  const sizeNorm = Math.max(0.01, Math.min(1, params.sizePct / 100));
  const diffNorm = Math.max(0, Math.min(1, params.diffusionPct / 100));
  const decaySec = Math.max(0.1, Math.min(20, params.decaySec));

  // Early reflections buffer (~45ms to 160ms depending on room size)
  const erDurSec = 0.045 + sizeNorm * 0.115;
  const erLen = Math.max(256, Math.floor(erDurSec * sampleRate));
  const earlyLeft = new Float32Array(erLen);
  const earlyRight = new Float32Array(erLen);

  // Deterministic seeded PRNG for clean, artifact-free stereo decorrelation
  let seedL = 13379;
  let seedR = 98713;
  const nextRandL = () => {
    seedL = (seedL * 1664525 + 1013904223) >>> 0;
    return (seedL / 0xffffffff) * 2 - 1;
  };
  const nextRandR = () => {
    seedR = (seedR * 1664525 + 1013904223) >>> 0;
    return (seedR / 0xffffffff) * 2 - 1;
  };

  // Multi-tap geometric room reflections (higher diffusion smears discrete taps)
  const tapCount = Math.round(10 + diffNorm * 22);
  for (let i = 0; i < tapCount; i++) {
    const frac = (i + 0.5) / tapCount;
    const baseSec = (0.004 + Math.pow(frac, 1.3) * (erDurSec - 0.008));
    const idxL = Math.min(erLen - 2, Math.max(0, Math.floor(baseSec * sampleRate)));
    const idxR = Math.min(
      erLen - 2,
      Math.max(0, Math.floor((baseSec + (0.0012 + Math.abs(nextRandR()) * 0.004) * (0.4 + sizeNorm)) * sampleRate))
    );
    const amp = (1 - frac * 0.55) / Math.sqrt(tapCount * 0.65);
    earlyLeft[idxL] += (i % 2 === 0 ? 1 : -1) * amp * (0.75 + 0.25 * nextRandL());
    earlyRight[idxR] += (i % 2 === 0 ? -1 : 1) * amp * (0.75 + 0.25 * nextRandR());

    if (diffNorm > 0.25) {
      const smearSamples = Math.max(2, Math.floor(diffNorm * 14));
      for (let s = 1; s < smearSamples && idxL + s < erLen; s++) {
        earlyLeft[idxL + s] += nextRandL() * amp * diffNorm * 0.18 * (1 - s / smearSamples);
        if (idxR + s < erLen) {
          earlyRight[idxR + s] += nextRandR() * amp * diffNorm * 0.18 * (1 - s / smearSamples);
        }
      }
    }
  }

  // Late tank buffer capped at min(decaySec * 1.15, 10s) for crisp memory footprint
  const wetDurSec = Math.max(0.15, Math.min(10, decaySec * 1.15));
  const wetLen = Math.max(512, Math.floor(wetDurSec * sampleRate));
  const wetLeft = new Float32Array(wetLen);
  const wetRight = new Float32Array(wetLen);

  // Exponential RT60 decay constant (-60 dB at decaySec)
  const decayRate = Math.log(1000) / decaySec;
  // Diffusion controls initial fade-in bloom and echo density
  const buildUpSec = 0.01 + sizeNorm * 0.045;
  const densityThreshold = 1 - diffNorm * 0.85; // 0.15..1.0

  // One-pole low-pass damping coefficient inside tank (faster decay for HF as time progresses)
  const dampHz = Math.max(500, Math.min(20000, params.dampingHz));
  const dampActive = dampHz < 19500;
  const dampCoeff = dampActive
    ? Math.exp((-2 * Math.PI * dampHz) / sampleRate)
    : 0;
  let lpL = 0;
  let lpR = 0;

  for (let i = 0; i < wetLen; i++) {
    const t = i / sampleRate;
    const bloom = t < buildUpSec ? t / buildUpSec : 1;
    const env = bloom * Math.exp(-decayRate * t);

    let rL = nextRandL();
    let rR = nextRandR();

    // Low diffusion creates discrete flutter/grain; high diffusion fills every sample smoothly
    if (diffNorm < 0.92 && Math.abs(rL) < densityThreshold * 0.65 && t < 0.35) {
      rL *= 0.25;
    }
    if (diffNorm < 0.92 && Math.abs(rR) < densityThreshold * 0.65 && t < 0.35) {
      rR *= 0.25;
    }

    let sampleL = rL * env;
    let sampleR = rR * env;

    if (dampActive) {
      // Progressive damping: early onset stays bright, tail darkens naturally
      const dampMix = Math.min(0.92, (t / Math.max(0.25, decaySec)) * 0.85 + 0.15);
      lpL = sampleL * (1 - dampCoeff) + lpL * dampCoeff;
      lpR = sampleR * (1 - dampCoeff) + lpR * dampCoeff;
      sampleL = sampleL * (1 - dampMix) + lpL * dampMix;
      sampleR = sampleR * (1 - dampMix) + lpR * dampMix;
    }

    wetLeft[i] = sampleL * 0.36;
    wetRight[i] = sampleR * 0.36;
  }

  return { earlyLeft, earlyRight, wetLeft, wetRight };
}

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

const VALID_TYPES = new Set<EqBandType>([
  'peaking',
  'lowshelf',
  'highshelf',
  'highpass',
  'lowpass',
  'bandpass',
  'notch',
]);

export function normalizeAudioEffectsSettings(
  raw: Partial<AudioEffectsSettings> | null | undefined
): AudioEffectsSettings {
  const defaults = DEFAULT_AUDIO_FX_SETTINGS;
  const rawEq: Partial<ParametricEqSettings> = raw?.eq ?? {};
  const rawRev: Partial<Reverb2Settings> = raw?.reverb ?? {};

  const defaultBands = createDefaultEqBands();
  const bands: EqBandConfig[] = defaultBands.map((def, idx) => {
    const src = Array.isArray(rawEq.bands) ? rawEq.bands[idx] : undefined;
    if (!src || typeof src !== 'object') return def;
    return {
      id: idx + 1,
      enabled: typeof src.enabled === 'boolean' ? src.enabled : def.enabled,
      type: VALID_TYPES.has(src.type as EqBandType) ? (src.type as EqBandType) : def.type,
      freqHz: clamp(src.freqHz, MIN_FREQ_HZ, MAX_FREQ_HZ, def.freqHz),
      gainDb: clamp(src.gainDb, MIN_GAIN_DB, MAX_GAIN_DB, def.gainDb),
      q: clamp(src.q, 0.25, 12, def.q),
    };
  });

  return {
    eq: {
      enabled: typeof rawEq.enabled === 'boolean' ? rawEq.enabled : defaults.eq.enabled,
      masterLevelDb: clamp(rawEq.masterLevelDb, -12, 12, defaults.eq.masterLevelDb),
      showHeatmap: typeof rawEq.showHeatmap === 'boolean' ? rawEq.showHeatmap : defaults.eq.showHeatmap,
      bands,
    },
    reverb: {
      enabled: typeof rawRev.enabled === 'boolean' ? rawRev.enabled : defaults.reverb.enabled,
      lowCutHz: clamp(rawRev.lowCutHz, 20, 3000, defaults.reverb.lowCutHz),
      highCutHz: clamp(rawRev.highCutHz, 1000, 20000, defaults.reverb.highCutHz),
      preDelayMs: clamp(rawRev.preDelayMs, 0, 500, defaults.reverb.preDelayMs),
      sizePct: clamp(rawRev.sizePct, 1, 100, defaults.reverb.sizePct),
      diffusionPct: clamp(rawRev.diffusionPct, 0, 100, defaults.reverb.diffusionPct),
      decaySec: clamp(rawRev.decaySec, 0.1, 20, defaults.reverb.decaySec),
      dampingHz: clamp(rawRev.dampingHz, 500, 20000, defaults.reverb.dampingHz),
      modDepthPct: clamp(rawRev.modDepthPct, 0, 100, defaults.reverb.modDepthPct),
      modSpeedHz: clamp(rawRev.modSpeedHz, 0.1, 5, defaults.reverb.modSpeedHz),
      stereoSepPct: clamp(rawRev.stereoSepPct, -100, 100, defaults.reverb.stereoSepPct),
      dryPct: clamp(rawRev.dryPct, 0, 125, defaults.reverb.dryPct),
      erPct: clamp(rawRev.erPct, 0, 100, defaults.reverb.erPct),
      wetPct: clamp(rawRev.wetPct, 0, 150, defaults.reverb.wetPct),
    },
  };
}

export function loadAudioEffectsFromStorage(): AudioEffectsSettings {
  try {
    const raw = window.localStorage.getItem(FX_STORAGE_KEY);
    if (!raw) return DEFAULT_AUDIO_FX_SETTINGS;
    return normalizeAudioEffectsSettings(JSON.parse(raw) as Partial<AudioEffectsSettings>);
  } catch {
    return DEFAULT_AUDIO_FX_SETTINGS;
  }
}

export function saveAudioEffectsToStorage(settings: AudioEffectsSettings): void {
  try {
    window.localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}
