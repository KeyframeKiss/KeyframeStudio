import { useEffect } from 'react';
import { RangeNumber } from './DragNumber';
import { create } from 'zustand';
import { bridge } from '../bridge/client';
import { toast, useStore } from '../state/store';
import { Help } from './Help';
import { Icon } from './Icon';
import { CheckRow } from './MenuBits';
import { NumberField } from './TopBar';

interface VpState {
  paths: boolean;
  pathsCamera: boolean;
  pathsBody: boolean;
  pathsBones: string;
  pathsDrawn: number;
  pathsBaking: boolean;
  /** why nothing is drawn (empty when paths show) */
  pathsNote: string;
  ghosts: boolean;
  ghostsAuto: boolean;
  ghostCount: number;
  ghostMode: 'keys' | 'step';
  ghostStep: number;
  ghostOpacity: number;
}

/** Motion paths + onion skin in Studio's view: one shared state for the toggles and the options. */
const useVp = create<{ st: VpState | null }>(() => ({ st: null }));

function setVp(patch: Partial<VpState>) {
  const st = useVp.getState().st;
  if (!st) return;
  useVp.setState({ st: { ...st, ...patch } });
  bridge
    .request<VpState>('viewport.set', patch)
    .then((s) => useVp.setState({ st: s }))
    .catch((e) => toast((e as Error).message, 'error'));
}

const read = () =>
  bridge
    .request<VpState>('viewport.get')
    .then((s) => useVp.setState({ st: s }))
    .catch(() => useVp.setState({ st: null }));

/** Keeps the shared state in step with Studio (mount once). */
export function PathsGhostsSync() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const st = useVp((s) => s.st);
  // re-read on every scene/timeline refresh: the plugin's state can change outside this window
  useEffect(() => {
    if (status === 'open') read();
  }, [status, revision]);
  // body paths are traced in the background: Studio says when they're drawn
  useEffect(() => bridge.on('viewport.changed', (d) => useVp.setState({ st: d as VpState })), []);
  // while paths are on but empty, re-read now and then (selection changes in Studio don't bump the revision)
  const empty = !!st?.paths && !!st.pathsNote;
  useEffect(() => {
    if (!empty || status !== 'open') return;
    const h = window.setInterval(read, 1500);
    return () => window.clearInterval(h);
  }, [empty, status]);
  return null;
}

/** The Motion paths toggle (an icon; the name is in the tooltip). */
export function PathsToggle() {
  const st = useVp((s) => s.st);
  if (!st) return null;
  const empty = !!st.paths && !!st.pathsNote;
  return (
    <button
      className={`btn icon ${st.paths ? 'on' : ''} ${empty ? 'paths-empty' : ''}`}
      title={empty ? `Motion paths: ${st.pathsNote}` : 'Motion paths'}
      aria-pressed={st.paths}
      onClick={() => {
        const on = !st.paths;
        setVp({ paths: on });
        // say right away when there'll be nothing to see
        if (on)
          window.setTimeout(
            () =>
              bridge
                .request<VpState>('viewport.get')
                .then((v) => {
                  useVp.setState({ st: v });
                  if (v.pathsNote && !v.pathsBaking) toast(`Paths: ${v.pathsNote}`, 'info');
                })
                .catch(() => {}),
            700,
          );
      }}
    >
      <Icon name="paths" size={15} />
      {empty && !st.pathsBaking && <span className="paths-dot" />}
    </button>
  );
}

/** The Ghosts toggle (an icon; the name is in the tooltip). */
export function GhostsToggle() {
  const st = useVp((s) => s.st);
  const pending = useStore((s) => s.pending);
  if (!st) return null;
  return (
    <button
      className={`btn icon ${st.ghosts ? 'on' : ''}`}
      title={`Ghosts${st.ghosts && pending ? ', paused for unkeyed changes' : ''}`}
      aria-pressed={st.ghosts}
      onClick={() => setVp({ ghosts: !st.ghosts })}
    >
      <Icon name="ghost" size={15} />
    </button>
  );
}

