import { Power, RotateCcw } from 'lucide-react';
import {
  DEFAULT_REVERB2_SETTINGS,
  REVERB2_PRESETS,
  formatFreqLabel,
} from '../audio/dspMath';
import { RotaryKnob } from './RotaryKnob';
import type { Reverb2Settings } from '../types/sound';

interface Reverb2PanelProps {
  settings: Reverb2Settings;
  onChange: (next: Reverb2Settings) => void;
}

export function Reverb2Panel({ settings, onChange }: Reverb2PanelProps) {
  const patch = (partial: Partial<Reverb2Settings>) => {
    onChange({ ...settings, ...partial });
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = REVERB2_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onChange({
      enabled: true,
      ...preset.settings,
    });
  };

  // Compute SVG room & decay visualization geometry
  const roomScale = 0.34 + (settings.sizePct / 100) * 0.56;
  const boxW = 190 * roomScale;
  const boxH = 112 * roomScale;
  const boxX = (220 - boxW) / 2;
  const boxY = (140 - boxH) / 2;
  const diffNorm = settings.diffusionPct / 100;
  const decayNorm = Math.min(1, settings.decaySec / 10);
  const preDelayRatio = Math.min(0.28, settings.preDelayMs / 500);

  // Build exponential decay curve points in bottom strip of room display
  const decayPoints: string[] = [];
  const curveSteps = 32;
  const startX = 14 + preDelayRatio * 180;
  const availW = 206 - startX;
  for (let i = 0; i <= curveSteps; i++) {
    const t = i / curveSteps;
    const x = startX + t * availW;
    const falloff = Math.exp(-t * (1.2 + (1 - decayNorm) * 4.2));
    const dampDrop = settings.dampingHz < 19000 ? 1 - t * 0.25 : 1;
    const y = 132 - falloff * dampDrop * 32;
    decayPoints.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  const faderConfigs: Array<{
    key: 'dryPct' | 'erPct' | 'wetPct';
    label: string;
    value: number;
    max: number;
    def: number;
    accent: string;
  }> = [
    { key: 'dryPct', label: 'DRY', value: settings.dryPct, max: 125, def: 100, accent: '#E5E7EB' },
    { key: 'erPct', label: 'ER', value: settings.erPct, max: 100, def: 25, accent: '#38BDF8' },
    { key: 'wetPct', label: 'WET', value: settings.wetPct, max: 150, def: 38, accent: '#F59E0B' },
  ];

  return (
    <section
      aria-label="Fruity Reeverb 2"
      className="rounded-xl border border-white/[0.08] bg-[#16191E] p-4 sm:p-5 space-y-4"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => patch({ enabled: !settings.enabled })}
            aria-pressed={settings.enabled}
            aria-label={settings.enabled ? 'Bypass Reverb 2' : 'Enable Reverb 2'}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              settings.enabled
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
            }`}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{settings.enabled ? 'Reverb On' : 'Bypassed'}</span>
          </button>

          <div>
            <h2 className="text-base font-semibold text-[#F4F5F7]">
              Reeverb 2
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Stereo algorithmic space · Pre-delay, input cuts, early reflections, damped modulated tank
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Reverb 2 Preset"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) handleSelectPreset(e.target.value);
              e.target.value = '';
            }}
            className="h-9 rounded-lg border border-white/[0.08] bg-[#0E1013] px-2.5 text-xs text-[#F4F5F7] focus-visible:outline-2 focus-visible:outline-amber-500"
          >
            <option value="" disabled>
              Presets…
            </option>
            {REVERB2_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() =>
              onChange({ ...DEFAULT_REVERB2_SETTINGS, enabled: settings.enabled })
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1D2128] px-3 text-xs font-medium text-[#D1D5DB] hover:bg-[#262B34]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Main FL Fruity Reeverb 2 Layout */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_240px_1fr_auto] lg:items-stretch">
        {/* Left Column: Input Filter & Room Shape */}
        <div className="rounded-lg border border-white/[0.06] bg-[#0E1013] p-3.5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#9CA3AF]">
            <span>Input &amp; Room</span>
            <span className="font-mono text-[#6B7280] tabular-nums">
              {settings.preDelayMs}ms · {Math.round(settings.sizePct)}%
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-3">
            <RotaryKnob
              label="L.CUT"
              value={settings.lowCutHz}
              min={20}
              max={3000}
              defaultValue={DEFAULT_REVERB2_SETTINGS.lowCutHz}
              logarithmic
              step={5}
              accentColor="#38BDF8"
              displayValue={settings.lowCutHz <= 22 ? 'Off' : formatFreqLabel(settings.lowCutHz)}
              onChange={(lowCutHz) => patch({ lowCutHz })}
            />
            <RotaryKnob
              label="H.CUT"
              value={settings.highCutHz}
              min={1000}
              max={20000}
              defaultValue={DEFAULT_REVERB2_SETTINGS.highCutHz}
              logarithmic
              step={50}
              accentColor="#38BDF8"
              displayValue={settings.highCutHz >= 19500 ? 'Off' : formatFreqLabel(settings.highCutHz)}
              onChange={(highCutHz) => patch({ highCutHz })}
            />
            <RotaryKnob
              label="DELAY"
              value={settings.preDelayMs}
              min={0}
              max={500}
              defaultValue={DEFAULT_REVERB2_SETTINGS.preDelayMs}
              step={1}
              accentColor="#F59E0B"
              displayValue={`${Math.round(settings.preDelayMs)} ms`}
              onChange={(preDelayMs) => patch({ preDelayMs })}
            />
            <RotaryKnob
              label="SIZE"
              value={settings.sizePct}
              min={1}
              max={100}
              defaultValue={DEFAULT_REVERB2_SETTINGS.sizePct}
              step={1}
              accentColor="#F59E0B"
              displayValue={`${Math.round(settings.sizePct)}%`}
              onChange={(sizePct) => patch({ sizePct })}
            />
            <RotaryKnob
              label="DIFF"
              value={settings.diffusionPct}
              min={0}
              max={100}
              defaultValue={DEFAULT_REVERB2_SETTINGS.diffusionPct}
              step={1}
              accentColor="#F59E0B"
              displayValue={`${Math.round(settings.diffusionPct)}%`}
              onChange={(diffusionPct) => patch({ diffusionPct })}
            />
          </div>
        </div>

        {/* Center Acoustic Room & Decay Envelope Display */}
        <div className="rounded-lg border border-white/[0.06] bg-[#0B0D10] p-2.5 flex flex-col justify-between">
          <svg
            viewBox="0 0 220 140"
            className="h-36 w-full"
            role="img"
            aria-label={`Virtual room size ${Math.round(settings.sizePct)} percent, decay ${settings.decaySec.toFixed(1)} seconds`}
          >
            {/* Outer acoustic frame */}
            <rect
              x={8}
              y={8}
              width={204}
              height={86}
              rx={4}
              fill="#0E1116"
              stroke="rgba(255,255,255,0.06)"
            />
            {/* Scaled virtual room footprint */}
            <rect
              x={boxX}
              y={boxY * 0.68}
              width={boxW}
              height={boxH * 0.68}
              rx={3}
              fill={settings.enabled ? 'rgba(245, 158, 11, 0.08)' : 'rgba(255,255,255,0.02)'}
              stroke={settings.enabled ? '#F59E0B' : '#4B5563'}
              strokeWidth={1.4}
            />
            {/* Diffusion reflection density nodes */}
            {Array.from({ length: Math.max(4, Math.round(4 + diffNorm * 14)) }).map((_, i) => {
              const angle = (i * 2.39996) % (Math.PI * 2);
              const rad = ((i + 1) / 19) * 0.42;
              const cx = 110 + Math.cos(angle) * boxW * rad;
              const cy = 51 + Math.sin(angle) * (boxH * 0.68) * rad;
              return (
                <circle
                  key={i}
                  cx={cx}
                  cy={cy}
                  r={1.6}
                  fill={settings.enabled ? '#38BDF8' : '#4B5563'}
                  opacity={0.45 + diffNorm * 0.5}
                />
              );
            })}
            {/* Center source point */}
            <circle
              cx={110}
              cy={51}
              r={3.2}
              fill={settings.enabled ? '#FDE68A' : '#6B7280'}
            />

            {/* Pre-delay gap + RT60 Decay Envelope Strip */}
            <line
              x1={14}
              y1={132}
              x2={206}
              y2={132}
              stroke="rgba(255,255,255,0.12)"
              strokeWidth={1}
            />
            {preDelayRatio > 0.005 && (
              <line
                x1={14}
                y1={132}
                x2={startX}
                y2={132}
                stroke="#38BDF8"
                strokeWidth={2}
              />
            )}
            <polyline
              fill="none"
              stroke={settings.enabled ? '#F59E0B' : '#6B7280'}
              strokeWidth={1.8}
              points={decayPoints.join(' ')}
            />
          </svg>
          <div className="flex items-center justify-between px-1 font-mono text-[10px] text-[#9CA3AF] tabular-nums">
            <span>RT60 {settings.decaySec.toFixed(1)}s</span>
            <span>SEP {settings.stereoSepPct > 0 ? `+${Math.round(settings.stereoSepPct)}` : Math.round(settings.stereoSepPct)}%</span>
          </div>
        </div>

        {/* Right Column: Tank Decay, Damping, Modulation, Stereo Separation */}
        <div className="rounded-lg border border-white/[0.06] bg-[#0E1013] p-3.5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#9CA3AF]">
            <span>Tank &amp; Stereo</span>
            <span className="font-mono text-[#6B7280] tabular-nums">
              {settings.decaySec.toFixed(1)}s · {settings.dampingHz >= 19500 ? 'No Damp' : formatFreqLabel(settings.dampingHz)}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-3">
            <RotaryKnob
              label="MOD"
              value={settings.modDepthPct}
              min={0}
              max={100}
              defaultValue={DEFAULT_REVERB2_SETTINGS.modDepthPct}
              step={1}
              accentColor="#A855F7"
              displayValue={`${Math.round(settings.modDepthPct)}%`}
              onChange={(modDepthPct) => patch({ modDepthPct })}
            />
            <RotaryKnob
              label="SPEED"
              value={settings.modSpeedHz}
              min={0.1}
              max={5}
              defaultValue={DEFAULT_REVERB2_SETTINGS.modSpeedHz}
              step={0.1}
              accentColor="#A855F7"
              displayValue={`${settings.modSpeedHz.toFixed(1)} Hz`}
              onChange={(modSpeedHz) => patch({ modSpeedHz })}
            />
            <RotaryKnob
              label="DEC"
              value={settings.decaySec}
              min={0.1}
              max={20}
              defaultValue={DEFAULT_REVERB2_SETTINGS.decaySec}
              logarithmic
              step={0.1}
              accentColor="#F59E0B"
              displayValue={`${settings.decaySec.toFixed(1)} s`}
              onChange={(decaySec) => patch({ decaySec })}
            />
            <RotaryKnob
              label="DAMP"
              value={settings.dampingHz}
              min={500}
              max={20000}
              defaultValue={DEFAULT_REVERB2_SETTINGS.dampingHz}
              logarithmic
              step={50}
              accentColor="#38BDF8"
              displayValue={settings.dampingHz >= 19500 ? 'Off' : formatFreqLabel(settings.dampingHz)}
              onChange={(dampingHz) => patch({ dampingHz })}
            />
            <RotaryKnob
              label="SEP"
              value={settings.stereoSepPct}
              min={-100}
              max={100}
              defaultValue={DEFAULT_REVERB2_SETTINGS.stereoSepPct}
              step={1}
              bipolar
              accentColor="#22C55E"
              displayValue={`${settings.stereoSepPct > 0 ? '+' : ''}${Math.round(settings.stereoSepPct)}%`}
              onChange={(stereoSepPct) => patch({ stereoSepPct })}
            />
          </div>
        </div>

        {/* Far Right: DRY / ER / WET Mixer Sliders */}
        <div className="rounded-lg border border-white/[0.06] bg-[#0E1013] p-3.5 flex flex-col justify-between gap-2 lg:min-w-[164px]">
          <span className="text-[11px] font-medium text-[#9CA3AF]">Output Mix</span>
          <div className="flex flex-col gap-2.5">
            {faderConfigs.map((fader) => {
              const pctWidth = Math.min(100, (fader.value / fader.max) * 100);
              return (
                <div key={fader.key} className="space-y-1">
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="font-semibold text-[#D1D5DB]">{fader.label}</span>
                    <span className="text-[#F4F5F7]">{Math.round(fader.value)}%</span>
                  </div>
                  <div className="relative flex items-center">
                    <div className="pointer-events-none absolute inset-x-0 h-1 rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pctWidth}%`, backgroundColor: fader.accent }}
                      />
                    </div>
                    <input
                      type="range"
                      aria-label={`Reverb ${fader.label} level`}
                      min={0}
                      max={fader.max}
                      step={1}
                      value={fader.value}
                      onDoubleClick={() => patch({ [fader.key]: fader.def })}
                      onChange={(e) => patch({ [fader.key]: Number(e.target.value) })}
                      className="deck-slider relative z-10 w-full"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
