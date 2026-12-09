import { useCallback, useEffect, useState } from 'react';
import { bridge } from '../bridge/client';
import { displayName, toast, useStore } from '../state/store';
import { ask } from './Dialogs';
import { EmptyState, IconTile, NumRow, SwitchCard } from './EditorBits';
import { FloatButton } from './FloatButton';
import { useToolsOpen } from '../lib/floatingTools';
import { Help } from './Help';
import { Icon } from './Icon';
import { SculptLayers, UNDO_KEYS, type SculptLayer } from './SculptLayers';
import { SculptMasks, type SculptMask } from './SculptMasks';
import { SculptPresets } from './SculptPresets';
import { SculptSelect } from './SculptSelect';

/**
 * Character › Sculpt: shape a character's body, hair, clothes and accessories, a studio item, or the map, in Studio's
 * view. The page: the parts (navigator) | a header with the on switch and the mode | Tool and Layers side by side |
 * the picked part and sharing below.
 */

type Brush = 'inflate' | 'deflate' | 'smooth' | 'relax' | 'flatten' | 'pinch' | 'crease' | 'grab' | 'mask';
type Falloff = 'smooth' | 'sphere' | 'linear' | 'sharp' | 'constant';

export interface SculptSettings {
  brush: Brush;
  radius: number;
  strength: number;
  mirror: boolean;
  follow: boolean;
  wire: boolean;
  wireAlpha: number;
  maskTint: boolean;
  maskAlpha: number;
  keepOnReplace: boolean;
  mode: 'brush' | 'select';
  pick: 'points' | 'faces';
  falloff: Falloff;
  soft: number;
  pen: boolean;
  part: string | null;
  tool?: 'sculpt' | 'wet';
  on?: boolean;
}
export interface PartInfo {
  path: string;
  kind: 'body' | 'hair' | 'clothes' | 'accessory' | 'item' | 'map';
  skinned: boolean;
  vertices: number;
  shown: boolean;
  readable: boolean;
  edited: boolean;
  slot: number;
  subdiv: number;
  smooth: boolean;
  masked: number;
}
interface State {
  on: boolean;
  chara: number | null;
  settings: SculptSettings;
  parts?: PartInfo[];
  layers?: SculptLayer[];
  active?: number;
  masks?: SculptMask[];
  maskActive?: number;
  hover: string | null;
}

export const BRUSHES: { id: Brush; label: string; hint: string }[] = [
  { id: 'inflate', label: 'Inflate', hint: 'Push out (Shift: in)' },
  { id: 'deflate', label: 'Deflate', hint: 'Pull in (Shift: out)' },
  { id: 'grab', label: 'Grab', hint: 'Drag the surface along' },
  { id: 'smooth', label: 'Smooth', hint: 'Even out bumps (or hold Ctrl)' },
  { id: 'relax', label: 'Relax', hint: 'Even out the points, keep the shape' },
  { id: 'flatten', label: 'Flatten', hint: 'Press toward where the stroke began' },
  { id: 'pinch', label: 'Pinch', hint: 'Crisper edges (Shift: spread)' },
  { id: 'crease', label: 'Crease', hint: 'A sharp fold (Shift: a ridge)' },
  { id: 'mask', label: 'Mask', hint: 'Paint the mask (Shift: erase)' },
];

const FALLOFFS: { id: Falloff; label: string; hint: string }[] = [
  { id: 'smooth', label: 'Smooth', hint: 'Soft fade to the rim' },
  { id: 'sphere', label: 'Sphere', hint: 'Full, rounding off at the rim' },
  { id: 'linear', label: 'Linear', hint: 'Even fade to the rim' },
  { id: 'sharp', label: 'Sharp', hint: 'Mostly in the middle' },
  { id: 'constant', label: 'Constant', hint: 'A hard edge' },
];

const KEYS_HELP =
  'Brush: drag to sculpt · Shift: opposite · Ctrl: smooth · [ ] size · Shift+[ ] strength · Esc: undo the stroke.\n\n' +
  'Select: click or drag to pick · Shift adds · Ctrl removes · = and − grow and shrink.\n\n' +
  UNDO_KEYS;

