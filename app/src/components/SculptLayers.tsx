import { useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { editTimeline, liveTime, toast } from '../state/store';
import { JOINTS, JOINT_BY_NAME, REGIONS, restOf } from '../lib/poseJoints';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { ask } from './Dialogs';
import { NumRow, SwitchCard } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { PromptDialog, type PromptState } from './PromptDialog';

export type DriverKind = 'turn' | 'move' | 'clothes' | 'mouth' | 'eyes';
export interface LayerDriver {
  kind: DriverKind;
  slot: number;
  states: number;
  outfitOnly: number;
  joint: string;
  axis: number;
  sign: number;
  rest: number;
  from: number;
  to: number;
  smooth: boolean;
}
export interface SculptLayer {
  id: number;
  name: string;
  weight: number;
  mute: boolean;
  solo: boolean;
  driver: LayerDriver | null;
  /** what it shows at now (weight × its joint, mute / solo) */
  live: number;
  /** its joint's reading now */
  reading: number | null;
  parts: number;
}

/** A joint in words: "Right elbow". */
function jointWords(name: string): string {
  const d = JOINT_BY_NAME[name];
  if (!d) return name.replace(/^c[fm]_[jJ]_/, '').replace(/_/g, ' ');
  return d.side ? `${d.side === 'R' ? 'Right' : 'Left'} ${d.label[0].toLowerCase()}${d.label.slice(1)}` : d.label;
}

const KINDS: { id: DriverKind; label: string }[] = [
  { id: 'turn', label: 'A joint turning' },
  { id: 'move', label: 'A joint moving' },
  { id: 'clothes', label: 'A piece of clothing' },
  { id: 'mouth', label: 'The mouth opening' },
  { id: 'eyes', label: 'The eyes opening' },
];
const CLOTHES = ['Top', 'Bottom', 'Bra', 'Underwear', 'Gloves', 'Pantyhose', 'Socks', 'Indoor shoes', 'Outdoor shoes'];
const STATES = ['On', 'Half off', 'Half off (2)', 'Off'];
const OUTFITS = ['School uniform', 'Going home', 'PE', 'Swimsuit', 'Club', 'Casual', 'Sleeping'];

/** How undo works with the brush on: the same words on Sculpt and Wet. */
export const UNDO_KEYS = 'Undo and redo: Z and Y in Studio’s window while it’s on (Ctrl+Z there is Studio’s own), Ctrl+Z and Ctrl+Y here.';
/** The end of a confirmation for something that can be undone. */
export const UNDOABLE = 'Ctrl+Z here undoes this (so does Z in Studio’s window while the brush is on).';

/**
 * A slider (or colour picker) dragged against the bridge: every step of one drag carries the same drag id (one undo
 * step), the control shows the value as dragged, and only the answer to the drag's last step is applied — an older
 * answer arriving late would otherwise jump the control back mid-drag. `every` (ms) sends at most that often (the
 * last value always goes). Call `end` when the drag is over.
 */
export function useLiveDrag(onState: (s: unknown) => void) {
  const key = useRef<string | null>(null);
  const seq = useRef(0);
  const stash = useRef<{ n: number; ok: boolean; s: unknown } | null>(null);
  const timer = useRef<number | null>(null);
  const queued = useRef<(() => void) | null>(null);
  const [live, setLive] = useState<{ name: string; v: unknown } | null>(null);
  const answer = (n: number, ok: boolean, s: unknown) => {
    if (n !== seq.current) return; // a newer step is on its way
    if (key.current) stash.current = { n, ok, s }; // still dragging: kept for the end
    else {
      if (ok) onState(s);
      setLive(null);
    }
  };
  const step = (name: string, v: unknown, send: (drag: string) => Promise<unknown>, every = 0) => {
    if (!key.current) key.current = `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const k = key.current;
    setLive({ name, v });
    const go = () => {
      const n = ++seq.current;
      send(k).then(
        (s) => answer(n, true, s),
        (e) => {
          toast(String((e as Error)?.message ?? e), 'error');
          answer(n, false, null);
        },
      );
    };
    if (!every) return go();
    queued.current = go;
    if (timer.current == null)
      timer.current = window.setTimeout(() => {
        timer.current = null;
        const q = queued.current;
        queued.current = null;
        q?.();
      }, every);
  };
  const end = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    const q = queued.current;
    queued.current = null;
    q?.();
    key.current = null;
    const st = stash.current;
    stash.current = null;
    if (st && st.n === seq.current) {
      if (st.ok) onState(st.s);
      setLive(null);
    }
  };
  /** what the control shows: the dragged value while this one is being dragged */
  const value = <T,>(name: string, v: T): T => (live && live.name === name ? (live.v as T) : v);
  return { step, end, value };
}

/** The joints a layer can follow (no fingers or toes: the body's big joints). */
const DRIVER_JOINTS = JOINTS.filter((j) => !/thumb|index|middle|ring|little|toes/.test(j.name));

/**
 * Character › Sculpt › Layers: each fix its own layer. Strokes go into the picked layer; each has a weight, mute and
 * solo, can follow a joint (it comes in as the joint bends) and can be keyed on the timeline.
 */
export function SculptLayers({ id, layers, active, onState, isChara = true }: { id: number; layers: SculptLayer[]; active: number; onState: (s: unknown) => void; isChara?: boolean }) {
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const lv = useLiveDrag(onState);

  const op = async (args: Record<string, unknown>) => {
    try {
      onState(await bridge.request('shape.layer', { id, ...args }));
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  const cur = layers.find((l) => l.id === active) ?? null;
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  const keyWeight = async (l: SculptLayer) => {
    const t = liveTime();
    const r = await editTimeline<number>('timeline.addTrack', { owner: 'Keyframe Studio', model: 'shape.weight', oci: id, param: String(l.id), keyAt: t });
    if (r != null) toast(`Keyed “${l.name}” at ${t.toFixed(2)} s`, 'done');
  };

  const driver = cur?.driver ?? null;
  const dj = driver ? JOINT_BY_NAME[driver.joint] : undefined;
  const setDriver = (patch: Partial<LayerDriver> | null, extra?: Record<string, unknown>) => {
    if (!cur) return;
    if (patch === null) return void op({ op: 'driver', layer: cur.id, driver: null });
    void op({ op: 'driver', layer: cur.id, driver: patch, ...extra });
  };
  /** From / To dragged: one undo step per drag */
  const dragDriver = (field: 'from' | 'to', v: number) => {
    if (!cur) return;
    const layer = cur.id;
    lv.step(field, v, (drag) => bridge.request('shape.layer', { id, op: 'driver', layer, driver: { [field]: v }, drag }));
  };
  const pickJoint = (name: string, kind: DriverKind = driver?.kind === 'move' ? 'move' : 'turn') => {
    const d = JOINT_BY_NAME[name];
    const a = d?.axes[0];
    if (!d || !a) return;
    if (kind === 'move') setDriver({ kind, joint: name, axis: 1, sign: 1, rest: 0, smooth: true });
    else setDriver({ kind, joint: name, axis: a.axis, sign: a.sign, rest: restOf(name)[a.axis] ?? 0, from: 0, to: 90, smooth: true });
  };
  // the From / To fields for each kind: degrees, a distance, or a percentage
  const range =
    driver?.kind === 'move'
      ? { min: -1, max: 1, step: 0.005, digits: 3, unit: '' }
      : driver?.kind === 'mouth' || driver?.kind === 'eyes'
        ? { min: 0, max: 100, step: 1, digits: 0, unit: '%' }
        : { min: -180, max: 180, step: 1, digits: 0, unit: '°' };
  const what = driver?.kind === 'mouth' ? 'Mouth' : driver?.kind === 'eyes' ? 'Eyes' : driver ? jointWords(driver.joint) : '';

  return (
    <section className="pe-card sculpt-panel sculpt-layers" aria-label="Layers">
      <div className="sculpt-panel-head">
        <b>Layers</b>
        <Help text="Each fix in its own layer: strokes go into the picked one. A layer's weight fades it in or out; the eye hides it, S shows it alone. A layer can follow a joint, so it comes in only as that joint bends, and its weight can be keyed on the timeline." />
        <span className="spacer" />
        <button className="btn small solid" onClick={() => void op({ op: 'add' })}>
          <Icon name="plus" size={11} /> New layer
        </button>
      </div>
      {layers.length === 0 ? (
        <p className="sculpt-empty">No layers yet: the first stroke makes one.</p>
      ) : (
        <div className="sculpt-layer-list" role="listbox" aria-label="Layers">
          {layers.map((l) => (
            <div key={l.id} className={`sculpt-layer ${l.id === active ? 'on' : ''}`} role="option" aria-selected={l.id === active} onClick={() => l.id !== active && void op({ op: 'activate', layer: l.id })}>
              <button
                className={`btn icon ${l.mute ? '' : 'on'}`}
                title={l.mute ? 'Hidden: click to show' : 'Shown: click to hide'}
                aria-label={l.mute ? 'Show the layer' : 'Hide the layer'}
                onClick={(e) => {
                  e.stopPropagation();
                  void op({ op: 'set', layer: l.id, mute: !l.mute });
                }}
              >
                <Icon name={l.mute ? 'eyeOff' : 'eye'} size={12} />
              </button>
              <span className="sculpt-layer-name">
                {l.name}
                {l.driver && <small> · {l.driver.kind === 'clothes' ? CLOTHES[l.driver.slot] : l.driver.kind === 'mouth' ? 'Mouth' : l.driver.kind === 'eyes' ? 'Eyes' : jointWords(l.driver.joint)}</small>}
              </span>
              <span className="sculpt-layer-live" title="What it shows at now">
                {pct(l.live)}
              </span>
              <button
                className={`btn icon sculpt-solo ${l.solo ? 'on' : ''}`}
                title={l.solo ? 'Shown alone: click for all layers' : 'Show this layer alone'}
                aria-label="Solo"
                onClick={(e) => {
                  e.stopPropagation();
                  void op({ op: 'set', layer: l.id, solo: !l.solo });
                }}
              >
                S
              </button>
            </div>
          ))}
        </div>
      )}

      {cur && (
        <div className="sculpt-layer-editor">
          <div className="sculpt-layer-head">
            <b>{cur.name}</b>
            <span className="sub">{cur.parts} part{cur.parts === 1 ? '' : 's'}</span>
            <span className="spacer" />
            <button className="btn icon solid" title="Key this layer's weight at the playhead (a timeline track)" aria-label="Key the weight" onClick={() => void keyWeight(cur)}>
              <Icon name="key" size={11} />
            </button>
            <button
              className="btn icon solid"
              title="Rename, mirror, merge, delete"
              aria-label="More for this layer"
              onClick={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4 });
              }}
            >
              <Icon name="more" size={12} />
            </button>
          </div>
          <NumRow
            label="Weight"
            value={lv.value('weight', Math.round(cur.weight * 100))}
            min={0}
            max={100}
            step={1}
            digits={0}
            unit="%"
            onChange={(v) => {
              const layer = cur.id;
              lv.step('weight', v, (drag) => bridge.request('shape.layer', { id, op: 'set', layer, weight: v / 100, drag }));
            }}
            onCommit={lv.end}
          />

          {/* ---- following a joint (characters only) */}
          {isChara && (
          <div className="sculpt-driver">
            <div className="sculpt-driver-head">
              <h4>Comes in with</h4>
              <Help text="Instead of a fixed weight, the layer can follow something: a joint turning or moving (none of it at From, all of it at To; pose it and press Now to take the value), a piece of clothing (shown while it's in the states you pick: a stockings squeeze that goes when they come off), or the mouth or eyes opening (%). Sculpt a fix for a bent elbow with the elbow bent: it shows only when it's needed." />
              <span className="spacer" />
              <select
                className="input sculpt-kind"
                aria-label="What the layer follows"
                value={driver?.kind ?? ''}
                onChange={(e) => {
                  const k = e.target.value as DriverKind | '';
                  if (!k) return setDriver(null);
                  if ((k === 'turn' || k === 'move') && !driver?.joint) return pickJoint('cf_j_forearm01_R', k);
                  setDriver({ kind: k, ...(k === 'clothes' ? { slot: driver?.slot ?? 5, states: driver?.states ?? 1, smooth: false } : {}) });
                }}
              >
                <option value="">Nothing (its weight)</option>
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            {driver && driver.kind === 'clothes' && (
              <>
                <div className="fx-row">
                  <label>Piece</label>
                  <select className="input" value={driver.slot} onChange={(e) => setDriver({ slot: Number(e.target.value) })} aria-label="Piece of clothing">
                    {CLOTHES.map((c, i) => (
                      <option key={c} value={i}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <span className="fx-tools" />
                </div>
                <div className="fx-row">
                  <label>Shown while</label>
                  <span className="sculpt-states">
                    {STATES.map((name, i) => (
                      <button key={name} className={`btn small solid ${driver.states & (1 << i) ? 'on' : ''}`} aria-pressed={!!(driver.states & (1 << i))} onClick={() => setDriver({ states: driver.states ^ (1 << i) })}>
                        {name}
                      </button>
                    ))}
                  </span>
                  <span className="fx-tools" />
                </div>
                <div className="fx-row">
                  <label>Outfit</label>
                  <select className="input" value={driver.outfitOnly} onChange={(e) => setDriver({ outfitOnly: Number(e.target.value) })} aria-label="Only in this outfit">
                    <option value={-1}>Any outfit</option>
                    {OUTFITS.map((o, i) => (
                      <option key={o} value={i}>
                        Only in {o}
                      </option>
                    ))}
                  </select>
                  <span className="fx-tools" />
                </div>
                <span className="sculpt-reading">Layer at {pct(cur.live)} now</span>
              </>
            )}
            {driver && driver.kind !== 'clothes' && (
              <>
                {(driver.kind === 'turn' || driver.kind === 'move') && (
                <div className="fx-row">
                  <label>Joint</label>
                  <select className="input" value={driver.joint} onChange={(e) => pickJoint(e.target.value)} aria-label="Joint">
                    {REGIONS.map((r) => (
                      <optgroup key={r.id} label={r.label}>
                        {DRIVER_JOINTS.filter((j) => j.region === r.id).map((j) => (
                          <option key={j.name} value={j.name}>
                            {jointWords(j.name)}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <span className="fx-tools" />
                </div>
                )}
                {driver.kind === 'move' && (
                  <div className="seg sculpt-axes" role="group" aria-label="Which way">
                    {['Sideways (X)', 'Up (Y)', 'Forward (Z)'].map((label, k) => (
                      <button key={label} className={driver.axis === k ? 'on' : ''} onClick={() => setDriver({ axis: k, sign: 1, rest: 0 })}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                {driver.kind === 'turn' && dj && dj.axes.length > 1 && (
                  <div className="seg sculpt-axes" role="group" aria-label="Which turn">
                    {dj.axes.map((a) => (
                      <button key={a.label} className={driver.axis === a.axis ? 'on' : ''} onClick={() => setDriver({ axis: a.axis, sign: a.sign, rest: restOf(driver.joint)[a.axis] ?? 0 })}>
                        {a.label}
                      </button>
                    ))}
                  </div>
                )}
                <NumRow
                  label="From"
                  value={lv.value('from', driver.from)}
                  min={range.min}
                  max={range.max}
                  step={range.step}
                  digits={range.digits}
                  unit={range.unit}
                  tools={
                    <span className="fx-tools">
                      <button className="btn small solid" title="The joint's angle now" onClick={() => setDriver({}, { fromPose: true })}>
                        Now
                      </button>
                    </span>
                  }
                  onChange={(v) => dragDriver('from', v)}
                  onCommit={lv.end}
                />
                <NumRow
                  label="To"
                  value={lv.value('to', driver.to)}
                  min={range.min}
                  max={range.max}
                  step={range.step}
                  digits={range.digits}
                  unit={range.unit}
                  tools={
                    <span className="fx-tools">
                      <button className="btn small solid" title="The joint's angle now" onClick={() => setDriver({}, { toPose: true })}>
                        Now
                      </button>
                    </span>
                  }
                  onChange={(v) => dragDriver('to', v)}
                  onCommit={lv.end}
                />
                <div className="sculpt-switches">
                  <SwitchCard on={driver.smooth} label="Ease" help="Ease in and out between From and To, instead of a straight line." onChange={(v) => setDriver({ smooth: v })} />
                  <span className="sculpt-reading">
                    {cur.reading != null ? `${what} now: ${range.digits ? cur.reading.toFixed(range.digits) : Math.round(cur.reading)}${range.unit} · layer at ${pct(cur.live)}` : 'That isn\u2019t on this character'}
                  </span>
                </div>
              </>
            )}
          </div>
          )}
        </div>
      )}

      {menu && cur && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { header: true, label: cur.name },
            {
              label: 'Rename…',
              action: () => setPrompt({ title: 'Rename the layer', value: cur.name, placeholder: 'Shoulder fix', ok: (v) => v.trim() && void op({ op: 'rename', layer: cur.id, name: v.trim() }) }),
            },
            { label: 'Copy the left side to the right', action: () => void op({ op: 'mirror', layer: cur.id, from: 'left' }) },
            { label: 'Copy the right side to the left', action: () => void op({ op: 'mirror', layer: cur.id, from: 'right' }) },
            ...(layers.length > 1
              ? ([{ sep: true }, { header: true, label: 'Merge into' }, ...layers.filter((l) => l.id !== cur.id).map((l) => ({ label: l.name, action: () => void op({ op: 'merge', layer: cur.id, into: l.id }) }))] as MenuItem[])
              : []),
            { sep: true },
            {
              label: 'Delete',
              danger: true,
              action: async () => {
                if (await ask(`Delete the layer \u201c${cur.name}\u201d?\n\nIts sculpting goes with it. ${UNDOABLE}`)) void op({ op: 'delete', layer: cur.id });
              },
            },
          ]}
        />
      )}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </section>
  );
}
