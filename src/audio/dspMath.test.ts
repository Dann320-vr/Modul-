import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_AUDIO_FX_SETTINGS,
  computeBiquadCoefficients,
  dbToNormY,
  evaluateBiquadMagnitudeDb,
  evaluateCompositeEqDb,
  freqToNormX,
  normalizeAudioEffectsSettings,
  normXToFreq,
  normYToDb,
  synthesizeReverb2Impulses,
} from './dspMath';

test('log frequency and linear dB coordinate conversions round-trip accurately', () => {
  for (const freq of [20, 100, 440, 1000, 6500, 20000]) {
    const x = freqToNormX(freq);
    const back = normXToFreq(x);
    assert.ok(Math.abs(back - freq) / freq < 1e-6);
  }
  for (const db of [-18, -6, 0, 6, 18]) {
    const y = dbToNormY(db);
    const back = normYToDb(y);
    assert.ok(Math.abs(back - db) < 1e-6);
  }
});

test('peaking biquad boosts center frequency cleanly and leaves far frequencies near 0 dB', () => {
  const coeffs = computeBiquadCoefficients('peaking', 1000, 6, 2.0, 48000);
  const atCenter = evaluateBiquadMagnitudeDb(coeffs, 1000, 48000);
  const farLow = evaluateBiquadMagnitudeDb(coeffs, 40, 48000);
  const farHigh = evaluateBiquadMagnitudeDb(coeffs, 15000, 48000);

  assert.ok(Math.abs(atCenter - 6) < 0.05);
  assert.ok(Math.abs(farLow) < 0.15);
  assert.ok(Math.abs(farHigh) < 0.2);
});

test('evaluateCompositeEqDb returns 0 dB when EQ is bypassed or flat', () => {
  assert.equal(evaluateCompositeEqDb(DEFAULT_AUDIO_FX_SETTINGS.eq, 1000), 0);

  const boosted = {
    ...DEFAULT_AUDIO_FX_SETTINGS.eq,
    enabled: false,
    masterLevelDb: 4,
    bands: DEFAULT_AUDIO_FX_SETTINGS.eq.bands.map((b, i) =>
      i === 3 ? { ...b, gainDb: 9 } : b
    ),
  };
  assert.equal(evaluateCompositeEqDb(boosted, 800), 0);
});

test('synthesizeReverb2Impulses produces decaying stereo impulses without NaNs', () => {
  const ir = synthesizeReverb2Impulses(
    { sizePct: 60, diffusionPct: 80, decaySec: 2.0, dampingHz: 5000 },
    44100
  );

  assert.ok(ir.earlyLeft.length > 500);
  assert.equal(ir.earlyLeft.length, ir.earlyRight.length);
  assert.equal(ir.wetLeft.length, ir.wetRight.length);

  let startEnergy = 0;
  let tailEnergy = 0;
  for (let i = 0; i < 4000; i++) {
    startEnergy += ir.wetLeft[i] * ir.wetLeft[i];
  }
  for (let i = ir.wetLeft.length - 4000; i < ir.wetLeft.length; i++) {
    tailEnergy += ir.wetLeft[i] * ir.wetLeft[i];
  }
  assert.ok(Number.isFinite(startEnergy) && startEnergy > 0);
  assert.ok(Number.isFinite(tailEnergy) && tailEnergy < startEnergy * 0.05);
});

test('normalizeAudioEffectsSettings clamps invalid ranges and fills missing bands', () => {
  const clean = normalizeAudioEffectsSettings({
    eq: {
      enabled: true,
      masterLevelDb: 99,
      showHeatmap: false,
      bands: [{ id: 1, enabled: true, type: 'peaking', freqHz: 50000, gainDb: -99, q: 0.01 }],
    },
    reverb: {
      enabled: true,
      lowCutHz: 5,
      highCutHz: 99999,
      preDelayMs: 900,
      sizePct: 0,
      diffusionPct: 120,
      decaySec: 40,
      dampingHz: 100,
      modDepthPct: 150,
      modSpeedHz: 10,
      stereoSepPct: -200,
      dryPct: 500,
      erPct: -20,
      wetPct: 300,
    },
  });

  assert.equal(clean.eq.masterLevelDb, 12);
  assert.equal(clean.eq.bands.length, 7);
  assert.equal(clean.eq.bands[0].freqHz, 20000);
  assert.equal(clean.eq.bands[0].gainDb, -18);
  assert.equal(clean.eq.bands[0].q, 0.25);
  assert.equal(clean.reverb.lowCutHz, 20);
  assert.equal(clean.reverb.preDelayMs, 500);
  assert.equal(clean.reverb.sizePct, 1);
  assert.equal(clean.reverb.decaySec, 20);
  assert.equal(clean.reverb.stereoSepPct, -100);
  assert.equal(clean.reverb.wetPct, 150);
});
