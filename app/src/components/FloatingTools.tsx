import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import type { SceneData, SceneNode } from '../bridge/types';
import { displayName } from '../state/store';
import { saveToolsTab, TAB_KEY, toolsTab, type ToolsTab } from '../lib/floatingTools';
import { setStudioUi } from '../state/studioUi';
import { Slide, Toggle } from './FloatingBits';
import { FloatingCamera } from './FloatingCamera';
import { Icon } from './Icon';
import { BRUSHES, type SculptSettings } from './SculptPage';
import { LIQUIDS, WET_BRUSHES, type Liquid, type WetBrush } from './WetPage';

/**
 * The floating tools: Sculpt, Wet and Camera in a small window over CharaStudio (electron/tools.cjs), for working with Studio
 * full screen. The window never has the focus, so nothing here is typed and Studio's own keys keep working. It
 * follows Studio's selection, and shares the brush with the app's Sculpt and Wet pages ("shape.settings").
 */

type Tool = 'sculpt' | 'wet';
type Settings = SculptSettings & { wetBrush: WetBrush };
interface State {
  on: boolean;
  settings: Settings;
  wetLayers?: Liquid[];
  wetActive?: number;
}

const usable = (n: SceneNode | undefined) => !!n && (n.type === 'Char' || n.type === 'Item');

