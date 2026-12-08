import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { bridge } from '../bridge/client';
import { toast, useStore } from '../state/store';
import { Help } from './Help';
import { Icon } from './Icon';
import { CheckRow } from './MenuBits';
import { NumberField } from './TopBar';
import { toggleGuides, useGuidesShowing } from './CameraToolsCards';
import { dropSelected } from '../lib/snapping';

type V3 = [number, number, number];

interface Target {
  kind: 'bone' | 'ik' | 'object' | 'accessory';
  id: number;
  index: number;
  label: string;
  pos: V3;
  rot: V3;
  scale: V3;
  canMove: boolean;
  canRotate: boolean;
  canScale: boolean;
}

interface GizmoState {
  overlays: { on: boolean; skeleton: boolean; ik: boolean; accessories: boolean; highlight: boolean; lights: boolean; cameras: boolean; focus: boolean; cameraRoute?: boolean; allCharacters: boolean; labels: boolean };
  gizmo: { on: boolean; world: boolean; snapMove: number; snapRot: number; snapScale: number; mode: number; reachFk?: boolean; surface?: boolean; align?: boolean; edges?: boolean };
  pick: { characters: boolean; accessories: boolean; items: boolean; lights: boolean; cameras: boolean };
  target: Target | null;
  dragging: boolean;
}

type Patch = { overlays?: Partial<GizmoState['overlays']>; gizmo?: Partial<GizmoState['gizmo']>; pick?: Partial<GizmoState['pick']> };

const SAVED = 'kf.viewportOverlays';
function saved(): Patch | null {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? 'null');
  } catch {
    return null;
  }
}
function remember(st: GizmoState) {
  try {
    const { mode: _m, ...gizmo } = st.gizmo; // Studio's own Move / Rotate / Scale mode isn't ours to restore
    localStorage.setItem(SAVED, JSON.stringify({ overlays: st.overlays, gizmo, pick: st.pick }));
  } catch {
    /* settings only */
  }
}

const KIND: Record<Target['kind'], string> = { bone: 'Bone', ik: 'IK target', object: 'Object', accessory: 'Accessory' };

/** Overlays & handles in Studio's view: one shared state for the toggles and the options. */
const useGz = create<{ st: GizmoState | null }>(() => ({ st: null }));

function setGz(patch: Patch) {
  const st = useGz.getState().st;
  if (!st) return;
  const next: GizmoState = {
    ...st,
    overlays: { ...st.overlays, ...patch.overlays },
    gizmo: { ...st.gizmo, ...patch.gizmo },
    pick: { ...st.pick, ...patch.pick },
  };
  useGz.setState({ st: next });
  remember(next);
  bridge
    .request<GizmoState>('gizmo.set', patch)
    .then((s) => useGz.setState({ st: s }))
    .catch((e) => toast((e as Error).message, 'error'));
}

/** Keeps the shared state in step with Studio (mount once). On connect it puts back the last choices. */
export function OverlaySync() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const restored = useRef(false);
  useEffect(() => {
    if (status !== 'open') {
      restored.current = false;
      return;
    }
    const s = saved();
    const first = !restored.current && s ? bridge.request<GizmoState>('gizmo.set', s) : bridge.request<GizmoState>('gizmo.get');
    restored.current = true;
    first.then((x) => useGz.setState({ st: x })).catch(() => useGz.setState({ st: null }));
  }, [status, revision]);
  useEffect(() => bridge.on('gizmo.target', (t) => { const st = useGz.getState().st; if (st) useGz.setState({ st: { ...st, target: (t as Target) ?? null } }); }), []);
  // Move / Rotate / Scale switched in Studio's view (click the handles' middle, or its mode chips)
  useEffect(() => bridge.on('gizmo.changed', (d) => useGz.setState({ st: d as GizmoState })), []);
  return null;
}

/** The Overlays toggle (an icon; the name is in the tooltip). */
export function OverlaysToggle() {
  const st = useGz((s) => s.st);
  if (!st) return null;
  const o = st.overlays;
  return (
    <button className={`btn icon ${o.on ? 'on' : ''}`} aria-pressed={o.on} title="Overlays" onClick={() => setGz({ overlays: { on: !o.on } })}>
      <Icon name="skeleton" size={15} />
    </button>
  );
}

