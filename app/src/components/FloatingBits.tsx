/** A slider with its value beside it. */
export function Slide(props: { label: string; value: number; min: number; max: number; step: number; show: string; onChange: (v: number) => void }) {
  return (
    <label className="ft-slide">
      <span>{props.label}</span>
      <input type="range" tabIndex={-1} aria-label={props.label} min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
      <output>{props.show}</output>
    </label>
  );
}

/** A choice that is on or off. */
export function Toggle(props: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button className={`ft-toggle ${props.on ? 'on' : ''}`} aria-pressed={props.on} onClick={props.onClick}>
      {props.label}
    </button>
  );
}