export function FloatingTools() {
  const [connected, setConnected] = useState(bridge.status === 'open');
  const [busy, setBusy] = useState(false); // a scene is being opened
  const open = connected && !busy;
  const [nodes, setNodes] = useState<Record<number, SceneNode>>({});
  const [selected, setSelected] = useState<number[]>([]);
  const [st, setSt] = useState<State | null>(null);
  const [tab, setTab] = useState<ToolsTab>(toolsTab);
  const [want, setWant] = useState<Tool | null>(null); // Sculpt or Wet picked before there's something to use it on
  const [folded, setFolded] = useState(false);
  const [clean, setClean] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const say = useCallback((e: unknown) => setNote(e instanceof Error ? e.message : String(e)), []);
  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(t);
  }, [note]);

  // ---- the scene: who's there, who's selected
  useEffect(() => {
    let timer = 0;
    const readClean = () => bridge.request<{ clean: boolean }>('ui.get').then((u) => setClean(u.clean), () => setClean(null));
    const read = () =>
      bridge.request<SceneData>('scene.get').then((d) => {
        setNodes(Object.fromEntries(d.nodes.map((n) => [n.id, n.type.startsWith('Char') ? { ...n, type: 'Char' as const } : n])));
        setSelected(d.selected);
      }, () => {});
    const off = [
      bridge.on('$status', (s) => {
        setConnected(s === 'open');
        setBusy(false);
        if (s !== 'open') return setSt(null);
        void read();
        readClean();
        bridge.request<{ busy: boolean }>('scene.busy').then((b) => setBusy(b.busy), () => {});
      }),
      bridge.on('scene.busy', (d) => setBusy((d as { busy: boolean }).busy)),
      bridge.on('selection', (d) => setSelected(d as number[])),
      bridge.on('scene.changed', () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(read, 80);
      }),
      bridge.on('shape.notice', say),
    ];
    // Studio's menus hidden or shown from the app; its theme changed there
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'kf.studioUi') window.setTimeout(readClean, 200);
      if (e.key === 'kf.appearance') location.reload();
      if (e.key === TAB_KEY) setTab(toolsTab());
    };
    window.addEventListener('storage', onStorage);
    bridge.connect();
    return () => {
      window.removeEventListener('storage', onStorage);
      off.forEach((f) => f());
    };
  }, [say]);

  const ids = selected.filter((i) => usable(nodes[i]));
  const id = ids.length ? ids[0] : null;
  const idsKey = ids.join(',');

  // ---- the brush works on what's selected; the first time it's switched on
  const started = useRef(false);
  const touched = useRef<Record<string, number>>({});
  const load = useCallback(() => {
    if (id != null) bridge.request<State>('shape.state', { id }).then(setSt, say);
  }, [id, say]);
  useEffect(() => {
    if (!open || id == null || tab !== 'brush') return;
    const first = !started.current;
    started.current = true;
    bridge.request<State>('shape.brush', { id, ids, part: null, ...(first ? { on: true, mode: 'brush' } : {}), ...(want ? { tool: want } : {}) }).then(setSt, say);
    setWant(null);
  }, [open, idsKey, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  // with the camera tools the mouse is Studio's: the brush goes off, and on again when it's back
  useEffect(() => {
    if (tab !== 'camera' || !started.current) return;
    started.current = false;
    bridge.request('shape.brush', { on: false }).catch(() => {});
  }, [tab]);
  useEffect(() => {
    if (!open) return;
    const off = [
      bridge.on('shape.settings', (d) => {
        // a slider being dragged here doesn't jump back to what it was a moment ago
        const now = performance.now();
        const news = Object.fromEntries(Object.entries(d as Settings).filter(([k]) => now - (touched.current[k] ?? -1e9) > 300)) as Partial<Settings>;
        setSt((s) => (s ? { ...s, on: news.on ?? s.on, settings: { ...s.settings, ...news } } : s));
      }),
      bridge.on('shape.changed', (d) => (d as { id: number }).id === id && load()),
    ];
    return () => off.forEach((f) => f());
  }, [open, id, load]);

  const set = (patch: Partial<Settings>) => {
    if (id == null && patch.on !== false) return;
    for (const k of Object.keys(patch)) touched.current[k] = performance.now();
    setSt((s) => (s ? { ...s, on: patch.on ?? s.on, settings: { ...s.settings, ...patch } } : s));
    bridge.request<State>('shape.brush', id == null ? patch : { id, ids, ...patch }).catch(say);
  };
  const wet = (args: Record<string, unknown>) => bridge.request<State>('shape.wet', { id, ...args }).then(setSt, say);
  const history = (cmd: 'undo' | 'redo') => bridge.request<string | false>(cmd).then((r) => (r === false ? setNote(`Nothing to ${cmd}`) : load()), say);

  // ---- characters, one after another
  const charas = Object.values(nodes).filter((n) => n.type === 'Char');
  const step = (d: number) => {
    const at = charas.findIndex((n) => n.id === id);
    const next = charas[at < 0 ? 0 : (at + d + charas.length) % charas.length];
    if (next) bridge.request('scene.select', { ids: [next.id] }).catch(say);
  };

  // ---- the window is as tall as what's in it, and moved by its header
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => void window.studioEx?.tools?.height(Math.ceil(el.getBoundingClientRect().height));
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, []);
  const dragging = useRef(false);
  const drag = (phase: 'start' | 'move' | 'end') => void window.studioEx?.tools?.drag(phase);
  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    drag('end');
  };

  const s = st?.settings;
  const tool: Tool = want ?? (s?.tool === 'wet' ? 'wet' : 'sculpt');
  const pickTool = (t: Tool) => {
    if (tab === 'brush' && st && id != null) return set({ tool: t });
    setWant(t);
    pickTab('brush');
  };
  const pickTab = (t: ToolsTab) => {
    saveToolsTab(t);
    setTab(t);
  };
  const isChara = id != null && nodes[id]?.type === 'Char';
  const liquids = st?.wetLayers ?? [];
  const active = liquids.find((l) => l.id === st?.wetActive);
  const named = (name: string) => liquids.find((l) => l.name === name);
  const pour = (look: (typeof LIQUIDS)[number]) => {
    const have = named(look.name);
    void wet(have ? { op: 'activate', layer: have.id } : { op: 'add', ...look });
  };
  // the ready-made liquids, then the scene's own
  const own = liquids.filter((l) => !LIQUIDS.some((p) => p.name === l.name));

  return (
    <div className="ft" ref={root}>
      <header
        className="ft-head"
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          drag('start');
        }}
        onPointerMove={() => dragging.current && drag('move')}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <Icon name="grip" size={12} />
        <div className="seg" role="group" aria-label="Tool">
          <button className={tab === 'brush' && tool === 'sculpt' ? 'on' : ''} onClick={() => pickTool('sculpt')}>
            Sculpt
          </button>
          <button className={tab === 'brush' && tool === 'wet' ? 'on' : ''} onClick={() => pickTool('wet')}>
            Wet
          </button>
          <button className={tab === 'camera' ? 'on' : ''} onClick={() => pickTab('camera')}>
            Camera
          </button>
        </div>
        <span className="spacer" />
        <button className="btn icon" aria-label={folded ? 'Unfold' : 'Fold'} aria-expanded={!folded} onClick={() => setFolded(!folded)}>
          <Icon name={folded ? 'chevronRight' : 'chevronDown'} size={12} />
        </button>
        <button className="btn icon" aria-label="Open Keyframe Studio" title="Open Keyframe Studio" onClick={() => void window.studioEx?.tools?.showApp()}>
          <Icon name="fit" size={12} />
        </button>
        <button className="btn icon" aria-label="Close" onClick={() => void window.studioEx?.tools?.open(false)}>
          <Icon name="close" size={12} />
        </button>
      </header>

      {!folded && (
        <div className="ft-body">
          {open && tab === 'brush' && (
            <div className="ft-who">
              {charas.length > 1 && (
                <button className="btn icon" aria-label="Previous character" onClick={() => step(-1)}>
                  <Icon name="chevronLeft" size={12} />
                </button>
              )}
              <b>{id == null ? 'Select a character or an item' : `${displayName(nodes[id])}${ids.length > 1 ? ` and ${ids.length - 1} more` : ''}`}</b>
              {(charas.length > 1 || (id == null && charas.length > 0)) && (
                <button className="btn icon" aria-label="Next character" onClick={() => step(1)}>
                  <Icon name="chevronRight" size={12} />
                </button>
              )}
              <span className="spacer" />
              {st && (id != null || st.on) && (
                <button className={`switch ${st.on ? 'on' : ''}`} aria-pressed={st.on} aria-label="Brush on" onClick={() => set({ on: !st.on })}>
                  <span />
                </button>
              )}
            </div>
          )}

          {!open ? (
            <p className="ft-empty">{connected ? 'Opening a scene…' : 'Waiting for CharaStudio'}</p>
          ) : tab === 'camera' ? (
            <FloatingCamera say={say} />
          ) : (
            id != null &&
            s && (
              <div className={`ft-tools ${st.on ? '' : 'off'}`}>
                {tool === 'sculpt' ? (
                  <div className="seg sculpt-brushes" role="group" aria-label="Brush">
                    {BRUSHES.map((b) => (
                      <button key={b.id} className={s.brush === b.id ? 'on' : ''} aria-pressed={s.brush === b.id} onClick={() => set({ brush: b.id, mode: 'brush', on: true })}>
                        {b.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="seg sculpt-brushes four" role="group" aria-label="Brush">
                    {WET_BRUSHES.map((b) => (
                      <button key={b.id} className={s.wetBrush === b.id ? 'on' : ''} aria-pressed={s.wetBrush === b.id} onClick={() => set({ wetBrush: b.id, on: true })}>
                        {b.label}
                      </button>
                    ))}
                  </div>
                )}

                <Slide label="Size" value={s.radius} min={0.005} max={0.3} step={0.005} show={s.radius.toFixed(3)} onChange={(v) => set({ radius: v })} />
                <Slide label="Strength" value={Math.round(s.strength * 100)} min={1} max={100} step={1} show={`${Math.round(s.strength * 100)}%`} onChange={(v) => set({ strength: v / 100 })} />

                {tool === 'wet' && (
                  <div className="ft-liquids" role="group" aria-label="Liquid">
                    {LIQUIDS.map((l) => (
                      <button key={l.name} className={`wet-look ${(active?.name ?? 'Water') === l.name ? 'on' : ''}`} aria-pressed={(active?.name ?? 'Water') === l.name} onClick={() => pour(l)}>
                        <Drop look={named(l.name) ?? l} />
                        <span className="wet-look-name">{l.name}</span>
                      </button>
                    ))}
                    {own.map((l) => (
                      <button key={l.id} className={`wet-look mine ${l.id === active?.id ? 'on' : ''}`} aria-pressed={l.id === active?.id} onClick={() => void wet({ op: 'activate', layer: l.id })}>
                        <Drop look={l} />
                        <span className="wet-look-name">{l.name}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="ft-toggles">
                  <Toggle on={s.mirror} label="Mirror" onClick={() => set({ mirror: !s.mirror })} />
                  {tool === 'sculpt' && isChara && <Toggle on={s.follow} label="Clothes follow" onClick={() => set({ follow: !s.follow })} />}
                  {tool === 'sculpt' && <Toggle on={s.wire !== false} label="Wireframe" onClick={() => set({ wire: s.wire === false })} />}
                </div>
              </div>
            )
          )}

          {open && (
            <footer className="ft-foot">
              <button className="btn icon solid" aria-label="Undo" onClick={() => void history('undo')}>
                <Icon name="undo" size={13} />
              </button>
              <button className="btn icon solid" aria-label="Redo" onClick={() => void history('redo')}>
                <Icon name="redo" size={13} />
              </button>
              <span className="spacer" />
              {clean != null && (
                <Toggle
                  on={clean}
                  label="Hide Studio's menus"
                  onClick={() => void setStudioUi({ clean: !clean }).then((u) => u && setClean(u.clean))}
                />
              )}
            </footer>
          )}
          {note && (
            <p className="ft-note" role="status">
              {note}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Drop({ look }: { look: { color: string; opacity: number } }) {
  const clear = look.opacity < 0.2;
  return <span className={`wet-look-drop ${clear ? 'clear' : ''}`} style={clear ? undefined : { background: look.color }} />;
}
