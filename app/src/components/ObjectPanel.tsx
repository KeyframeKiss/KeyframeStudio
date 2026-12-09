import { useCallback, useEffect, useRef, useState } from 'react';
import { Help } from './Help';
import { ItemSection, type ItemState } from './ItemPanel';
import { bridge } from '../bridge/client';
import { displayName, setNodeVisible, toast, useStore } from '../state/store';
import { Num, Vec } from './AbmxSection';
import { Slider } from './CharacterPanel';
import { ColorInput, Switch } from './LookPanel';
import { TypeIcon } from './Icon';
import { ArrangeSection, CopyPaste } from './ArrangeSection';

type V3 = [number, number, number];
type RGBA = [number, number, number, number];
interface ObjState {
  id: number;
  type: string;
  name: string;
  transform?: { pos: V3; rot: V3; scale: V3; canPos: boolean; canRot: boolean; canScale: boolean };
  item?: ItemState;
  light?: { kind: string; color: RGBA; intensity: number; range: number; spotAngle: number; shadow: boolean; enable: boolean; hasRange: boolean; hasSpot: boolean };
  folder?: { name: string };
  camera?: { name: string; active: boolean };
}


/** Deep-merge a patch: objects merge, arrays merge element-wise (null = keep), primitives replace. */
function mergePatch(base: unknown, patch: unknown): unknown {
  if (Array.isArray(patch)) {
    const b = Array.isArray(base) ? [...base] : [];
    patch.forEach((v, i) => {
      if (v !== null && v !== undefined) b[i] = mergePatch(b[i], v);
    });
    return b;
  }
  if (patch && typeof patch === 'object') {
    const b: Record<string, unknown> = base && typeof base === 'object' && !Array.isArray(base) ? { ...(base as Record<string, unknown>) } : {};
    for (const [k, v] of Object.entries(patch as Record<string, unknown>)) b[k] = mergePatch(b[k], v);
    return b;
  }
  return patch;
}

