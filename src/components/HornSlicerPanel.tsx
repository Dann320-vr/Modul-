import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { Play, Plus, RotateCcw, Scissors, Trash2, Upload } from 'lucide-react';
import {
  MAX_SLICES,
  createEqualSlices,
  detectTransientSlices,
  moveSliceBoundary,
  moveSliceEnd,
  moveSliceStart,
  removeSliceAtIndex,
  splitSliceAtTime,
} from '../audio/slicerUtils';
import { midiNoteToName } from '../midi/midiParser';
import type { HornSlice, SlicerSettings } from '../types/sound';

interface HornSlicerPanelProps {
  sampleName: string | null;
  durationSec: number;
  samples: Float32Array | null;
  sampleRate: number;
  baseNote: number;
  settings: SlicerSettings;
  activeSliceIndices: number[];
  onChangeSettings: (next: SlicerSettings) => void;
  onPreviewSliceStart: (sliceIndex: number) => void;
  onPreviewSliceStop: () => void;
  onUploadSample: () => void;
  onLoadDemoStrip: () => void;
}

const ZOOM_LEVELS = [1, 2, 4, 8] as const;
const EQUAL_PRESETS = [8, 12, 16, 24, 48] as const;

function formatMs(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}

export function HornSlicerPanel({
  sampleName,
  durationSec,
  samples,
  sampleRate,
  baseNote,
  settings,
  activeSliceIndices,
  onChangeSettings,
  onPreviewSliceStart,
  onPreviewSliceStop,
  onUploadSample,
  onLoadDemoStrip,
}: HornSlicerPanelProps) {
  const [selectedSliceIdx, setSelectedSliceIdx] = useState(0);
  const [isHoldingPreview, setIsHoldingPreview] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const previewActiveRef = useRef(false);
  const onPreviewSliceStopRef = useRef(onPreviewSliceStop);
  onPreviewSliceStopRef.current = onPreviewSliceStop;
  const [dragHandle, setDragHandle] = useState<{
    kind: 'start' | 'end' | 'boundary';
    index: number;
  } | null>(null);
  const [hoverHandle, setHoverHandle] = useState<{
    kind: 'start' | 'end' | 'boundary';
    index: number;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);

  const slices = settings.slices;
  const safeSelectedIdx = Math.min(Math.max(0, selectedSliceIdx), Math.max(0, slices.length - 1));
  const selectedSlice: HornSlice | null = slices[safeSelectedIdx] ?? null;

  const startHoldPreview = useCallback(
    (idx: number) => {
      previewActiveRef.current = true;
      setIsHoldingPreview(true);
      onPreviewSliceStart(idx);
    },
    [onPreviewSliceStart]
  );

  const stopHoldPreview = useCallback(() => {
    if (!previewActiveRef.current) return;
    previewActiveRef.current = false;
    setIsHoldingPreview(false);
    onPreviewSliceStopRef.current();
  }, []);

  useEffect(() => {
    window.addEventListener('pointerup', stopHoldPreview);
    window.addEventListener('pointercancel', stopHoldPreview);
    window.addEventListener('blur', stopHoldPreview);
    return () => {
      window.removeEventListener('pointerup', stopHoldPreview);
      window.removeEventListener('pointercancel', stopHoldPreview);
      window.removeEventListener('blur', stopHoldPreview);
      stopHoldPreview();
    };
  }, [stopHoldPreview]);

  // Keep peak data pre-downsampled for crisp, fast HiDPI canvas drawing
  const waveformPeaks = useMemo(() => {
    const barCount = Math.max(400, Math.min(1800, 600 * zoom));
    if (!samples || samples.length === 0) return new Float32Array(0);
    const block = Math.max(1, Math.floor(samples.length / barCount));
    const peaks = new Float32Array(barCount);
    let maxVal = 0;
    for (let i = 0; i < barCount; i++) {
      const start = i * block;
      const end = i === barCount - 1 ? samples.length : Math.min(samples.length, start + block);
      let peak = 0;
      for (let j = start; j < end; j++) {
        const v = Math.abs(samples[j] ?? 0);
        if (v > peak) peak = v;
      }
      peaks[i] = peak;
      if (peak > maxVal) maxVal = peak;
    }
    if (maxVal > 0) {
      for (let i = 0; i < barCount; i++) {
        peaks[i] = peaks[i] / maxVal;
      }
    }
    return peaks;
  }, [samples, zoom]);

  // Build cached static waveform + slice regions + markers layer only when geometry/slices change
  useEffect(() => {
    if (!samples || durationSec <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const widthCss = Math.max(720, Math.round((scrollWrapRef.current?.clientWidth || 960) * zoom));
    const heightCss = 156;
    const widthPx = Math.round(widthCss * dpr);
    const heightPx = Math.round(heightCss * dpr);

    let offscreen = baseCanvasRef.current;
    if (!offscreen) {
      offscreen = document.createElement('canvas');
      baseCanvasRef.current = offscreen;
    }
    if (offscreen.width !== widthPx || offscreen.height !== heightPx) {
      offscreen.width = widthPx;
      offscreen.height = heightPx;
    }

    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Darken entire canvas first so skipped silent gaps stand out clearly
    ctx.fillStyle = '#090B0E';
    ctx.fillRect(0, 0, widthCss, heightCss);

    // Center zero line
    const midY = heightCss / 2 + 6;
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(widthCss, midY);
    ctx.stroke();

    // Draw slice region bands (only horn note spans, skipping silence)
    for (let idx = 0; idx < slices.length; idx++) {
      const slice = slices[idx];
      const x0 = (slice.startSec / durationSec) * widthCss;
      const x1 = (slice.endSec / durationSec) * widthCss;
      const w = Math.max(1, x1 - x0);
      ctx.fillStyle = idx === safeSelectedIdx ? 'rgba(245, 158, 11, 0.16)' : 'rgba(255, 255, 255, 0.05)';
      ctx.fillRect(x0, 0, w, heightCss);
    }

    // Two-pointer O(N + M) waveform bar drawing (dimmed inside skipped silent gaps)
    const count = waveformPeaks.length;
    if (count > 0) {
      const maxAmp = heightCss * 0.36;
      const stepX = widthCss / count;
      let sIdx = 0;
      for (let i = 0; i < count; i++) {
        const timeSec = (i / count) * durationSec;
        while (sIdx < slices.length && slices[sIdx].endSec <= timeSec) {
          sIdx++;
        }
        const cur = slices[sIdx];
        const inSlice = cur !== undefined && timeSec >= cur.startSec && timeSec < cur.endSec;

        if (!inSlice) {
          ctx.fillStyle = 'rgba(107, 114, 128, 0.25)';
        } else if (sIdx === safeSelectedIdx) {
          ctx.fillStyle = '#F59E0B';
        } else {
          ctx.fillStyle = 'rgba(229, 231, 235, 0.80)';
        }
        const amp = Math.max(1, waveformPeaks[i] * maxAmp);
        ctx.fillRect(i * stepX, midY - amp, Math.max(1, stepX * 0.8), amp * 2);
      }
    }

    // Draw slice start & end region markers + index labels
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';
    for (let idx = 0; idx < slices.length; idx++) {
      const slice = slices[idx];
      const xStart = (slice.startSec / durationSec) * widthCss;
      const xEnd = (slice.endSec / durationSec) * widthCss;
      const next = slices[idx + 1];
      const hasGapAfter = !next || next.startSec - slice.endSec > 0.002;

      const isStartActive =
        (dragHandle?.index === idx && (dragHandle.kind === 'start' || dragHandle.kind === 'boundary')) ||
        (hoverHandle?.index === idx && (hoverHandle.kind === 'start' || hoverHandle.kind === 'boundary'));
      const isEndActive =
        (dragHandle?.index === idx && dragHandle.kind === 'end') ||
        (hoverHandle?.index === idx && hoverHandle.kind === 'end');
      const isSelected = idx === safeSelectedIdx;

      ctx.strokeStyle = isStartActive
        ? '#FDE68A'
        : isSelected
          ? '#F59E0B'
          : 'rgba(245, 158, 11, 0.72)';
      ctx.lineWidth = isStartActive ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(xStart) + 0.5, 0);
      ctx.lineTo(Math.round(xStart) + 0.5, heightCss);
      ctx.stroke();

      if (hasGapAfter) {
        ctx.strokeStyle = isEndActive
          ? '#FDE68A'
          : isSelected
            ? 'rgba(245, 158, 11, 0.75)'
            : 'rgba(245, 158, 11, 0.35)';
        ctx.lineWidth = isEndActive ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(xEnd) + 0.5, 0);
        ctx.lineTo(Math.round(xEnd) + 0.5, heightCss);
        ctx.stroke();
      }

      const sliceWidth = xEnd - xStart;
      if (sliceWidth >= 18 || isSelected) {
        const tagText = `${idx + 1}`;
        const tagW = Math.max(14, tagText.length * 7 + 6);
        ctx.fillStyle = isSelected ? '#D97706' : 'rgba(22, 25, 30, 0.9)';
        ctx.fillRect(xStart, 0, tagW, 15);
        ctx.fillStyle = isSelected ? '#0E1013' : '#FCD34D';
        ctx.fillText(tagText, xStart + 3, 2);
      }
    }
  }, [samples, durationSec, waveformPeaks, slices, safeSelectedIdx, zoom, dragHandle, hoverHandle]);

  // Fast blit + active slice highlight overlay (zero canvas reallocation during playback)
  useEffect(() => {
    const canvas = canvasRef.current;
    const base = baseCanvasRef.current;
    if (!canvas || !base || !samples || durationSec <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const widthCss = Math.round(base.width / dpr);
    const heightCss = Math.round(base.height / dpr);

    if (canvas.width !== base.width || canvas.height !== base.height) {
      canvas.width = base.width;
      canvas.height = base.height;
      canvas.style.width = `${widthCss}px`;
      canvas.style.height = `${heightCss}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base, 0, 0);

    if (activeSliceIndices.length === 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';

    for (let i = 0; i < activeSliceIndices.length; i++) {
      const idx = activeSliceIndices[i];
      const slice = slices[idx];
      if (!slice) continue;
      const x0 = (slice.startSec / durationSec) * widthCss;
      const x1 = (slice.endSec / durationSec) * widthCss;
      const w = Math.max(1, x1 - x0);

      ctx.fillStyle = 'rgba(251, 191, 36, 0.34)';
      ctx.fillRect(x0, 0, w, heightCss);
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.round(x0) + 0.5, 0.5, Math.max(1, Math.round(w) - 1), heightCss - 1);

      const tagText = `${idx + 1}`;
      const tagW = Math.max(14, tagText.length * 7 + 6);
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(x0, 0, tagW, 15);
      ctx.fillStyle = '#0E1013';
      ctx.fillText(tagText, x0 + 3, 2);
    }
  }, [samples, durationSec, slices, safeSelectedIdx, activeSliceIndices, zoom, dragHandle, hoverHandle]);

  const getTimeFromClientX = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas || durationSec <= 0) return 0;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return ratio * durationSec;
  };

  const findNearestHandle = (
    clientX: number,
    thresholdPx = 7
  ): { kind: 'start' | 'end' | 'boundary'; index: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas || durationSec <= 0) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    let best: { kind: 'start' | 'end' | 'boundary'; index: number } | null = null;
    let bestDist = thresholdPx;

    for (let i = 0; i < slices.length; i++) {
      const slice = slices[i];
      const prev = i > 0 ? slices[i - 1] : null;
      const next = i < slices.length - 1 ? slices[i + 1] : null;
      const isContiguousPrev = prev !== null && Math.abs(slice.startSec - prev.endSec) < 0.002;
      const isContiguousNext = next !== null && Math.abs(next.startSec - slice.endSec) < 0.002;

      const xStart = (slice.startSec / durationSec) * rect.width;
      const dStart = Math.abs(x - xStart);
      if (dStart <= bestDist) {
        bestDist = dStart;
        best = { kind: isContiguousPrev ? 'boundary' : 'start', index: i };
      }

      if (!isContiguousNext) {
        const xEnd = (slice.endSec / durationSec) * rect.width;
        const dEnd = Math.abs(x - xEnd);
        if (dEnd <= bestDist) {
          bestDist = dEnd;
          best = { kind: 'end', index: i };
        }
      }
    }
    return best;
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!samples || durationSec <= 0) return;
    const handle = findNearestHandle(e.clientX, 8);
    if (handle !== null) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragHandle(handle);
      setSelectedSliceIdx(handle.index);
      return;
    }

    const t = getTimeFromClientX(e.clientX);
    const idx = slices.findIndex((s) => t >= s.startSec && t < s.endSec);
    if (idx !== -1) {
      setSelectedSliceIdx(idx);
      startHoldPreview(idx);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!samples || durationSec <= 0) return;
    if (dragHandle !== null) {
      const newTime = getTimeFromClientX(e.clientX);
      let updated = slices;
      if (dragHandle.kind === 'boundary') {
        updated = moveSliceBoundary(slices, dragHandle.index, newTime);
      } else if (dragHandle.kind === 'start') {
        updated = moveSliceStart(slices, dragHandle.index, newTime);
      } else {
        updated = moveSliceEnd(slices, dragHandle.index, newTime, durationSec);
      }
      onChangeSettings({ ...settings, slices: updated });
      return;
    }
    const hover = findNearestHandle(e.clientX, 7);
    setHoverHandle(hover);
  };

  const handlePointerUp = () => {
    setDragHandle(null);
    stopHoldPreview();
  };

  const handleDoubleClick = (e: MouseEvent<HTMLCanvasElement>) => {
    if (!samples || durationSec <= 0) return;
    const t = getTimeFromClientX(e.clientX);
    const updated = splitSliceAtTime(slices, t, durationSec);
    if (updated.length > slices.length) {
      onChangeSettings({ ...settings, slices: updated });
      const idx = updated.findIndex((s) => t >= s.startSec && t < s.endSec);
      if (idx !== -1) setSelectedSliceIdx(idx);
    }
  };

  const handleAutoDetect = (nextSens = settings.sensitivity) => {
    if (!samples || durationSec <= 0) return;
    const detected = detectTransientSlices(samples, sampleRate, nextSens, MAX_SLICES);
    onChangeSettings({ ...settings, sensitivity: nextSens, slices: detected });
    setSelectedSliceIdx(0);
  };

  const handleEqualSlice = (count: number) => {
    if (durationSec <= 0) return;
    const nextSlices = createEqualSlices(durationSec, count);
    onChangeSettings({ ...settings, slices: nextSlices });
    setSelectedSliceIdx(0);
  };

  const handleUpdateSelectedSlice = (patch: Partial<HornSlice>) => {
    if (!selectedSlice) return;
    const nextSlices = slices.map((s, idx) =>
      idx === safeSelectedIdx ? { ...s, ...patch } : s
    );
    onChangeSettings({ ...settings, slices: nextSlices });
  };

  const handleSplitSelected = () => {
    if (!selectedSlice || slices.length >= MAX_SLICES) return;
    const mid = (selectedSlice.startSec + selectedSlice.endSec) / 2;
    const updated = splitSliceAtTime(slices, mid, durationSec);
    if (updated.length > slices.length) {
      onChangeSettings({ ...settings, slices: updated });
    }
  };

  const handleDeleteSelected = () => {
    if (slices.length <= 1) return;
    const updated = removeSliceAtIndex(slices, safeSelectedIdx);
    onChangeSettings({ ...settings, slices: updated });
    setSelectedSliceIdx(Math.max(0, safeSelectedIdx - 1));
  };

  if (!samples || durationSec <= 0) {
    return (
      <div className="mt-4 rounded-xl border border-dashed border-white/20 bg-[#0E1013] px-5 py-8 text-center">
        <Scissors className="mx-auto h-7 w-7 text-amber-400" aria-hidden="true" />
        <h3 className="mt-3 text-base font-semibold text-[#F4F5F7]">
          Load a Horn Sample to Slice
        </h3>
        <p className="mx-auto mt-1 max-w-md text-xs text-[#9CA3AF]">
          Drop in a single recording containing multiple telolet horn notes, chop it into up to 48 slices like FL Studio Fruity Slicer, and play every slice across your keyboard or MIDI file.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onUploadSample}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-amber-500 px-4 text-sm font-semibold text-[#0E1013] hover:bg-amber-400"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Upload Horn Sample</span>
          </button>
          <button
            type="button"
            onClick={onLoadDemoStrip}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1D2128] px-4 text-sm font-medium text-[#F4F5F7] hover:bg-[#262B34]"
          >
            <Scissors className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>Load Demo 48-Note Strip</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-white/[0.08] bg-[#111419] p-3.5 sm:p-4">
      {/* Top slicer toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#F4F5F7]">
            Slicer Deck
          </span>
          <span aria-hidden="true" className="text-[#6B7280]">·</span>
          <span className="max-w-[180px] truncate text-xs text-[#9CA3AF]">
            {sampleName || 'Horn Sample'}
          </span>
          <span aria-hidden="true" className="text-[#6B7280]">·</span>
          <span className="font-mono text-xs text-amber-300 tabular-nums">
            {slices.length} {slices.length === 1 ? 'slice' : 'slices'}
          </span>
          <span aria-hidden="true" className="text-[#6B7280]">·</span>
          <span className="font-mono text-xs text-[#9CA3AF] tabular-nums">
            {formatMs(durationSec)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleAutoDetect()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-500/15 border border-amber-500/40 px-2.5 text-xs font-medium text-amber-300 hover:bg-amber-500/25"
          >
            <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Auto-Slice Hits</span>
          </button>

          <div
            role="group"
            aria-label="Equal slice grid presets"
            className="inline-flex items-center rounded-md border border-white/[0.08] bg-[#0E1013] p-0.5"
          >
            {EQUAL_PRESETS.map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => handleEqualSlice(cnt)}
                title={`Slice evenly into ${cnt} parts`}
                className={`h-7 rounded px-2 font-mono text-[11px] tabular-nums transition-colors ${
                  slices.length === cnt
                    ? 'bg-[#262B34] text-amber-300'
                    : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                {cnt}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 pl-1">
            <label htmlFor="slicer-sens" className="text-[11px] text-[#9CA3AF]">
              Sens
            </label>
            <input
              id="slicer-sens"
              type="range"
              min={5}
              max={95}
              step={5}
              value={settings.sensitivity}
              onChange={(e) => handleAutoDetect(Number(e.target.value))}
              className="deck-slider w-16"
            />
          </div>

          <div
            role="group"
            aria-label="Waveform zoom"
            className="inline-flex items-center rounded-md border border-white/[0.08] bg-[#0E1013] p-0.5"
          >
            {ZOOM_LEVELS.map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`h-7 rounded px-2 font-mono text-[11px] tabular-nums ${
                  zoom === z
                    ? 'bg-[#262B34] text-[#F4F5F7]'
                    : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                {z}×
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main interactive HiDPI waveform canvas */}
      <div
        ref={scrollWrapRef}
        className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#0E1013]"
      >
        <canvas
          ref={canvasRef}
          data-testid="slicer-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          className={`block touch-none select-none ${
            dragHandle !== null || hoverHandle !== null
              ? 'cursor-ew-resize'
              : 'cursor-pointer'
          }`}
        />
      </div>

      {/* Selected slice inspector & envelope controls */}
      <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
        {/* Selected slice controls */}
        {selectedSlice && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono font-semibold text-amber-300 tabular-nums">
                Slice {safeSelectedIdx + 1} → {midiNoteToName(baseNote + safeSelectedIdx)}
              </span>
              <span className="font-mono text-[#9CA3AF] tabular-nums">
                {formatMs(selectedSlice.startSec)} – {formatMs(selectedSlice.endSec)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  startHoldPreview(safeSelectedIdx);
                }}
                onPointerUp={stopHoldPreview}
                onPointerLeave={stopHoldPreview}
                onPointerCancel={stopHoldPreview}
                onKeyDown={(e) => {
                  if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                    e.preventDefault();
                    startHoldPreview(safeSelectedIdx);
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    stopHoldPreview();
                  }
                }}
                onBlur={stopHoldPreview}
                onContextMenu={(e) => e.preventDefault()}
                aria-label={`Preview slice ${safeSelectedIdx + 1}`}
                aria-pressed={isHoldingPreview}
                className={`inline-flex h-8 select-none touch-none items-center gap-1 rounded-md px-2.5 font-semibold text-[#0E1013] transition-colors ${
                  isHoldingPreview ? 'bg-amber-300' : 'bg-amber-500 hover:bg-amber-400'
                }`}
              >
                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>{isHoldingPreview ? 'Playing…' : 'Preview'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleUpdateSelectedSlice({ reverse: !selectedSlice.reverse })}
                aria-pressed={selectedSlice.reverse}
                className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 transition-colors ${
                  selectedSlice.reverse
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reverse</span>
              </button>

              <div className="flex items-center gap-1">
                <label htmlFor="slice-pitch" className="text-[#9CA3AF]">
                  Pitch
                </label>
                <select
                  id="slice-pitch"
                  value={selectedSlice.pitchSemitones}
                  onChange={(e) =>
                    handleUpdateSelectedSlice({ pitchSemitones: Number(e.target.value) })
                  }
                  className="h-8 rounded-md border border-white/[0.08] bg-[#0E1013] px-1.5 font-mono text-xs text-[#F4F5F7]"
                >
                  {[-12, -7, -5, -3, -2, -1, 0, 1, 2, 3, 5, 7, 12].map((st) => (
                    <option key={st} value={st}>
                      {st > 0 ? `+${st}` : st} st
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1">
                <label htmlFor="slice-gain" className="text-[#9CA3AF]">
                  Vol
                </label>
                <input
                  id="slice-gain"
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.05}
                  value={selectedSlice.gain}
                  onChange={(e) => handleUpdateSelectedSlice({ gain: Number(e.target.value) })}
                  className="deck-slider w-14"
                />
              </div>

              <button
                type="button"
                onClick={handleSplitSelected}
                disabled={slices.length >= MAX_SLICES}
                aria-label="Split selected slice in half"
                title="Split selected slice in half"
                className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#1D2128] px-2 text-[#D1D5DB] hover:bg-[#262B34] disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Split</span>
              </button>

              <button
                type="button"
                onClick={handleDeleteSelected}
                disabled={slices.length <= 1}
                aria-label="Delete selected slice marker"
                title="Remove selected slice"
                className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#1D2128] px-2 text-[#9CA3AF] hover:border-red-500/40 hover:text-red-300 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Global envelope controls (ATT / REL / Gate) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-2.5 text-xs">
          <p className="text-[11px] text-[#6B7280]">
            Hold a slice or Preview to play (stops on release) · Drag start/end markers to trim · Double-click to split.
          </p>

          <div className="flex flex-wrap items-center gap-3">

            <div className="flex items-center gap-1.5">
              <label htmlFor="slicer-release" className="text-[#9CA3AF]">
                Rel
              </label>
              <input
                id="slicer-release"
                type="range"
                min={5}
                max={250}
                step={5}
                value={settings.releaseMs}
                onChange={(e) =>
                  onChangeSettings({ ...settings, releaseMs: Number(e.target.value) })
                }
                className="deck-slider w-14"
              />
              <span className="w-10 font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                {settings.releaseMs}ms
              </span>
            </div>

            <button
              type="button"
              onClick={() => onChangeSettings({ ...settings, gateMode: !settings.gateMode })}
              aria-pressed={settings.gateMode}
              className={`inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium whitespace-nowrap ${
                settings.gateMode
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
              }`}
              title="Gate cuts each slice when the MIDI note ends; Full Slice plays the whole slice"
            >
              {settings.gateMode ? 'Cut by Note' : 'Full Slice'}
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeSettings({
                  ...settings,
                  cutOverlap: !settings.cutOverlap,
                })
              }
              aria-pressed={Boolean(settings.cutOverlap)}
              className={`inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium whitespace-nowrap ${
                settings.cutOverlap
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
              }`}
              title="All Notes plays every simultaneous MIDI note together; Cut Overlap stops earlier overlapping notes"
            >
              {settings.cutOverlap ? 'Cut Overlap' : 'All Notes'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
