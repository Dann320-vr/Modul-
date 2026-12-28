import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  GripVertical,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  MAX_SLICES,
  createEqualSlices,
  detectTransientSlices,
  moveSliceEnd,
  moveSliceSharedBoundary,
  moveSliceStart,
  moveSliceWindow,
  removeSliceAtIndex,
  reorderSlice,
  splitSliceAtTime,
} from '../audio/slicerUtils';
import { PIANO_MAX_NOTE, PIANO_MIN_NOTE, midiNoteToName } from '../midi/midiParser';
import type { HornSlice, SlicerBaseNoteMode, SlicerSettings } from '../types/sound';

interface HornSlicerPanelProps {
  slotNumber?: 1 | 2;
  title?: string;
  accentColor?: 'amber' | 'sky';
  sampleName: string | null;
  durationSec: number;
  samples: Float32Array | null;
  sampleRate: number;
  baseNote: number;
  songBaseNote?: number;
  slicer1BaseNote?: number;
  slicer1Count?: number;
  settings: SlicerSettings;
  activeSliceIndices: number[];
  showAttackSlider?: boolean;
  isPickingFirstNote?: boolean;
  onTogglePickFirstNote?: () => void;
  onChangeSettings: (next: SlicerSettings) => void;
  onPreviewSliceStart: (sliceIndex: number) => void;
  onPreviewSliceStop: () => void;
  onUploadSample: () => void;
  onLoadDemoStrip: () => void;
  onClearSample?: () => void;
}

const ZOOM_PRESETS = [1, 4, 8, 16, 32, 64] as const;
const MAX_ZOOM = 64;
const EQUAL_PRESETS = [8, 12, 16, 24, 48] as const;
const ALL_MIDI_NOTES = Array.from(
  { length: PIANO_MAX_NOTE - PIANO_MIN_NOTE + 1 },
  (_, i) => PIANO_MIN_NOTE + i
);
const CANVAS_HEIGHT_CSS = 162;