/** Motion paths settings (the paths button's menu). */
export function PathsOptions() {
  const st = useVp((s) => s.st);
  if (!st) return <div className="hint">Not connected to Studio</div>;
  const set = setVp;
  return (
    <div className="vo-pop">
      <div className="menu-label">
        Motion paths
        <Help text="Where things travel over the timeline." />
      </div>
      <CheckRow on={st.paths} label="Show paths" onChange={(v) => set({ paths: v })} />
      {st.paths && st.pathsNote && <div className="paths-note">{st.pathsNote}</div>}
      <CheckRow on={st.pathsBody} label="Characters' body" onChange={(v) => set({ pathsBody: v })} />
      {st.pathsBody && (
        <div className="seg vo-indent">
          {(['hands', 'feet', 'head'] as const).map((b) => {
            const on = st.pathsBones.split(',').includes(b);
            return (
              <button
                key={b}
                className={on ? 'on' : ''}
                onClick={() =>
                  set({
                    pathsBones: (['hands', 'feet', 'head'] as const).filter((x) => (x === b ? !on : st.pathsBones.split(',').includes(x))).join(','),
                  })
                }
              >
                {b[0].toUpperCase() + b.slice(1)}
              </button>
            );
          })}
        </div>
      )}
      <CheckRow on={st.pathsCamera} label="Camera target" onChange={(v) => set({ pathsCamera: v })} />
    </div>
  );
}

/** Ghosts (onion skin) settings (the ghosts button's menu). */
export function GhostsOptions() {
  const st = useVp((s) => s.st);
  if (!st) return <div className="hint">Not connected to Studio</div>;
  const set = setVp;
  return (
    <div className="vo-pop">
      <div className="menu-label">
        Ghosts
        <Help text="See-through copies at nearby keys. Blue before, orange after." />
      </div>
      <CheckRow on={st.ghosts} label="Show ghosts" onChange={(v) => set({ ghosts: v })} />
      <div className="seg">
        <button className={st.ghostMode === 'keys' ? 'on' : ''} onClick={() => set({ ghostMode: 'keys' })}>
          At keys
        </button>
        <button className={st.ghostMode === 'step' ? 'on' : ''} onClick={() => set({ ghostMode: 'step' })}>
          Every…
        </button>
      </div>
      {st.ghostMode === 'step' && (
        <div className="vc-num-row">
          Step
          <span className="vo-inline">
            <NumberField
              value={st.ghostStep}
              width={70}
              format={(v) => v.toFixed(2) + ' s'}
              parse={(t) => {
                const n = Number(t.replace(',', '.').replace(/s$/i, '').trim());
                return Number.isFinite(n) && n > 0 ? Math.max(0.02, n) : null;
              }}
              onCommit={(v) => set({ ghostStep: v })}
            />
          </span>
        </div>
      )}
      <div className="vc-num-row">
        Each side
        <RangeNumber value={st.ghostCount} min={1} max={5} step={1} digits={0} label="Ghosts each side" onChange={(v) => set({ ghostCount: Math.round(v) })} />
      </div>
      <div className="vc-num-row">
        Opacity
        <RangeNumber value={st.ghostOpacity} min={0.05} max={0.8} step={0.01} label="Ghost opacity" onChange={(v) => set({ ghostOpacity: v })} />
      </div>
      <CheckRow on={st.ghostsAuto} label="Update automatically" onChange={(v) => set({ ghostsAuto: v })} />
      <button
        className="btn solid"
        onClick={() =>
          bridge
            .request('viewport.refreshGhosts')
            .then(() => toast('Ghosts updated'))
            .catch((e) => toast((e as Error).message, 'error'))
        }
      >
        Update ghosts now
      </button>
    </div>
  );
}
