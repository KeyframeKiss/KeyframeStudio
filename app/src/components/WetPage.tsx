import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { displayName, editTimeline, liveTime, toast, useStore } from '../state/store';
import { ask } from './Dialogs';
import { DragNumber } from './DragNumber';
import { EmptyState, IconTile, NumRow, SwitchCard } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { labels, type PartInfo } from './SculptPage';

type WetBrush = 'wet' | 'dry' | 'soften' | 'drip';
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
interface WetLook {
  amount: number;
  gloss: number;
  darken: number;
}
interface Drip {
  id: number;
  part: string | null;
  length: number;
  width: number;
}
interface State {
  on: boolean;
  settings: Settings;
  parts?: (PartInfo & { wet: number })[];
  wetLook?: WetLook;
  drips?: Drip[];
  dripRun?: number;
}

const BRUSHES: { id: WetBrush; label: string; hint: string }[] = [
  { id: 'wet', label: 'Wet', hint: 'Paint wetness on (Shift: take it off)' },
  { id: 'dry', label: 'Dry', hint: 'Take wetness off (Shift: paint it on)' },
  { id: 'soften', label: 'Soften', hint: 'Blend wet and dry edges together (also: hold Ctrl with any brush)' },
  { id: 'drip', label: 'Drip', hint: 'Click to start a drip that runs down the surface (Shift-click: remove the drips under the brush)' },
];
const FALLOFFS: { id: Falloff; label: string }[] = [
  { id: 'smooth', label: 'Smooth' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'linear', label: 'Linear' },
  { id: 'sharp', label: 'Sharp' },
  { id: 'constant', label: 'Constant' },
];
const KEYS_HELP =
  'Turn it on to paint right in Studio’s window: the brush follows your mouse there; drag off the character to move the camera as usual. Wet areas show as a blue tint while you paint.\n\n' +
  'Drag to paint · Shift: the opposite · Ctrl: soften · [ ] size · Shift+[ ] strength · Esc: take back the stroke · Z and Y: undo and redo.\n\n' +
  'Drip: click to start a drip there; it runs down the surface as the character is posed. Shift-click takes away the drips under the brush.';

/**
 * Character › Wet: paint where a character (or an item) is wet, in Studio's view, with the same brush as Sculpt; then
 * how it looks: how much of it shows (keyable), how glossy, how much darker. Saved with the character.
 */