function formatMs(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem.toFixed(3).padStart(6, '0')}`;
}

function formatShortTime(sec: number): string {
  const safe = Math.max(0, sec);
  if (safe < 10) return `${safe.toFixed(3)}s`;
  return `${safe.toFixed(2)}s`;
}

type CanvasDragHandle =
  | { kind: 'start'; index: number }
  | { kind: 'end'; index: number }
  | { kind: 'boundary'; leftIndex: number; rightIndex: number }
  | { kind: 'window'; index: number; startMouseTime: number; origStartSec: number };

type CanvasHoverHandle =
  | { kind: 'start'; index: number }
  | { kind: 'end'; index: number }
  | { kind: 'boundary'; leftIndex: number; rightIndex: number }
  | { kind: 'badge'; index: number }
  | { kind: 'window'; index: number };

interface ReorderDragState {
  fromIndex: number;
  overIndex: number;
  active: boolean;
  startX: number;
  startY: number;
  source: 'chip' | 'canvas';
}

export function HornSlicerPanel({
  slotNumber = 1,
  title,
  accentColor = 'amber',
  sampleName,
  durationSec,
  samples,
  sampleRate,
  baseNote,
  songBaseNote,
  slicer1BaseNote,
  slicer1Count = 0,
  settings,
  activeSliceIndices,
  showAttackSlider = false,
  isPickingFirstNote = false,
  onTogglePickFirstNote,
  onChangeSettings,
  onPreviewSliceStart,
  onPreviewSliceStop,
  onUploadSample,
  onLoadDemoStrip,
  onClearSample,
}: HornSlicerPanelProps) {
  const [selectedSliceIdx, setSelectedSliceIdx] = useState(0);
  const [isHoldingPreview, setIsHoldingPreview] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [viewportWidth, setViewportWidth] = useState<number>(920);
  const [scrollLeft, setScrollLeft] = useState<number>(0);

  const previewActiveRef = useRef(false);
  const onPreviewSliceStopRef = useRef(onPreviewSliceStop);
  onPreviewSliceStopRef.current = onPreviewSliceStop;

  const [dragHandle, setDragHandle] = useState<CanvasDragHandle | null>(null);
  const [hoverHandle, setHoverHandle] = useState<CanvasHoverHandle | null>(null);
  const [reorderDrag, setReorderDrag] = useState<ReorderDragState | null>(null);
  const reorderDragRef = useRef<ReorderDragState | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);

  const isSky = accentColor === 'sky';
  const deckTitle = title ?? (slotNumber === 1 ? 'Slicer 1' : 'Slicer 2');
  const isEnabled = settings.enabled !== false;
  const mixLevel = settings.mix ?? 1;
  const baseNoteMode: SlicerBaseNoteMode = settings.baseNoteMode ?? 'same';
  const customBaseNote = settings.customBaseNote ?? baseNote;
  const songBase = songBaseNote ?? baseNote;
  const afterSlicer1Note = Math.min(
    PIANO_MAX_NOTE,
    (slicer1BaseNote ?? songBase) + Math.max(0, slicer1Count)
  );
  const firstNoteSelectValue =
    baseNoteMode === 'custom'
      ? String(customBaseNote)
      : baseNoteMode === 'after-slicer1' && slotNumber === 2
        ? 'after-slicer1'
        : 'same';
  const idPrefix = `slicer-${slotNumber}`;

  const slices = settings.slices;
  const safeSelectedIdx = Math.min(Math.max(0, selectedSliceIdx), Math.max(0, slices.length - 1));
  const selectedSlice: HornSlice | null = slices[safeSelectedIdx] ?? null;

  // Keep latest slices/settings refs for global pointer drag callbacks
  const slicesRef = useRef(slices);
  slicesRef.current = slices;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onChangeSettingsRef = useRef(onChangeSettings);
  onChangeSettingsRef.current = onChangeSettings;

  // Pre-compute global max sample amplitude once per sample load so vertical scale stays steady across zoom levels
  const globalMaxAmp = useMemo(() => {
    if (!samples || samples.length === 0) return 1;
    let maxVal = 0;
    const step = Math.max(1, Math.floor(samples.length / 16000));
    for (let i = 0; i < samples.length; i += step) {
      const a = Math.abs(samples[i] ?? 0);
      if (a > maxVal) maxVal = a;
    }
    return maxVal > 1e-4 ? maxVal : 1;
  }, [samples]);

  // Sorted view by startSec with original array indices for fast O(N + M) canvas rendering even after reordering
  const sortedSlices = useMemo(
    () =>
      slices
        .map((slice, index) => ({ slice, index }))
        .sort((a, b) => a.slice.startSec - b.slice.startSec),
    [slices]
  );

  // Observe container width for crisp viewport-virtualized canvas rendering at 1x..64x zoom
  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.max(320, Math.round(el.clientWidth));
      setViewportWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [samples, durationSec]);

  const timelineWidthCss = Math.max(viewportWidth, Math.round(viewportWidth * zoom));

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

  // Helper to scroll viewport smoothly to center on a timeSec at a given zoom
  const scrollToTimeCentered = useCallback(
    (centerTimeSec: number, targetZoom: number) => {
      const wrap = scrollWrapRef.current;
      if (!wrap || durationSec <= 0) return;
      const vw = Math.max(320, Math.round(wrap.clientWidth));
      const totalW = Math.max(vw, Math.round(vw * targetZoom));
      const centerRatio = Math.max(0, Math.min(1, centerTimeSec / durationSec));
      const targetLeft = Math.max(
        0,
        Math.min(totalW - vw, Math.round(centerRatio * totalW - vw * 0.5))
      );
      wrap.scrollLeft = targetLeft;
      setScrollLeft(targetLeft);
    },
    [durationSec]
  );

  const applyZoom = useCallback(
    (nextZoomRaw: number, anchorTimeSec?: number) => {
      const clampedZoom = Math.max(1, Math.min(MAX_ZOOM, Number(nextZoomRaw.toFixed(2))));
      const focusTime =
        anchorTimeSec ??
        (selectedSlice
          ? (selectedSlice.startSec + selectedSlice.endSec) / 2
          : durationSec > 0
            ? ((scrollLeft + viewportWidth * 0.5) / Math.max(1, timelineWidthCss)) * durationSec
            : 0);
      setZoom(clampedZoom);
      requestAnimationFrame(() => {
        scrollToTimeCentered(focusTime, clampedZoom);
      });
    },
    [selectedSlice, durationSec, scrollLeft, viewportWidth, timelineWidthCss, scrollToTimeCentered]
  );

  const focusSliceInView = useCallback(
    (slice: HornSlice) => {
      const wrap = scrollWrapRef.current;
      if (!wrap || durationSec <= 0 || zoom <= 1.05) return;
      const vw = Math.max(320, wrap.clientWidth);
      const totalW = Math.max(vw, Math.round(vw * zoom));
      const xStart = (slice.startSec / durationSec) * totalW;
      const xEnd = (slice.endSec / durationSec) * totalW;
      const viewStart = wrap.scrollLeft;
      const viewEnd = viewStart + vw;
      if (xStart < viewStart + 24 || xEnd > viewEnd - 24) {
        scrollToTimeCentered((slice.startSec + slice.endSec) / 2, zoom);
      }
    },
    [durationSec, zoom, scrollToTimeCentered]
  );

  // Paint ONLY the currently visible viewport slice at full HiDPI 1:1 resolution (works crisply even at 64x zoom!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !samples || durationSec <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const viewW = Math.max(320, viewportWidth);
    const heightCss = CANVAS_HEIGHT_CSS;
    const widthPx = Math.round(viewW * dpr);
    const heightPx = Math.round(heightCss * dpr);

    if (canvas.width !== widthPx || canvas.height !== heightPx) {
      canvas.width = widthPx;
      canvas.height = heightPx;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const totalW = Math.max(viewW, timelineWidthCss);
    const maxScroll = Math.max(0, totalW - viewW);
    const clampedScroll = Math.max(0, Math.min(maxScroll, scrollLeft));
    const viewStartSec = (clampedScroll / totalW) * durationSec;
    const viewEndSec = ((clampedScroll + viewW) / totalW) * durationSec;
    const viewSpanSec = Math.max(1e-5, viewEndSec - viewStartSec);
    const timeToX = (t: number) => ((t - viewStartSec) / viewSpanSec) * viewW;

    // Background
    ctx.fillStyle = '#090B0E';
    ctx.fillRect(0, 0, viewW, heightCss);

    // Subtle fine time grid ruler along the bottom
    const targetGridPx = 90;
    const secPerGrid = (viewSpanSec / viewW) * targetGridPx;
    const niceSteps = [0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10];
    const gridStep = niceSteps.find((s) => s >= secPerGrid) ?? 10;
    const firstGrid = Math.ceil(viewStartSec / gridStep) * gridStep;

    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(156,163,175,0.5)';
    for (let t = firstGrid; t <= viewEndSec; t += gridStep) {
      const gx = Math.round(timeToX(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 16);
      ctx.lineTo(gx, heightCss - 13);
      ctx.stroke();
      if (gx > 12 && gx < viewW - 28) {
        const label = gridStep < 0.05 ? `${t.toFixed(3)}s` : `${t.toFixed(2)}s`;
        ctx.fillText(label, gx + 3, heightCss - 2);
      }
    }

    // Center zero line
    const midY = (heightCss - 12) / 2 + 8;
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(viewW, midY);
    ctx.stroke();

    const selectedFill = isSky ? 'rgba(56, 189, 248, 0.16)' : 'rgba(245, 158, 11, 0.16)';
    const activeFill = isSky ? 'rgba(56, 189, 248, 0.34)' : 'rgba(251, 191, 36, 0.34)';
    const selectedWave = isSky ? '#38BDF8' : '#F59E0B';
    const markerHover = isSky ? '#BAE6FD' : '#FDE68A';
    const markerBase = isSky ? 'rgba(56, 189, 248, 0.72)' : 'rgba(245, 158, 11, 0.72)';
    const markerEndSelected = isSky ? 'rgba(56, 189, 248, 0.75)' : 'rgba(245, 158, 11, 0.75)';
    const markerEndBase = isSky ? 'rgba(56, 189, 248, 0.35)' : 'rgba(245, 158, 11, 0.35)';
    const tagBgSelected = isSky ? '#0284C7' : '#D97706';
    const tagTextBase = isSky ? '#7DD3FC' : '#FCD34D';
    const activeStroke = isSky ? '#7DD3FC' : '#FBBF24';
    const activeBadgeBg = isSky ? '#38BDF8' : '#F59E0B';

    const activeSet = new Set(activeSliceIndices);

    // Draw visible slice background fills
    for (let sIdx = 0; sIdx < sortedSlices.length; sIdx++) {
      const { slice, index } = sortedSlices[sIdx];
      if (slice.endSec < viewStartSec || slice.startSec > viewEndSec) continue;
      const x0 = Math.max(0, timeToX(slice.startSec));
      const x1 = Math.min(viewW, timeToX(slice.endSec));
      const w = Math.max(1, x1 - x0);
      if (activeSet.has(index)) {
        ctx.fillStyle = activeFill;
      } else if (index === safeSelectedIdx) {
        ctx.fillStyle = selectedFill;
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      }
      ctx.fillRect(x0, 0, w, heightCss);
    }

    // Draw crisp waveform peaks across ONLY the visible time range
    const barCount = Math.min(1800, Math.max(200, Math.round(viewW)));
    const maxAmpPx = heightCss * 0.34;
    const stepX = viewW / barCount;
    const startSampleFloat = (viewStartSec / durationSec) * samples.length;
    const endSampleFloat = (viewEndSec / durationSec) * samples.length;
    const samplesPerBar = Math.max(1, (endSampleFloat - startSampleFloat) / barCount);

    let sortedPtr = 0;
    for (let i = 0; i < barCount; i++) {
      const timeSec = viewStartSec + ((i + 0.5) / barCount) * viewSpanSec;
      while (sortedPtr < sortedSlices.length && sortedSlices[sortedPtr].slice.endSec <= timeSec) {
        sortedPtr++;
      }
      const cur = sortedSlices[sortedPtr];
      const inSlice =
        cur !== undefined && timeSec >= cur.slice.startSec && timeSec < cur.slice.endSec;

      const s0 = Math.max(0, Math.floor(startSampleFloat + i * samplesPerBar));
      const s1 = Math.min(samples.length, Math.max(s0 + 1, Math.ceil(startSampleFloat + (i + 1) * samplesPerBar)));
      let peak = 0;
      const stride = s1 - s0 > 128 ? Math.floor((s1 - s0) / 64) : 1;
      for (let j = s0; j < s1; j += stride) {
        const v = Math.abs(samples[j] ?? 0);
        if (v > peak) peak = v;
      }
      const normPeak = Math.min(1, peak / globalMaxAmp);

      if (!inSlice) {
        ctx.fillStyle = 'rgba(107, 114, 128, 0.25)';
      } else if (cur.index === safeSelectedIdx || activeSet.has(cur.index)) {
        ctx.fillStyle = selectedWave;
      } else {
        ctx.fillStyle = 'rgba(229, 231, 235, 0.82)';
      }
      const amp = Math.max(1, normPeak * maxAmpPx);
      ctx.fillRect(i * stepX, midY - amp, Math.max(1, stepX * 0.82), amp * 2);
    }

    // Draw visible slice edge markers, active outlines & draggable number badge tabs
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';
    for (let sIdx = 0; sIdx < sortedSlices.length; sIdx++) {
      const { slice, index } = sortedSlices[sIdx];
      if (slice.endSec < viewStartSec || slice.startSec > viewEndSec) continue;

      const xStart = timeToX(slice.startSec);
      const xEnd = timeToX(slice.endSec);
      const nextSorted = sortedSlices[sIdx + 1];
      const hasGapAfter = !nextSorted || nextSorted.slice.startSec - slice.endSec > 0.002;

      const isSelected = index === safeSelectedIdx;
      const isPlaying = activeSet.has(index);
      const isDropTarget =
        reorderDrag?.active && reorderDrag.overIndex === index && reorderDrag.fromIndex !== index;
      const isDragSource = reorderDrag?.active && reorderDrag.fromIndex === index;

      const isStartActive =
        (dragHandle?.kind === 'start' && dragHandle.index === index) ||
        (dragHandle?.kind === 'boundary' && dragHandle.rightIndex === index) ||
        (hoverHandle?.kind === 'start' && hoverHandle.index === index) ||
        (hoverHandle?.kind === 'boundary' && hoverHandle.rightIndex === index);

      const isEndActive =
        (dragHandle?.kind === 'end' && dragHandle.index === index) ||
        (dragHandle?.kind === 'boundary' && dragHandle.leftIndex === index) ||
        (hoverHandle?.kind === 'end' && hoverHandle.index === index) ||
        (hoverHandle?.kind === 'boundary' && hoverHandle.leftIndex === index);

      if (xStart >= -2 && xStart <= viewW + 2) {
        ctx.strokeStyle = isStartActive ? markerHover : isSelected ? selectedWave : markerBase;
        ctx.lineWidth = isStartActive ? 2.5 : isSelected ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(xStart) + 0.5, 0);
        ctx.lineTo(Math.round(xStart) + 0.5, heightCss);
        ctx.stroke();

        // Small grab triangle on selected slice start handle
        if (isSelected) {
          ctx.fillStyle = selectedWave;
          ctx.fillRect(Math.round(xStart) - 2, midY - 10, 5, 20);
        }
      }

      if (hasGapAfter && xEnd >= -2 && xEnd <= viewW + 2) {
        ctx.strokeStyle = isEndActive
          ? markerHover
          : isSelected
            ? markerEndSelected
            : markerEndBase;
        ctx.lineWidth = isEndActive ? 2.5 : isSelected ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(xEnd) + 0.5, 0);
        ctx.lineTo(Math.round(xEnd) + 0.5, heightCss);
        ctx.stroke();

        if (isSelected) {
          ctx.fillStyle = selectedWave;
          ctx.fillRect(Math.round(xEnd) - 2, midY - 10, 5, 20);
        }
      }

      if (isPlaying || isDropTarget) {
        ctx.strokeStyle = isDropTarget ? '#34D399' : activeStroke;
        ctx.lineWidth = isDropTarget ? 2 : 1.5;
        ctx.strokeRect(
          Math.round(xStart) + 0.5,
          0.5,
          Math.max(2, Math.round(xEnd - xStart) - 1),
          heightCss - 1
        );
      }

      const sliceWidth = xEnd - xStart;
      if ((sliceWidth >= 14 || isSelected || isPlaying || isDropTarget) && xStart < viewW && xEnd > 0) {
        const tagText = `${index + 1}`;
        const tagW = Math.max(16, tagText.length * 7 + 7);
        const tagX = Math.max(0, Math.min(viewW - tagW, xStart));
        const isBadgeHovered = hoverHandle?.kind === 'badge' && hoverHandle.index === index;

        ctx.fillStyle = isDropTarget
          ? '#10B981'
          : isDragSource
            ? '#6B7280'
            : isPlaying
              ? activeBadgeBg
              : isSelected
                ? tagBgSelected
                : isBadgeHovered
                  ? '#374151'
                  : 'rgba(22, 25, 30, 0.92)';
        ctx.fillRect(tagX, 0, tagW, 17);
        ctx.fillStyle =
          isDropTarget || isPlaying || isSelected ? '#0E1013' : tagTextBase;
        ctx.fillText(tagText, tagX + 4, 3);
      }
    }
  }, [
    samples,
    durationSec,
    globalMaxAmp,
    sortedSlices,
    safeSelectedIdx,
    activeSliceIndices,
    viewportWidth,
    timelineWidthCss,
    scrollLeft,
    dragHandle,
    hoverHandle,
    reorderDrag,
    isSky,
  ]);

  const getTimeFromClientX = useCallback(
    (clientX: number): number => {
      const timeline = timelineRef.current;
      if (!timeline || durationSec <= 0) return 0;
      const rect = timeline.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return ratio * durationSec;
    },
    [durationSec]
  );

  const findNearestSliceIndexForTime = useCallback(
    (t: number): number => {
      const list = slicesRef.current;
      if (list.length === 0) return -1;
      const direct = list.findIndex((s) => t >= s.startSec && t < s.endSec);
      if (direct !== -1) return direct;
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < list.length; i++) {
        const mid = (list[i].startSec + list[i].endSec) * 0.5;
        const d = Math.abs(t - mid);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    },
    []
  );

  const findNearestHandle = useCallback(
    (clientX: number, clientY: number, thresholdPx = 8): CanvasHoverHandle | null => {
      const timeline = timelineRef.current;
      if (!timeline || durationSec <= 0) return null;
      const rect = timeline.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;

      // Check top slice badge tab hit area (for dragging whole section e.g. #12 -> #10 directly on waveform!)
      if (y >= 0 && y <= 19) {
        for (let i = 0; i < sortedSlices.length; i++) {
          const { slice, index } = sortedSlices[i];
          const xStart = (slice.startSec / durationSec) * rect.width;
          const xEnd = (slice.endSec / durationSec) * rect.width;
          const tagText = `${index + 1}`;
          const tagW = Math.max(16, tagText.length * 7 + 7);
          const sliceW = xEnd - xStart;
          if ((sliceW >= 14 || index === safeSelectedIdx) && x >= xStart - 2 && x <= xStart + tagW + 2) {
            return { kind: 'badge', index };
          }
        }
      }

      let best: CanvasHoverHandle | null = null;
      let bestDist = thresholdPx;

      for (let sIdx = 0; sIdx < sortedSlices.length; sIdx++) {
        const { slice, index } = sortedSlices[sIdx];
        const prevSorted = sIdx > 0 ? sortedSlices[sIdx - 1] : null;
        const nextSorted = sIdx < sortedSlices.length - 1 ? sortedSlices[sIdx + 1] : null;
        const isContiguousPrev =
          prevSorted !== null && Math.abs(slice.startSec - prevSorted.slice.endSec) < 0.002;
        const isContiguousNext =
          nextSorted !== null && Math.abs(nextSorted.slice.startSec - slice.endSec) < 0.002;

        const xStart = (slice.startSec / durationSec) * rect.width;
        const dStart = Math.abs(x - xStart);
        if (dStart <= bestDist) {
          bestDist = dStart;
          best =
            isContiguousPrev && prevSorted
              ? { kind: 'boundary', leftIndex: prevSorted.index, rightIndex: index }
              : { kind: 'start', index };
        }

        if (!isContiguousNext) {
          const xEnd = (slice.endSec / durationSec) * rect.width;
          const dEnd = Math.abs(x - xEnd);
          if (dEnd <= bestDist) {
            bestDist = dEnd;
            best = { kind: 'end', index };
          }
        }
      }

      return best;
    },
    [durationSec, sortedSlices, safeSelectedIdx]
  );

  // Resolve target slice slot index under pointer inside the Section Order Strip
  const findChipDropIndexFromPoint = useCallback((clientX: number, clientY: number): number | null => {
    if (typeof document !== 'undefined') {
      const el = document.elementFromPoint(clientX, clientY);
      const chip = el?.closest?.('[data-slice-drop-index]') as HTMLElement | null;
      if (chip) {
        const raw = Number(chip.dataset.sliceDropIndex);
        if (Number.isFinite(raw)) return raw;
      }
    }
    const container = stripRef.current;
    if (!container) return null;
    const chips = container.querySelectorAll<HTMLElement>('[data-slice-drop-index]');
    let bestIdx: number | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    chips.forEach((chip) => {
      const r = chip.getBoundingClientRect();
      const cx = (r.left + r.right) * 0.5;
      const d = Math.abs(clientX - cx);
      if (d < bestDist) {
        bestDist = d;
        const raw = Number(chip.dataset.sliceDropIndex);
        if (Number.isFinite(raw)) bestIdx = raw;
      }
    });
    return bestIdx;
  }, []);

  // Global drag tracking for section reorder drag (both from chip strip and waveform badges)
  useEffect(() => {
    if (!reorderDrag) return;
    reorderDragRef.current = reorderDrag;

    const handleWindowMove = (e: globalThis.PointerEvent) => {
      const curr = reorderDragRef.current;
      if (!curr) return;
      const dist = Math.hypot(e.clientX - curr.startX, e.clientY - curr.startY);
      const active = curr.active || dist >= 5;
      if (!active) return;

      let nextOver: number | null = null;
      if (curr.source === 'canvas') {
        const t = getTimeFromClientX(e.clientX);
        nextOver = findNearestSliceIndexForTime(t);
      } else {
        nextOver = findChipDropIndexFromPoint(e.clientX, e.clientY);
      }
      if (nextOver !== null && nextOver >= 0 && nextOver < slicesRef.current.length) {
        if (!curr.active || curr.overIndex !== nextOver) {
          const updated: ReorderDragState = { ...curr, active: true, overIndex: nextOver };
          reorderDragRef.current = updated;
          setReorderDrag(updated);
        }
      } else if (!curr.active) {
        const updated: ReorderDragState = { ...curr, active: true };
        reorderDragRef.current = updated;
        setReorderDrag(updated);
      }
    };

    const handleWindowUp = () => {
      const curr = reorderDragRef.current;
      reorderDragRef.current = null;
      setReorderDrag(null);
      if (!curr) return;

      if (curr.active && curr.overIndex !== curr.fromIndex) {
        const updatedSlices = reorderSlice(slicesRef.current, curr.fromIndex, curr.overIndex);
        onChangeSettingsRef.current({ ...settingsRef.current, slices: updatedSlices });
        setSelectedSliceIdx(curr.overIndex);
        const movedSlice = updatedSlices[curr.overIndex];
        if (movedSlice) focusSliceInView(movedSlice);
      } else if (!curr.active) {
        setSelectedSliceIdx(curr.fromIndex);
        const clickedSlice = slicesRef.current[curr.fromIndex];
        if (clickedSlice) focusSliceInView(clickedSlice);
      }
    };

    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowUp);
    window.addEventListener('pointercancel', handleWindowUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowUp);
      window.removeEventListener('pointercancel', handleWindowUp);
    };
  }, [reorderDrag !== null, getTimeFromClientX, findNearestSliceIndexForTime, findChipDropIndexFromPoint, focusSliceInView]);

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!samples || durationSec <= 0) return;
    const handle = findNearestHandle(e.clientX, e.clientY, 8);
    if (handle !== null) {
      if (handle.kind === 'badge') {
        const init: ReorderDragState = {
          fromIndex: handle.index,
          overIndex: handle.index,
          active: false,
          startX: e.clientX,
          startY: e.clientY,
          source: 'canvas',
        };
        reorderDragRef.current = init;
        setReorderDrag(init);
        setSelectedSliceIdx(handle.index);
        return;
      }
      if (handle.kind === 'window') return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragHandle(handle);
      setSelectedSliceIdx(handle.kind === 'boundary' ? handle.rightIndex : handle.index);
      return;
    }

    const t = getTimeFromClientX(e.clientX);
    const idx = slices.findIndex((s) => t >= s.startSec && t < s.endSec);
    if (idx !== -1) {
      setSelectedSliceIdx(idx);
      if (e.shiftKey) {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragHandle({
          kind: 'window',
          index: idx,
          startMouseTime: t,
          origStartSec: slices[idx].startSec,
        });
        return;
      }
      startHoldPreview(idx);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!samples || durationSec <= 0) return;
    if (dragHandle !== null) {
      const newTime = getTimeFromClientX(e.clientX);
      let updated = slices;
      if (dragHandle.kind === 'boundary') {
        updated = moveSliceSharedBoundary(
          slices,
          dragHandle.leftIndex,
          dragHandle.rightIndex,
          newTime
        );
      } else if (dragHandle.kind === 'start') {
        updated = moveSliceStart(slices, dragHandle.index, newTime);
      } else if (dragHandle.kind === 'end') {
        updated = moveSliceEnd(slices, dragHandle.index, newTime, durationSec);
      } else if (dragHandle.kind === 'window') {
        const currSlice = slices[dragHandle.index];
        if (currSlice) {
          const desiredStart = dragHandle.origStartSec + (newTime - dragHandle.startMouseTime);
          const stepDelta = desiredStart - currSlice.startSec;
          if (Math.abs(stepDelta) >= 0.0005) {
            updated = moveSliceWindow(slices, dragHandle.index, stepDelta, durationSec);
          }
        }
      }
      if (updated !== slices) {
        onChangeSettings({ ...settings, slices: updated });
      }
      return;
    }

    const hover = findNearestHandle(e.clientX, e.clientY, 7);
    if (hover) {
      setHoverHandle(hover);
      return;
    }
    if (e.shiftKey) {
      const t = getTimeFromClientX(e.clientX);
      const idx = slices.findIndex((s) => t >= s.startSec && t < s.endSec);
      setHoverHandle(idx !== -1 ? { kind: 'window', index: idx } : null);
    } else {
      setHoverHandle(null);
    }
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

  const handleCanvasWheel = (e: WheelEvent<HTMLDivElement>) => {
    if ((!e.ctrlKey && !e.altKey) || durationSec <= 0) return;
    e.preventDefault();
    const cursorTime = getTimeFromClientX(e.clientX);
    const factor = e.deltaY < 0 ? 1.35 : 1 / 1.35;
    applyZoom(zoom * factor, cursorTime);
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

  const handleNudgeStartMs = (deltaMs: number) => {
    if (!selectedSlice) return;
    const next = moveSliceStart(slices, safeSelectedIdx, selectedSlice.startSec + deltaMs / 1000);
    if (next !== slices) {
      onChangeSettings({ ...settings, slices: next });
    }
  };

  const handleNudgeEndMs = (deltaMs: number) => {
    if (!selectedSlice) return;
    const next = moveSliceEnd(
      slices,
      safeSelectedIdx,
      selectedSlice.endSec + deltaMs / 1000,
      durationSec
    );
    if (next !== slices) {
      onChangeSettings({ ...settings, slices: next });
    }
  };

  const handleNudgeWindowMs = (deltaMs: number) => {
    if (!selectedSlice) return;
    const next = moveSliceWindow(slices, safeSelectedIdx, deltaMs / 1000, durationSec);
    if (next !== slices) {
      onChangeSettings({ ...settings, slices: next });
    }
  };

  const handleMoveSelectedSlot = (targetIndex: number) => {
    const clamped = Math.max(0, Math.min(slices.length - 1, targetIndex));
    if (clamped === safeSelectedIdx) return;
    const next = reorderSlice(slices, safeSelectedIdx, clamped);
    onChangeSettings({ ...settings, slices: next });
    setSelectedSliceIdx(clamped);
    const moved = next[clamped];
    if (moved) focusSliceInView(moved);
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
    if (slotNumber === 2) {
      return (
        <div
          aria-label="Slicer 2 deck"
          className="mt-4 flex flex-col gap-3 rounded-xl border border-dashed border-sky-400/25 bg-[#0E1013] p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-400/25 bg-sky-500/10 text-sky-400">
              <Scissors className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[#F4F5F7]">{deckTitle}</h3>
                <span className="text-[11px] font-mono text-[#6B7280]">Layer / Split Slot</span>
              </div>
              <p className="mt-0.5 text-xs text-[#9CA3AF]">
                Load a second horn strip to layer on top of Slicer 1 or map to another keyboard range.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onUploadSample}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 text-xs font-semibold text-[#0E1013] transition-colors hover:bg-sky-400"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload Slicer 2</span>
            </button>
            <button
              type="button"
              onClick={onLoadDemoStrip}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#1D2128] px-3 text-xs font-medium text-[#F4F5F7] transition-colors hover:bg-[#262B34]"
            >
              <Scissors className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>Demo Strip 2</span>
            </button>
          </div>
        </div>
      );
    }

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

  const canvasCursorClass =
    reorderDrag?.active
      ? 'cursor-grabbing'
      : dragHandle?.kind === 'window' || hoverHandle?.kind === 'window' || hoverHandle?.kind === 'badge'
        ? 'cursor-grab'
        : dragHandle !== null || hoverHandle !== null
          ? 'cursor-ew-resize'
          : 'cursor-pointer';

  return (
    <div
      aria-label={`${deckTitle} deck`}
      className={`mt-4 space-y-3 rounded-xl border bg-[#111419] p-3.5 sm:p-4 ${
        isSky ? 'border-sky-400/20' : 'border-white/[0.08]'
      } ${!isEnabled ? 'opacity-75' : ''}`}
    >
      {/* Top slicer toolbar */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => onChangeSettings({ ...settings, enabled: !isEnabled })}
            aria-pressed={isEnabled}
            aria-label={`${deckTitle} ${isEnabled ? 'active' : 'muted'}`}
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-semibold transition-colors ${
              isEnabled
                ? isSky
                  ? 'border-sky-400/50 bg-sky-500/20 text-sky-300'
                  : 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-white/[0.08] bg-[#1D2128] text-[#6B7280] hover:text-[#D1D5DB]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isEnabled ? (isSky ? 'bg-sky-400' : 'bg-amber-400') : 'bg-[#4B5563]'
              }`}
              aria-hidden="true"
            />
            <span>{deckTitle}</span>
          </button>
          <span aria-hidden="true" className="text-[#6B7280]">·</span>
          <span className="max-w-[140px] truncate text-xs text-[#9CA3AF]">
            {sampleName || 'Horn Sample'}
          </span>
          <span aria-hidden="true" className="text-[#6B7280]">·</span>
          <span
            className={`whitespace-nowrap font-mono text-xs tabular-nums ${
              isSky ? 'text-sky-300' : 'text-amber-300'
            }`}
          >
            {slices.length} {slices.length === 1 ? 'slice' : 'slices'}
          </span>
          <span aria-hidden="true" className="text-[#6B7280]">·</span>
          <span className="whitespace-nowrap font-mono text-xs text-[#9CA3AF] tabular-nums">
            {formatShortTime(durationSec)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 lg:shrink-0">
          <button
            type="button"
            onClick={() => handleAutoDetect()}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap ${
              isSky
                ? 'border-sky-400/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
            }`}
          >
            <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Auto-Slice Hits</span>
          </button>

          <div
            role="group"
            aria-label={`${deckTitle} equal slice grid presets`}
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
                    ? isSky
                      ? 'bg-[#262B34] text-sky-300'
                      : 'bg-[#262B34] text-amber-300'
                    : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                {cnt}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 pl-0.5">
            <label htmlFor={`${idPrefix}-sens`} className="text-[11px] text-[#9CA3AF]">
              Sens
            </label>
            <input
              id={`${idPrefix}-sens`}
              type="range"
              min={5}
              max={95}
              step={5}
              value={settings.sensitivity}
              onChange={(e) => handleAutoDetect(Number(e.target.value))}
              className="deck-slider w-14 sm:w-16"
            />
          </div>

          {slotNumber === 2 && (
            <button
              type="button"
              onClick={onUploadSample}
              aria-label="Replace Slicer 2 sample"
              title="Replace Slicer 2 audio sample"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#1D2128] text-sky-300 hover:bg-[#262B34]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          {onClearSample && (
            <button
              type="button"
              onClick={onClearSample}
              aria-label={`Remove ${deckTitle} sample`}
              title={`Remove ${deckTitle} sample`}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:border-red-500/40 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Finer waveform zoom bar (1x..64x smooth slider + presets) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0E1013] px-2.5 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#9CA3AF]">Zoom</span>
          <button
            type="button"
            onClick={() => applyZoom(zoom / 1.5)}
            disabled={zoom <= 1}
            aria-label={`${deckTitle} zoom out`}
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-white/[0.08] bg-[#181C22] text-[#D1D5DB] hover:bg-[#232933] disabled:opacity-35"
          >
            <ZoomOut className="h-3 w-3" aria-hidden="true" />
          </button>
          <div
            role="group"
            aria-label={`${deckTitle} waveform zoom`}
            className="inline-flex items-center rounded border border-white/[0.08] bg-[#111419] p-0.5"
          >
            {ZOOM_PRESETS.map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => applyZoom(z)}
                className={`h-6 rounded px-1.5 font-mono text-[11px] tabular-nums transition-colors ${
                  Math.abs(zoom - z) < 0.25
                    ? isSky
                      ? 'bg-[#262B34] text-sky-300'
                      : 'bg-[#262B34] text-amber-300'
                    : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                {z}×
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => applyZoom(zoom * 1.5)}
            disabled={zoom >= MAX_ZOOM}
            aria-label={`${deckTitle} zoom in`}
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-white/[0.08] bg-[#181C22] text-[#D1D5DB] hover:bg-[#232933] disabled:opacity-35"
          >
            <ZoomIn className="h-3 w-3" aria-hidden="true" />
          </button>
          <input
            id={`${idPrefix}-zoom-slider`}
            aria-label={`${deckTitle} fine zoom slider`}
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.5}
            value={zoom}
            onChange={(e) => applyZoom(Number(e.target.value))}
            className="deck-slider ml-1 w-20 sm:w-28"
          />
          <span
            data-testid={`${idPrefix}-zoom-readout`}
            className="w-11 font-mono text-[11px] text-[#E5E7EB] tabular-nums"
          >
            {Number.isInteger(zoom) ? `${zoom}×` : `${zoom.toFixed(1)}×`}
          </span>
        </div>

        <span className="text-[11px] text-[#6B7280]">
          Drag badge/chip to reorder · Drag edges to trim · Shift+Drag to slide slice · Ctrl+Wheel zoom
        </span>
      </div>

      {/* Main interactive viewport-virtualized HiDPI waveform canvas */}
      <div
        ref={scrollWrapRef}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        onWheel={handleCanvasWheel}
        className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#090B0E]"
      >
        <div
          ref={timelineRef}
          className="relative"
          style={{ width: `${timelineWidthCss}px`, height: `${CANVAS_HEIGHT_CSS}px` }}
        >
          <canvas
            ref={canvasRef}
            data-testid={slotNumber === 1 ? 'slicer-canvas' : 'slicer-canvas-2'}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            style={{ width: `${viewportWidth}px`, height: `${CANVAS_HEIGHT_CSS}px` }}
            className={`sticky left-0 block touch-none select-none ${canvasCursorClass}`}
          />
        </div>
      </div>

      {/* Whole-section drag-to-reorder chip strip (e.g. drag #12 onto #10) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-[#9CA3AF]">
            Section Order <span className="text-[#6B7280]">— drag any slice (e.g. #12 → #10)</span>
          </span>
          {reorderDrag?.active ? (
            <span
              data-testid={`${idPrefix}-reorder-banner`}
              className={`font-mono font-semibold ${isSky ? 'text-sky-300' : 'text-amber-300'}`}
            >
              Move #{reorderDrag.fromIndex + 1} → #{reorderDrag.overIndex + 1}
            </span>
          ) : (
            selectedSlice && (
              <span className="font-mono text-[#6B7280] tabular-nums">
                #{safeSelectedIdx + 1} length {Math.round((selectedSlice.endSec - selectedSlice.startSec) * 1000)}ms
              </span>
            )
          )}
        </div>

        <div
          ref={stripRef}
          role="list"
          aria-label={`${deckTitle} slice order strip`}
          className="flex items-center gap-1 overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0E1013] p-1.5"
        >
          {slices.map((slice, idx) => {
            const isSelected = idx === safeSelectedIdx;
            const isPlaying = activeSliceIndices.includes(idx);
            const isSource = reorderDrag?.active && reorderDrag.fromIndex === idx;
            const isDropTarget =
              reorderDrag?.active &&
              reorderDrag.overIndex === idx &&
              reorderDrag.fromIndex !== idx;
            const noteLabel = midiNoteToName(Math.min(127, baseNote + idx));

            return (
              <button
                key={`${slice.id}-${idx}`}
                type="button"
                role="listitem"
                data-slice-drop-index={idx}
                data-testid={`${idPrefix}-chip-${idx + 1}`}
                aria-label={`${deckTitle} section ${idx + 1} (${noteLabel})`}
                aria-pressed={isSelected}
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  e.preventDefault();
                  const init: ReorderDragState = {
                    fromIndex: idx,
                    overIndex: idx,
                    active: false,
                    startX: e.clientX,
                    startY: e.clientY,
                    source: 'chip',
                  };
                  reorderDragRef.current = init;
                  setReorderDrag(init);
                }}
                title={`Slice #${idx + 1} (${noteLabel}) · ${formatMs(slice.startSec)}–${formatMs(slice.endSec)}. Drag onto another slot to move.`}
                className={`inline-flex h-7 shrink-0 touch-none select-none items-center gap-1 rounded border px-1.5 font-mono text-[11px] tabular-nums transition-all ${
                  isDropTarget
                    ? 'scale-105 border-emerald-400 bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400'
                    : isSource
                      ? 'opacity-45 border-dashed border-white/30 bg-[#181C22] text-[#9CA3AF]'
                      : isPlaying
                        ? isSky
                          ? 'border-sky-300 bg-sky-400 font-semibold text-[#0E1013]'
                          : 'border-amber-300 bg-amber-400 font-semibold text-[#0E1013]'
                        : isSelected
                          ? isSky
                            ? 'border-sky-400/60 bg-sky-500/20 font-semibold text-sky-200'
                            : 'border-amber-500/60 bg-amber-500/20 font-semibold text-amber-200'
                          : 'border-white/[0.08] bg-[#161A20] text-[#D1D5DB] hover:border-white/20 hover:bg-[#1E232B]'
                } cursor-grab active:cursor-grabbing`}
              >
                <GripVertical className="h-2.5 w-2.5 opacity-45" aria-hidden="true" />
                <span>{idx + 1}</span>
                <span className="text-[10px] opacity-60">{noteLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected slice inspector, precision trimmer & envelope controls */}
      <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
        {selectedSlice && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid={`${idPrefix}-selected-readout`}
                  className={`font-mono font-semibold tabular-nums ${
                    isSky ? 'text-sky-300' : 'text-amber-300'
                  }`}
                >
                  Slice {safeSelectedIdx + 1} → {midiNoteToName(Math.min(127, baseNote + safeSelectedIdx))}
                </span>
                <span className="font-mono text-[#9CA3AF] tabular-nums">
                  {formatMs(selectedSlice.startSec)} – {formatMs(selectedSlice.endSec)}
                </span>

                {/* Direct slot move controls (quick jump e.g. #12 -> #10) */}
                {slices.length > 1 && (
                  <div className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#0E1013] p-0.5">
                    <button
                      type="button"
                      onClick={() => handleMoveSelectedSlot(safeSelectedIdx - 1)}
                      disabled={safeSelectedIdx <= 0}
                      aria-label={`${deckTitle} move slice earlier`}
                      title="Move slice one slot earlier"
                      className="inline-flex h-6 w-6 items-center justify-center rounded text-[#D1D5DB] hover:bg-[#1D2128] disabled:opacity-35"
                    >
                      <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <label htmlFor={`${idPrefix}-move-slot`} className="sr-only">
                      Move slice to slot
                    </label>
                    <select
                      id={`${idPrefix}-move-slot`}
                      aria-label={`${deckTitle} move slice to slot`}
                      value={safeSelectedIdx}
                      onChange={(e) => handleMoveSelectedSlot(Number(e.target.value))}
                      className="h-6 rounded bg-[#181C22] px-1 font-mono text-[11px] text-[#F4F5F7]"
                    >
                      {slices.map((_, sIdx) => (
                        <option key={sIdx} value={sIdx}>
                          Slot #{sIdx + 1}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleMoveSelectedSlot(safeSelectedIdx + 1)}
                      disabled={safeSelectedIdx >= slices.length - 1}
                      aria-label={`${deckTitle} move slice later`}
                      title="Move slice one slot later"
                      className="inline-flex h-6 w-6 items-center justify-center rounded text-[#D1D5DB] hover:bg-[#1D2128] disabled:opacity-35"
                    >
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                )}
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
                  aria-label={`${deckTitle} preview slice ${safeSelectedIdx + 1}`}
                  aria-pressed={isHoldingPreview}
                  className={`inline-flex h-8 select-none touch-none items-center gap-1 rounded-md px-2.5 font-semibold text-[#0E1013] transition-colors ${
                    isSky
                      ? isHoldingPreview
                        ? 'bg-sky-300'
                        : 'bg-sky-400 hover:bg-sky-300'
                      : isHoldingPreview
                        ? 'bg-amber-300'
                        : 'bg-amber-500 hover:bg-amber-400'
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
                      ? isSky
                        ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                        : 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-white/[0.08] bg-[#1D2128] text-[#9CA3AF] hover:text-[#F4F5F7]'
                  }`}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Reverse</span>
                </button>

                <div className="flex items-center gap-1">
                  <label htmlFor={`${idPrefix}-pitch`} className="text-[#9CA3AF]">
                    Pitch
                  </label>
                  <select
                    id={`${idPrefix}-pitch`}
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
                  <label htmlFor={`${idPrefix}-gain`} className="text-[#9CA3AF]">
                    Vol
                  </label>
                  <input
                    id={`${idPrefix}-gain`}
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
                  aria-label={`${deckTitle} split selected slice in half`}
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
                  aria-label={`${deckTitle} delete selected slice marker`}
                  title="Remove selected slice"
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#1D2128] px-2 text-[#9CA3AF] hover:border-red-500/40 hover:text-red-300 disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Fine millisecond adjustment bar for selected slice start, end, and whole window */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.06] bg-[#0E1013] px-2.5 py-1.5 text-[11px]">
              <div className="flex items-center gap-1">
                <span className="font-medium text-[#9CA3AF]">Start</span>
                <button
                  type="button"
                  onClick={() => handleNudgeStartMs(-10)}
                  aria-label={`${deckTitle} nudge start minus 10ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  -10ms
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeStartMs(-1)}
                  aria-label={`${deckTitle} nudge start minus 1ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  -1ms
                </button>
                <span className="px-1 font-mono text-[#E5E7EB] tabular-nums">
                  {formatShortTime(selectedSlice.startSec)}
                </span>
                <button
                  type="button"
                  onClick={() => handleNudgeStartMs(1)}
                  aria-label={`${deckTitle} nudge start plus 1ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  +1ms
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeStartMs(10)}
                  aria-label={`${deckTitle} nudge start plus 10ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  +10ms
                </button>
              </div>

              <span aria-hidden="true" className="hidden text-[#374151] sm:inline">|</span>

              <div className="flex items-center gap-1">
                <span className="font-medium text-[#9CA3AF]">End</span>
                <button
                  type="button"
                  onClick={() => handleNudgeEndMs(-10)}
                  aria-label={`${deckTitle} nudge end minus 10ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  -10ms
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeEndMs(-1)}
                  aria-label={`${deckTitle} nudge end minus 1ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  -1ms
                </button>
                <span className="px-1 font-mono text-[#E5E7EB] tabular-nums">
                  {formatShortTime(selectedSlice.endSec)}
                </span>
                <button
                  type="button"
                  onClick={() => handleNudgeEndMs(1)}
                  aria-label={`${deckTitle} nudge end plus 1ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  +1ms
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeEndMs(10)}
                  aria-label={`${deckTitle} nudge end plus 10ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  +10ms
                </button>
              </div>

              <span aria-hidden="true" className="hidden text-[#374151] sm:inline">|</span>

              <div className="flex items-center gap-1">
                <span className="font-medium text-[#9CA3AF]">Shift</span>
                <button
                  type="button"
                  onClick={() => handleNudgeWindowMs(-10)}
                  aria-label={`${deckTitle} shift slice left 10ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  ◀ 10
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeWindowMs(-1)}
                  aria-label={`${deckTitle} shift slice left 1ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  ◀ 1
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeWindowMs(1)}
                  aria-label={`${deckTitle} shift slice right 1ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  1 ▶
                </button>
                <button
                  type="button"
                  onClick={() => handleNudgeWindowMs(10)}
                  aria-label={`${deckTitle} shift slice right 10ms`}
                  className="h-6 rounded border border-white/[0.08] bg-[#181C22] px-1.5 font-mono text-[#D1D5DB] hover:bg-[#232933]"
                >
                  10 ▶
                </button>
              </div>
            </div>
          </>
        )}

        {/* Global envelope, mix & per-slicer 1st note controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${idPrefix}-firstnote`} className="text-[#9CA3AF]">
              1st Note
            </label>
            <select
              id={`${idPrefix}-firstnote`}
              aria-label={`${deckTitle} first note`}
              value={firstNoteSelectValue}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'same') {
                  onChangeSettings({ ...settings, baseNoteMode: 'same' });
                } else if (val === 'after-slicer1' && slotNumber === 2) {
                  onChangeSettings({ ...settings, baseNoteMode: 'after-slicer1' });
                } else {
                  const noteNum = Number(val);
                  if (Number.isFinite(noteNum)) {
                    onChangeSettings({
                      ...settings,
                      baseNoteMode: 'custom',
                      customBaseNote: noteNum,
                    });
                  }
                }
              }}
              className="h-8 rounded-md border border-white/[0.08] bg-[#0E1013] px-2 font-mono text-xs text-[#F4F5F7]"
            >
              <option value="same">Follow Song ({midiNoteToName(songBase)})</option>
              {slotNumber === 2 && (
                <option value="after-slicer1" disabled={slicer1Count === 0}>
                  After Slicer 1 ({midiNoteToName(afterSlicer1Note)})
                </option>
              )}
              {ALL_MIDI_NOTES.map((n) => (
                <option key={n} value={String(n)}>
                  {midiNoteToName(n)} (MIDI {n})
                </option>
              ))}
            </select>

            {onTogglePickFirstNote && (
              <button
                type="button"
                onClick={onTogglePickFirstNote}
                aria-pressed={isPickingFirstNote}
                aria-label={`Set ${deckTitle} first note on piano`}
                className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  isPickingFirstNote
                    ? isSky
                      ? 'border-sky-400 bg-sky-400 font-semibold text-[#0E1013]'
                      : 'border-amber-400 bg-amber-500 font-semibold text-[#0E1013]'
                    : isSky
                      ? 'border-sky-400/35 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20'
                      : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                }`}
              >
                <span>
                  {isPickingFirstNote ? 'Pick Key…' : `Set 1st (${midiNoteToName(baseNote)})`}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <label htmlFor={`${idPrefix}-mix`} className="text-[#9CA3AF]">
                Lvl
              </label>
              <input
                id={`${idPrefix}-mix`}
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={mixLevel}
                onChange={(e) =>
                  onChangeSettings({ ...settings, mix: Number(e.target.value) })
                }
                className="deck-slider w-14"
              />
              <span className="w-9 font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                {Math.round(mixLevel * 100)}%
              </span>
            </div>

            {showAttackSlider && (
              <div className="flex items-center gap-1.5">
                <label htmlFor={`${idPrefix}-att`} className="text-[#9CA3AF]">
                  Att
                </label>
                <input
                  id={`${idPrefix}-att`}
                  type="range"
                  min={0}
                  max={200}
                  step={1}
                  value={settings.attackMs}
                  onChange={(e) =>
                    onChangeSettings({ ...settings, attackMs: Number(e.target.value) })
                  }
                  className="deck-slider w-14"
                />
                <span className="w-10 font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                  {settings.attackMs}ms
                </span>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <label htmlFor={`${idPrefix}-release`} className="text-[#9CA3AF]">
                Rel
              </label>
              <input
                id={`${idPrefix}-release`}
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
                  ? isSky
                    ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                    : 'border-amber-500/50 bg-amber-500/15 text-amber-300'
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
                  ? isSky
                    ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                    : 'border-amber-500/50 bg-amber-500/15 text-amber-300'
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