/** The Handles toggle (an icon; the name is in the tooltip). */
export function HandlesToggle() {
  const st = useGz((s) => s.st);
  if (!st) return null;
  const g = st.gizmo;
  const t = st.target;
  return (
    <button className={`btn icon ${g.on ? 'on' : ''}`} aria-pressed={g.on} title={`Handles${t ? ` (${t.label})` : ''}`} onClick={() => setGz({ gizmo: { on: !g.on } })}>
      <Icon name="gizmo" size={15} />
      {g.on && t && <span className="vc-dot" />}
    </button>
  );
}

const MODES = [
  ['move', 'Move'],
  ['rotate', 'Rotate'],
  ['scale', 'Scale'],
] as const;

/** Move / Rotate / Scale on the bar; picking one turns the handles on. */
export function HandleModes() {
  const st = useGz((s) => s.st);
  if (!st) return null;
  const g = st.gizmo;
  return (
    <div className={`vc-modes ${g.on ? '' : 'off'}`} role="radiogroup" aria-label="Handles">
      {MODES.map(([icon, label], i) => (
        <button
          key={icon}
          role="radio"
          aria-checked={g.on && g.mode === i}
          className={`btn icon ${g.on && g.mode === i ? 'on' : ''}`}
          title={label}
          onClick={() => setGz({ gizmo: { mode: i, on: true } })}
        >
          <Icon name={icon} size={14} />
        </button>
      ))}
    </div>
  );
}

/** Handle settings, with the handles' target to type values into (the handles button's menu). */
export function HandlesOptions() {
  const st = useGz((s) => s.st);
  if (!st) return <div className="hint">Not connected to Studio</div>;
  const set = setGz;
  const g = st.gizmo;
  const t = st.target;
  return (
    <div className="vo-pop">
      {t && <TargetCard t={t} onChange={(next) => useGz.setState({ st: { ...st, target: next } })} />}
      <div className="menu-label">
        Handles
        <Help text="Ctrl snaps, Shift for fine control." />
      </div>
      <CheckRow on={g.on} label="Show handles" onChange={(v) => set({ gizmo: { on: v } })} />
      <div className="seg" role="radiogroup" aria-label="Handle mode">
        {MODES.map(([icon, label], i) => (
          <button key={icon} role="radio" aria-checked={g.on && g.mode === i} className={g.on && g.mode === i ? 'on' : ''} onClick={() => set({ gizmo: { mode: i, on: true } })}>
            {label}
          </button>
        ))}
      </div>
      <div className="seg">
        <button className={!g.world ? 'on' : ''} onClick={() => set({ gizmo: { world: false } })} title="Handles along the object's own axes">
          Local
        </button>
        <button className={g.world ? 'on' : ''} onClick={() => set({ gizmo: { world: true } })} title="Handles along the scene's axes">
          World
        </button>
      </div>
      <div className="vo-snaps">
        <span>Ctrl snaps</span>
        <NumberField value={g.snapMove} width={66} format={(v) => `${+v.toFixed(3)} m`} parse={num} onCommit={(v) => set({ gizmo: { snapMove: v } })} />
        <NumberField value={g.snapRot} width={54} format={(v) => `${+v.toFixed(1)}°`} parse={num} onCommit={(v) => set({ gizmo: { snapRot: v } })} />
        <NumberField value={g.snapScale} width={54} format={(v) => `×${+v.toFixed(2)}`} parse={num} onCommit={(v) => set({ gizmo: { snapScale: v } })} />
      </div>
      {g.reachFk !== undefined && <CheckRow on={g.reachFk} label="Drag a hand or foot to pose the limb" hint="The limb bends to reach and stays in FK" onChange={(v) => set({ gizmo: { reachFk: v } })} />}
      {g.surface !== undefined && (
        <>
          <div className="menu-sep" />
          <div className="menu-label">
            Snapping
            <Help text="Drag the handles' middle: the object lands on what's under the pointer. Alt flips surface snapping while you drag." />
          </div>
          <CheckRow on={!!g.surface} label="Snap to surfaces (Alt)" onChange={(v) => set({ gizmo: { surface: v } })} />
          <CheckRow on={!!g.align} label="Turn to match the surface" disabled={!g.surface} onChange={(v) => set({ gizmo: { align: v } })} />
          <CheckRow on={!!g.edges} label="Snap to edges" onChange={(v) => set({ gizmo: { edges: v } })} />
          <button className="btn solid vo-drop" onClick={async () => toast(await dropSelected(), 'info')} title="Ctrl B in Studio">
            Drop to the surface below
          </button>
        </>
      )}
    </div>
  );
}

