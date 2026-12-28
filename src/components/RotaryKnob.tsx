import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from 'react';

interface RotaryKnobProps {
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  label: string;
  displayValue: string;
  step?: number;
  logarithmic?: boolean;
  bipolar?: boolean;
  accentColor?: string;
  size?: 'sm' | 'md';
  onChange: (nextValue: number) => void;
}

const START_ANGLE = -135;
const END_ANGLE = 135;
const ANGLE_SPAN = END_ANGLE - START_ANGLE;

export function RotaryKnob({
  value,
  min,
  max,
  defaultValue,
  label,
  displayValue,
  step = 1,
  logarithmic = false,
  bipolar = false,
  accentColor = '#F59E0B',
  size = 'md',
  onChange,
}: RotaryKnobProps) {
  const [dragging, setDragging] = useState(false);
  const dragStartYRef = useRef(0);
  const dragStartRatioRef = useRef(0);

  const clamped = Math.max(min, Math.min(max, value));

  const valueToRatio = useCallback(
    (v: number) => {
      const c = Math.max(min, Math.min(max, v));
      if (logarithmic && min > 0) {
        return (Math.log(c) - Math.log(min)) / (Math.log(max) - Math.log(min));
      }
      return max > min ? (c - min) / (max - min) : 0;
    },
    [logarithmic, max, min]
  );

  const ratioToValue = useCallback(
    (r: number) => {
      const cr = Math.max(0, Math.min(1, r));
      let raw: number;
      if (logarithmic && min > 0) {
        raw = min * Math.pow(max / min, cr);
      } else {
        raw = min + cr * (max - min);
      }
      if (step > 0) {
        raw = Math.round(raw / step) * step;
      }
      return Math.max(min, Math.min(max, Number(raw.toFixed(4))));
    },
    [logarithmic, max, min, step]
  );

  const ratio = valueToRatio(clamped);
  const angle = START_ANGLE + ratio * ANGLE_SPAN;

  const cx = 22;
  const cy = 22;
  const r = 17.5;
  const polarToXY = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  const describeArc = (fromDeg: number, toDeg: number) => {
    const a = Math.min(fromDeg, toDeg);
    const b = Math.max(fromDeg, toDeg);
    const s = polarToXY(a);
    const e = polarToXY(b);
    const largeArc = Math.abs(b - a) > 180 ? 1 : 0;
    return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
  };

  const commitRatio = useCallback(
    (nextRatio: number) => {
      const next = ratioToValue(nextRatio);
      if (Math.abs(next - clamped) > 1e-6) {
        onChange(next);
      }
    },
    [clamped, onChange, ratioToValue]
  );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    setDragging(true);
    dragStartYRef.current = e.clientY;
    dragStartRatioRef.current = ratio;
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const dy = dragStartYRef.current - e.clientY;
    const sensitivity = e.shiftKey ? 0.0022 : 0.0068;
    commitRatio(dragStartRatioRef.current + dy * sensitivity);
  };

  const handlePointerUp = () => {
    setDragging(false);
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.shiftKey ? 0.012 : 0.04;
    commitRatio(ratio + (e.deltaY < 0 ? delta : -delta));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.shiftKey ? 0.08 : 0.025;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      commitRatio(ratio + delta);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      commitRatio(ratio - delta);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(min);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(max);
    }
  };

  const indicatorAngleRad = ((angle - 90) * Math.PI) / 180;
  const tickInnerX = cx + 5 * Math.cos(indicatorAngleRad);
  const tickInnerY = cy + 5 * Math.sin(indicatorAngleRad);
  const tickOuterX = cx + 12 * Math.cos(indicatorAngleRad);
  const tickOuterY = cy + 12 * Math.sin(indicatorAngleRad);

  const arcStartDeg = bipolar ? 0 : START_ANGLE;
  const showActiveArc = bipolar ? Math.abs(angle) > 1.5 : ratio > 0.005;

  const boxSize = size === 'sm' ? 'h-9 w-9' : 'h-11 w-11';

  return (
    <div className="flex flex-col items-center gap-1 select-none">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-valuetext={displayValue}
        title={`${label}: ${displayValue} · Drag up/down or scroll · Shift for fine · Double-click to reset`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        onDoubleClick={() => onChange(defaultValue)}
        className={`relative flex ${boxSize} shrink-0 cursor-ns-resize touch-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 ${
          dragging ? 'scale-105' : ''
        }`}
      >
        <svg viewBox="0 0 44 44" className={`${boxSize} overflow-visible`} aria-hidden="true">
          <path
            d={describeArc(START_ANGLE, END_ANGLE)}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          {showActiveArc && (
            <path
              d={describeArc(arcStartDeg, angle)}
              fill="none"
              stroke={accentColor}
              strokeWidth={2.6}
              strokeLinecap="round"
            />
          )}
          <circle
            cx={cx}
            cy={cy}
            r={13}
            fill="#1D2128"
            stroke={dragging ? accentColor : 'rgba(255,255,255,0.15)'}
            strokeWidth={1.2}
          />
          <line
            x1={tickInnerX}
            y1={tickInnerY}
            x2={tickOuterX}
            y2={tickOuterY}
            stroke="#F4F5F7"
            strokeWidth={2.1}
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="flex flex-col items-center leading-tight text-center">
        <span className="text-[11px] font-medium text-[#9CA3AF] whitespace-nowrap">{label}</span>
        <span className="font-mono text-[11px] font-semibold text-[#F4F5F7] tabular-nums whitespace-nowrap">
          {displayValue}
        </span>
      </div>
    </div>
  );
}
