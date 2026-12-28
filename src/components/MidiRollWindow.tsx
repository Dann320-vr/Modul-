import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { MidiSong } from '../types/sound';
import { isBlackKey, midiNoteToName } from '../midi/midiParser';
import { computeMidiSongStats, findNotesAtTime, getNoteMappingStatus } from '../midi/midiStats';
import { formatDurationCompact } from '../utils/audioUtils';

interface MidiRollWindowProps {
  song: MidiSong | null;
  positionSec: number;
  isPlaying: boolean;
  isPaused: boolean;
  activeNotes: number[];
  baseNote: number;
  activeKeyCount: number;
  transpose: number;
  autoFit48: boolean;
  speed: number;
  effectiveBpm: number;
  effectiveDurationSec: number;
  onSeek: (timeSec: number) => void;
}

const PITCH_GUTTER_PX = 46;
const RULER_BOTTOM_PX = 18;

export function MidiRollWindow({
  song,
  positionSec,
  isPlaying,
  isPaused,
  activeNotes,
  baseNote,
  activeKeyCount,
  transpose,
  autoFit48,
  speed,
  effectiveBpm,
  effectiveDurationSec,
  onSeek,
}: MidiRollWindowProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);

  const [size, setSize] = useState<{ width: number; height: number }>({ width: 800, height: 164 });
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    timeSec: number;
    pitchNote: number;
    noteLabels: string[];
  } | null>(null);

  const stats = useMemo(
    () => computeMidiSongStats(song, baseNote, activeKeyCount, transpose, autoFit48),
    [song, baseNote, activeKeyCount, transpose, autoFit48]
  );

  // Pitch window vertical bounds padded softly around the song's note range
  const pitchBounds = useMemo(() => {
    if (!song) {
      const low = Math.max(0, baseNote);
      const high = Math.min(127, baseNote + Math.max(11, activeKeyCount - 1));
      return { minNote: low, maxNote: high };
    }
    const padLow = Math.max(0, song.minNote - 2);
    const padHigh = Math.min(127, song.maxNote + 2);
    if (padHigh - padLow < 12) {
      const mid = Math.round((padLow + padHigh) / 2);
      return {
        minNote: Math.max(0, mid - 6),
        maxNote: Math.min(127, mid + 6),
      };
    }
    return { minNote: padLow, maxNote: padHigh };
  }, [song, baseNote, activeKeyCount]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = size;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const plotLeft = PITCH_GUTTER_PX;
    const plotWidth = Math.max(10, width - plotLeft);
    const plotTop = 4;
    const plotBottom = height - RULER_BOTTOM_PX;
    const plotHeight = Math.max(20, plotBottom - plotTop);

    // Base dark surface
    ctx.fillStyle = '#0B0D10';
    ctx.fillRect(0, 0, width, height);

    // Gutter background
    ctx.fillStyle = '#11141A';
    ctx.fillRect(0, 0, plotLeft, height);

    const { minNote, maxNote } = pitchBounds;
    const noteSpan = Math.max(1, maxNote - minNote + 1);
    const rowHeight = plotHeight / noteSpan;

    const noteToY = (note: number) =>
      plotTop + ((maxNote - note) / noteSpan) * plotHeight;

    // 1. Subtle black-key lanes and octave C guidelines
    for (let n = minNote; n <= maxNote; n++) {
      const y = noteToY(n);
      if (isBlackKey(n)) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
        ctx.fillRect(plotLeft, y, plotWidth, rowHeight);
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.015)';
        ctx.fillRect(plotLeft, y, plotWidth, rowHeight);
      }

      if (n % 12 === 0) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plotLeft, Math.round(y + rowHeight) + 0.5);
        ctx.lineTo(width, Math.round(y + rowHeight) + 0.5);
        ctx.stroke();
      }
    }

    // 2. Active key range overlay band (account for transpose inverse so band marks raw MIDI notes that map inside active keys)
    const activeLowRaw = baseNote - transpose;
    const activeHighRaw = baseNote + Math.max(0, activeKeyCount - 1) - transpose;
    if (!autoFit48 && activeKeyCount > 0) {
      const clampedTop = Math.min(maxNote, activeHighRaw);
      const clampedBot = Math.max(minNote, activeLowRaw);
      if (clampedTop >= clampedBot) {
        const yTop = noteToY(clampedTop);
        const yBot = noteToY(clampedBot) + rowHeight;
        ctx.fillStyle = 'rgba(245, 158, 11, 0.045)';
        ctx.fillRect(plotLeft, yTop, plotWidth, yBot - yTop);

        if (activeHighRaw <= maxNote && activeHighRaw >= minNote) {
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.32)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(plotLeft, Math.round(yTop) + 0.5);
          ctx.lineTo(width, Math.round(yTop) + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (activeLowRaw >= minNote && activeLowRaw <= maxNote) {
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(plotLeft, Math.round(yBot) + 0.5);
          ctx.lineTo(width, Math.round(yBot) + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // 3. Beat & Bar gridlines along bottom ruler
    const dur = Math.max(0.1, song?.durationSec ?? 8);
    const rawBpm = Math.max(20, song?.bpm ?? 120);
    const secPerBeat = 60 / rawBpm;
    const secPerBar = secPerBeat * 4;
    const approxBars = dur / secPerBar;
    const barStep =
      approxBars > 64 ? 8 : approxBars > 32 ? 4 : approxBars > 16 ? 2 : 1;

    ctx.fillStyle = '#0D1014';
    ctx.fillRect(plotLeft, plotBottom, plotWidth, RULER_BOTTOM_PX);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(plotLeft, plotBottom + 0.5);
    ctx.lineTo(width, plotBottom + 0.5);
    ctx.stroke();

    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    let barIdx = 0;
    for (let t = 0; t <= dur + 0.001; t += secPerBar * barStep) {
      const x = plotLeft + (t / dur) * plotWidth;
      ctx.strokeStyle = barIdx % 2 === 0 ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.04)';
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, plotTop);
      ctx.lineTo(Math.round(x) + 0.5, plotBottom);
      ctx.stroke();

      if (x + 24 < width) {
        ctx.fillStyle = '#6B7280';
        const displayTime = formatDurationCompact(t / Math.max(0.25, speed));
        ctx.fillText(displayTime, x + 3, plotBottom + RULER_BOTTOM_PX / 2);
      }
      barIdx++;
    }

    // 4. Pitch labels inside left gutter
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(plotLeft + 0.5, 0);
    ctx.lineTo(plotLeft + 0.5, height);
    ctx.stroke();

    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    let lastLabelY = -100;
    for (let n = maxNote; n >= minNote; n--) {
      const yCenter = noteToY(n) + rowHeight / 2;
      const isBoundary = song ? n === song.maxNote || n === song.minNote : false;
      const isFirstActive = n === activeLowRaw;
      const isOctave = n % 12 === 0;
      if (!isBoundary && !isFirstActive && !isOctave) continue;
      if (Math.abs(yCenter - lastLabelY) < 12) continue;

      if (isFirstActive) {
        ctx.fillStyle = '#FBBF24';
      } else if (isOctave) {
        ctx.fillStyle = '#9CA3AF';
      } else {
        ctx.fillStyle = '#6B7280';
      }
      ctx.fillText(midiNoteToName(n), plotLeft - 6, yCenter);
      lastLabelY = yCenter;
    }
    ctx.textAlign = 'left';

    // 5. Render MIDI Note Blocks
    if (song && song.notes.length > 0) {
      const barH = Math.max(3, Math.min(10, rowHeight - 1));
      const hasProgress = isPlaying || isPaused || positionSec > 0;

      for (let i = 0; i < song.notes.length; i++) {
        const ev = song.notes[i];
        const x = plotLeft + (ev.timeSec / dur) * plotWidth;
        const w = Math.max(2.5, (ev.durationSec / dur) * plotWidth);
        const y = noteToY(ev.note) + (rowHeight - barH) / 2;

        const mapping = getNoteMappingStatus(
          ev.note,
          baseNote,
          activeKeyCount,
          transpose,
          autoFit48
        );

        const isSoundingNow =
          (isPlaying || isPaused) &&
          ev.timeSec <= positionSec &&
          positionSec < ev.timeSec + ev.durationSec;
        const isPast = hasProgress && ev.timeSec + ev.durationSec <= positionSec;

        if (isSoundingNow) {
          ctx.fillStyle = mapping.inRange ? '#FDE68A' : 'rgba(251, 191, 36, 0.45)';
          ctx.fillRect(x, y - 0.5, w, barH + 1);
          if (mapping.inRange) {
            ctx.strokeStyle = '#F59E0B';
            ctx.lineWidth = 1;
            ctx.strokeRect(x, y - 0.5, w, barH + 1);
          }
        } else if (isPast) {
          ctx.fillStyle = mapping.inRange
            ? `rgba(245, 158, 11, ${(0.45 + ev.velocity * 0.45).toFixed(2)})`
            : 'rgba(107, 114, 128, 0.25)';
          ctx.fillRect(x, y, w, barH);
        } else {
          ctx.fillStyle = mapping.inRange
            ? `rgba(226, 232, 240, ${(0.38 + ev.velocity * 0.5).toFixed(2)})`
            : 'rgba(107, 114, 128, 0.26)';
          ctx.fillRect(x, y, w, barH);
        }
      }
    }

    // 6. Hover crosshair
    if (hoverInfo && hoverInfo.x >= plotLeft) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(hoverInfo.x) + 0.5, plotTop);
      ctx.lineTo(Math.round(hoverInfo.x) + 0.5, plotBottom);
      ctx.stroke();

      const pitchY = noteToY(hoverInfo.pitchNote) + rowHeight / 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      ctx.moveTo(plotLeft, Math.round(pitchY) + 0.5);
      ctx.lineTo(width, Math.round(pitchY) + 0.5);
      ctx.stroke();
    }

    // 7. Active Playhead line
    if (song) {
      const ratio = Math.max(0, Math.min(1, positionSec / dur));
      const headX = plotLeft + ratio * plotWidth;
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(headX, 0);
      ctx.lineTo(headX, plotBottom);
      ctx.stroke();

      // Playhead cap triangle
      ctx.fillStyle = '#FBBF24';
      ctx.beginPath();
      ctx.moveTo(headX - 4, 0);
      ctx.lineTo(headX + 4, 0);
      ctx.lineTo(headX, 6);
      ctx.closePath();
      ctx.fill();
    }
  }, [
    size,
    pitchBounds,
    baseNote,
    transpose,
    activeKeyCount,
    autoFit48,
    song,
    speed,
    isPlaying,
    isPaused,
    positionSec,
    hoverInfo,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  const clientXToTime = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el || !song) return null;
    const rect = el.getBoundingClientRect();
    const relX = Math.max(PITCH_GUTTER_PX, Math.min(rect.width, clientX - rect.left));
    const relY = Math.max(4, Math.min(rect.height - RULER_BOTTOM_PX, clientY - rect.top));
    const plotWidth = Math.max(1, rect.width - PITCH_GUTTER_PX);
    const ratioX = (relX - PITCH_GUTTER_PX) / plotWidth;
    const timeSec = Math.max(0, Math.min(song.durationSec, ratioX * song.durationSec));

    const plotHeight = Math.max(1, rect.height - RULER_BOTTOM_PX - 4);
    const ratioY = (relY - 4) / plotHeight;
    const span = Math.max(1, pitchBounds.maxNote - pitchBounds.minNote + 1);
    const pitchNote = Math.max(
      pitchBounds.minNote,
      Math.min(pitchBounds.maxNote, Math.round(pitchBounds.maxNote - ratioY * span))
    );

    return { relX, relY, timeSec, pitchNote };
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!song) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    const mapped = clientXToTime(e.clientX, e.clientY);
    if (mapped) {
      onSeek(mapped.timeSec);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!song) {
      if (hoverInfo) setHoverInfo(null);
      return;
    }
    const mapped = clientXToTime(e.clientX, e.clientY);
    if (!mapped) return;

    const notesAtHover = findNotesAtTime(song, mapped.timeSec, 4);
    setHoverInfo({
      x: mapped.relX,
      y: mapped.relY,
      timeSec: mapped.timeSec,
      pitchNote: mapped.pitchNote,
      noteLabels: notesAtHover.map((n) => midiNoteToName(n.note)),
    });

    if (draggingRef.current) {
      onSeek(mapped.timeSec);
    }
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!song) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeek(Math.min(song.durationSec, positionSec + 0.5));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeek(Math.max(0, positionSec - 0.5));
    }
  };

  const liveNoteLabels = useMemo(() => {
    if (activeNotes.length > 0) {
      return activeNotes.slice(0, 5).map((n) => midiNoteToName(n));
    }
    if (song && (isPlaying || isPaused)) {
      return findNotesAtTime(song, positionSec, 5).map((n) => midiNoteToName(n.note));
    }
    return [];
  }, [activeNotes, song, isPlaying, isPaused, positionSec]);

  return (
    <div className="mt-4 overflow-hidden rounded-lg border border-white/[0.08] bg-[#0B0D10]">
      {/* MIDI Inspector Info Strip */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/[0.06] bg-[#12151B] px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2 font-mono tabular-nums">
          {hoverInfo && song ? (
            <span className="truncate text-amber-300">
              Scrub {formatDurationCompact(hoverInfo.timeSec / Math.max(0.25, speed))} ·{' '}
              {hoverInfo.noteLabels.length > 0
                ? `Notes: ${hoverInfo.noteLabels.join(' ')}`
                : `Row ${midiNoteToName(hoverInfo.pitchNote)}`}
            </span>
          ) : liveNoteLabels.length > 0 ? (
            <span className="truncate text-amber-300">
              Now: {liveNoteLabels.join(' · ')}
            </span>
          ) : song ? (
            <span className="truncate text-[#D1D5DB]">
              {isPaused
                ? `Paused at ${formatDurationCompact(positionSec / Math.max(0.25, speed))}`
                : `Piano Roll · ${effectiveBpm} BPM`}
            </span>
          ) : (
            <span className="truncate text-[#9CA3AF]">MIDI Roll Ready</span>
          )}
        </div>

        {song ? (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-[#9CA3AF] tabular-nums sm:gap-x-2">
            <span>
              Span {midiNoteToName(song.minNote)}–{midiNoteToName(song.maxNote)} ({stats.pitchSpanSemitones} st)
            </span>
            <span aria-hidden="true" className="hidden text-[#4B5563] sm:inline">·</span>
            <span className={stats.outOfRangeCount > 0 ? 'text-amber-300' : 'text-[#9CA3AF]'}>
              In Keys {stats.inRangeCount}/{song.noteCount} ({stats.inRangePct}%)
            </span>
            <span aria-hidden="true" className="hidden text-[#4B5563] sm:inline">·</span>
            <span>Poly {stats.maxPolyphony}x</span>
            {stats.channels.length > 0 && (
              <>
                <span aria-hidden="true" className="hidden text-[#4B5563] sm:inline">·</span>
                <span>Ch {stats.channels.join(',')}</span>
              </>
            )}
          </div>
        ) : (
          <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
            Active Keys {midiNoteToName(baseNote)}–{midiNoteToName(Math.min(127, baseNote + Math.max(0, activeKeyCount - 1)))}
          </span>
        )}
      </div>

      {/* Piano Roll Canvas Scrubber */}
      <div
        ref={containerRef}
        role="slider"
        tabIndex={0}
        aria-label="MIDI playback timeline"
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.round((song?.durationSec ?? 0) * 10) / 10)}
        aria-valuenow={Math.round(positionSec * 10) / 10}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          draggingRef.current = false;
          setHoverInfo(null);
        }}
        onKeyDown={handleKeyDown}
        className="relative h-36 w-full cursor-crosshair select-none touch-none focus-visible:outline-2 focus-visible:outline-amber-500 sm:h-44"
      >
        <canvas ref={canvasRef} className="block h-full w-full" />
        {!song && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center pl-12 pr-4 text-center text-xs text-[#6B7280]">
            Piano keys below are live — click any key or upload a MIDI melody to inspect notes
          </div>
        )}
      </div>

      {/* Bottom Time & Legend Footer */}
      <div className="flex items-center justify-between border-t border-white/[0.06] bg-[#12151B] px-3 py-1.5 font-mono text-[11px] text-[#9CA3AF] tabular-nums">
        <span>{formatDurationCompact(positionSec / Math.max(0.25, speed))}</span>
        <div className="hidden items-center gap-4 sm:flex text-[#6B7280]">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-[2px] bg-[#E2E8F0]/80" aria-hidden="true" />
            In key range
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-[2px] bg-[#6B7280]/40" aria-hidden="true" />
            Outside range
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-[2px] bg-amber-400" aria-hidden="true" />
            Played / Active
          </span>
        </div>
        <span>{formatDurationCompact(effectiveDurationSec)}</span>
      </div>
    </div>
  );
}
