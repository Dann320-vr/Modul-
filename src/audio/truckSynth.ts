import type { BuiltInSynthId } from '../types/sound';

const SAMPLE_RATE = 44100;

function createNoiseBuffer(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
  const length = Math.ceil(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic PRNG so waveforms look crisp and consistent
  let seed = 133791;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

function createSaturationCurve(drive = 2.5): Float32Array<ArrayBuffer> {
  const samples = 512;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * drive);
  }
  return curve;
}

function renderAirHorn(ctx: OfflineAudioContext, duration: number): void {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, 0);
  master.gain.linearRampToValueAtTime(0.75, 0.04);
  master.gain.setValueAtTime(0.72, duration - 0.55);
  master.gain.exponentialRampToValueAtTime(0.001, duration);

  const shaper = ctx.createWaveShaper();
  shaper.curve = createSaturationCurve(2.2);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(2100, 0);
  lp.frequency.linearRampToValueAtTime(1750, duration - 0.5);
  lp.frequency.exponentialRampToValueAtTime(750, duration);
  lp.Q.value = 1.6;

  // Classic triple-chime semi-truck air horn chord (D#3, F#3, B3-ish detuned)
  const freqs = [155.5, 196.0, 233.1, 311.1, 392.0];
  const gains = [0.42, 0.36, 0.3, 0.16, 0.12];
  freqs.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx % 2 === 0 ? 'sawtooth' : 'square';
    osc.frequency.setValueAtTime(freq * 0.96, 0);
    osc.frequency.exponentialRampToValueAtTime(freq, 0.09);
    osc.frequency.setValueAtTime(freq, duration - 0.45);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.93, duration);
    osc.detune.value = (idx - 2) * 5;

    const g = ctx.createGain();
    g.gain.value = gains[idx];
    osc.connect(g);
    g.connect(shaper);
    osc.start(0);
    osc.stop(duration);
  });

  // Air hiss layer
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1650;
  bp.Q.value = 0.8;
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.08, 0);
  nGain.gain.exponentialRampToValueAtTime(0.001, duration);
  noise.connect(bp);
  bp.connect(nGain);
  nGain.connect(master);
  noise.start(0);
  noise.stop(duration);

  shaper.connect(lp);
  lp.connect(master);
  master.connect(ctx.destination);
}

function renderDualHighwayHorn(ctx: OfflineAudioContext, duration: number): void {
  const bursts: [number, number][] = [
    [0.02, 0.56],
    [0.72, duration - 0.12],
  ];
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1850;
  lp.Q.value = 1.4;
  lp.connect(ctx.destination);

  for (const [start, end] of bursts) {
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, start);
    bus.gain.linearRampToValueAtTime(0.68, start + 0.03);
    bus.gain.setValueAtTime(0.64, end - 0.12);
    bus.gain.exponentialRampToValueAtTime(0.001, end);

    const freqs = [246.9, 311.1, 493.8];
    freqs.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 2 ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);
      osc.detune.value = i === 0 ? -4 : 5;
      const g = ctx.createGain();
      g.gain.value = i === 2 ? 0.18 : 0.4;
      osc.connect(g);
      g.connect(bus);
      osc.start(start);
      osc.stop(end + 0.02);
    });
    bus.connect(lp);
  }
}

function renderReverseBeeper(ctx: OfflineAudioContext, duration: number): void {
  const period = 0.72;
  const beepLen = 0.34;
  const master = ctx.createGain();
  master.gain.value = 0.55;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1260;
  bp.Q.value = 2.6;
  bp.connect(master);
  master.connect(ctx.destination);

  for (let t = 0.02; t < duration - 0.15; t += period) {
    const end = Math.min(duration, t + beepLen);
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 1260;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.65, t + 0.01);
    env.gain.setValueAtTime(0.65, Math.max(t + 0.02, end - 0.02));
    env.gain.exponentialRampToValueAtTime(0.001, end);
    osc.connect(env);
    env.connect(bp);
    osc.start(t);
    osc.stop(end + 0.01);
  }
}

