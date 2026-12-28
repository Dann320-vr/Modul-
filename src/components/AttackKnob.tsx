import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';

interface AttackKnobProps {
  value: number; // ms
  min?: number;
  max?: number;
  defaultValue?: number;
  label?: string;
  onChange: (nextMs: number) => void;
}

const START_ANGLE = -135;
const END_ANGLE = 135;
const ANGLE_SPAN = END_ANGLE - START_ANGLE;

export function AttackKnob({
  value,
  min = 0,
  max = 200,
  defaultValue = 4,
  label = 'Attack',
  onChange,
}: AttackKnobProps) {
  const [dragging, setDragging] = useState(false);
  const dragStartYRef = useRef(0);
  const dragStartValRef = useRef(value);

  const clamped = Math.max(min, Math.min(max, Math.round(value)));
  const ratio = max > min ? (clamped - min) / (max - min) : 0;
  const angle = START_ANGLE + ratio * ANGLE_SPAN;

  // SVG arc geometry (radius 18 around center 22,22)
  const cx = 22;
  const cy = 22;
  const r = 18;
  const polarToXY = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  const describeArc = (fromDeg: number, toDeg: number) => {
    const s = polarToXY(fromDeg);
    const e = polarToXY(toDeg);
    const largeArc = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
    return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
  };

  const commit = useCallback(
    (next: number) => {
      const safe = Math.max(min, Math.min(max, Math.round(next)));
      if (safe !== clamped) {
        onChange(safe);
      }
    },
    [clamped, max, min, onChange]
  );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    setDragging(true);
    dragStartYRef.current = e.clientY;
    dragStartValRef.current = clamped;
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const dy = dragStartYRef.current - e.clientY;
    const sensitivity = e.shiftKey ? 0.35 : 1.0;
    commit(dragStartValRef.current + dy * sensitivity * ((max - min) / 140));
  };

  const handlePointerUp = () => {
    setDragging(false);
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 2;
    commit(clamped + (e.deltaY < 0 ? step : -step));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      commit(clamped + step);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      commit(clamped - step);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commit(min);
    } else if (e.key === 'End') {
      e.preventDefault();
      commit(max);
    }
  };

  const indicatorAngleRad = ((angle - 90) * Math.PI) / 180;
  const tickInnerX = cx + 6 * Math.cos(indicatorAngleRad);
  const tickInnerY = cy + 6 * Math.sin(indicatorAngleRad);
  const tickOuterX = cx + 12.5 * Math.cos(indicatorAngleRad);
  const tickOuterY = cy + 12.5 * Math.sin(indicatorAngleRad);

  return (
    <div className="inline-flex items-center gap-2 select-none">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-valuetext={`${clamped} ms`}
        title="Drag up/down, scroll, or use arrow keys to adjust attack · Double-click to reset"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        onDoubleClick={() => commit(defaultValue)}
        className={`relative flex h-11 w-11 shrink-0 cursor-ns-resize touch-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 ${
          dragging ? 'scale-105' : ''
        }`}
      >
        <svg viewBox="0 0 44 44" className="h-11 w-11 overflow-visible" aria-hidden="true">
          {/* Background arc track */}
          <path
            d={describeArc(START_ANGLE, END_ANGLE)}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          {/* Active amber arc */}
          {ratio > 0.005 && (
            <path
              d={describeArc(START_ANGLE, angle)}
              fill="none"
              stroke={dragging ? '#FCD34D' : '#F59E0B'}
              strokeWidth={2.5}
              strokeLinecap="round"
            />
          )}
          {/* Hardware dial body */}
          <circle
            cx={cx}
            cy={cy}
            r={13.5}
            fill="#1D2128"
            stroke={dragging ? 'rgba(251,191,36,0.65)' : 'rgba(255,255,255,0.14)'}
            strokeWidth={1.2}
          />
          {/* Indicator pointer */}
          <line
            x1={tickInnerX}
            y1={tickInnerY}
            x2={tickOuterX}
            y2={tickOuterY}
            stroke="#FDE68A"
            strokeWidth={2.2}
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="flex flex-col leading-tight">
        <span className="text-[11px] font-medium text-[#9CA3AF]">{label}</span>
        <span className="min-w-[40px] font-mono text-xs font-semibold text-[#F4F5F7] tabular-nums">
          {clamped}ms
        </span>
      </div>
    </div>
  );
}