/** Overlay settings and what a click can select (the overlays button's menu). */
export function OverlaysOptions() {
  const guidesOn = useGuidesShowing();
  const st = useGz((s) => s.st);
  if (!st) return <div className="hint">Not connected to Studio</div>;
  const set = setGz;
  const o = st.overlays;
  const row = (label: string, on: boolean, change: (v: boolean) => void, hint?: string) => <CheckRow on={on} label={label} hint={hint} onChange={change} />;
  return (
    <div className="vo-pop">
      <div className="menu-label">
        Overlays
        <Help text="Drawn in Studio's view, never in renders." />
      </div>
      <div className="vo-grid">
        {row('Skeleton', o.skeleton, (v) => set({ overlays: { skeleton: v, on: true } }))}
        {row('IK targets', o.ik, (v) => set({ overlays: { ik: v, on: true } }))}
        {row('Selection outline', o.highlight, (v) => set({ overlays: { highlight: v, on: true } }))}
        {row('Lights', o.lights, (v) => set({ overlays: { lights: v, on: true } }))}
        {row('Cameras', o.cameras, (v) => set({ overlays: { cameras: v, on: true } }))}
        {row('Accessories', o.accessories, (v) => set({ overlays: { accessories: v, on: true } }))}
        {row('Focus point', o.focus, (v) => set({ overlays: { focus: v, on: true } }), 'Where depth of field focuses')}
        {o.cameraRoute !== undefined && row('Camera route', o.cameraRoute, (v) => set({ overlays: { cameraRoute: v, on: true } }), "The camera's path over its keys")}
        {row('Names on hover', o.labels, (v) => set({ overlays: { labels: v } }))}
        {row('Frame guides (G)', guidesOn, () => toggleGuides(), 'Thirds, centre, safe areas')}
      </div>
      {row('Every character, not just the selected', o.allCharacters, (v) => set({ overlays: { allCharacters: v } }))}
      <div className="menu-sep" />
      <div className="menu-label">
        Click to select
        <Help text="What a click in Studio's view can select." />
      </div>
      <div className="ct-chips" style={{ margin: 0 }}>
        {(['characters', 'accessories', 'items', 'lights', 'cameras'] as const).map((k) => (
          <button key={k} className={`btn chip ${st.pick[k] ? 'on' : ''}`} onClick={() => set({ pick: { [k]: !st.pick[k] } })}>
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
    </div>
  );
}

function num(s: string): number | null {
  const n = Number(s.replace(',', '.').replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The handles' target, with its values to type in. */
function TargetCard({ t, onChange }: { t: Target; onChange: (t: Target) => void }) {
  const send = (patch: Partial<Pick<Target, 'pos' | 'rot' | 'scale'>>) =>
    bridge
      .request<Target>('gizmo.value', patch)
      .then((r) => r && onChange(r))
      .catch((e) => toast((e as Error).message, 'error'));
  const row = (label: string, key: 'pos' | 'rot' | 'scale', digits: number) => (
    <div className="vo-row">
      <span>{label}</span>
      {t[key].map((v, i) => (
        <NumberField
          key={i}
          value={v}
          width={62}
          format={(x) => (key === 'rot' ? normDeg(x) : x).toFixed(digits)}
          parse={(s) => {
            const n = Number(s.replace(',', '.'));
            return Number.isFinite(n) ? n : null;
          }}
          onCommit={(x) => {
            const next = [...t[key]] as V3;
            next[i] = x;
            send({ [key]: next });
          }}
        />
      ))}
    </div>
  );
  return (
    <div className="vo-card">
      <div className="vo-card-head">
        <b>{t.label}</b>
        <small>{KIND[t.kind]}</small>
      </div>
      <div className="vo-axes">
        <span />
        <i className="x">X</i>
        <i className="y">Y</i>
        <i className="z">Z</i>
      </div>
      {t.canMove && row('Move', 'pos', t.kind === 'accessory' ? 1 : 3)}
      {t.canRotate && row('Turn', 'rot', 1)}
      {t.canScale && row('Scale', 'scale', 2)}
    </div>
  );
}

/** 350° shows as -10°: a bone turned a little either way reads as a small number. */
const normDeg = (d: number) => {
  const x = ((d % 360) + 360) % 360;
  return x > 180 ? x - 360 : x;
};