function renderDieselIdle(ctx: OfflineAudioContext, duration: number): void {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.001, 0);
  master.gain.linearRampToValueAtTime(0.85, 0.15);
  master.gain.setValueAtTime(0.85, duration - 0.25);
  master.gain.exponentialRampToValueAtTime(0.001, duration);

  const shaper = ctx.createWaveShaper();
  shaper.curve = createSaturationCurve(3.2);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 260;
  lp.Q.value = 2.2;

  // Low-frequency chug oscillator modulated at ~10.5 Hz cylinder fire rate
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = 46;

  const sub = ctx.createOscillator();
  sub.type = 'triangle';
  sub.frequency.value = 23;

  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 10.5;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 8;
  lfo.connect(lfoGain);
  lfoGain.connect(osc.frequency);

  const ampLfo = ctx.createOscillator();
  ampLfo.type = 'square';
  ampLfo.frequency.value = 10.5;
  const ampLfoSmooth = ctx.createBiquadFilter();
  ampLfoSmooth.type = 'lowpass';
  ampLfoSmooth.frequency.value = 28;

  const chugGain = ctx.createGain();
  chugGain.gain.value = 0.55;
  const chugDepth = ctx.createGain();
  chugDepth.gain.value = 0.35;
  ampLfo.connect(ampLfoSmooth);
  ampLfoSmooth.connect(chugDepth);
  chugDepth.connect(chugGain.gain);

  osc.connect(shaper);
  sub.connect(shaper);
  shaper.connect(lp);
  lp.connect(chugGain);
  chugGain.connect(master);

  // Subtle mechanical diesel knock noise
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);
  const nBp = ctx.createBiquadFilter();
  nBp.type = 'bandpass';
  nBp.frequency.value = 420;
  nBp.Q.value = 1.1;
  const nGain = ctx.createGain();
  nGain.gain.value = 0.14;
  noise.connect(nBp);
  nBp.connect(nGain);
  nGain.connect(master);

  master.connect(ctx.destination);
  osc.start(0);
  sub.start(0);
  lfo.start(0);
  ampLfo.start(0);
  noise.start(0);
  osc.stop(duration);
  sub.stop(duration);
  lfo.stop(duration);
  ampLfo.stop(duration);
  noise.stop(duration);
}

function renderJakeBrake(ctx: OfflineAudioContext, duration: number): void {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.001, 0);
  master.gain.linearRampToValueAtTime(0.9, 0.05);
  master.gain.setValueAtTime(0.82, duration - 0.35);
  master.gain.exponentialRampToValueAtTime(0.001, duration);

  const shaper = ctx.createWaveShaper();
  shaper.curve = createSaturationCurve(4.4);

  const bp = ctx.createBiquadFilter();
  bp.type = 'lowpass';
  bp.frequency.setValueAtTime(920, 0);
  bp.frequency.exponentialRampToValueAtTime(340, duration);
  bp.Q.value = 1.8;

  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);

  const tone = ctx.createOscillator();
  tone.type = 'sawtooth';
  tone.frequency.setValueAtTime(105, 0);
  tone.frequency.exponentialRampToValueAtTime(52, duration);

  // Rapid compression pop gating
  const pulse = ctx.createGain();
  pulse.gain.setValueAtTime(0.05, 0);
  let t = 0;
  let step = 0.048;
  while (t < duration - 0.05) {
    pulse.gain.setValueAtTime(0.92, t);
    pulse.gain.exponentialRampToValueAtTime(0.09, t + step * 0.78);
    t += step;
    step = Math.min(0.088, step * 1.018);
  }

  const toneMix = ctx.createGain();
  toneMix.gain.value = 0.55;
  const noiseMix = ctx.createGain();
  noiseMix.gain.value = 0.7;

  tone.connect(toneMix);
  toneMix.connect(pulse);
  noise.connect(noiseMix);
  noiseMix.connect(pulse);
  pulse.connect(shaper);
  shaper.connect(bp);
  bp.connect(master);
  master.connect(ctx.destination);

  tone.start(0);
  noise.start(0);
  tone.stop(duration);
  noise.stop(duration);
}

function renderTurboWhoosh(ctx: OfflineAudioContext, duration: number): void {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.001, 0);
  master.gain.linearRampToValueAtTime(0.68, duration * 0.48);
  master.gain.exponentialRampToValueAtTime(0.001, duration);

  // Spooling turbo whine
  const whine = ctx.createOscillator();
  whine.type = 'sine';
  whine.frequency.setValueAtTime(620, 0);
  whine.frequency.exponentialRampToValueAtTime(2950, duration * 0.5);
  whine.frequency.exponentialRampToValueAtTime(1180, duration);
  const wGain = ctx.createGain();
  wGain.gain.setValueAtTime(0.02, 0);
  wGain.gain.linearRampToValueAtTime(0.22, duration * 0.48);
  wGain.gain.exponentialRampToValueAtTime(0.001, duration);
  whine.connect(wGain);
  wGain.connect(master);

  // Pressurized intake + flutter release
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(520, 0);
  filter.frequency.exponentialRampToValueAtTime(3400, duration * 0.5);
  filter.frequency.exponentialRampToValueAtTime(900, duration);
  filter.Q.value = 1.6;

  const flutter = ctx.createGain();
  flutter.gain.setValueAtTime(0.45, 0);
  flutter.gain.setValueAtTime(0.85, duration * 0.5);
  const flutterStart = duration * 0.52;
  for (let i = 0; i < 6; i++) {
    const p = flutterStart + i * 0.14;
    if (p < duration - 0.05) {
      flutter.gain.setValueAtTime(Math.max(0.1, 0.72 - i * 0.11), p);
      flutter.gain.linearRampToValueAtTime(Math.max(0.05, 0.24 - i * 0.03), p + 0.08);
    }
  }

  noise.connect(filter);
  filter.connect(flutter);
  flutter.connect(master);
  master.connect(ctx.destination);

  whine.start(0);
  noise.start(0);
  whine.stop(duration);
  noise.stop(duration);
}

