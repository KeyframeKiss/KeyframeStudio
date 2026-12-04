import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { call, displayName, liveTime, refreshTimeline, setNodeVisible, toast, useStore } from '../state/store';
import { Help } from './Help';
import { Icon } from './Icon';
import { ColorInput, Switch } from './LookPanel';
import { Chips, Group, NumRow, SwitchCard } from './EditorBits';

// Look › Lighting parts: projectors (light / shadow shapes on characters and the set) and lights that aim at a character.

interface ProjValues {
  shape: string;
  mode: string;
  target: string;
  color: number[];
  angle: number;
  range: number;
  soft: number;
  falloff: number;
  count: number;
  spin: number;
  /** How fast a moving shape (caustics) moves. */
  speed: number;
  /** Caustics: 0 = straight lines … 1 = wavy lines. */
  curve: number;
  /** One colour, a gradient to color2, or a rainbow. */
  fill?: 'solid' | 'gradient' | 'rainbow';
  color2?: number[];
  /** Which way a gradient or rainbow runs. */
  fillStyle?: 'across' | 'middle' | 'around';
  fillAngle?: number;
  /** A rainbow cycling (turns a second). */
  hueSpeed?: number;
  /** A gradient's colours: [r, g, b, where along it 0..1], in order, 2 to 6. */
  stops?: number[][];
  /** Where a gradient or rainbow is centred (-1..1 of the shape, across and up). */
  centerX?: number;
  centerY?: number;
}

const rgbCss = (s: number[]) => `rgb(${Math.round(s[0] * 255)},${Math.round(s[1] * 255)},${Math.round(s[2] * 255)})`;
/** The gradient's colour at t (0..1) between its stops. */
function rampAt(stops: number[][], t: number): number[] {
  if (t <= stops[0][3]) return stops[0].slice(0, 3);
  for (let i = 1; i < stops.length; i++)
    if (t <= stops[i][3]) {
      const a = stops[i - 1],
        b = stops[i],
        u = (t - a[3]) / Math.max(1e-4, b[3] - a[3]);
      return [0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * u);
    }
  return stops[stops.length - 1].slice(0, 3);
}

/**
 * A gradient's colours on a bar: drag a marker to move that colour, click one to pick it (its colour is set below), click
 * the bar to add a colour there; up to six, at least two.
 */
