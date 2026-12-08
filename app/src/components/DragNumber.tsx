import { useRef, useState } from 'react';

/**
 * A number you can drag or type: drag sideways to change it (Shift = fine, Ctrl = coarse), click to type, Enter to
 * keep, Esc to cancel; ↑ / ↓ nudge it while it has focus. While dragging, onPreview gets every value and onCommit the
 * last one once — so a drag is one change.
 */
export function DragNumber(props: {
  value: number;
  step: number;
  digits?: number;
  unit?: string;
  label?: string;
  color?: string;
  min?: number;
  max?: number;
  title?: string;
  /** greyed out; no dragging or typing */
  disabled?: boolean;
  /** a fixed width in px (it fills its row otherwise) */
  width?: number;
  /** shown and typed another way (a time, a ×speed); parse returns null for text it can't read */
  format?: (v: number) => string;
  parse?: (s: string) => number | null;
  onPreview?: (v: number, first: boolean) => void;
  onCommit: (v: number) => void;
}) {
  const { value, step, digits = 3, unit = '', label, color, min = -Infinity, max = Infinity } = props;
  const [text, setText] = useState<string | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const drag = useRef<{ x0: number; v0: number; moved: boolean; first: boolean; last: number } | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const round = (v: number) => Number(v.toFixed(Math.max(digits, 0) + 1));
  const shown = live ?? value;

  const show = (v: number) => (props.format ? props.format(v) : v.toFixed(digits) + unit);
  const editText = () => (props.format ? props.format(value) : String(Number(value.toFixed(digits))));
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (text !== null || e.button !== 0 || props.disabled) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x0: e.clientX, v0: value, moved: false, first: true, last: value };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (step === 0 || (!d.moved && Math.abs(dx) < 3)) return; // step 0: typed only
    d.moved = true;
    const k = e.shiftKey ? 0.1 : e.ctrlKey ? 10 : 1;
    const v = clamp(round(d.v0 + dx * step * k));
    if (v === d.last) return;
    d.last = v;
    setLive(v);
    props.onPreview?.(v, d.first);
    d.first = false;
  };
  /**
   * The end of a press: a click opens the box to type; a drag ends with onCommit — always once it previewed, even back
   * at its start value (callers that opened something in onPreview, an undo step, close it there). A cancelled or
   * lost pointer ends a drag the same way, without opening the box.
   */
  const endDrag = (click: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      if (click) setText(editText());
      return;
    }
    setLive(null);
    if (!d.first || d.last !== d.v0) props.onCommit(d.last);
  };
  const commitText = () => {
    if (text === null) return;
    const n = props.parse ? (props.parse(text) ?? NaN) : Number(text.replace(',', '.').replace(/[^\d.eE+\-]/g, ''));
    setText(null);
    if (Number.isFinite(n) && n !== value) props.onCommit(clamp(n));
  };

  return (
    <div
      className={`dragnum ${color && !label ? 'axis' : ''} ${live !== null ? `dragging ${live <= min ? 'at-min' : live >= max ? 'at-max' : ''}` : ''} ${props.disabled ? 'disabled' : ''}`}
      style={{ ...(color ? { '--dn-color': color } : {}), ...(props.width ? { width: props.width, flex: 'none' } : {}) } as React.CSSProperties}
      title={props.title ?? (step === 0 ? 'Click to type' : 'Drag to change · click to type')}
    >
      {label && <span className="dn-label">{label}</span>}
      {text !== null ? (
        <input
          className="dn-input"
          autoFocus
          value={text}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setText(null);
          }}
        />
      ) : (
        <div
          className="dn-value"
          tabIndex={props.disabled ? -1 : 0}
          role="spinbutton"
          aria-disabled={props.disabled || undefined}
          aria-valuenow={shown}
          aria-label={label}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => endDrag(true)}
          onPointerCancel={() => endDrag(false)}
          onLostPointerCapture={() => endDrag(false)}
          onKeyDown={(e) => {
            if (props.disabled) return;
            if (e.key === 'Enter') setText(editText());
            if (step > 0 && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              e.preventDefault();
              const k = (e.shiftKey ? 1 : e.ctrlKey ? 100 : 10) * step;
              props.onCommit(clamp(round(value + (e.key === 'ArrowUp' ? k : -k))));
            }
          }}
        >
          {show(shown)}
        </div>
      )}
    </div>
  );
}

/** Decimals that show a step: 1 → 0, 0.1 → 1, 0.01 → 2, 0.005 → 3 (at most 4). */
export const digitsFor = (step: number) => (step > 0 ? Math.min(4, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))) : 2);

/**
 * The one slider in the app: a track to sweep the range, and its number beside it to drag finely or type an exact
 * value (also outside the track's range when min / max allow). onChange gets every value as it moves; onCommit (if
 * given) the final one of a drag or a typed value.
 */
export function RangeNumber(props: {
  value: number;
  min: number;
  max: number;
  step: number;
  digits?: number;
  unit?: string;
  /** what the number may be typed to (defaults to the track's range) */
  limit?: [number, number];
  disabled?: boolean;
  title?: string;
  label?: string;
  format?: (v: number) => string;
  parse?: (s: string) => number | null;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  onDoubleClick?: () => void;
  /** the number box's width in px (64 by default) */
  numWidth?: number;
}) {
  const { value, min, max, step } = props;
  const digits = props.digits ?? digitsFor(step);
  const [lo, hi] = props.limit ?? [min, max];
  // a typed value or the end of a drag: the value itself first, then "done" (where there's one)
  const commit = (v: number) => {
    props.onChange(v);
    props.onCommit?.(v);
  };
  // the track: "done" only after it actually moved (not a Tab into it, not a click that changed nothing)
  const moved = useRef(false);
  const trackDone = (e: React.SyntheticEvent<HTMLInputElement>) => {
    if (!moved.current) return;
    moved.current = false;
    props.onCommit?.(Number(e.currentTarget.value));
  };
  return (
    <div className={`rangenum ${props.disabled ? 'disabled' : ''}`} onDoubleClick={props.onDoubleClick}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        disabled={props.disabled}
        aria-label={props.label}
        title={props.title}
        onChange={(e) => {
          moved.current = true;
          props.onChange(Number(e.target.value));
        }}
        onPointerUp={trackDone}
        onPointerCancel={trackDone}
        onKeyUp={trackDone}
        onBlur={trackDone}
      />
      <DragNumber
        value={value}
        step={step || (max - min) / 200}
        digits={digits}
        unit={props.unit}
        min={lo}
        max={hi}
        width={props.numWidth ?? 64}
        disabled={props.disabled}
        format={props.format}
        parse={props.parse}
        title={props.title}
        onPreview={(v) => props.onChange(v)}
        onCommit={commit}
      />
    </div>
  );
}