function renderAirBrakeHiss(ctx: OfflineAudioContext, duration: number): void {
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(1900, 0);
  hp.frequency.exponentialRampToValueAtTime(950, duration);

  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(3600, 0);
  bp.frequency.exponentialRampToValueAtTime(2100, duration);
  bp.Q.value = 0.7;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.001, 0);
  env.gain.linearRampToValueAtTime(0.95, 0.025);
  env.gain.exponentialRampToValueAtTime(0.48, 0.35);
  env.gain.exponentialRampToValueAtTime(0.001, duration);

  noise.connect(hp);
  hp.connect(bp);
  bp.connect(env);
  env.connect(ctx.destination);
  noise.start(0);
  noise.stop(duration);
}

function renderParkingBrakePop(ctx: OfflineAudioContext, duration: number): void {
  // Mechanical valve snap thump
  const thump = ctx.createOscillator();
  thump.type = 'triangle';
  thump.frequency.setValueAtTime(190, 0.01);
  thump.frequency.exponentialRampToValueAtTime(48, 0.14);
  const tEnv = ctx.createGain();
  tEnv.gain.setValueAtTime(0.001, 0);
  tEnv.gain.linearRampToValueAtTime(0.9, 0.015);
  tEnv.gain.exponentialRampToValueAtTime(0.001, 0.16);
  thump.connect(tEnv);
  tEnv.connect(ctx.destination);
  thump.start(0);
  thump.stop(0.18);

  // Secondary pop click + short hiss
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(4200, 0.05);
  bp.frequency.exponentialRampToValueAtTime(1400, duration);
  bp.Q.value = 0.85;

  const nEnv = ctx.createGain();
  nEnv.gain.setValueAtTime(0.0001, 0);
  nEnv.gain.setValueAtTime(0.85, 0.05);
  nEnv.gain.exponentialRampToValueAtTime(0.001, duration - 0.05);

  noise.connect(bp);
  bp.connect(nEnv);
  nEnv.connect(ctx.destination);
  noise.start(0);
  noise.stop(duration);
}

function renderAirSeatRelease(ctx: OfflineAudioContext, duration: number): void {
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(2400, 0);
  bp.frequency.exponentialRampToValueAtTime(750, duration);
  bp.Q.value = 1.4;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.001, 0);
  env.gain.linearRampToValueAtTime(0.7, 0.06);
  env.gain.exponentialRampToValueAtTime(0.32, 0.55);
  env.gain.exponentialRampToValueAtTime(0.001, duration);

  noise.connect(bp);
  bp.connect(env);
  env.connect(ctx.destination);
  noise.start(0);
  noise.stop(duration);
}

function renderCbSquelch(ctx: OfflineAudioContext, duration: number): void {
  // Key-on beep chirp
  const chirp = ctx.createOscillator();
  chirp.type = 'sine';
  chirp.frequency.setValueAtTime(1780, 0.01);
  chirp.frequency.setValueAtTime(1240, 0.05);
  const cGain = ctx.createGain();
  cGain.gain.setValueAtTime(0.001, 0);
  cGain.gain.linearRampToValueAtTime(0.45, 0.015);
  cGain.gain.setValueAtTime(0.45, 0.08);
  cGain.gain.exponentialRampToValueAtTime(0.001, 0.11);
  chirp.connect(cGain);
  cGain.connect(ctx.destination);
  chirp.start(0);
  chirp.stop(0.12);

  // Band-limited radio static
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800;
  bp.Q.value = 1.3;
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.001, 0.06);
  nGain.gain.linearRampToValueAtTime(0.55, 0.1);
  nGain.gain.setValueAtTime(0.48, 0.72);
  nGain.gain.exponentialRampToValueAtTime(0.001, duration - 0.18);

  noise.connect(bp);
  bp.connect(nGain);
  nGain.connect(ctx.destination);
  noise.start(0.06);
  noise.stop(duration);

  // Closing squelch pop
  const endPop = ctx.createOscillator();
  endPop.type = 'triangle';
  endPop.frequency.setValueAtTime(920, duration - 0.22);
  endPop.frequency.exponentialRampToValueAtTime(180, duration - 0.12);
  const eGain = ctx.createGain();
  eGain.gain.setValueAtTime(0.001, duration - 0.23);
  eGain.gain.linearRampToValueAtTime(0.5, duration - 0.21);
  eGain.gain.exponentialRampToValueAtTime(0.001, duration - 0.1);
  endPop.connect(eGain);
  eGain.connect(ctx.destination);
  endPop.start(duration - 0.23);
  endPop.stop(duration - 0.08);
}