const HAIR = ['Back hair', 'Front hair', 'Side hair', 'Hair extension'];
const CLOTHES = ['Top', 'Bottom', 'Bra', 'Underwear', 'Gloves', 'Pantyhose', 'Socks', 'Indoor shoes', 'Outdoor shoes'];

/** What a mesh is, from its name: "upper", "lower", "sleeves", "shorts", "skirt", "accessory". */
function piece(path: string): string {
  const n = (path.split('/').pop() ?? '').toLowerCase();
  if (/sode|sleeve/.test(n)) return 'sleeves';
  if (/_acs_|acs/.test(n)) return 'accessory';
  if (/short|pants/.test(n)) return 'shorts';
  if (/skirt/.test(n)) return 'skirt';
  if (/_top_|_top$|top_/.test(n)) return 'upper';
  if (/_bot_|_bot$|bot_/.test(n)) return 'lower';
  return '';
}

/**
 * A part in words: "Body", "Front hair", "Top", "Top · upper", "Back hair (2)" when nothing else tells them apart. An
 * item's parts take the item's name in the scene list (`item`), when there is one.
 */
export function labels(parts: PartInfo[], item?: string): Map<string, string> {
  const out = new Map<string, string>();
  const items = parts.filter((p) => p.kind === 'item').length;
  const meshName = (p: PartInfo) => (p.path.split('/').pop() ?? 'Part').replace(/^[a-z]_/, '').replace(/_/g, ' ');
  const base = (p: PartInfo) =>
    p.kind === 'body'
      ? 'Body'
      : p.kind === 'hair'
        ? (HAIR[p.slot] ?? 'Hair')
        : p.kind === 'accessory'
          ? `Accessory ${p.slot + 1}`
          : p.kind === 'item' && item
            ? items > 1
              ? `${item} · ${meshName(p)}`
              : item
            : p.kind === 'item' || p.kind === 'map'
              ? meshName(p)
              : (CLOTHES[p.slot] ?? 'Clothes');
  const count = new Map<string, number>();
  for (const p of parts) count.set(base(p), (count.get(base(p)) ?? 0) + 1);
  const named = new Map<string, string>();
  for (const p of parts) {
    const b = base(p);
    const k = piece(p.path);
    named.set(p.path, (count.get(b) ?? 0) > 1 && k ? `${b} · ${k}` : b);
  }
  const twice = new Map<string, number>();
  for (const v of named.values()) twice.set(v, (twice.get(v) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const p of parts) {
    const v = named.get(p.path)!;
    const n = (seen.get(v) ?? 0) + 1;
    seen.set(v, n);
    out.set(p.path, (twice.get(v) ?? 0) > 1 ? `${v} (${n})` : v);
  }
  return out;
}

export function SculptPage({ id, ids = [] }: { id: number; ids?: number[] }) {
  const status = useStore((s) => s.status);
  const owner = useStore((s) => s.nodes[id]);
  const [st, setSt] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editedOnly, setEditedOnly] = useState(false);

  const load = useCallback(() => {
    bridge.request<State>('shape.state', { id }).then(
      (s) => {
        setSt(s);
        setError(null);
      },
      (e) => setError(String(e?.message ?? e)),
    );
  }, [id]);

  // this character (or item) takes the brush, with the others selected beside it; a change of selection keeps it on
  const idsKey = ids.join(',');
  const floating = useToolsOpen((s) => s.open); // the floating tools choose between sculpting and wetting while they're open
  useEffect(() => {
    if (status !== 'open') return;
    bridge.request<State>('shape.brush', { id, ids, ...(floating ? {} : { tool: 'sculpt' }) }).then(setSt, (e) => setError(String(e?.message ?? e)));
  }, [id, status, idsKey, floating]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (status !== 'open') return;
    load();
    const offChanged = bridge.on('shape.changed', (d) => {
      if ((d as { id: number }).id === id) load();
    });
    const offSettings = bridge.on('shape.settings', (d) => setSt((s) => (s ? { ...s, on: (d as SculptSettings).on ?? s.on, settings: d as SculptSettings } : s)));
    const offNotice = bridge.on('shape.notice', (d) => toast(String(d), 'info'));
    return () => {
      offChanged();
      offSettings();
      offNotice();
    };
  }, [id, status, load]);

  const set = (patch: Partial<SculptSettings> & { on?: boolean }) => {
    setSt((s) => (s ? { ...s, on: patch.on ?? s.on, settings: { ...s.settings, ...patch } } : s));
    bridge.request<State>('shape.brush', { id, ids, ...patch }).then(
      (s) => setSt((cur) => (cur ? { ...s, parts: s.parts ?? cur.parts } : s)),
      (e) => toast(String(e?.message ?? e), 'error'),
    );
  };
  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');

  if (error) return <EmptyState title="Sculpting isn't available">{error}</EmptyState>;
  if (!st) return <div className="empty">Reading the parts…</div>;

  const all = (st.parts ?? []).filter((p) => p.readable && (p.shown || p.edited));
  const names = labels(all, owner?.type === 'Item' ? displayName(owner) : undefined);
  const parts = all.filter((p) => !editedOnly || p.edited || p.masked > 0);
  const groups: { title: string; kind: PartInfo['kind'] }[] = [
    { title: 'Body', kind: 'body' },
    { title: 'Hair', kind: 'hair' },
    { title: 'Clothes', kind: 'clothes' },
    { title: 'Accessories', kind: 'accessory' },
    { title: 'Items', kind: 'item' },
    { title: 'The map', kind: 'map' },
  ];
  const s = st.settings;
  const select = s.mode === 'select';
  const only = s.part ? all.find((p) => p.path === s.part) : undefined;
  const isChara = all.some((p) => p.kind === 'body' || p.kind === 'hair' || p.kind === 'clothes');
  const activeLayer = (st.layers ?? []).find((l) => l.id === st.active);
  const who = id === -2 ? 'The map' : owner ? displayName(owner) : 'This one';

  const reset = async (path?: string) => {
    const what = path ? names.get(path) ?? 'this part' : 'every sculpted part';
    if (!(await ask(`Reset ${what}?`, { ok: 'Reset' }))) return;
    bridge.request('shape.reset', { id, ...(path ? { path } : {}) }).then(() => load(), fail);
  };
  const subdivide = (level: number, smooth: boolean) => only && bridge.request('shape.subdivide', { id, path: only.path, level, smooth }).then(() => load(), fail);
  const sculpted = all.filter((p) => p.edited);

  return (
    <div className="sculpt">
      {/* ---- the parts */}
      <nav className="pe-nav sculpt-nav" aria-label="Parts">
        <div className="sculpt-nav-head">
          <b>Parts</b>
          <button className={`btn icon solid ${editedOnly ? 'on' : ''}`} aria-pressed={editedOnly} title="Sculpted or masked only" aria-label="Sculpted only" onClick={() => setEditedOnly(!editedOnly)}>
            <Icon name="funnel" size={12} />
          </button>
        </div>
        <button className={`pe-joint sculpt-any ${!s.part ? 'on' : ''}`} aria-pressed={!s.part} onClick={() => set({ part: null })}>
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
                  title={`${p.vertices.toLocaleString()} points${p.shown ? '' : ' · hidden now'}${p.skinned ? '' : ' · doesn’t bend with a pose'}${p.edited ? ' · sculpted' : ''}${p.masked > 0 ? ' · partly masked' : ''}`}
                  onClick={() => set({ part: s.part === p.path ? null : p.path })}
                  onDoubleClick={() => bridge.request('shape.focus', { id, path: p.path }).catch(fail)}
                >
                  <span>{names.get(p.path)}</span>
                  {p.masked > 0 && <span className="sculpt-dot masked" role="img" title="Partly masked" aria-label="Partly masked" />}
                  {p.edited && <span className="sculpt-dot" role="img" title="Sculpted" aria-label="Sculpted" />}
                </button>
              ))}
            </div>
          );
        })}
        {!parts.length && <p className="sculpt-empty">{editedOnly ? 'Nothing sculpted yet' : 'No sculptable parts'}</p>}
      </nav>

      <div className="sculpt-main">
        {/* ---- header: what, on, mode */}
        <header className="ed-head sculpt-top">
          <IconTile name="sparkle" />
          <div className="ed-title">
            <b>Sculpt</b>
            <span className="sub">
              {who}
              {ids.length > 1 ? ` and ${ids.length - 1} more` : ''} · {only ? names.get(only.path) : 'any part'} · into {activeLayer ? `“${activeLayer.name}”` : 'a new layer'}
            </span>
          </div>
          <span className="spacer" />
          {id >= 0 && <FloatButton />}
          <SwitchCard on={st.on && s.tool !== 'wet'} label="Sculpting" help={KEYS_HELP} onChange={(on) => set({ on, tool: 'sculpt' })} />
          <div className="seg" role="group" aria-label="Mode">
            <button className={!select ? 'on' : ''} onClick={() => set({ mode: 'brush' })}>
              Brush
            </button>
            <button className={select ? 'on' : ''} onClick={() => set({ mode: 'select' })} title="Pick and move points or faces">
              Select
            </button>
          </div>
        </header>

        <div className="sculpt-cols">
          {/* ---- the tool */}
          <section className="pe-card sculpt-panel" aria-label="Tool">
            {!select ? (
              <div className="sculpt-group">
                <h4>Brush</h4>
                <div className="seg sculpt-brushes" role="group" aria-label="Brush">
                  {BRUSHES.map((b) => (
                    <button key={b.id} className={s.brush === b.id ? 'on' : ''} aria-pressed={s.brush === b.id} title={b.hint} onClick={() => set({ brush: b.id })}>
                      {b.label}
                    </button>
                  ))}
                </div>
                <NumRow label="Size" value={s.radius} min={0.005} max={0.3} step={0.005} digits={3} limit={[0.005, 0.5]} onChange={(v) => set({ radius: v })} />
                <NumRow label="Strength" value={Math.round(s.strength * 100)} min={1} max={100} step={1} digits={0} unit="%" onChange={(v) => set({ strength: v / 100 })} />
              </div>
            ) : (
              <SculptSelect id={id} soft={s.soft ?? 0} pick={s.pick ?? 'points'} partName={(path) => names.get(path) ?? path.split('/').pop() ?? path} onSoft={(v) => set({ soft: v })} onPick={(pk) => set({ pick: pk })} />
            )}

            <div className="sculpt-group">
              <h4>
                Falloff
                <Help text="How the brush fades to its rim." />
              </h4>
              <div className="seg sculpt-falloff" role="group" aria-label="Falloff">
                {FALLOFFS.map((f) => (
                  <button key={f.id} className={(s.falloff ?? 'smooth') === f.id ? 'on' : ''} title={f.hint} onClick={() => set({ falloff: f.id })}>
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="sculpt-group">
              <h4>Options</h4>
              <div className="ed-options">
                <SwitchCard on={s.mirror} label="Mirror" help="Same change on the other side." onChange={(v) => set({ mirror: v })} />
                {isChara && <SwitchCard on={s.follow} label="Clothes follow" help="Clothes move with the body underneath." onChange={(v) => set({ follow: v })} />}
                <SwitchCard on={s.wire !== false} label="Wireframe" help="Show the part as a wireframe in Studio." onChange={(v) => set({ wire: v })} />
                <SwitchCard on={!!s.pen} label="Pen pressure" help="Tablet pen pressure sets the strength (experimental)." onChange={(v) => set({ pen: v })} />
              </div>
              {s.wire !== false && <NumRow label="Wireframe strength" value={Math.round((s.wireAlpha ?? 0.16) * 100)} min={2} max={100} step={1} digits={0} unit="%" onChange={(v) => set({ wireAlpha: v / 100 })} />}
            </div>

          </section>

          <div className="sculpt-stack">
          {/* ---- the layers */}
          <SculptLayers id={id} isChara={isChara} layers={st.layers ?? []} active={st.active ?? -1} onState={(x) => setSt((cur) => ({ ...(x as State), parts: (x as State).parts ?? cur?.parts }))} />

          {/* ---- masks */}
          <SculptMasks
            id={id}
            masks={st.masks ?? []}
            active={st.maskActive ?? -1}
            layers={st.layers ?? []}
            part={only?.path ?? null}
            partName={(path) => names.get(path) ?? path.split('/').pop() ?? path}
            select={select}
            tint={s.maskTint !== false}
            tintAlpha={s.maskAlpha ?? 0.35}
            onTint={(v) => set({ maskTint: v })}
            onTintAlpha={(v) => set({ maskAlpha: v })}
            onState={(x) => setSt((cur) => ({ ...(x as State), parts: (x as State).parts ?? cur?.parts }))}
          />

          {/* ---- the picked part, or what's sculpted */}
          <section className="pe-card sculpt-panel" aria-label="Part">
            {only ? (
              <>
                <div className="sculpt-panel-head">
                  <div className="ed-title">
                    <b>{names.get(only.path)}</b>
                    <span className="sub">
                      {only.vertices.toLocaleString()} points{only.subdiv ? ` · ${only.subdiv} level${only.subdiv > 1 ? 's' : ''} finer` : ''}
                      {only.edited ? ' · sculpted' : ''}
                      {only.masked ? ` · ${only.masked.toLocaleString()} masked` : ''}
                    </span>
                  </div>
                  <span className="spacer" />
                  <button className="btn icon solid" title="Studio’s camera to this part" aria-label="Camera to this part" onClick={() => bridge.request('shape.focus', { id, path: only.path }).catch(fail)}>
                    <Icon name="target" size={12} />
                  </button>
                  <button className="btn small solid" disabled={!only.edited} onClick={() => void reset(only.path)}>
                    Reset
                  </button>
                </div>
                <div className="sculpt-group">
                  <h4>
                    More points
                    <Help text="Finer surface for finer sculpting." />
                  </h4>
                  <div className="sculpt-switches">
                    <div className="seg" role="group" aria-label="More points">
                      {[0, 1, 2].map((lv) => (
                        <button key={lv} className={(only.subdiv ?? 0) === lv ? 'on' : ''} onClick={() => void subdivide(lv, only.subdiv ? only.smooth !== false : only.kind !== 'body')}>
                          {lv === 0 ? 'As made' : `${lv} level${lv > 1 ? 's' : ''} finer`}
                        </button>
                      ))}
                    </div>
                    {only.subdiv > 0 && <SwitchCard on={only.smooth !== false} label="Smooth" onChange={(v) => void subdivide(only.subdiv, v)} />}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="sculpt-panel-head">
                  <b>Sculpted parts</b>
                  <span className="spacer" />
                  <button className="btn small solid" disabled={!sculpted.length} onClick={() => void reset()}>
                    Reset all
                  </button>
                </div>
                {sculpted.length ? (
                  <div className="ed-list">
                    {sculpted.map((p) => (
                      <div key={p.path} className="ed-item">
                        <button className="ed-jump" onClick={() => set({ part: p.path })}>
                          <b>{names.get(p.path)}</b>
                          <span className="sub">{p.subdiv ? `${p.subdiv} level${p.subdiv > 1 ? 's' : ''} finer` : `${p.vertices.toLocaleString()} points`}</span>
                        </button>
                        <button className="btn small solid" onClick={() => void reset(p.path)}>
                          Reset
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="sculpt-empty">Nothing sculpted yet</p>
                )}
              </>
            )}
          </section>

          {/* ---- presets, copying, keeping */}
          <SculptPresets id={id} ids={ids.length ? ids : [id]} isChara={isChara} keepOnReplace={!!s.keepOnReplace} onKeepOnReplace={(v) => set({ keepOnReplace: v })} hasLayers={(st.layers ?? []).length > 0} />
          </div>
        </div>
      </div>
    </div>
  );
}
