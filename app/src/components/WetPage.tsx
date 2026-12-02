import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { FLUID_TRIAL } from '../features';
import { call, displayName, editTimeline, liveTime, toast, useStore } from '../state/store';
import { ContextMenu } from './ContextMenu';
import { ask } from './Dialogs';
import { EmptyState, IconTile, NumRow, SwitchCard } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { PromptDialog, type PromptState } from './PromptDialog';
import { UNDOABLE, UNDO_KEYS, useLiveDrag } from './SculptLayers';
import { labels, type PartInfo } from './SculptPage';

type WetBrush = 'wet' | 'dry' | 'soften' | 'drip' | 'pour';
type Falloff = 'smooth' | 'sphere' | 'linear' | 'sharp' | 'constant';

interface Settings {
  radius: number;
  strength: number;
  mirror: boolean;
  falloff: Falloff;
  wetBrush: WetBrush;
  maskAlpha: number;
  part: string | null;
}
interface Liquid {
  id: number;
  name: string;
  color: string;
  opacity: number;
  gloss: number;
  darken: number;
  amount: number;
  shown: boolean;
  parts: number;
}
interface Drip {
  id: number;
  layer: number;
  part: string | null;
  length: number;
  width: number;
  speed: number;
  start: number;
}
interface State {
  on: boolean;
  settings: Settings;
  parts?: (PartInfo & { wet: number /* share of its surface, 0..100 */ })[];
  wetLayers?: Liquid[];
  wetActive?: number;
  drips?: Drip[];
  dripRun?: number;
  dripFlow?: boolean;
  dripSize?: { length: number; width: number };
}

const ALL_BRUSHES: { id: WetBrush; label: string; hint: string }[] = [
  { id: 'wet', label: 'Wet', hint: 'Paint the picked liquid on (Shift: take it off)' },
  { id: 'dry', label: 'Dry', hint: 'Take the picked liquid off (Shift: paint it on)' },
  { id: 'soften', label: 'Soften', hint: 'Blend wet and dry edges together (also: hold Ctrl with any brush)' },
  { id: 'drip', label: 'Drip', hint: 'Click to start a drip of the picked liquid (Shift-click: remove the drips under the brush)' },
  { id: 'pour', label: 'Pour', hint: 'Click to pour the picked liquid onto that spot: it runs over the body and clothes (a trial)' },
];
const BRUSHES = FLUID_TRIAL ? ALL_BRUSHES : ALL_BRUSHES.filter((b) => b.id !== 'pour');
const FALLOFFS: { id: Falloff; label: string }[] = [
  { id: 'smooth', label: 'Smooth' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'linear', label: 'Linear' },
  { id: 'sharp', label: 'Sharp' },
  { id: 'constant', label: 'Constant' },
];
interface LiquidLook {
  name: string;
  color: string;
  opacity: number;
  gloss: number;
  darken: number;
}
/** a look saved in UserData/StudioEX/liquids */
interface SavedLook {
  file: string;
  name: string;
  data: Omit<LiquidLook, 'name'>;
}
/** Liquids to start from: colour, how opaque, gloss, how much darker clear ones make what's under them. */
const PRESETS: LiquidLook[] = [
  { name: 'Water', color: '#ffffff', opacity: 0, gloss: 0.6, darken: 0.35 },
  { name: 'Sweat', color: '#f3e3b8', opacity: 0.06, gloss: 0.7, darken: 0.12 },
  { name: 'Tears', color: '#e8f2ff', opacity: 0.04, gloss: 0.8, darken: 0.1 },
  { name: 'Blood', color: '#6e0b10', opacity: 0.88, gloss: 0.55, darken: 0.2 },
  { name: 'Wine', color: '#5c0f2c', opacity: 0.55, gloss: 0.7, darken: 0.3 },
  { name: 'Milky', color: '#f4f1e8', opacity: 0.72, gloss: 0.7, darken: 0 },
  { name: 'Oil', color: '#c99f5a', opacity: 0.14, gloss: 0.95, darken: 0.25 },
  { name: 'Honey', color: '#d38b1c', opacity: 0.62, gloss: 0.9, darken: 0.1 },
  { name: 'Mud', color: '#4b3a29', opacity: 0.9, gloss: 0.25, darken: 0.2 },
];
const GAME_AREAS = ['Face', 'Chest', 'Stomach', 'Back', 'Buttocks'];
const GAME_LEVELS = ['None', 'Some', 'Lots'];

const KEYS_HELP =
  'Turn it on to paint right in Studio’s window: the brush follows your mouse there; drag off the character to move the camera as usual. Wet areas show tinted while you paint.\n\n' +
  'Drag to paint · Shift: the opposite · Ctrl: soften · [ ] size · Shift+[ ] strength · Esc: take back the stroke.\n\n' +
  'Drip: click to start a drip there; it runs down the surface as the character is posed. Shift-click takes away the drips under the brush.\n\n' +
  UNDO_KEYS;

/**
 * Character › Wet: liquids painted where a character (or an item) is wet, in Studio's view, with the same brush as
 * Sculpt — each liquid with its own colour and look — drips that run down the surface, and the game's own liquid.
 */
