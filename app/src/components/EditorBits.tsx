import { createContext, useContext, type ReactNode } from 'react';
import { Help } from './Help';
import { Icon } from './Icon';
import { RangeNumber } from './DragNumber';

/**
 * The app's shared building blocks (see the UI vision): an icon tile, a switch card, a list row, an empty state and
 * a status chip. Pages are built from these and the field / section components in Page.tsx; numbers are edited
 * with DragNumber (drag to scrub, click to type). Explanations go in a "?" (Help), not on screen.
 * Styles: `.ed-*` in styles.css, all from the design tokens.
 */

/** The heading of a list + editor page's editor (Picture, Lighting, Atmosphere): its name, the explanation behind ?, an
 *  optional short line under it and buttons on the right. */
export function EditorHead({ title, sub, help, children }: { title: ReactNode; sub?: ReactNode; help?: string; children?: ReactNode }) {
  return (
    <header className="pic-editor-head">
      <div>
        <h2>
          {title}
          {help && <Help text={help} />}
        </h2>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="pic-editor-actions">{children}</div>}
    </header>
  );
}

/** The editor head's title, given to a lone card under it: a card whose own title is the same leaves it (and its
 *  "?") out, since the head already says it. */
export const EditorTitle = createContext<string | null>(null);

/** Whether a card's title only repeats the editor head's (see EditorTitle). */
export function useRepeatsHead(title: string) {
  return useContext(EditorTitle) === title;
}

/** One section of an editor card (Shape, Light, Colour…): its heading (with an explanation behind ?) over its rows. */
export function Group({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <div className="atm-group">
      <h4>
        {title}
        {help && <Help text={help} />}
      </h4>
      {children}
    </div>
  );
}

/** A tinted square with an icon; `kind` colours it by what the thing is (clip, pose, light, rig…). */
export function IconTile({ name, size = 14, kind }: { name: string; size?: number; kind?: string }) {
  return (
    <span className="ed-icon" style={kind ? ({ ['--kind' as string]: `var(--kind-${kind})` } as React.CSSProperties) : undefined}>
      <Icon name={name} size={size} />
    </span>
  );
}

export function SwitchCard(props: { on: boolean; label: ReactNode; help?: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={`ed-option ${props.on ? 'on' : ''} ${props.disabled ? 'off' : ''}`}>
      <button type="button" className="ed-option-btn" aria-pressed={props.on} disabled={props.disabled} onClick={() => props.onChange(!props.on)}>
        <span className={`switch ${props.on ? 'on' : ''}`}>
          <span />
        </span>
        <b>{props.label}</b>
      </button>
      {props.help && <Help text={props.help} />}
    </div>
  );
}

/** One thing in a list (a rig, a light, a clip…): its tile, name and sub-line, then its controls on the right. */
export function ListRow(props: { icon: string; kind?: string; title: ReactNode; sub?: ReactNode; off?: boolean; children?: ReactNode }) {
  return (
    <div className={`ed-row ${props.off ? 'off' : ''}`}>
      <IconTile name={props.icon} kind={props.kind} />
      <div className="ed-title">
        <b>{props.title}</b>
        {props.sub != null && <span className="sub">{props.sub}</span>}
      </div>
      <span className="spacer" />
      {props.children}
    </div>
  );
}

/** What will appear here and how to start: a title, a short line, and the first action as a button. */
export function EmptyState(props: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ed-empty">
      <b>{props.title}</b>
      {props.children && <span>{props.children}</span>}
      {props.action}
    </div>
  );
}

/** A whole page waiting for a selection: the same inset box everywhere. */
export function PageEmpty(props: { title: ReactNode; action?: ReactNode }) {
  return (
    <div className="pg">
      <div className="pg-inner" style={{ maxWidth: 760 }}>
        <EmptyState title={props.title} action={props.action} />
      </div>
    </div>
  );
}

/** Something running or taking something over, always with a way out (Stop, Cancel…). */
export function StatusChip(props: { icon?: string; children: ReactNode; action?: ReactNode; title?: string }) {
  return (
    <span className="ed-chip" title={props.title}>
      {props.icon && <Icon name={props.icon} size={12} />}
      {props.children}
      {props.action}
    </span>
  );
}

/** A labelled slider row (label with its "?", the slider and its number, room for tools on the right). */
export function NumRow(props: { label: string; help?: string; value: number; min: number; max: number; step: number; digits?: number; unit?: string; limit?: [number, number]; tools?: ReactNode; numWidth?: number; onChange: (v: number) => void; onCommit?: (v: number) => void }) {
  return (
    <div className="fx-row">
      <label>
        {props.label}
        {props.help && <Help text={props.help} />}
      </label>
      <span className="fx-slider">
        <RangeNumber value={props.value} min={props.min} max={props.max} step={props.step} digits={props.digits} unit={props.unit} limit={props.limit} label={props.label} numWidth={props.numWidth} onChange={props.onChange} onCommit={props.onCommit} />
      </span>
      {props.tools ?? <span className="fx-tools" />}
    </div>
  );
}

/** A row of choices that wraps (shapes, fills, sound effects): one is on. */
export function Chips<T extends { id: string; label: string; help?: string }>({ list, value, onPick }: { list: T[]; value: string; onPick: (id: string) => void }) {
  return (
    <div className="seg pj-seg">
      {list.map((x) => (
        <button key={x.id} className={value === x.id ? 'on' : ''} onClick={() => onPick(x.id)} title={x.help}>
          {x.label}
        </button>
      ))}
    </div>
  );
}