function GradientStops({ stops, onChange }: { stops: number[][]; onChange: (s: number[][]) => void }) {
  const [sel, setSelState] = useState(0);
  // the colour being worked on, by its place in the (sorted) list: a ref too, so a drag always moves the same one
  const selRef = useRef(0);
  const setSel = (i: number) => {
    selRef.current = i;
    setSelState(i);
  };
  const bar = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const cur = Math.min(sel, stops.length - 1);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const tAt = (x: number) => {
    const r = bar.current!.getBoundingClientRect();
    return r3(Math.min(1, Math.max(0, (x - r.left) / r.width)));
  };
  // sorted by place, keeping track of the stop being worked on
  const commit = (list: number[][], keep: number[]) => {
    const sorted = [...list].sort((a, b) => a[3] - b[3]);
    setSel(Math.max(0, sorted.indexOf(keep)));
    onChange(sorted.map((s) => [...s]));
  };
  const add = (t: number) => {
    if (stops.length >= 6) return;
    const s = [...rampAt(stops, t), t];
    commit([...stops, s], s);
  };
  // a new colour in the middle of the widest gap
  const addInGap = () => {
    let best = 0,
      at = 0.5;
    for (let i = 1; i < stops.length; i++) {
      const gap = stops[i][3] - stops[i - 1][3];
      if (gap > best) (best = gap), (at = r3((stops[i][3] + stops[i - 1][3]) / 2));
    }
    add(at);
  };
  const css = `linear-gradient(90deg, ${stops.map((s) => `${rgbCss(s)} ${s[3] * 100}%`).join(', ')})`;
  return (
    <div className="pj-grad">
      <div
        ref={bar}
        className="pj-grad-bar"
        style={{ background: css }}
        title="Click to add a colour here"
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          add(tAt(e.clientX));
        }}
      >
        {stops.map((s, i) => (
          <button
            key={i}
            type="button"
            className={`pj-grad-stop ${i === cur ? 'on' : ''}`}
            style={{ left: `${s[3] * 100}%`, background: rgbCss(s) }}
            title="Drag to move this colour, click to set it below"
            aria-label={`Colour ${i + 1}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              try {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              } catch {
                /* no live pointer to hold: the drag still works while over the marker */
              }
              dragging.current = true;
              setSel(i);
            }}
            onPointerMove={(e) => {
              if (!dragging.current || !(e.buttons & 1)) return;
              const at = Math.min(selRef.current, stops.length - 1);
              const moved = [stops[at][0], stops[at][1], stops[at][2], tAt(e.clientX)];
              commit(stops.map((x, j) => (j === at ? moved : x)), moved);
            }}
            onPointerUp={() => (dragging.current = false)}
          />
        ))}
      </div>
      <div className="fx-row">
        <label>Colour {cur + 1}</label>
        <ColorInput value={[...stops[cur].slice(0, 3), 1]} onChange={(c) => onChange(stops.map((s, i) => (i === cur ? [c[0], c[1], c[2], s[3]] : s)))} />
        <span className="fx-tools" />
      </div>
      <div className="pj-grad-tools">
        <span className="hint" style={{ margin: 0 }}>
          {stops.length} colours · at {Math.round(stops[cur][3] * 100)}%
        </span>
        <span style={{ flex: 1 }} />
        <button className="btn small solid" disabled={stops.length >= 6} onClick={addInGap} title="Add a colour in the widest gap (up to six)">
          <Icon name="plus" size={11} /> Add colour
        </button>
        <button className="btn small solid" disabled={stops.length <= 2} onClick={() => commit(stops.filter((_, i) => i !== cur), stops[cur === 0 ? 1 : 0])} title="Remove this colour (a gradient keeps at least two)">
          Remove
        </button>
        <button className="btn small solid" onClick={() => onChange([...stops].reverse().map((s) => [s[0], s[1], s[2], r3(1 - s[3])]))} title="Turn the gradient the other way round">
          Reverse
        </button>
      </div>
    </div>
  );
}
const FILLS = [
  { id: 'solid', label: 'One colour' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'rainbow', label: 'Rainbow' },
];
const FILL_STYLES = [
  { id: 'across', label: 'Across', help: 'From one side to the other, at the angle set' },
  { id: 'middle', label: 'From the middle', help: 'From the centre out to the edge' },
  { id: 'around', label: 'Around', help: 'Around the centre, like a colour wheel' },
];
interface Proj {
  id: number;
  name: string;
  visible: boolean;
  values: ProjValues;
}
interface XukmiCatalog {
  group: number;
  category: number;
  no: number;
  name: string;
  categoryName: string;
}

const SHAPES: { id: string; label: string }[] = [
  { id: 'circle', label: 'Soft circle' },
  { id: 'ring', label: 'Ring' },
  { id: 'heart', label: 'Heart' },
  { id: 'star', label: 'Star' },
  { id: 'blinds', label: 'Blinds' },
  { id: 'window', label: 'Window' },
  { id: 'leaves', label: 'Leaf dapple' },
  { id: 'caustics', label: 'Caustics' },
];
const MODES = [
  { id: 'light', label: 'Light', help: 'Adds light: a glow or a coloured spot' },
  { id: 'shadow', label: 'Shadow', help: 'Darkens / tints: blinds, window and leaf shadows' },
  { id: 'paint', label: 'Paint', help: 'Covers with the colour: graphic shapes' },
];
const TARGETS = [
  { id: 'all', label: 'Everything' },
  { id: 'chars', label: 'Characters' },
  { id: 'set', label: 'Set only' },
];
const COUNTED: Record<string, string> = { star: 'Points', blinds: 'Slats', window: 'Panes', leaves: 'Leaf size', caustics: 'Ripples' };
const STARTERS: Record<string, Partial<ProjValues>> = {
  circle: { mode: 'light', color: [1, 0.85, 0.6, 0.8] },
  ring: { mode: 'light', color: [0.6, 0.8, 1, 0.8] },
  heart: { mode: 'light', color: [1, 0.45, 0.6, 0.85] },
  star: { mode: 'light', color: [1, 0.9, 0.5, 0.85], count: 5 },
  blinds: { mode: 'shadow', color: [0.25, 0.22, 0.3, 0.75], count: 8, angle: 45 },
  window: { mode: 'shadow', color: [0.2, 0.2, 0.3, 0.7], count: 6, angle: 45 },
  leaves: { mode: 'shadow', color: [0.15, 0.25, 0.15, 0.7], count: 6, angle: 50 },
  // light through moving water, rippling over whatever's under it (point it down from above)
  caustics: { mode: 'light', color: [0.62, 0.92, 1, 0.8], count: 6, angle: 75, range: 12, soft: 0.35, falloff: 0.25, speed: 1 },
};

/** The projectors in the scene (for the Lighting list), refreshed with the scene and undo. */
export function useProjectors() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const [items, setItems] = useState<Proj[] | null>(null);
  const load = useCallback(() => {
    call<{ items: Proj[] }>('proj.list').then((r) => r && setItems(r.items));
  }, []);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, load, revision]);
  useEffect(() => {
    window.addEventListener('kf:history', load);
    window.addEventListener('kf:lighting-changed', load);
    return () => {
      window.removeEventListener('kf:history', load);
      window.removeEventListener('kf:lighting-changed', load);
    };
  }, [load]);
  return { items, setItems, load };
}

export const shapeLabel = (id: string) => SHAPES.find((x) => x.id === id)?.label ?? id;
export const modeLabel = (id: string) => MODES.find((x) => x.id === id)?.label ?? id;
export type { Proj };

/** Add a projector: Keyframe Studio's shapes (and xukmi FX's projectors when installed). */
export function ProjectorAdd({ onAdded }: { onAdded: (id: number) => void }) {
  const status = useStore((s) => s.status);
  const [xk, setXk] = useState<XukmiCatalog[]>([]);
  useEffect(() => {
    if (status === 'open') call<{ installed: boolean; catalog: XukmiCatalog[] }>('fx.xukmi').then((r) => setXk(r?.installed ? r.catalog.filter((c) => /projector/i.test(c.categoryName) || /projector/i.test(c.name)) : []));
  }, [status]);
  const add = async (shape: string) => {
    try {
      const id = await bridge.request<number>('proj.add', { values: { shape, ...STARTERS[shape] } });
      toast('Projector added. Move it with Studio’s handles');
      window.dispatchEvent(new Event('kf:lighting-changed'));
      onAdded(id);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const addXukmi = async (c: XukmiCatalog) => {
    try {
      await bridge.request('fx.addXukmi', { group: c.group, category: c.category, no: c.no });
      toast(`Added xukmi ${c.name} — its colours are in Look › Materials`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <div className="look-card fx-card">
      <div className="look-card-head">
        <div>
          <b>Add a projector</b>
        </div>
      </div>
      <div className="look-card-body">
        <div className="pj-shape-grid lt-shapes">
          {SHAPES.map((s) => (
            <button key={s.id} className="btn solid" disabled={status !== 'open'} onClick={() => add(s.id)} title={MODES.find((m) => m.id === STARTERS[s.id]?.mode)?.help}>
              {s.label}
            </button>
          ))}
        </div>
        {xk.length > 0 && (
          <>
            <div className="ct-label">xukmi FX</div>
            <div className="pj-shape-grid lt-shapes">
              {xk.map((c) => (
                <button key={`${c.group}.${c.category}.${c.no}`} className="btn solid" title={c.name} onClick={() => addXukmi(c)}>
                  {c.name.replace(/^Projector\s+/i, '')}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** One projector's settings, edited live (one request per frame). */
export function ProjectorEditor({ id, onRemoved }: { id: number; onRemoved: () => void }) {
  const { items, setItems } = useProjectors();
  const pending = useRef<Partial<ProjValues> | null>(null);
  const frame = useRef(0);
  const set = (v: Partial<ProjValues>) => {
    setItems((list) => list && list.map((p) => (p.id === id ? { ...p, values: { ...p.values, ...v } } : p)));
    pending.current = { ...(pending.current ?? {}), ...v };
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const values = pending.current;
      pending.current = null;
      if (values) bridge.request('proj.set', { id, values }).catch((e) => toast((e as Error).message, 'error'));
    });
  };
  const p = items?.find((x) => x.id === id);
  if (!p) return null;
  return (
    <ProjectorCard
      p={p}
      onSet={set}
      onRemove={() =>
        call<{ items: Proj[] }>('proj.remove', { id }).then((r) => {
          if (!r) return;
          setItems(r.items);
          window.dispatchEvent(new Event('kf:lighting-changed'));
          toast(`Removed ${p.name.replace(/^Projector · /, '')}, Ctrl+Z to undo`);
          onRemoved();
        })
      }
    />
  );
}

/** ◆ — a Timeline track for this projector value, keyed at the playhead. */
function Anim({ id, model, what }: { id: number; model: string; what?: string }) {
  const hasTimeline = useStore((s) => !!s.tl);
  if (!hasTimeline) return <span />;
  return (
    <button
      className="btn icon pj-key"
      title={`Animate ${what ?? 'this'}: add a Timeline track for this projector, keyed at the playhead`}
      onClick={async () => {
        try {
          await bridge.request('timeline.addTrack', { owner: 'Keyframe Studio', model: `proj.${model}`, oci: id, keyAt: liveTime() });
          await refreshTimeline();
          toast('Track added and keyed');
        } catch (e) {
          toast((e as Error).message, 'error');
        }
      }}
    >
      <Icon name="key" size={13} />
    </button>
  );
}

export function ProjectorCard({ p, onSet, onRemove }: { p: Proj; onSet: (v: Partial<ProjValues>) => void; onRemove: () => void }) {
  const v = p.values;
  const [more, setMore] = useState(false);
  const fill = v.fill ?? 'solid';
  const k = (model: string, what?: string) => <Anim id={p.id} model={model} what={what} />;
  // a row of choices with its label in the same column as every other row
  const choice = (label: string, list: { id: string; label: string; help?: string }[], value: string, onPick: (id: string) => void, help?: string) => (
    <div className="fx-row">
      <label>
        {label}
        {help && <Help text={help} />}
      </label>
      <Chips list={list} value={value} onPick={onPick} />
      <span className="fx-tools" />
    </div>
  );
  const colour = (label: string, value: number[], onPick: (c: number[]) => void, model: string, what: string) => (
    <div className="fx-row">
      <label>{label}</label>
      <ColorInput value={value} onChange={onPick} />
      <span className="fx-tools">{k(model, what)}</span>
    </div>
  );
  return (
    <div className={`look-card fx-card atm-card pj-card ${p.visible ? '' : 'off'}`}>
      <div className="look-card-head">
        <div>
          <b title={p.name}>{p.name}</b>
        </div>
        <button className="btn icon" title="Select it in Studio to move / turn it with the handles" onClick={() => call('scene.select', { ids: [p.id] })}>
          <Icon name="target" size={13} />
        </button>
        <Switch on={p.visible} onChange={(on) => setNodeVisible(p.id, on)} />
        <button className="btn small solid danger" title="Remove this projector (Ctrl+Z brings it back)" onClick={onRemove}>
          <Icon name="trash" size={12} />
          Remove
        </button>
      </div>
      <div className="look-card-body">
        <Group title="Shape">
          <Chips list={SHAPES} value={v.shape} onPick={(shape) => onSet({ shape })} />
          {COUNTED[v.shape] && (
            <NumRow
              label={COUNTED[v.shape]}
              help={v.shape === 'caustics' ? 'How many ripples across it: more is finer' : undefined}
              value={v.count}
              min={2}
              max={24}
              step={1}
              digits={0}
              onChange={(count) => onSet({ count })}
              tools={k('count')}
            />
          )}
          {v.shape === 'caustics' && (
            <>
              <NumRow label="Curves" help="How wavy the lines of light are: 0 = straight lines meeting at corners, 1 = curling, flowing lines" value={v.curve ?? 0.5} min={0} max={1} step={0.01} digits={2} onChange={(curve) => onSet({ curve })} tools={k('curve')} />
              <NumRow label="Speed" help="How fast the water moves (0 = still). It follows the timeline, so renders match what you see" value={v.speed ?? 1} min={0} max={4} step={0.01} digits={2} onChange={(speed) => onSet({ speed })} tools={k('speed')} />
            </>
          )}
          <NumRow label="Turn" value={v.spin} min={-180} max={180} step={1} digits={0} unit="°" onChange={(spin) => onSet({ spin })} tools={k('spin')} />
        </Group>
        <Group title="Light">
          {choice('Kind', MODES, v.mode, (mode) => onSet({ mode }), 'Light adds light, Shadow darkens or tints, Paint covers with the colour')}
          <NumRow label="Strength" value={v.color[3]} min={0} max={1} step={0.01} digits={2} onChange={(a) => onSet({ color: [v.color[0], v.color[1], v.color[2], a] })} tools={k('color', 'colour and strength')} />
          <NumRow label="Size" help="The beam's angle: wider covers more" value={v.angle} min={2} max={120} step={1} digits={0} unit="°" onChange={(angle) => onSet({ angle })} tools={k('angle')} />
          <NumRow label="Softness" value={v.soft} min={0} max={1} step={0.01} digits={2} onChange={(soft) => onSet({ soft })} tools={k('soft')} />
        </Group>
        <Group title="Colour">
          {choice('Fill', FILLS, fill, (f) => onSet({ fill: f as ProjValues['fill'] }))}
          {fill === 'solid' && colour('Colour', v.color, (c) => onSet({ color: [c[0], c[1], c[2], v.color[3]] }), 'color', 'colour and strength')}
          {fill === 'gradient' && (
            <GradientStops stops={v.stops && v.stops.length >= 2 ? v.stops : [[...v.color.slice(0, 3), 0], [...(v.color2 ?? [0.4, 0.6, 1]).slice(0, 3), 1]]} onChange={(stops) => onSet({ stops })} />
          )}
          {fill !== 'solid' && (
            <>
              {choice('Runs', FILL_STYLES, v.fillStyle ?? 'across', (s) => onSet({ fillStyle: s as ProjValues['fillStyle'] }), 'Across the shape at an angle, out from the middle, or around the centre like a colour wheel')}
              {(v.fillStyle ?? 'across') === 'across' && (
                <NumRow label="Direction" help="Which way the colours run across the shape (they turn with the shape too)" value={v.fillAngle ?? 0} min={-180} max={180} step={1} digits={0} unit="°" onChange={(fillAngle) => onSet({ fillAngle })} tools={k('fillAngle')} />
              )}
              <NumRow
                label="Centre across"
                help="Moves where the colours are centred, left or right across the shape (-1 … 1); with Across, it slides the colours along"
                value={v.centerX ?? 0}
                min={-1}
                max={1}
                step={0.01}
                digits={2}
                onChange={(centerX) => onSet({ centerX })}
                tools={k('centerX', 'the centre across')}
              />
              <NumRow
                label="Centre up"
                help="Moves where the colours are centred, up or down the shape (-1 … 1)"
                value={v.centerY ?? 0}
                min={-1}
                max={1}
                step={0.01}
                digits={2}
                onChange={(centerY) => onSet({ centerY })}
                tools={
                  <>
                    {((v.centerX ?? 0) !== 0 || (v.centerY ?? 0) !== 0) && (
                      <button className="btn small solid pj-reset" onClick={() => onSet({ centerX: 0, centerY: 0 })} title="Back to the middle">
                        Middle
                      </button>
                    )}
                    {k('centerY', 'the centre up')}
                  </>
                }
              />
              {fill === 'rainbow' && (
                <NumRow label="Cycle" help="How fast the colours move through it, in turns per second (minus runs the other way, 0 is still). Follows the timeline, so renders match." value={v.hueSpeed ?? 0} min={-1} max={1} step={0.01} digits={2} onChange={(hueSpeed) => onSet({ hueSpeed })} tools={k('hueSpeed')} />
              )}
            </>
          )}
        </Group>
        <button className="fx-more" onClick={() => setMore((m) => !m)}>
          <Icon name={more ? 'chevronDown' : 'chevronRight'} size={12} /> More
        </button>
        {more && (
          <Group title="Where it lands">
            {choice('Falls on', TARGETS, v.target, (target) => onSet({ target }))}
            <NumRow label="Reach" help="How far it shines (metres)" value={v.range} min={0.5} max={40} step={0.5} digits={1} unit=" m" limit={[0.5, 100]} onChange={(range) => onSet({ range })} tools={k('range')} />
            <NumRow label="Fades away" help="How much weaker it is far away: 0 = as strong far away as close by" value={v.falloff} min={0} max={1} step={0.01} digits={2} onChange={(falloff) => onSet({ falloff })} tools={k('falloff')} />
          </Group>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Aim lights
// ---------------------------------------------------------------------------

interface AimLight {
  id: number;
  name: string;
  type: string;
  target: number;
  bone: string;
  speed: number;
  provider: string;
}
interface AimState {
  lights: AimLight[];
  bones: string[];
  lightManager: boolean;
  useLightManager: boolean;
}
const BONE_LABEL: Record<string, string> = { body: 'Body', head: 'Head', chest: 'Chest', hips: 'Hips' };

/** Aim lights: the scene's aim state (which lights follow a character), for the Lighting list and editor. */
export function useAim() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const [st, setSt] = useState<AimState | null>(null);
  const load = useCallback(() => {
    call<AimState>('aim.list').then((r) => r && setSt(r));
  }, []);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, load, revision]);
  const set = async (args: Record<string, unknown>) => {
    if (typeof args.id === 'number') setSt((s) => s && { ...s, lights: s.lights.map((l) => (l.id === args.id ? ({ ...l, ...args } as AimLight) : l)) });
    try {
      setSt(await bridge.request<AimState>('aim.set', args));
    } catch (e) {
      toast((e as Error).message, 'error');
      load();
    }
  };
  return { st, set };
}
export type { AimState };

/** A spot or directional light keeps pointing at a character: who, which part, how quickly it turns. */
export function AimRows({ lightId, aim }: { lightId: number; aim: ReturnType<typeof useAim> }) {
  const nodes = useStore((s) => s.nodes);
  const charas = Object.values(nodes).filter((n) => n.type === 'Char');
  const { st, set } = aim;
  const l = st?.lights.find((x) => x.id === lightId);
  if (!st || !l) return null;
  return (
    <>
      <div className="fx-row">
        <label>
          Aim at
          <Help text="The light keeps pointing at a character while they move — a key light that follows the face. Not aimed puts it back where it was." />
        </label>
        <select className="input" value={l.target} onChange={(e) => set({ id: l.id, target: Number(e.target.value) })}>
          <option value={-1}>Not aimed</option>
          {charas.map((c) => (
            <option key={c.id} value={c.id}>
              {displayName(c)}
            </option>
          ))}
        </select>
        <span className="fx-tools" />
      </div>
      {l.target >= 0 && (
        <>
          <div className="fx-row">
            <label>Part</label>
            <div className="seg">
              {st.bones.map((b) => (
                <button key={b} className={l.bone === b ? 'on' : ''} onClick={() => set({ id: l.id, bone: b })}>
                  {BONE_LABEL[b] ?? b}
                </button>
              ))}
            </div>
            <span className="fx-tools" />
          </div>
          <NumRow label="Turn speed" help="How quickly the light turns to follow: low is a slow, smooth follow; high snaps to the part." value={l.speed} min={0.5} max={20} step={0.5} digits={1} onChange={(speed) => set({ id: l.id, speed })} />
        </>
      )}
      {st.lightManager && (
        <SwitchCard
          on={st.useLightManager}
          label="Use LightManager"
          help="LightManager is installed: it does the aiming for spot lights, saved in its own format. Off: Keyframe Studio aims every light."
          onChange={(v) => set({ useLightManager: v })}
        />
      )}
    </>
  );
}