export function WetPage({ id, ids = [] }: { id: number; ids?: number[] }) {
  const status = useStore((s) => s.status);
  const owner = useStore((s) => s.nodes[id]);
  const isChar = owner?.type === 'Char';
  const [st, setSt] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wetOnly, setWetOnly] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [saved, setSaved] = useState<SavedLook[]>([]);
  const [lookMenu, setLookMenu] = useState<{ x: number; y: number; look: SavedLook } | null>(null);
  /** drips picked in the list (shown in Studio's view, edited together) */
  const [pick, setPick] = useState<number[]>([]);
  const anchor = useRef<number | null>(null);
  /** which parts' drips are open in the list (unset: open while the list is short) */
  const [openParts, setOpenParts] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (status === 'open') call<SavedLook[]>('store.list', { kind: 'liquids' }).then((r) => r && setSaved(r));
  }, [status]);

  const load = useCallback(() => {
    bridge.request<State>('shape.state', { id }).then(
      (s) => {
        setSt(s);
        setError(null);
      },
      (e) => setError(String(e?.message ?? e)),
    );
  }, [id]);

  // this character takes the brush as the wet tool, with the others selected beside it; a change of selection keeps it on
  const idsKey = ids.join(',');
  useEffect(() => {
    if (status !== 'open') return;
    bridge.request<State>('shape.brush', { id, ids, tool: 'wet' }).then(setSt, (e) => setError(String(e?.message ?? e)));
  }, [id, status, idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // leaving the page (or Studio closing) puts the brush away and back to sculpting
  useEffect(() => {
    if (status !== 'open') return;
    load();
    const offChanged = bridge.on('shape.changed', (d) => {
      if ((d as { id: number }).id === id) load();
    });
    const offSettings = bridge.on('shape.settings', (d) => setSt((s) => (s ? { ...s, settings: { ...s.settings, ...(d as Settings) } } : s)));
    const offNotice = bridge.on('shape.notice', (d) => toast(String(d), 'info'));
    return () => {
      offChanged();
      offSettings();
      offNotice();
      bridge.request('shape.brush', { on: false, tool: 'sculpt' }).catch(() => {});
    };
  }, [id, status, load]);

  const set = (patch: Partial<Settings> & { on?: boolean }) => {
    setSt((s) => (s ? { ...s, on: patch.on ?? s.on, settings: { ...s.settings, ...patch } } : s));
    bridge.request<State>('shape.brush', { id, ...patch }).then(
      (s) => setSt((cur) => (cur ? { ...s, parts: s.parts ?? cur.parts } : s)),
      (e) => toast(String(e?.message ?? e), 'error'),
    );
  };
  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');
  const keep = (s: State) => setSt((cur) => ({ ...s, parts: s.parts ?? cur?.parts }));
  const wet = (args: Record<string, unknown>) => bridge.request<State>('shape.wet', { id, ...args }).then(keep, fail);
  /** a drip command: true when it went through */
  const drip = (args: Record<string, unknown>) =>
    bridge.request<State>('shape.drip', { id, ...args }).then(
      (s) => (keep(s), true),
      (e) => (fail(e), false),
    );
  /** a slider (or the colour picker) dragged: one undo step per drag, shown as dragged */
  const lv = useLiveDrag((s) => keep(s as State));
  const slide = (name: string, v: unknown, cmd: 'shape.wet' | 'shape.drip', args: Record<string, unknown>, every = 0) =>
    lv.step(name, v, (drag) => bridge.request<State>(cmd, { id, ...args, drag }), every);

  // the picked drips that are still there, outlined in Studio's view
  const dripIds = (st?.drips ?? []).map((d) => d.id).join(',');
  const picked = pick.filter((x) => (st?.drips ?? []).some((d) => d.id === x));
  const pickedKey = picked.join(',');
  useEffect(() => {
    if (status !== 'open') return;
    bridge.request('shape.drip', { id, op: 'mark', drips: picked }).catch(() => {});
  }, [pickedKey, dripIds, id, status]); // eslint-disable-line react-hooks/exhaustive-deps

  // the Pour brush is hidden while flowing liquid is a trial: one left picked in Studio goes back to Wet
  const stalePour = !FLUID_TRIAL && st?.settings.wetBrush === 'pour';
  useEffect(() => {
    if (stalePour) set({ wetBrush: 'wet' });
  }, [stalePour]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <EmptyState title="Wetness isn't available">{error}</EmptyState>;
  if (!st) return <div className="empty">Reading the parts…</div>;

  const all = (st.parts ?? []).filter((p) => p.readable && (p.shown || p.wet > 0));
  const names = labels(all, owner?.type === 'Item' ? displayName(owner) : undefined);
  const parts = all.filter((p) => !wetOnly || p.wet > 0);
  const s = st.settings;
  const only = s.part ? all.find((p) => p.path === s.part) : undefined;
  const wetParts = all.filter((p) => p.wet > 0);
  const liquids = st.wetLayers ?? [];
  const cur = liquids.find((l) => l.id === st.wetActive) ?? null;
  const color = lv.value('color', cur?.color ?? '#ffffff');
  const drips = st.drips ?? [];
  const size = st.dripSize ?? { length: 0.08, width: 0.005 };
  const who = id === -2 ? 'The map' : owner ? displayName(owner) : 'This one';
  const groups: { title: string; kind: PartInfo['kind'] }[] = [
    { title: 'Body', kind: 'body' },
    { title: 'Hair', kind: 'hair' },
    { title: 'Clothes', kind: 'clothes' },
    { title: 'Accessories', kind: 'accessory' },
    { title: 'Items', kind: 'item' },
    { title: 'The map', kind: 'map' },
  ];
  const keyTrack = async (model: string, param: string, what: string) => {
    const t = liveTime();
    const r = await editTimeline<number>('timeline.addTrack', { owner: 'Keyframe Studio', model, oci: id, param, keyAt: t });
    if (r != null) toast(`Keyed ${what} at ${t.toFixed(2)} s`, 'done');
  };
  const clearAll = async () => {
    if (!(await ask(`Dry off ${who}?\n\nEvery part loses every liquid. ${UNDOABLE}`, { ok: 'Dry off' }))) return;
    void wet({ op: 'clear', all: true });
  };
  const liquidOf = (lid: number) => liquids.find((l) => l.id === lid);
  // the drips by the part they're on (in the parts' order), each numbered by when it was made
  const numberOf = (did: number) => drips.findIndex((d) => d.id === did) + 1;
  const dripGroups: { key: string; name: string; drips: Drip[] }[] = [];
  for (const d of drips) {
    const key = d.part ?? '';
    let g = dripGroups.find((x) => x.key === key);
    if (!g) dripGroups.push((g = { key, name: d.part ? names.get(d.part) ?? 'A part' : 'Parts not shown', drips: [] }));
    g.drips.push(d);
  }
  const order = (k: string) => {
    const i = all.findIndex((p) => p.path === k);
    return i < 0 ? 1e9 : i;
  };
  dripGroups.sort((x, y) => order(x.key) - order(y.key));
  const first = drips.find((d) => d.id === picked[0]);
  const pickDrip = (did: number, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (e.shiftKey && anchor.current != null) {
      // a run, in the list's order
      const flat = dripGroups.flatMap((g) => g.drips.map((d) => d.id));
      const i0 = flat.indexOf(anchor.current), i1 = flat.indexOf(did);
      if (i0 >= 0 && i1 >= 0) {
        const run = flat.slice(Math.min(i0, i1), Math.max(i0, i1) + 1);
        setPick([...new Set([...(e.ctrlKey || e.metaKey ? picked : []), ...run])]);
        return;
      }
    }
    anchor.current = did;
    if (e.ctrlKey || e.metaKey) setPick(picked.includes(did) ? picked.filter((x) => x !== did) : [...picked, did]);
    else setPick(picked.length === 1 && picked[0] === did ? [] : [did]);
  };
  const pickGroup = (list: Drip[], add: boolean) => {
    const ids = list.map((d) => d.id);
    const allIn = ids.every((x) => picked.includes(x));
    if (add) setPick(allIn ? picked.filter((x) => !ids.includes(x)) : [...new Set([...picked, ...ids])]);
    else setPick(allIn && picked.length === ids.length ? [] : ids);
  };
  const dot = (l: { color: string; opacity: number } | undefined) => (l && l.opacity >= 0.2 ? { cls: '', style: { background: l.color } } : { cls: 'clear', style: undefined });

  return (
    <div className="sculpt">
      {/* ---- the parts */}
      <nav className="pe-nav sculpt-nav" aria-label="Parts">
        <div className="sculpt-nav-head">
          <b>Parts</b>
          <button className={`btn icon solid ${wetOnly ? 'on' : ''}`} aria-pressed={wetOnly} title="Only the parts that are wet" aria-label="Wet only" onClick={() => setWetOnly(!wetOnly)}>
            <Icon name="funnel" size={12} />
          </button>
        </div>
        <button className={`pe-joint sculpt-part ${!s.part ? 'on' : ''}`} aria-pressed={!s.part} onClick={() => set({ part: null })}>
          Any part
        </button>
        {groups.map((g) => {
          const list = parts.filter((p) => p.kind === g.kind);
          if (!list.length) return null;
          return (
            <div key={g.kind} className="pe-region">
              <div className="pe-region-head sculpt-head">{g.title}</div>
              {list.map((p) => (
                <button
                  key={p.path}
                  className={`pe-joint sculpt-part ${s.part === p.path ? 'on' : ''} ${p.shown ? '' : 'hidden'}`}
                  aria-pressed={s.part === p.path}
                  title={`${p.wet > 0 ? `${p.wet < 1 ? 'Under 1' : Math.round(p.wet)}% wet` : 'Dry'}${p.shown ? '' : ' · hidden now'}\nClick: paint this part only · double-click: Studio’s camera to it`}
                  onClick={() => set({ part: s.part === p.path ? null : p.path })}
                  onDoubleClick={() => bridge.request('shape.focus', { id, path: p.path }).catch(fail)}
                >
                  <span>{names.get(p.path)}</span>
                  {p.wet > 0 && <span className="sculpt-dot wet" role="img" title="Wet" aria-label="Wet" />}
                </button>
              ))}
            </div>
          );
        })}
        {!parts.length && <p className="sculpt-empty">{wetOnly ? 'Nothing is wet yet.' : 'No parts that can be painted.'}</p>}
      </nav>

      <div className="sculpt-main">
        <header className="ed-head sculpt-top">
          <IconTile name="drop" />
          <div className="ed-title">
            <b>Wet</b>
            <span className="sub">
              {who}
              {ids.length > 1 ? ` and ${ids.length - 1} more` : ''} · {only ? names.get(only.path) : 'any part'} · {cur ? cur.name : 'Water'}
            </span>
          </div>
          <span className="spacer" />
          <SwitchCard on={st.on} label="Painting" help={KEYS_HELP} onChange={(on) => set({ on })} />
        </header>

        <div className="sculpt-cols">
          <div className="sculpt-stack">
          {/* ---- the brush */}
          <section className="pe-card sculpt-panel" aria-label="Brush">
            <div className="sculpt-group">
              <h4>
                Brush
                <Help text="Paints the picked liquid. Every stroke is one undo step. Size is in the scene's units, the same at any zoom." />
              </h4>
              <div className={`seg sculpt-brushes ${FLUID_TRIAL ? 'five' : 'four'}`} role="group" aria-label="Brush">
                {BRUSHES.map((b) => (
                  <button key={b.id} className={(s.wetBrush ?? 'wet') === b.id ? 'on' : ''} aria-pressed={(s.wetBrush ?? 'wet') === b.id} title={b.hint} onClick={() => set({ wetBrush: b.id })}>
                    {b.label}
                  </button>
                ))}
              </div>
              <NumRow label="Size" value={s.radius} min={0.005} max={0.3} step={0.005} digits={3} limit={[0.005, 0.5]} onChange={(v) => set({ radius: v })} />
              <NumRow label="Strength" value={Math.round(s.strength * 100)} min={1} max={100} step={1} digits={0} unit="%" onChange={(v) => set({ strength: v / 100 })} />
            </div>
            <div className="sculpt-group">
              <h4>
                Falloff
                <Help text="How the brush fades from its middle to its rim: soft edges for a damp look, Constant for a sharp wet line." />
              </h4>
              <div className="seg sculpt-falloff" role="group" aria-label="Falloff">
                {FALLOFFS.map((f) => (
                  <button key={f.id} className={(s.falloff ?? 'smooth') === f.id ? 'on' : ''} onClick={() => set({ falloff: f.id })}>
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="sculpt-group">
              <h4>Options</h4>
              <div className="ed-options">
                <SwitchCard on={s.mirror} label="Mirror" help="The other side gets the same, mirrored." onChange={(v) => set({ mirror: v })} />
              </div>
              <NumRow label="Tint strength" help="How strongly wet areas are tinted in Studio's view while you paint. Never in renders." value={Math.round((s.maskAlpha ?? 0.35) * 100)} min={5} max={100} step={1} digits={0} unit="%" onChange={(v) => set({ maskAlpha: v / 100 } as Partial<Settings>)} />
            </div>
          </section>

          {/* ---- the game's own liquid */}
          {isChar && <GameLiquid id={id} />}
          </div>

          <div className="sculpt-stack">
            {/* ---- liquids */}
            <section className="pe-card sculpt-panel" aria-label="Liquids">
              <div className="sculpt-panel-head">
                <b>Liquids</b>
                <Help text="Each liquid has its own colour and look; the brush and new drips use the picked one. Where liquids overlap, the one lower in the list lies on top. The eye hides one; its amount can be keyed so it can come and go over time." />
                <span className="spacer" />
                <button className="btn small solid" onClick={() => void wet({ op: 'add', name: 'Water', color: PRESETS[0].color, opacity: PRESETS[0].opacity, gloss: PRESETS[0].gloss, darken: PRESETS[0].darken })}>
                  <Icon name="plus" size={11} /> New liquid
                </button>
              </div>
              {liquids.length === 0 ? (
                <p className="sculpt-empty">No liquids yet: the first stroke paints water.</p>
              ) : (
                <div className="sculpt-layer-list" role="listbox" aria-label="Liquids">
                  {liquids.map((l) => (
                    <div key={l.id} className={`sculpt-layer sculpt-mask ${l.id === st.wetActive ? 'on' : ''}`} role="option" aria-selected={l.id === st.wetActive} onClick={() => l.id !== st.wetActive && void wet({ op: 'activate', layer: l.id })}>
                      <span className={`sculpt-mask-dot ${dot(l).cls}`} style={dot(l).style} aria-hidden />
                      <span className="sculpt-layer-name">
                        {l.name}
                        <small> · {l.parts ? `${l.parts} part${l.parts === 1 ? '' : 's'}` : 'not painted'}</small>
                      </span>
                      {l.amount < 1 && <span className="sculpt-layer-live">{Math.round(l.amount * 100)}%</span>}
                      <button
                        className={`btn icon ${l.shown ? 'on' : ''}`}
                        title={l.shown ? 'Shown: click to hide' : 'Hidden: click to show'}
                        aria-label={l.shown ? 'Hide the liquid' : 'Show the liquid'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void wet({ op: 'set', layer: l.id, shown: !l.shown });
                        }}
                      >
                        <Icon name={l.shown ? 'eye' : 'eyeOff'} size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {cur && (
                <div className="sculpt-layer-editor">
                  <div className="sculpt-layer-head">
                    <b>{cur.name}</b>
                    <span className="spacer" />
                    <button className="btn icon solid" title="Key its amount at the playhead (a timeline track)" aria-label="Key the amount" onClick={() => void keyTrack('shape.wet', String(cur.id), cur.name.toLowerCase())}>
                      <Icon name="key" size={11} />
                    </button>
                    <button
                      className="btn icon solid"
                      title="Rename, delete"
                      aria-label="More for this liquid"
                      onClick={(e) => {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        setMenu({ x: r.left, y: r.bottom + 4 });
                      }}
                    >
                      <Icon name="more" size={12} />
                    </button>
                  </div>
                  <div className="wet-looks" role="group" aria-label="Looks">
                    {[...PRESETS.map((p) => ({ look: p, mine: null as SavedLook | null })), ...saved.map((m) => ({ look: { name: m.name, ...m.data }, mine: m }))].map(({ look, mine }) => {
                      const on = cur.color.toLowerCase() === look.color.toLowerCase() && Math.abs(cur.opacity - look.opacity) < 0.005 && Math.abs(cur.gloss - look.gloss) < 0.005 && Math.abs(cur.darken - look.darken) < 0.005;
                      return (
                        <button
                          key={(mine ? 'm:' : 'p:') + look.name}
                          className={`wet-look ${on ? 'on' : ''} ${mine ? 'mine' : ''}`}
                          aria-pressed={on}
                          title={`Look like ${look.name}${mine ? ' (yours — right-click to remove)' : ''}`}
                          onClick={() => void wet({ op: 'set', layer: cur.id, color: look.color, opacity: look.opacity, gloss: look.gloss, darken: look.darken })}
                          onContextMenu={(e) => {
                            if (!mine) return;
                            e.preventDefault();
                            setLookMenu({ x: e.clientX, y: e.clientY, look: mine });
                          }}
                        >
                          <span className={`wet-look-drop ${look.opacity < 0.2 ? 'clear' : ''}`} style={look.opacity < 0.2 ? undefined : { background: look.color }} />
                          <span className="wet-look-name">{look.name}</span>
                        </button>
                      );
                    })}
                    <button
                      className="wet-look add"
                      title="Keep this liquid's look (colour, opacity, gloss, darken) to use again, in any scene"
                      onClick={() =>
                        setPrompt({
                          title: 'Save this look',
                          value: cur.name,
                          placeholder: 'Rain',
                          ok: async (v) => {
                            const name = v.trim();
                            if (!name) return;
                            const r = await call<SavedLook[]>('store.save', { kind: 'liquids', name, data: { color: cur.color, opacity: cur.opacity, gloss: cur.gloss, darken: cur.darken } });
                            if (r) {
                              setSaved(r);
                              toast(`Saved “${name}”`, 'done');
                            }
                          },
                        })
                      }
                    >
                      <Icon name="plus" size={12} />
                      <span className="wet-look-name">Save this look</span>
                    </button>
                  </div>
                  <div className="fx-row">
                    <label>Colour</label>
                    <span className="sculpt-swatches">
                      <label className="color-input" title={color}>
                        <span style={{ background: color }} />
                        <code>{color}</code>
                        {/* the picker's moves are one undo step, sent a few times a second; closing it ends the step */}
                        <input
                          type="color"
                          value={color}
                          aria-label="Colour"
                          ref={(el) => {
                            if (el) el.onchange = () => lv.end();
                          }}
                          onChange={(e) => slide('color', e.target.value, 'shape.wet', { op: 'set', layer: cur.id, color: e.target.value }, 50)}
                          onBlur={lv.end}
                        />
                      </label>
                    </span>
                    <span className="fx-tools" />
                  </div>
                  <NumRow label="Opaque" help="How much the liquid's own colour covers what's under it: 0% clear like water (it only darkens and shines), 100% thick like paint." value={lv.value('opacity', Math.round(cur.opacity * 100))} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => slide('opacity', v, 'shape.wet', { op: 'set', layer: cur.id, opacity: v / 100 })} onCommit={lv.end} />
                  <NumRow label="Gloss" help="How shiny: soft sheen at low values, sharp wet highlights at high." value={lv.value('gloss', Math.round(cur.gloss * 100))} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => slide('gloss', v, 'shape.wet', { op: 'set', layer: cur.id, gloss: v / 100 })} onCommit={lv.end} />
                  <NumRow label="Darken" help="How much darker what's under a clear liquid gets (wet cloth and skin look darker)." value={lv.value('darken', Math.round(cur.darken * 100))} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => slide('darken', v, 'shape.wet', { op: 'set', layer: cur.id, darken: v / 100 })} onCommit={lv.end} />
                  <NumRow label="Amount" help="All of this liquid, faded in or out. Key it (◆) to make it come or go." value={lv.value('amount', Math.round(cur.amount * 100))} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => slide('amount', v, 'shape.wet', { op: 'set', layer: cur.id, amount: v / 100 })} onCommit={lv.end} />
                </div>
              )}
            </section>

            {/* ---- drips */}
            <section className="pe-card sculpt-panel" aria-label="Drips">
              <div className="sculpt-panel-head">
                <b>Drips</b>
                <Help text="Pick the Drip brush and click on the character: a drip of the picked liquid starts there and runs down the surface as the character is posed, around curves, until its length, a flat spot or an edge. Each is a little different (size, speed, the way it wanders, whether it splits). Click drips in the list to pick them: they're outlined in Studio and can be changed together. With Run down over time, drips start at the playhead where they were placed and run down at their own pace, in fits and starts." />
                <span className="spacer" />
                <button className="btn small solid" disabled={!drips.length} title="Every drip starts running again at the playhead" onClick={() => void drip({ op: 'restart' })}>
                  Start again here
                </button>
                <button className="btn small solid" disabled={!drips.length} onClick={() => void drip({ op: 'clear' })}>
                  Clear
                </button>
              </div>
              <div className="sculpt-group">
                <div className="ed-options">
                  <SwitchCard on={st.dripFlow !== false} label="Run down over time" help="On: each drip runs down from the moment it was placed (on the timeline) at its own speed. Off: they're all there, as far as Run says." onChange={(v) => void drip({ op: 'flow', on: v })} />
                </div>
                <NumRow
                  label="Run"
                  help="How far every drip has got (on top of running over time). Key it (◆) to control it yourself."
                  value={lv.value('run', Math.round((st.dripRun ?? 1) * 100))}
                  min={0}
                  max={100}
                  step={1}
                  digits={0}
                  unit="%"
                  tools={
                    <span className="fx-tools">
                      <button className="btn icon solid" disabled={!drips.length} title="Key Run at the playhead" aria-label="Key Run" onClick={() => void keyTrack('shape.drips', 'run', 'the drips')}>
                        <Icon name="key" size={11} />
                      </button>
                    </span>
                  }
                  onChange={(v) => slide('run', v, 'shape.drip', { op: 'run', amount: v / 100 })}
                  onCommit={lv.end}
                />
                <NumRow label="New length" help="About how long new drips run (each a little different)." value={lv.value('newLength', Math.round(size.length * 1000) / 10)} min={1} max={50} step={0.5} digits={1} unit=" cm" onChange={(v) => slide('newLength', v, 'shape.drip', { op: 'size', length: v / 100 })} onCommit={lv.end} />
                <NumRow label="New width" help="About how wide new drips are (each a little different)." value={lv.value('newWidth', Math.round(size.width * 10000) / 10)} min={1} max={20} step={0.5} digits={1} unit=" mm" onChange={(v) => slide('newWidth', v, 'shape.drip', { op: 'size', width: v / 1000 })} onCommit={lv.end} />
              </div>
              {drips.length ? (
                <div className="wet-drips">
                  {dripGroups.map((g) => {
                    const isOpen = openParts[g.key] ?? drips.length <= 30;
                    const allOn = g.drips.every((d) => picked.includes(d.id));
                    const lqs = [...new Set(g.drips.map((d) => d.layer))].map(liquidOf);
                    return (
                      <div key={g.key} className="wet-drip-group">
                        <div className={`wet-drip-group-head ${allOn ? 'on' : ''}`}>
                          <button className="btn icon" aria-expanded={isOpen} title={isOpen ? 'Fold' : 'Unfold'} aria-label={isOpen ? 'Fold' : 'Unfold'} onClick={() => setOpenParts({ ...openParts, [g.key]: !isOpen })}>
                            <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={11} />
                          </button>
                          <button className="wet-drip-group-name" title="Pick all of these (Ctrl: add them)" onClick={(e) => pickGroup(g.drips, e.ctrlKey || e.metaKey || e.shiftKey)}>
                            <span className="wet-drip-dots">
                              {lqs.map((l, k) => (
                                <i key={k} className={`sculpt-mask-dot ${dot(l).cls}`} style={dot(l).style} />
                              ))}
                            </span>
                            <span className="wet-drip-group-title">{g.name}</span>
                            <span className="count">{g.drips.length}</span>
                          </button>
                        </div>
                        {isOpen && (
                          <div className="wet-drip-chips" role="listbox" aria-multiselectable aria-label={`Drips on ${g.name}`}>
                            {g.drips.map((d) => {
                              const l = liquidOf(d.layer);
                              const on = picked.includes(d.id);
                              return (
                                <button
                                  key={d.id}
                                  role="option"
                                  aria-selected={on}
                                  className={`btn chip small ${on ? 'on' : ''}`}
                                  title={`Drip ${numberOf(d.id)} · ${l?.name ?? 'a liquid'} · ${(d.length * 100).toFixed(1)} cm\nClick: pick it (shown in Studio) · Ctrl: add or take out · Shift: a run of them`}
                                  onClick={(e) => pickDrip(d.id, e)}
                                >
                                  <i className={`sculpt-mask-dot ${dot(l).cls}`} style={dot(l).style} />
                                  {numberOf(d.id)}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {picked.length > 0 && first && (
                    <div className="wet-drip-edit" aria-label="Picked drips">
                      <div className="wet-drip-edit-head">
                        <div className="ed-title">
                          <b>{picked.length === 1 ? `Drip ${numberOf(first.id)}` : `${picked.length} drips`}</b>
                          <span className="sub">
                            {picked.length === 1
                              ? `${liquidOf(first.layer)?.name ?? 'A liquid'} · ${first.part ? names.get(first.part) ?? 'a part' : 'its part isn’t shown'}`
                              : 'A change here sets it on all of them'}
                          </span>
                        </div>
                        <span className="spacer" />
                        <button className="btn small solid" title="Take these drips away" onClick={() => void drip({ op: 'delete', drips: picked }).then((ok) => ok && setPick([]))}>
                          Remove
                        </button>
                        <button className="btn icon" title="Unpick" aria-label="Unpick" onClick={() => setPick([])}>
                          <Icon name="close" size={11} />
                        </button>
                      </div>
                      <NumRow label="Length" value={lv.value('length', Math.round(first.length * 1000) / 10)} min={0.5} max={100} step={0.5} digits={1} unit=" cm" limit={[1, 50]} onChange={(v) => slide('length', v, 'shape.drip', { op: 'set', drips: picked, length: v / 100 })} onCommit={lv.end} />
                      <NumRow label="Width" value={lv.value('width', Math.round(first.width * 10000) / 10)} min={1} max={30} step={0.2} digits={1} unit=" mm" limit={[1, 20]} onChange={(v) => slide('width', v, 'shape.drip', { op: 'set', drips: picked, width: v / 1000 })} onCommit={lv.end} />
                      <NumRow label="Speed" help="How fast it runs down, with Run down over time on." value={lv.value('speed', Math.round(first.speed * 1000) / 10)} min={0.2} max={100} step={0.2} digits={1} unit=" cm/s" limit={[0.2, 20]} numWidth={78} onChange={(v) => slide('speed', v, 'shape.drip', { op: 'set', drips: picked, speed: v / 100 })} onCommit={lv.end} />
                      {liquids.length > 1 && (
                        <div className="fx-row">
                          <label>Liquid</label>
                          <span className="wet-presets">
                            {liquids.map((l) => {
                              const same = picked.every((x) => drips.find((d) => d.id === x)?.layer === l.id);
                              return (
                                <button key={l.id} className={`btn chip small ${same ? 'on' : ''}`} aria-pressed={same} title={`Make ${picked.length === 1 ? 'it' : 'them'} ${l.name}`} onClick={() => void drip({ op: 'set', drips: picked, layer: l.id })}>
                                  <i className={`sculpt-mask-dot ${dot(l).cls}`} style={dot(l).style} />
                                  {l.name}
                                </button>
                              );
                            })}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                  {!picked.length && <p className="sculpt-empty wet-drips-hint">Click a drip to pick it: it’s outlined in Studio, and you can change or remove it here. Click a part’s name to pick all its drips.</p>}
                </div>
              ) : (
                <p className="sculpt-empty wet-drips-empty">No drips yet. Pick the Drip brush, turn on Painting and click on the character in Studio.</p>
              )}
            </section>

            {/* ---- flowing liquid (a trial) */}
            {FLUID_TRIAL && <FluidPanel liquid={cur?.name ?? 'Water'} pouring={s.wetBrush === 'pour'} onPick={() => set({ wetBrush: 'pour' })} />}

            {/* ---- the picked part, or what's wet */}
            <section className="pe-card sculpt-panel" aria-label="Part">
              {only ? (
                <>
                  <div className="sculpt-panel-head">
                    <div className="ed-title">
                      <b>{names.get(only.path)}</b>
                      <span className="sub">{only.wet ? `${only.wet < 1 ? 'under 1' : Math.round(only.wet)}% wet` : 'Dry'}</span>
                    </div>
                    <span className="spacer" />
                    <button className="btn icon solid" title="Studio’s camera to this part" aria-label="Camera to this part" onClick={() => bridge.request('shape.focus', { id, path: only.path }).catch(fail)}>
                      <Icon name="target" size={12} />
                    </button>
                  </div>
                  <div className="sculpt-group">
                    <div className="sculpt-switches">
                      <button className="btn small solid" title={`The whole part covered with ${cur?.name.toLowerCase() ?? 'water'}`} onClick={() => void wet({ op: 'fill', path: only.path })}>
                        Cover with {cur?.name ?? 'Water'}
                      </button>
                      <button className="btn small solid" disabled={!only.wet} title="Blend wet and dry edges across the whole part" onClick={() => void wet({ op: 'soften', path: only.path, steps: 2 })}>
                        Soften
                      </button>
                      <button className="btn small solid" disabled={!only.wet} title="Every liquid off this part" onClick={() => void wet({ op: 'clear', path: only.path, all: true })}>
                        Dry off
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="sculpt-panel-head">
                    <b>Wet parts</b>
                    <Help text="Every part that's wet, with any liquid. Click one to paint it only. Saved with the character (in the scene and on a character card saved from it); items and the map with the scene." />
                    <span className="spacer" />
                    <button className="btn small solid" disabled={!wetParts.length} onClick={() => void clearAll()}>
                      Dry off all
                    </button>
                  </div>
                  {wetParts.length ? (
                    <div className="ed-list">
                      {wetParts.map((p) => (
                        <div key={p.path} className="ed-item">
                          <button className="ed-jump" onClick={() => set({ part: p.path })} title="Paint this part only">
                            <b>{names.get(p.path)}</b>
                            <span className="sub">{p.wet < 1 ? 'under 1' : Math.round(p.wet)}% wet</span>
                          </button>
                          <button className="btn small solid" onClick={() => void wet({ op: 'clear', path: p.path, all: true })}>
                            Dry off
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="sculpt-empty">Nothing is wet yet. Turn on Painting and brush over the character in Studio, or pick a part on the left.</p>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      </div>

      {menu && cur && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { header: true, label: cur.name },
            { label: 'Rename…', action: () => setPrompt({ title: 'Rename the liquid', value: cur.name, placeholder: 'Rain', ok: (v) => v.trim() && void wet({ op: 'rename', layer: cur.id, name: v.trim() }) }) },
            { sep: true },
            {
              label: 'Delete',
              danger: true,
              action: async () => {
                if (await ask(`Delete the liquid “${cur.name}”?\n\nWhat's painted with it, and its drips, go too. ${UNDOABLE}`)) void wet({ op: 'delete', layer: cur.id });
              },
            },
          ]}
        />
      )}
      {lookMenu && (
        <ContextMenu
          x={lookMenu.x}
          y={lookMenu.y}
          onClose={() => setLookMenu(null)}
          items={[
            { header: true, label: lookMenu.look.name },
            {
              label: 'Overwrite with this liquid’s look',
              action: async () => {
                if (!cur) return;
                const r = await call<SavedLook[]>('store.save', { kind: 'liquids', name: lookMenu.look.name, data: { color: cur.color, opacity: cur.opacity, gloss: cur.gloss, darken: cur.darken } });
                if (r) setSaved(r);
              },
            },
            { sep: true },
            {
              label: 'Remove',
              danger: true,
              action: async () => {
                if (!(await ask(`Remove the look \u201c${lookMenu.look.name}\u201d?\n\nLiquids already using it keep their colour.`, { ok: 'Remove' }))) return;
                const r = await call<SavedLook[]>('store.delete', { kind: 'liquids', file: lookMenu.look.file });
                if (r) setSaved(r);
              },
            },
          ]}
        />
      )}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </div>
  );
}

/** The game's own liquid on the body (its five areas, none / some / lots), keyable on Timeline's juice tracks. */
function GameLiquid({ id }: { id: number }) {
  const [lv, setLv] = useState<number[] | null>(null);
  const status = useStore((s) => s.status);
  useEffect(() => {
    if (status !== 'open') return;
    bridge.request<{ liquid?: number[] }>('chara.get', { id }).then((c) => setLv(c.liquid ?? null), () => setLv(null));
  }, [id, status]);
  if (!lv) return null;
  // shown at once; put back as it was if the game says no
  const setOne = (part: number, level: number) => {
    const was = lv[part];
    setLv(lv.map((x, j) => (j === part ? level : x)));
    bridge.request('chara.set', { ids: [id], liquid: { part, level } }).catch((e) => {
      setLv((now) => (now ? now.map((x, j) => (j === part ? was : x)) : now));
      toast(String(e?.message ?? e), 'error');
    });
  };
  const clear = () => {
    const before = lv;
    setLv(lv.map(() => 0));
    bridge.request('chara.set', { ids: [id], liquidAll: 0 }).catch((e) => {
      setLv(before);
      toast(String(e?.message ?? e), 'error');
    });
  };
  const key = async (areas: number[]) => {
    const t = liveTime();
    let n = 0;
    for (const part of areas) if ((await editTimeline<number>('timeline.addTrack', { owner: 'Timeline', model: 'juice', oci: id, param: String(part), keyAt: t })) != null) n++;
    if (n) toast(`Keyed ${areas.length === 1 ? GAME_AREAS[areas[0]].toLowerCase() : 'the game’s liquid'} at ${t.toFixed(2)} s`, 'done');
  };
  return (
    <section className="pe-card sculpt-panel" aria-label="The game's own liquid">
      <div className="sculpt-panel-head">
        <b>The game's own liquid</b>
        <Help text="Koikatsu's built-in liquid on the body: a fixed picture per area at three levels, which can look blocky up close. Saved with the scene; keys switch at the key. For smooth liquid in any colour, paint it with the brush instead." />
        <span className="spacer" />
        <button className="btn small solid" disabled={!lv.some((v) => v > 0)} onClick={clear}>
          Clear
        </button>
        <button className="btn icon solid" title="Key every area at the playhead" aria-label="Key every area" onClick={() => void key(GAME_AREAS.map((_, i) => i))}>
          <Icon name="key" size={11} />
        </button>
      </div>
      <div className="sculpt-group">
      <div className="cp-liquid">
        {GAME_AREAS.map((area, i) => (
          <div key={area} className="cp-liquid-row">
            <span>{area}</span>
            <div className="seg small" role="group" aria-label={area}>
              {GAME_LEVELS.map((o, k) => (
                <button key={o} className={lv[i] === k ? 'on' : ''} aria-pressed={lv[i] === k} onClick={() => setOne(i, k)}>
                  {o}
                </button>
              ))}
            </div>
            <button className="btn icon" title={`Key ${area.toLowerCase()} at the playhead`} aria-label={`Key ${area.toLowerCase()}`} onClick={() => void key([i])}>
              <Icon name="key" size={11} />
            </button>
          </div>
        ))}
      </div>
      </div>
    </section>
  );
}

interface FluidState {
  particles: number;
  pouring: boolean;
  ms: number;
  size: number;
  thick: number;
  flow: number;
  seconds: number;
  wets: boolean;
  paused: boolean;
}

/**
 * Flowing liquid (a trial): poured with the Pour brush, it runs over the body and clothes, clings, drips off and pools
 * on the floor, drawn in the picked liquid's look. Live only for now (not on the timeline, not saved).
 */
function FluidPanel({ liquid, pouring, onPick }: { liquid: string; pouring: boolean; onPick: () => void }) {
  const status = useStore((s) => s.status);
  const [f, setF] = useState<FluidState | null>(null);
  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');
  const send = (args: Record<string, unknown>) => bridge.request<FluidState>('shape.fluid', args).then(setF, fail);
  // how many drops there are, kept up to date while there are some
  useEffect(() => {
    if (status !== 'open') return;
    let gone = false;
    const tick = () => bridge.request<FluidState>('shape.fluid', { op: 'state' }).then((r) => !gone && setF(r), () => {});
    void tick();
    const t = window.setInterval(() => void tick(), 600);
    return () => {
      gone = true;
      window.clearInterval(t);
    };
  }, [status]);
  if (!f) return null;
  return (
    <section className="pe-card sculpt-panel" aria-label="Flowing liquid">
      <div className="sculpt-panel-head">
        <div className="ed-title">
          <b>Flowing liquid</b>
          <span className="sub">{f.particles ? `${f.particles.toLocaleString()} drops${f.paused ? ' · paused' : ''}` : 'A trial: pour it on and watch it run'}</span>
        </div>
        <Help text={'Pick the Pour brush, turn on Painting and click on the character: the picked liquid pours onto that spot and runs over the body and clothes as they are posed, clings, drips off and pools on the floor, in the liquid’s own look. Where it touches gets wet if Leaves it wet is on.\n\nA trial: it runs live in Studio’s view (not on the timeline yet) and isn’t saved with the scene.'} />
        <span className="spacer" />
        <button className="btn small solid" disabled={!f.particles} onClick={() => void send({ op: 'set', paused: !f.paused })}>
          {f.paused ? 'Go on' : 'Pause'}
        </button>
        <button className="btn small solid" disabled={!f.particles} onClick={() => void send({ op: 'clear' })}>
          Clear
        </button>
      </div>
      <div className="sculpt-group">
        {!pouring && (
          <button className="btn solid wet-pour-pick" onClick={onPick}>
            Pour {liquid.toLowerCase()} with the brush
          </button>
        )}
        <NumRow label="Thickness" help="How it moves: runny like water at 0 %, thick and slow like honey at 100 %." value={Math.round(f.thick * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => void send({ op: 'set', thick: v / 100 })} />
        <NumRow label="Drop size" help="How fine the liquid is: smaller drops look smoother but there are more of them to work out." value={Math.round(f.size * 20000) / 10} min={3} max={16} step={0.5} digits={1} unit=" mm" onChange={(v) => void send({ op: 'set', size: v / 2000 })} />
        <NumRow label="Flow" help="How much comes out a second while pouring." value={Math.round(f.flow)} min={20} max={1500} step={10} digits={0} unit="/s" onChange={(v) => void send({ op: 'set', flow: v })} />
        <NumRow label="Pour for" help="How long a click pours." value={f.seconds} min={0.1} max={10} step={0.1} digits={1} unit=" s" onChange={(v) => void send({ op: 'set', seconds: v })} />
        <div className="ed-options">
          <SwitchCard on={f.wets} label="Leaves it wet" help="Where it runs gets wet with the picked liquid (painted on, saved; Ctrl+Z takes it off with the pour)." onChange={(v) => void send({ op: 'set', wets: v })} />
        </div>
      </div>
    </section>
  );
}
