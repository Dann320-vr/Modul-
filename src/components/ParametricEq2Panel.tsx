import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { Power, RotateCcw } from 'lucide-react';
import {
  DEFAULT_EQ_SETTINGS,
  EQ_BAND_COLORS,
  EQ_BAND_LABELS,
  EQ_FILTER_TYPES,
  EQ_PRESETS,
  MIN_FREQ_HZ,
  MAX_FREQ_HZ,
  MIN_GAIN_DB,
  MAX_GAIN_DB,
  computeBiquadCoefficients,
  dbToNormY,
  evaluateBiquadMagnitudeDb,
  evaluateCompositeEqDb,
  formatFreqLabel,
  freqToNormX,
  normXToFreq,
  normYToDb,
} from '../audio/dspMath';
import { teloletEngine } from '../audio/teloletEngine';
import type { EqBandConfig, EqBandType, ParametricEqSettings } from '../types/sound';

interface ParametricEq2PanelProps {
  settings: ParametricEqSettings;
  onChange: (next: ParametricEqSettings) => void;
}

const FREQ_GRID_LINES = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000];
const DB_GRID_LINES = [-12, -6, 0, 6, 12];

export function ParametricEq2Panel({ settings, onChange }: ParametricEq2PanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedBandId, setSelectedBandId] = useState<number>(4);
  const [draggingBandId, setDraggingBandId] = useState<number | null>(null);
  const [hoveredBandId, setHoveredBandId] = useState<number | null>(null);
  const spectrumBufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const selectedRef = useRef(selectedBandId);
  selectedRef.current = selectedBandId;
  const hoveredRef = useRef(hoveredBandId);
  hoveredRef.current = hoveredBandId;
  const draggingRef = useRef(draggingBandId);
  draggingRef.current = draggingBandId;

  const updateBand = useCallback(
    (bandId: number, patch: Partial<EqBandConfig>) => {
      onChange({
        ...settingsRef.current,
        bands: settingsRef.current.bands.map((b) => (b.id === bandId ? { ...b, ...patch } : b)),
      });
    },
    [onChange]
  );

  // Render interactive FL Parametric EQ 2 spectrum + filter curves + 7 band handles
  const redrawTriggerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    redrawTriggerRef.current?.();
  }, [settings, selectedBandId, hoveredBandId, draggingBandId]);

  useEffect(() => {
    let rafId = 0;
    let idleTimer: number | null = null;
    let disposed = false;

    let cachedKey = '';
    let cachedWidth = 0;
    let cachedHeight = 0;
    let cachedBandPaths: Array<{ color: string; isFocus: boolean; ys: Float32Array }> = [];
    let cachedCompositeYs = new Float32Array(0);
    let cachedSteps = 0;

    const drawFrame = () => {
      if (disposed) return;
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(300, Math.round(rect.width));
      const height = Math.max(180, Math.round(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const eq = settingsRef.current;
      const sampleRate = teloletEngine.getSampleRate();

      if (!spectrumBufRef.current) {
        spectrumBufRef.current = new Uint8Array(new ArrayBuffer(1024));
      }
      const hasSpectrum = teloletEngine.getMasterSpectrumData(spectrumBufRef.current);
      let maxBinEnergy = 0;
      if (hasSpectrum && eq.showHeatmap) {
        const bins = spectrumBufRef.current;
        for (let i = 1; i < bins.length; i++) {
          if (bins[i] > maxBinEnergy) maxBinEnergy = bins[i];
        }
      }
      const hasVisibleSignal = maxBinEnergy > 8;

      const curveKey = JSON.stringify({
        enabled: eq.enabled,
        masterLevelDb: eq.masterLevelDb,
        bands: eq.bands,
        sel: selectedRef.current,
        hov: hoveredRef.current,
        sr: sampleRate,
        w: width,
        h: height,
      });

      const steps = Math.min(320, Math.max(160, Math.floor(width / 2)));
      if (curveKey !== cachedKey || width !== cachedWidth || height !== cachedHeight) {
        cachedKey = curveKey;
        cachedWidth = width;
        cachedHeight = height;
        cachedSteps = steps;
        cachedBandPaths = [];

        if (eq.enabled) {
          for (let bIdx = 0; bIdx < eq.bands.length; bIdx++) {
            const band = eq.bands[bIdx];
            if (!band.enabled) continue;
            const hasShape =
              Math.abs(band.gainDb) > 0.1 ||
              band.type === 'highpass' ||
              band.type === 'lowpass' ||
              band.type === 'bandpass' ||
              band.type === 'notch';
            const isFocus = band.id === selectedRef.current || band.id === hoveredRef.current;
            if (!hasShape && !isFocus) continue;

            const coeffs = computeBiquadCoefficients(
              band.type,
              band.freqHz,
              band.gainDb,
              band.q,
              sampleRate
            );
            const ys = new Float32Array(steps + 1);
            for (let s = 0; s <= steps; s++) {
              const f = normXToFreq(s / steps);
              const magDb = evaluateBiquadMagnitudeDb(coeffs, f, sampleRate);
              ys[s] = dbToNormY(Math.max(MIN_GAIN_DB, Math.min(MAX_GAIN_DB, magDb))) * height;
            }
            cachedBandPaths.push({
              color: EQ_BAND_COLORS[bIdx % EQ_BAND_COLORS.length],
              isFocus,
              ys,
            });
          }
        }

        cachedCompositeYs = new Float32Array(steps + 1);
        for (let s = 0; s <= steps; s++) {
          const f = normXToFreq(s / steps);
          const totalDb = evaluateCompositeEqDb(eq, f, sampleRate);
          const clampedDb = Math.max(MIN_GAIN_DB, Math.min(MAX_GAIN_DB, totalDb));
          cachedCompositeYs[s] = dbToNormY(clampedDb) * height;
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Deep FL PEQ2 matte slate canvas
      ctx.fillStyle = '#0B0D10';
      ctx.fillRect(0, 0, width, height);

      // Real-time FFT spectrum heatmap & analyzer bars behind grid
      if (hasVisibleSignal && spectrumBufRef.current) {
        const bins = spectrumBufRef.current;
        const binHz = sampleRate / (bins.length * 2);
        const colStep = 4;
        for (let px = 0; px < width; px += colStep) {
          const freq = normXToFreq(px / width);
          const binIdx = Math.min(bins.length - 1, Math.max(1, Math.round(freq / binHz)));
          const amp = bins[binIdx] / 255;
          if (amp > 0.03) {
            const barH = amp * height * 0.92;
            const heatAlpha = Math.min(0.45, amp * 0.42);
            ctx.fillStyle = `rgba(245, 158, 11, ${heatAlpha.toFixed(3)})`;
            ctx.fillRect(px, 0, colStep - 1, height);
            ctx.fillStyle = `rgba(251, 191, 36, ${Math.min(0.65, amp * 0.55).toFixed(3)})`;
            ctx.fillRect(px, height - barH, colStep - 1, barH);
          }
        }
      }

      // Logarithmic frequency grid lines
      ctx.lineWidth = 1;
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textBaseline = 'bottom';
      for (const f of FREQ_GRID_LINES) {
        const x = Math.round(freqToNormX(f) * width) + 0.5;
        ctx.strokeStyle = f === 100 || f === 1000 || f === 10000 ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.045)';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();

        ctx.fillStyle = 'rgba(156, 163, 175, 0.72)';
        const label = f >= 1000 ? `${f / 1000}k` : String(f);
        if (!(f === 16000 && width < 460)) {
          const labelWidth = ctx.measureText(label).width;
          const labelX = Math.min(x + 3, width - labelWidth - 4);
          ctx.fillText(label, labelX, height - 4);
        }
      }

      // Gain dB horizontal grid lines
      ctx.textBaseline = 'middle';
      for (const db of DB_GRID_LINES) {
        const y = Math.round(dbToNormY(db) * height) + 0.5;
        ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();

        ctx.fillStyle = db === 0 ? 'rgba(229, 231, 235, 0.75)' : 'rgba(156, 163, 175, 0.55)';
        ctx.fillText(`${db > 0 ? '+' : ''}${db} dB`, 6, y - 7);
      }

      // Subtle individual band response tint around selected or active bands
      for (const bandPath of cachedBandPaths) {
        ctx.beginPath();
        for (let s = 0; s <= cachedSteps; s++) {
          const px = (s / cachedSteps) * width;
          if (s === 0) ctx.moveTo(px, bandPath.ys[s]);
          else ctx.lineTo(px, bandPath.ys[s]);
        }
        ctx.strokeStyle = bandPath.isFocus ? `${bandPath.color}CC` : `${bandPath.color}55`;
        ctx.lineWidth = bandPath.isFocus ? 1.6 : 1;
        ctx.stroke();
      }

      // Composite EQ frequency curve
      ctx.beginPath();
      const zeroY = dbToNormY(0) * height;
      for (let s = 0; s <= cachedSteps; s++) {
        const px = (s / cachedSteps) * width;
        if (s === 0) ctx.moveTo(px, cachedCompositeYs[s]);
        else ctx.lineTo(px, cachedCompositeYs[s]);
      }

      // Fill under curve relative to 0 dB line
      ctx.save();
      ctx.lineTo(width, zeroY);
      ctx.lineTo(0, zeroY);
      ctx.closePath();
      ctx.fillStyle = eq.enabled ? 'rgba(245, 158, 11, 0.14)' : 'rgba(156, 163, 175, 0.06)';
      ctx.fill();
      ctx.restore();

      // Re-stroke composite curve cleanly on top
      ctx.beginPath();
      for (let s = 0; s <= cachedSteps; s++) {
        const px = (s / cachedSteps) * width;
        if (s === 0) ctx.moveTo(px, cachedCompositeYs[s]);
        else ctx.lineTo(px, cachedCompositeYs[s]);
      }
      ctx.strokeStyle = eq.enabled ? '#FDE68A' : 'rgba(156, 163, 175, 0.45)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // 7 numbered FL Parametric EQ 2 band tokens
      for (let i = 0; i < eq.bands.length; i++) {
        const band = eq.bands[i];
        const color = EQ_BAND_COLORS[i % EQ_BAND_COLORS.length];
        const px = freqToNormX(band.freqHz) * width;
        const displayGain =
          band.type === 'highpass' ||
          band.type === 'lowpass' ||
          band.type === 'bandpass' ||
          band.type === 'notch'
            ? 0
            : band.gainDb;
        const py = dbToNormY(displayGain) * height;
        const isSelected = band.id === selectedRef.current;
        const isHovered = band.id === hoveredRef.current;
        const isDragging = band.id === draggingRef.current;
        const radius = isDragging ? 11 : isSelected || isHovered ? 10 : 8.5;

        // Vertical guide line for selected band
        if (isSelected) {
          ctx.strokeStyle = `${color}44`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, 0);
          ctx.lineTo(px, height);
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fillStyle = band.enabled && eq.enabled ? color : '#262B34';
        ctx.fill();
        ctx.lineWidth = isSelected ? 2 : 1.25;
        ctx.strokeStyle = isSelected ? '#F4F5F7' : '#0B0D10';
        ctx.stroke();

        ctx.fillStyle = band.enabled && eq.enabled ? '#0B0D10' : '#9CA3AF';
        ctx.font = 'bold 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(band.id), px, py + 0.5);
      }

      ctx.restore();

      if (hasVisibleSignal || draggingRef.current !== null) {
        rafId = window.requestAnimationFrame(drawFrame);
      } else {
        idleTimer = window.setTimeout(() => {
          if (!disposed) {
            rafId = window.requestAnimationFrame(drawFrame);
          }
        }, 120);
      }
    };

    const scheduleImmediate = () => {
      window.cancelAnimationFrame(rafId);
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
      rafId = window.requestAnimationFrame(drawFrame);
    };

    redrawTriggerRef.current = scheduleImmediate;
    scheduleImmediate();

    return () => {
      disposed = true;
      redrawTriggerRef.current = null;
      window.cancelAnimationFrame(rafId);
      if (idleTimer !== null) window.clearTimeout(idleTimer);
    };
  }, []);

  const findBandAtPointer = useCallback((clientX: number, clientY: number): number | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    let bestId: number | null = null;
    let bestDist = 20;
    for (const band of settingsRef.current.bands) {
      const bx = freqToNormX(band.freqHz) * rect.width;
      const byGain =
        band.type === 'highpass' ||
        band.type === 'lowpass' ||
        band.type === 'bandpass' ||
        band.type === 'notch'
          ? 0
          : band.gainDb;
      const by = dbToNormY(byGain) * rect.height;
      const dist = Math.hypot(px - bx, py - by);
      if (dist <= bestDist) {
        bestDist = dist;
        bestId = band.id;
      }
    }
    return bestId;
  }, []);

  const applyPointerPositionToBand = useCallback(
    (bandId: number, clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      const nextFreq = Math.round(normXToFreq(nx));
      const nextDb = Number(normYToDb(ny).toFixed(1));
      const band = settingsRef.current.bands.find((b) => b.id === bandId);
      if (!band) return;

      const patch: Partial<EqBandConfig> = { freqHz: nextFreq };
      if (
        band.type === 'peaking' ||
        band.type === 'lowshelf' ||
        band.type === 'highshelf'
      ) {
        patch.gainDb = nextDb;
      }
      updateBand(bandId, patch);
    },
    [updateBand]
  );

  const handleCanvasPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const hitId = findBandAtPointer(e.clientX, e.clientY);
    const targetId = hitId ?? selectedBandId;
    setSelectedBandId(targetId);
    setDraggingBandId(targetId);
    e.currentTarget.setPointerCapture(e.pointerId);
    applyPointerPositionToBand(targetId, e.clientX, e.clientY);
  };

  const handleCanvasPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (draggingBandId !== null) {
      applyPointerPositionToBand(draggingBandId, e.clientX, e.clientY);
      return;
    }
    setHoveredBandId(findBandAtPointer(e.clientX, e.clientY));
  };

  const handleCanvasPointerUp = () => {
    setDraggingBandId(null);
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hitId = findBandAtPointer(e.clientX, e.clientY) ?? selectedBandId;
    updateBand(hitId, { gainDb: 0 });
  };

  const handleCanvasWheel = (e: WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const targetId = findBandAtPointer(e.clientX, e.clientY) ?? selectedBandId;
    const band = settings.bands.find((b) => b.id === targetId);
    if (!band) return;
    setSelectedBandId(targetId);
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    const nextQ = Math.max(0.25, Math.min(12, Number((band.q + delta).toFixed(2))));
    updateBand(targetId, { q: nextQ });
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onChange({
      ...settings,
      enabled: true,
      masterLevelDb: preset.masterLevelDb,
      bands: preset.bands.map((b, idx) => ({ id: idx + 1, ...b })),
    });
  };

  const selectedBand =
    settings.bands.find((b) => b.id === selectedBandId) ?? settings.bands[0];
  const selectedColor =
    EQ_BAND_COLORS[(selectedBand.id - 1) % EQ_BAND_COLORS.length];

  return (
    <section
      aria-label="Fruity Parametric EQ 2"
      className="rounded-xl border border-white/[0.08] bg-[#16191E] p-4 sm:p-5 space-y-4"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onChange({ ...settings, enabled: !settings.enabled })}
            aria-pressed={settings.enabled}
            aria-label={settings.enabled ? 'Bypass Parametric EQ 2' : 'Enable Parametric EQ 2'}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              settings.enabled
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
            }`}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{settings.enabled ? 'EQ On' : 'Bypassed'}</span>
          </button>

          <div>
            <h2 className="text-base font-semibold text-[#F4F5F7]">
              Parametric EQ 2
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              7-band equalizer · Drag nodes for Freq/Gain, scroll wheel for Bandwidth (Q)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#D1D5DB] pr-1">
            <input
              type="checkbox"
              checked={settings.showHeatmap}
              onChange={(e) => onChange({ ...settings, showHeatmap: e.target.checked })}
              className="h-4 w-4 accent-amber-500"
            />
            <span className="whitespace-nowrap">Spectrum Heatmap</span>
          </label>

          <select
            aria-label="EQ Preset"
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
            {EQ_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_EQ_SETTINGS, enabled: settings.enabled })}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1D2128] px-3 text-xs font-medium text-[#D1D5DB] hover:bg-[#262B34]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Flat</span>
          </button>
        </div>
      </div>

      {/* Interactive 20Hz-20kHz Frequency Canvas */}
      <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#0B0D10]">
        <canvas
          ref={canvasRef}
          aria-label="7-band frequency response graph"
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          onDoubleClick={handleCanvasDoubleClick}
          onWheel={handleCanvasWheel}
          className="block h-56 w-full cursor-crosshair touch-none sm:h-64"
        />
      </div>

      {/* Selected Band Quick Precision Inspector + Master Level */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0E1013] px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 font-semibold text-[#F4F5F7]">
            <span
              className="inline-flex h-5 w-5 items-center justify-center rounded-full font-mono text-[11px] font-bold text-[#0B0D10]"
              style={{ backgroundColor: selectedColor }}
            >
              {selectedBand.id}
            </span>
            <span>{EQ_BAND_LABELS[selectedBand.id - 1]}</span>
          </span>

          <select
            aria-label="Selected band filter type"
            value={selectedBand.type}
            onChange={(e) => updateBand(selectedBand.id, { type: e.target.value as EqBandType })}
            className="h-8 rounded-md border border-white/[0.08] bg-[#16191E] px-2 text-xs text-[#F4F5F7]"
          >
            {EQ_FILTER_TYPES.map((ft) => (
              <option key={ft.value} value={ft.value}>
                {ft.label}
              </option>
            ))}
          </select>

          <span className="font-mono text-[#D1D5DB] tabular-nums">
            FREQ {formatFreqLabel(selectedBand.freqHz)}
          </span>
          <span className="font-mono text-[#D1D5DB] tabular-nums">
            GAIN {selectedBand.gainDb > 0 ? `+${selectedBand.gainDb.toFixed(1)}` : selectedBand.gainDb.toFixed(1)} dB
          </span>
          <span className="font-mono text-[#D1D5DB] tabular-nums">
            BW (Q) {selectedBand.q.toFixed(2)}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <label htmlFor="eq-master-level" className="text-xs text-[#9CA3AF] whitespace-nowrap">
            Main Level
          </label>
          <input
            id="eq-master-level"
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={settings.masterLevelDb}
            onChange={(e) =>
              onChange({ ...settings, masterLevelDb: Number(e.target.value) })
            }
            className="deck-slider w-24"
          />
          <span className="w-14 text-right font-mono text-xs text-[#F4F5F7] tabular-nums">
            {settings.masterLevelDb > 0 ? `+${settings.masterLevelDb.toFixed(1)}` : settings.masterLevelDb.toFixed(1)} dB
          </span>
        </div>
      </div>

      {/* 7-Column FL Studio Parametric EQ 2 Bottom Mixer Faders */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
        {settings.bands.map((band, idx) => {
          const color = EQ_BAND_COLORS[idx % EQ_BAND_COLORS.length];
          const isSelected = band.id === selectedBandId;
          const supportsGain =
            band.type === 'peaking' || band.type === 'lowshelf' || band.type === 'highshelf';

          return (
            <div
              key={band.id}
              onClick={() => setSelectedBandId(band.id)}
              className={`flex flex-col gap-2 rounded-lg border p-2.5 transition-colors cursor-pointer ${
                isSelected
                  ? 'border-white/25 bg-[#1D2128]'
                  : 'border-white/[0.06] bg-[#0E1013] hover:border-white/15'
              }`}
            >
              {/* Band Header: Token + Mute/Enable + Type */}
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateBand(band.id, { enabled: !band.enabled });
                  }}
                  aria-pressed={band.enabled}
                  title={`Toggle Band ${band.id}`}
                  className="inline-flex h-6 items-center gap-1.5 rounded px-1 text-[11px] font-semibold"
                >
                  <span
                    className="inline-flex h-4 w-4 items-center justify-center rounded-full font-mono text-[10px] font-bold text-[#0B0D10]"
                    style={{ backgroundColor: band.enabled ? color : '#4B5563' }}
                  >
                    {band.id}
                  </span>
                  <span className={band.enabled ? 'text-[#E5E7EB]' : 'text-[#6B7280] line-through'}>
                    {EQ_BAND_LABELS[idx]}
                  </span>
                </button>
              </div>

              <select
                aria-label={`Band ${band.id} filter type`}
                value={band.type}
                onChange={(e) =>
                  updateBand(band.id, { type: e.target.value as EqBandType })
                }
                className="h-7 w-full rounded border border-white/[0.08] bg-[#16191E] px-1.5 text-[11px] text-[#E5E7EB]"
              >
                {EQ_FILTER_TYPES.map((ft) => (
                  <option key={ft.value} value={ft.value}>
                    {ft.short}
                  </option>
                ))}
              </select>

              {/* Gain Fader */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between font-mono text-[10px] text-[#9CA3AF] tabular-nums">
                  <span>GAIN</span>
                  <span className="text-[#F4F5F7]">
                    {supportsGain
                      ? `${band.gainDb > 0 ? '+' : ''}${band.gainDb.toFixed(1)}dB`
                      : '—'}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label={`Band ${band.id} gain dB`}
                  min={MIN_GAIN_DB}
                  max={MAX_GAIN_DB}
                  step={0.1}
                  disabled={!supportsGain}
                  value={supportsGain ? band.gainDb : 0}
                  onDoubleClick={() => updateBand(band.id, { gainDb: 0 })}
                  onChange={(e) =>
                    updateBand(band.id, { gainDb: Number(e.target.value) })
                  }
                  className="deck-slider w-full disabled:opacity-40"
                />
              </div>

              {/* Log Frequency Slider */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between font-mono text-[10px] text-[#9CA3AF] tabular-nums">
                  <span>FREQ</span>
                  <span className="text-[#F4F5F7]">{formatFreqLabel(band.freqHz)}</span>
                </div>
                <input
                  type="range"
                  aria-label={`Band ${band.id} frequency Hz`}
                  min={0}
                  max={1000}
                  step={1}
                  value={Math.round(freqToNormX(band.freqHz) * 1000)}
                  onChange={(e) => {
                    const nextHz = Math.round(normXToFreq(Number(e.target.value) / 1000));
                    updateBand(band.id, {
                      freqHz: Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, nextHz)),
                    });
                  }}
                  className="deck-slider w-full"
                />
              </div>

              {/* Bandwidth / Q Slider */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between font-mono text-[10px] text-[#9CA3AF] tabular-nums">
                  <span>BW</span>
                  <span className="text-[#F4F5F7]">{band.q.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  aria-label={`Band ${band.id} Q bandwidth`}
                  min={0.25}
                  max={12}
                  step={0.05}
                  value={band.q}
                  onDoubleClick={() => updateBand(band.id, { q: 1 })}
                  onChange={(e) =>
                    updateBand(band.id, { q: Number(e.target.value) })
                  }
                  className="deck-slider w-full"
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
