import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { bridge } from '../bridge/client';
import { toast, useStore } from '../state/store';
import { Help } from './Help';
import { Icon } from './Icon';
import { NumberField } from './TopBar';
import { toggleGuides, useGuidesShowing } from './CameraToolsCards';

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
  gizmo: { on: boolean; world: boolean; snapMove: number; snapRot: number; snapScale: number; mode: number; reachFk?: boolean };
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

/** The Overlays and Handles toggles (icons; the names are in the tooltips). */
export function OverlayToggles() {
  const st = useGz((s) => s.st);
  if (!st) return null;
  const o = st.overlays;
  const g = st.gizmo;
  const t = st.target;
  return (
    <>
      <button
        className={`btn icon ${o.on ? 'on' : ''}`}
        aria-pressed={o.on}
        title="Overlays"
        onClick={() => setGz({ overlays: { on: !o.on } })}
      >
        <Icon name="skeleton" size={15} />
      </button>
      <button
        className={`btn icon ${g.on ? 'on' : ''}`}
        aria-pressed={g.on}
        title={`Handles${t ? ` (${t.label})` : ''}`}
        onClick={() => setGz({ gizmo: { on: !g.on } })}
      >
        <Icon name="gizmo" size={15} />
        {g.on && t && <span className="vc-dot" />}
      </button>
    </>
  );
}

/** Overlay & handle settings, with the handles' target to type values into (in the view options popover). */
export function OverlayOptions() {
  const guidesOn = useGuidesShowing();
  const st = useGz((s) => s.st);
  if (!st) return <div className="hint">Not connected to Studio</div>;
  const set = setGz;
  const o = st.overlays;
  const g = st.gizmo;
  const t = st.target;
  const setSt = (next: GizmoState) => useGz.setState({ st: next });

  const check = (label: string, on: boolean, change: (v: boolean) => void, hint?: string) => (
    <label className="vo-check" title={hint}>
      <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );

  return (
    <div className="vo-pop">
      {t && <TargetCard t={t} onChange={(next) => setSt({ ...st, target: next })} />}

      <div className="menu-label">
        Handles
        <Help text="Ctrl snaps, Shift for fine control." />
      </div>
      <div className="seg">
        {(['Move', 'Rotate', 'Scale'] as const).map((m, i) => (
          <button key={m} className={g.mode === i ? 'on' : ''} onClick={() => set({ gizmo: { mode: i, on: true } })}>
            {m}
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
      {g.reachFk !== undefined &&
        check(
          'Drag a hand or foot to pose the limb',
          g.reachFk,
          (v) => set({ gizmo: { reachFk: v } }),
          'The limb bends to reach and stays in FK',
        )}

      <div className="menu-sep" />
      <div className="menu-label">
        Overlays
        <Help text="Drawn in Studio's view, never in renders." />
      </div>
      <div className="vo-grid">
        {check('Skeleton', o.skeleton, (v) => set({ overlays: { skeleton: v, on: true } }))}
        {check('IK targets', o.ik, (v) => set({ overlays: { ik: v, on: true } }))}
        {check('Selection outline', o.highlight, (v) => set({ overlays: { highlight: v, on: true } }))}
        {check('Lights', o.lights, (v) => set({ overlays: { lights: v, on: true } }))}
        {check('Cameras', o.cameras, (v) => set({ overlays: { cameras: v, on: true } }))}
        {check('Accessories', o.accessories, (v) => set({ overlays: { accessories: v, on: true } }))}
        {check('Focus point', o.focus, (v) => set({ overlays: { focus: v, on: true } }), 'Where depth of field focuses')}
        {o.cameraRoute !== undefined && check('Camera route', o.cameraRoute, (v) => set({ overlays: { cameraRoute: v, on: true } }), 'The camera\'s path over its keys')}
        {check('Names on hover', o.labels, (v) => set({ overlays: { labels: v } }))}
      </div>
      {check('Every character, not just the selected', o.allCharacters, (v) => set({ overlays: { allCharacters: v } }))}
      {check('Frame guides (G)', guidesOn, () => toggleGuides(), 'Thirds, centre, safe areas')}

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