/** Transform, name, colors, light… of the selected object. `bare`: the name row is shown by the panel around it. */
export function ObjectPanel({ bare, noLight }: { bare?: boolean; noLight?: boolean } = {}) {
  const selection = useStore((s) => s.studioSelection);
  const nodes = useStore((s) => s.nodes);
  const revision = useStore((s) => s.revision);
  const ids = selection.filter((id) => id >= 0 && nodes[id] && nodes[id].type !== 'node');
  const primary = ids[0];
  const [st, setSt] = useState<ObjState | null>(null);

  const want = useRef(primary);
  want.current = primary;
  const lastEdit = useRef(-1e9); // "long ago" (performance.now() starts at 0 when the page loads)
  useEffect(() => {
    lastEdit.current = -1e9; // another object: read it at once
  }, [primary]);
  const refresh = useCallback(() => {
    if (primary == null) return setSt(null);
    const id = primary;
    bridge
      .request<ObjState>('object.get', { id })
      .then((r) => want.current === id && performance.now() - lastEdit.current > 800 && setSt(r))
      .catch(() => want.current === id && setSt(null));
  }, [primary]);
  useEffect(refresh, [refresh, revision]);

  // While the user drags in Studio, keep transform numbers live (paused while editing here).
  useEffect(() => {
    if (primary == null) return;
    const h = window.setInterval(refresh, 700);
    return () => window.clearInterval(h);
  }, [primary, refresh]);

  const refreshNow = () => {
    lastEdit.current = -1e9;
    refresh();
  };

  // Slider drags: apply locally at once, send merged patches at most once per frame (live in Studio).
  const pending = useRef<Record<string, unknown> | null>(null);
  const raf = useRef(0);
  const send = (patch: Record<string, unknown>, mergeLocal = true) => {
    lastEdit.current = performance.now();
    if (mergeLocal) setSt((cur) => (cur ? (mergePatch(cur, patch) as ObjState) : cur));
    pending.current = mergePatch(pending.current ?? {}, patch) as Record<string, unknown>;
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const p = pending.current;
      pending.current = null;
      if (!p) return;
      bridge
        .request<ObjState>('object.set', { ids, ...p })
        .then((r) => typeof r === 'object' && r.id === want.current && !pending.current && performance.now() - lastEdit.current > 150 && setSt(r))
        .catch((e) => toast((e as Error).message, 'error'));
    });
  };

  if (primary == null || st?.id !== primary) {
    return (
      <div className="panel-body">
        <div className="empty">
          <strong>No object selected</strong>
        </div>
      </div>
    );
  }

  /** Only the axis the user touched goes to the plugin, so multi-selections keep their own positions. */
  const axisPatch = (field: 'pos' | 'rot' | 'scale', prev: V3, next: V3) => {
    const patch = next.map((v, i) => (Math.abs(v - prev[i]) > 1e-7 ? v : null));
    setSt((s) => (s && s.transform ? { ...s, transform: { ...s.transform, [field]: next } } : s));
    send({ [field]: patch });
  };

  const tr = st.transform;
  const multi = ids.length > 1;
  const node = nodes[primary];

  return (
    <div className="panel-body">
      {!bare && (
        <div className="section" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <TypeIcon type={st.type} sex={node?.sex} />
          <b style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName(node ?? { name: st.name })}</b>
          {multi && <span className="kbd">+{ids.length - 1} more</span>}
        </div>
      )}

      {tr && (
        <div className="section">
          <h3>
            Transform
            <Help text="Drag a number to scrub, click to type." />
          </h3>
          <div style={{ display: 'grid', gap: 6 }}>
            {tr.canPos && <Vec label="Position" v={tr.pos} step={0.01} onChange={(v) => axisPatch('pos', tr.pos, v)} />}
            {tr.canRot && <Vec label="Rotation" v={tr.rot} step={0.5} onChange={(v) => axisPatch('rot', tr.rot, v)} />}
            {tr.canScale && <Vec label="Scale" v={tr.scale} step={0.01} onChange={(v) => axisPatch('scale', tr.scale, v)} />}
          </div>
          <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
            {tr.canPos && (
              <button className="btn solid" style={{ flex: 1, height: 24, fontSize: 11 }} onClick={() => send({ pos: [0, 0, 0] })}>
                Reset position
              </button>
            )}
            {tr.canRot && (
              <button className="btn solid" style={{ flex: 1, height: 24, fontSize: 11 }} onClick={() => send({ rot: [0, 0, 0] })}>
                Reset rotation
              </button>
            )}
            {tr.canScale && (
              <button className="btn solid" style={{ flex: 1, height: 24, fontSize: 11 }} onClick={() => send({ scale: [1, 1, 1] })}>
                Reset scale
              </button>
            )}
          </div>
          <CopyPaste id={primary} ids={ids} tr={tr} onDone={refreshNow} />
        </div>
      )}
      {multi && <ArrangeSection ids={ids} onDone={refreshNow} />}

      {(st.folder || st.camera) && (
        <div className="section">
          <h3>Name</h3>
          <input
            className="input search"
            key={st.id}
            defaultValue={st.folder?.name ?? st.camera?.name}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            onBlur={(e) => e.target.value !== (st.folder?.name ?? st.camera?.name) && send({ name: e.target.value })}
          />
        </div>
      )}

      {st.camera && (
        <div className="section">
          <h3>Camera</h3>
          <button className={`btn solid ${st.camera.active ? 'on' : ''}`} style={{ width: '100%' }} onClick={() => send({ cameraActive: !st.camera!.active })}>
            {st.camera.active ? 'Stop viewing' : 'View through this camera'}
          </button>
        </div>
      )}

      {st.light && !noLight && (
        <div className="section">
          <h3>
            Light <span className="spacer" />
            <span style={{ textTransform: 'none', letterSpacing: 0, color: 'var(--text-3)' }}>{st.light.kind}</span>
          </h3>
          <div className="kv">
            <label>On</label>
            <div>
              <Switch on={st.light.enable && node?.visible !== false} onChange={(v) => (setNodeVisible(st.id, v), v && send({ light: { enable: true } }))} label="Light on" />
            </div>
            <label>Colour</label>
            <ColorInput value={st.light.color} onChange={(c) => send({ light: { color: c } })} />
            <label>Strength</label>
            <Slider value={st.light.intensity} min={0} max={2} step={0.01} onChange={(v) => { setSt({ ...st, light: { ...st.light!, intensity: v } }); send({ light: { intensity: v } }); }} />
            {st.light.hasRange && (
              <>
                <label>Reach</label>
                <div style={{ display: 'flex', gap: 4 }}>
                  <Num v={st.light.range} step={0.1} onChange={(v) => { setSt({ ...st, light: { ...st.light!, range: v } }); send({ light: { range: v } }); }} />
                </div>
              </>
            )}
            {st.light.hasSpot && (
              <>
                <label>Cone</label>
                <Slider value={st.light.spotAngle} min={1} max={179} step={1} onChange={(v) => { setSt({ ...st, light: { ...st.light!, spotAngle: v } }); send({ light: { spotAngle: v } }); }} />
              </>
            )}
            <label>Shadows</label>
            <div>
              <Switch on={st.light.shadow} onChange={(shadow) => send({ light: { shadow } })} label="Shadows" />
            </div>
          </div>
        </div>
      )}

      {st.item && (
        <ItemSection
          id={st.id}
          item={st.item}
          edit={(patch, local) => {
            if (local) setSt((s) => (s && s.item ? { ...s, item: local(s.item) } : s));
            send({ item: patch }, false);
          }}
        />
      )}
    </div>
  );
}