function renderRumbleStrips(ctx: OfflineAudioContext, duration: number): void {
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = 58;

  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx, duration);

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 280;
  lp.Q.value = 2.0;

  const gate = ctx.createGain();
  gate.gain.value = 0.05;
  const hitInterval = 0.072;
  for (let t = 0.04; t < duration - 0.08; t += hitInterval) {
    const fade =
      t < 0.35
        ? t / 0.35
        : t > duration - 0.45
          ? (duration - t) / 0.45
          : 1;
    gate.gain.setValueAtTime(0.88 * Math.max(0.1, fade), t);
    gate.gain.exponentialRampToValueAtTime(0.08, t + hitInterval * 0.65);
  }

  const nMix = ctx.createGain();
  nMix.gain.value = 0.55;
  osc.connect(gate);
  noise.connect(nMix);
  nMix.connect(gate);
  gate.connect(lp);
  lp.connect(ctx.destination);

  osc.start(0);
  noise.start(0);
  osc.stop(duration);
  noise.stop(duration);
}

function renderGearShift(ctx: OfflineAudioContext, duration: number): void {
  // Heavy metallic clunk 1 (clutch out)
  const hitTimes = [0.06, 0.44];
  for (const t of hitTimes) {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.92, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.2);

    const metal = ctx.createBufferSource();
    metal.buffer = createNoiseBuffer(ctx, 0.12);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = t < 0.2 ? 950 : 1280;
    bp.Q.value = 3.2;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(0.45, t);
    mg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    metal.connect(bp);
    bp.connect(mg);
    mg.connect(ctx.destination);
    metal.start(t);
    metal.stop(t + 0.11);
  }

  // Rev match swell after shift
  const rev = ctx.createOscillator();
  rev.type = 'sawtooth';
  rev.frequency.setValueAtTime(62, 0.56);
  rev.frequency.exponentialRampToValueAtTime(112, 1.05);
  rev.frequency.exponentialRampToValueAtTime(72, duration);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 320;
  const rg = ctx.createGain();
  rg.gain.setValueAtTime(0.001, 0.54);
  rg.gain.linearRampToValueAtTime(0.42, 0.78);
  rg.gain.exponentialRampToValueAtTime(0.001, duration);
  rev.connect(lp);
  lp.connect(rg);
  rg.connect(ctx.destination);
  rev.start(0.54);
  rev.stop(duration);
}

export async function synthesizeTruckBuffer(
  synthId: BuiltInSynthId,
  durationSec: number
): Promise<AudioBuffer> {
  const length = Math.ceil(SAMPLE_RATE * durationSec);
  const offline = new OfflineAudioContext(1, length, SAMPLE_RATE);

  switch (synthId) {
    case 'air-horn':
      renderAirHorn(offline, durationSec);
      break;
    case 'dual-highway-horn':
      renderDualHighwayHorn(offline, durationSec);
      break;
    case 'reverse-beeper':
      renderReverseBeeper(offline, durationSec);
      break;
    case 'diesel-idle':
      renderDieselIdle(offline, durationSec);
      break;
    case 'jake-brake':
      renderJakeBrake(offline, durationSec);
      break;
    case 'turbo-whoosh':
      renderTurboWhoosh(offline, durationSec);
      break;
    case 'air-brake-hiss':
      renderAirBrakeHiss(offline, durationSec);
      break;
    case 'parking-brake-pop':
      renderParkingBrakePop(offline, durationSec);
      break;
    case 'air-seat-release':
      renderAirSeatRelease(offline, durationSec);
      break;
    case 'cb-squelch':
      renderCbSquelch(offline, durationSec);
      break;
    case 'rumble-strips':
      renderRumbleStrips(offline, durationSec);
      break;
    case 'gear-shift':
      renderGearShift(offline, durationSec);
      break;
  }

  return offline.startRendering();
}