export function WetPage({ id, ids = [] }: { id: number; ids?: number[] }) {
  const status = useStore((s) => s.status);
  const owner = useStore((s) => s.nodes[id]);
  const [st, setSt] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wetOnly, setWetOnly] = useState(false);
  const drag = useRef<string | null>(null);

  const load = useCallback(() => {
    bridge.request<State>('shape.state', { id }).then(
      (s) => {
        setSt(s);
        setError(null);
      },
      (e) => setError(String(e?.message ?? e)),
    );
  }, [id]);

  // this character takes the brush as the wet tool; leaving the page puts it away and back to sculpting
  useEffect(() => {
    if (status !== 'open') return;
    bridge.request<State>('shape.brush', { id, ids, tool: 'wet' }).then(setSt, (e) => setError(String(e?.message ?? e)));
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
  }, [id, status, load, ids.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<Settings> & { on?: boolean }) => {
    setSt((s) => (s ? { ...s, on: patch.on ?? s.on, settings: { ...s.settings, ...patch } } : s));
    bridge.request<State>('shape.brush', { id, ...patch }).then(
      (s) => setSt((cur) => (cur ? { ...s, parts: s.parts ?? cur.parts } : s)),
      (e) => toast(String(e?.message ?? e), 'error'),
    );
  };
  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');
  const wet = (args: Record<string, unknown>) => bridge.request<State>('shape.wet', { id, ...args }).then((s) => setSt((cur) => ({ ...s, parts: s.parts ?? cur?.parts })), fail);
  const drip = (args: Record<string, unknown>) => bridge.request<State>('shape.drip', { id, ...args }).then((s) => setSt((cur) => ({ ...s, parts: s.parts ?? cur?.parts })), fail);

  if (error) return <EmptyState title="Wetness isn't available">{error}</EmptyState>;
  if (!st) return <div className="empty">Reading the parts…</div>;

  const all = (st.parts ?? []).filter((p) => p.readable && (p.shown || p.wet > 0));
  const names = labels(all);
  const parts = all.filter((p) => !wetOnly || p.wet > 0);
  const s = st.settings;
  const only = s.part ? all.find((p) => p.path === s.part) : undefined;
  const wetParts = all.filter((p) => p.wet > 0);
  const look = st.wetLook ?? { amount: 1, gloss: 0.6, darken: 0.35 };
  const who = id === -2 ? 'The map' : owner ? displayName(owner) : 'This one';
  const groups: { title: string; kind: PartInfo['kind'] }[] = [
    { title: 'Body', kind: 'body' },
    { title: 'Hair', kind: 'hair' },
    { title: 'Clothes', kind: 'clothes' },
    { title: 'Accessories', kind: 'accessory' },
    { title: 'Parts', kind: 'item' },
    { title: 'The map', kind: 'map' },
  ];
  const lookSet = (patch: Partial<WetLook>, end = false) => {
    if (!drag.current) drag.current = `wet-${Date.now()}`;
    void wet({ op: 'look', ...patch, drag: drag.current });
    if (end) drag.current = null;
  };
  const drips = st.drips ?? [];
  const dripDrag = (args: Record<string, unknown>, end: boolean) => {
    if (!drag.current) drag.current = `drip-${Date.now()}`;
    void drip({ ...args, drag: drag.current });
    if (end) drag.current = null;
  };
  const keyRun = async () => {
    const t = liveTime();
    const r = await editTimeline<number>('timeline.addTrack', { owner: 'Keyframe Studio', model: 'shape.drips', oci: id, param: 'run', keyAt: t });
    if (r != null) toast(`Keyed the drips at ${t.toFixed(2)} s`, 'done');
  };
  const keyAmount = async () => {
    const t = liveTime();
    const r = await editTimeline<number>('timeline.addTrack', { owner: 'Keyframe Studio', model: 'shape.wet', oci: id, param: 'amount', keyAt: t });
    if (r != null) toast(`Keyed wetness at ${t.toFixed(2)} s`, 'done');
  };
  const clearAll = async () => {
    if (!(await ask(`Dry off ${who}?\n\nEvery part loses its wetness. Ctrl+Z undoes this.`, { ok: 'Dry off' }))) return;
    void wet({ op: 'clear' });
  };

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
                  title={`Click: paint this part only · double-click: Studio’s camera to it`}
                  onClick={() => set({ part: s.part === p.path ? null : p.path })}
                  onDoubleClick={() => bridge.request('shape.focus', { id, path: p.path }).catch(fail)}
                >
                  <span>{names.get(p.path)}</span>
                  {p.wet > 0 && <span className="sculpt-dot wet" title="Wet" />}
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
              {ids.length > 1 ? ` and ${ids.length - 1} more` : ''} · {only ? names.get(only.path) : 'any part'}
            </span>
          </div>
          <span className="spacer" />
          <SwitchCard on={st.on} label="Painting" help={KEYS_HELP} onChange={(on) => set({ on })} />
        </header>

        <div className="sculpt-cols">
          {/* ---- the brush */}
          <section className="pe-card sculpt-panel" aria-label="Brush">
            <div className="sculpt-group">
              <h4>
                Brush
                <Help text="Every stroke is one undo step. Size is in the scene's units, the same at any zoom." />
              </h4>
              <div className="seg sculpt-wet-brushes four" role="group" aria-label="Brush">
                {BRUSHES.map((b) => (
                  <button key={b.id} className={(s.wetBrush ?? 'wet') === b.id ? 'on' : ''} title={b.hint} onClick={() => set({ wetBrush: b.id })}>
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
              <NumRow label="Tint" help="How strongly the wet areas are tinted blue in Studio's view while you paint. Never in renders." value={Math.round((s.maskAlpha ?? 0.35) * 100)} min={5} max={100} step={1} digits={0} unit="%" onChange={(v) => set({ maskAlpha: v / 100 } as Partial<Settings>)} />
            </div>
          </section>

          <div className="sculpt-stack">
            {/* ---- the look */}
            <section className="pe-card sculpt-panel" aria-label="Look">
              <div className="sculpt-panel-head">
                <b>Look</b>
                <Help text="How the painted areas look: Amount fades all of it in or out (key it to make a character get wet or dry off), Gloss is how shiny, Darken how much darker wet things get." />
                <span className="spacer" />
                <button className="btn icon solid" title="Key the amount at the playhead (a timeline track)" aria-label="Key the amount" onClick={() => void keyAmount()}>
                  <Icon name="key" size={11} />
                </button>
              </div>
              <div className="sculpt-group">
                <NumRow label="Amount" value={Math.round(look.amount * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => lookSet({ amount: v / 100 })} onCommit={(v) => lookSet({ amount: v / 100 }, true)} />
                <NumRow label="Gloss" value={Math.round(look.gloss * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => lookSet({ gloss: v / 100 })} onCommit={(v) => lookSet({ gloss: v / 100 }, true)} />
                <NumRow label="Darken" value={Math.round(look.darken * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => lookSet({ darken: v / 100 })} onCommit={(v) => lookSet({ darken: v / 100 }, true)} />
              </div>
            </section>

            {/* ---- drips */}
            <section className="pe-card sculpt-panel" aria-label="Drips">
              <div className="sculpt-panel-head">
                <b>Drips</b>
                <Help text="Pick the Drip brush and click on the character to start one: it runs down the surface as the character is posed now, around curves, until its length, a flat spot or an edge. Run sets how far they've got (key it to make them run). Drawn with the wet look, in renders too." />
                <span className="spacer" />
                <button className="btn small solid" disabled={!drips.length} onClick={() => void drip({ op: 'clear' })}>
                  Clear
                </button>
                <button className="btn icon solid" disabled={!drips.length} title="Key how far the drips have run, at the playhead" aria-label="Key the drips" onClick={() => void keyRun()}>
                  <Icon name="key" size={11} />
                </button>
              </div>
              {drips.length ? (
                <>
                  <div className="sculpt-group">
                    <NumRow label="Run" help="How far every drip has run: 0 just starting, 100% its full length." value={Math.round((st.dripRun ?? 1) * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => dripDrag({ op: 'run', amount: v / 100 }, false)} onCommit={(v) => dripDrag({ op: 'run', amount: v / 100 }, true)} />
                  </div>
                  <div className="wet-drips">
                    {drips.map((d, i) => (
                      <div key={d.id} className="wet-drip">
                        <span title={d.part ? names.get(d.part) ?? d.part : 'Its part isn’t shown'}>
                          Drip {i + 1}
                          <small> · {d.part ? names.get(d.part) ?? 'a part' : 'hidden'}</small>
                        </span>
                        <DragNumber label="L" title="Length (cm)" value={d.length * 100} step={0.5} digits={1} min={0.5} max={100} unit=" cm" width={74} onPreview={(v) => dripDrag({ op: 'set', drip: d.id, length: v / 100 }, false)} onCommit={(v) => dripDrag({ op: 'set', drip: d.id, length: v / 100 }, true)} />
                        <DragNumber label="W" title="Width (mm)" value={d.width * 1000} step={0.2} digits={1} min={1} max={30} unit=" mm" width={70} onPreview={(v) => dripDrag({ op: 'set', drip: d.id, width: v / 1000 }, false)} onCommit={(v) => dripDrag({ op: 'set', drip: d.id, width: v / 1000 }, true)} />
                        <button className="btn icon" title="Remove this drip" aria-label="Remove this drip" onClick={() => void drip({ op: 'delete', drip: d.id })}>
                          <Icon name="close" size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="sculpt-empty">No drips yet. Pick the Drip brush, turn on Painting and click on the character in Studio.</p>
              )}
            </section>

            {/* ---- the picked part, or what's wet */}
            <section className="pe-card sculpt-panel" aria-label="Part">
              {only ? (
                <>
                  <div className="sculpt-panel-head">
                    <div className="ed-title">
                      <b>{names.get(only.path)}</b>
                      <span className="sub">{only.wet ? `${only.wet.toLocaleString()} of ${only.vertices.toLocaleString()} points wet` : 'Dry'}</span>
                    </div>
                    <span className="spacer" />
                    <button className="btn icon solid" title="Studio’s camera to this part" aria-label="Camera to this part" onClick={() => bridge.request('shape.focus', { id, path: only.path }).catch(fail)}>
                      <Icon name="target" size={12} />
                    </button>
                  </div>
                  <div className="sculpt-group">
                    <div className="sculpt-switches">
                      <button className="btn small solid" title="The whole part wet" onClick={() => void wet({ op: 'fill', path: only.path })}>
                        Wet all over
                      </button>
                      <button className="btn small solid" disabled={!only.wet} title="Blend wet and dry edges across the whole part" onClick={() => void wet({ op: 'soften', path: only.path, steps: 2 })}>
                        Soften
                      </button>
                      <button className="btn small solid" disabled={!only.wet} onClick={() => void wet({ op: 'clear', path: only.path })}>
                        Dry off
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="sculpt-panel-head">
                    <b>Wet parts</b>
                    <Help text="Every part that's wet. Click one to paint it only. Saved with the character (in the scene and on a character card saved from it); items and the map with the scene." />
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
                            <span className="sub">{p.wet.toLocaleString()} points</span>
                          </button>
                          <button className="btn small solid" onClick={() => void wet({ op: 'clear', path: p.path })}>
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
    </div>
  );
}
