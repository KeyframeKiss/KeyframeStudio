import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { bridge } from '../bridge/client';
import { call, displayName, liveTime, refreshTimeline, studioSelect, toast, useStore } from '../state/store';
import { DragNumber } from './DragNumber';
import { EffectsPage, type Value } from './EffectsPage';
import { EditorHead, NumRow } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { ColorInput, Switch } from './LookPanel';
import { Page } from './Page';

/**
 * Look › Atmosphere, laid out like Picture and Lighting: a short list on the left (the air — fog, wind, weather, beams,
 * clouds — then the fog banks and plumes placed in the scene, then what can be added), and one editor for the picked
 * entry on the right.
 */

type V3 = [number, number, number];
interface AtmosValues {
  type: 'volume' | 'smoke';
  kind: string;
  shape: 'box' | 'sphere';
  size: V3;
  color: number[];
  offset: V3;
  density: number;
  softness: number;
  wisps: number;
  rise: number;
  amount: number;
  puffSize: number;
  speed: number;
  opacity: number;
  life: number;
  turbulence: number;
  wind: number;
  light: number;
  on: boolean;
  attachTo: number;
  bone: string;
}
interface AtmosItem {
  id: number;
  name: string;
  visible: boolean;
  values: AtmosValues;
}
type Fx = Record<string, Record<string, Value>>;

const VOLUMES: { kind: string; label: string; hint: string }[] = [
  { kind: 'fog', label: 'Fog bank', hint: 'A mist pocket, low fog in a corner, haze filling a room' },
  { kind: 'cloud', label: 'Cloud', hint: 'A billowing cloud to stand in or around' },
  { kind: 'steam', label: 'Steam cloud', hint: 'Rising steam over a bath, a hot spring, a vent' },
];
const SMOKES: { kind: string; label: string; hint: string }[] = [
  { kind: 'cigarette', label: 'Cigarette', hint: 'A thin curling wisp, for a fingertip or the mouth' },
  { kind: 'incense', label: 'Incense', hint: 'A fine thread rising straight, then breaking up' },
  { kind: 'steam', label: 'Cup of tea', hint: 'Steam off a hot drink or a bowl' },
  { kind: 'breath', label: 'Breath', hint: 'Breath on a cold day, from the mouth' },
  { kind: 'chimney', label: 'Chimney', hint: 'Thick smoke from a chimney or a stack' },
  { kind: 'campfire', label: 'Campfire', hint: 'Smoke, flickering warm light and embers' },
  { kind: 'fogMachine', label: 'Fog machine', hint: 'Low fog pouring along the floor' },
  { kind: 'bubbles', label: 'Bubbles', hint: 'Under water: bubbles rising in bursts, from the mouth or anything' },
];
const BONES: { v: string; label: string }[] = [
  { v: 'mouth', label: 'Mouth' },
  { v: 'head', label: 'Head' },
  { v: 'fingerR', label: 'Right fingertip' },
  { v: 'fingerL', label: 'Left fingertip' },
  { v: 'handR', label: 'Right hand' },
  { v: 'handL', label: 'Left hand' },
  { v: 'hips', label: 'Hips' },
];
const WEATHER = ['Rain', 'Snow', 'Dust', 'Petals'];
const kindLabel = (v: AtmosValues) => (v.type === 'volume' ? VOLUMES.find((x) => x.kind === v.kind)?.label : SMOKES.find((x) => x.kind === v.kind)?.label) ?? v.kind;
const n2 = (x: unknown) => (Math.round(Number(x) * 100) / 100).toString();

// the air: one entry per effect, with what it is in a line (details behind ?)
const AIR: { id: string; title: string; sub: string; sum: (v: Record<string, Value>) => string }[] = [
  {
    id: 'mist',
    title: 'Ground fog',
    sub: 'Fog from the floor up that characters wade through',
    sum: (v) => `Density ${n2(v.density)} · ${n2(v.thickness)} m deep`,
  },
  {
    id: 'wind',
    title: 'Wind',
    sub: 'Moves the fog, clouds, smoke and weather together',
    sum: (v) => `${n2(v.speed)} m/s from ${Math.round(Number(v.direction))}°`,
  },
  {
    id: 'weather',
    title: 'Weather',
    sub: 'Rain, snow, dust or petals around the view',
    sum: (v) => `${WEATHER[Math.round(Number(v.kind))] ?? 'Rain'} · amount ${n2(v.amount)}`,
  },
  {
    id: 'beams',
    title: 'Light beams',
    sub: 'Haze that lights up in spotlights’ cones',
    sum: (v) => `Strength ${n2(v.intensity)}`,
  },
  {
    id: 'clouds',
    title: 'Sky clouds',
    sub: 'Clouds over the map, lit by the sun',
    sum: (v) => `${Math.round(Number(v.coverage) * 100)}% cover`,
  },
  {
    id: 'underwater',
    title: 'Underwater',
    sub: 'Seen through water: its colour, light shafts, a gentle wobble',
    sum: (v) => `Clear to ${n2(v.clearness)} m · surface at ${n2(v.surface)} m`,
  },
];

const pickKey = 'kf.atmos.pick';
const readPick = () => {
  try {
    return localStorage.getItem(pickKey) || 'air:mist';
  } catch {
    return 'air:mist';
  }
};

export function AtmospherePage() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const nodes = useStore((s) => s.nodes);
  const selection = useStore((s) => s.studioSelection);
  useStore((s) => s.showEnglish);
  const chara = useStore((s) => s.studioSelection.map((id) => s.nodes[id]).find((n) => n?.type === 'Char') ?? Object.values(s.nodes).find((n) => n.type === 'Char'));

  const [pick, setPickState] = useState(readPick);
  const setPick = (p: string) => {
    setPickState(p);
    try {
      localStorage.setItem(pickKey, p);
    } catch {
      /* not remembered; fine */
    }
  };

  // the air's switches and summaries
  const [fx, setFx] = useState<Fx | null>(null);
  const loadFx = useCallback(() => {
    bridge
      .request<{ effects: Fx }>('fx.get')
      .then((r) => setFx(r?.effects ?? null))
      .catch(() => setFx(null));
  }, []);
  // what's placed in the scene
  const [items, setItems] = useState<AtmosItem[] | null>(null);
  const loadItems = useCallback(() => {
    call<{ items: AtmosItem[] }>('atmos.list').then((r) => r && setItems(r.items));
  }, []);
  useEffect(() => {
    if (status === 'open') (loadFx(), loadItems());
  }, [status, revision, loadFx, loadItems]);
  useEffect(() => {
    let t = 0;
    const later = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => (loadFx(), loadItems()), 250);
    };
    const evs = ['kf:history', 'kf:picture-changed', 'kf:picture-edited', 'studioex:look-changed', 'focus'];
    for (const ev of evs) window.addEventListener(ev, later);
    const off = bridge.on('fx.changed', (d) => {
      const e = (d as { effects?: Fx })?.effects;
      if (e) setFx(e);
    });
    return () => {
      window.clearTimeout(t);
      for (const ev of evs) window.removeEventListener(ev, later);
      off?.();
    };
  }, [loadFx, loadItems]);

  // a fog bank or plume picked in Studio or the Scene list: show it here
  const lastSel = useRef('');
  useEffect(() => {
    const key = selection.join(',');
    if (key === lastSel.current) return;
    if (!items) return; // not loaded yet: look again when they are
    lastSel.current = key;
    if (selection.length === 1 && items.some((x) => x.id === selection[0])) setPick(`obj:${selection[0]}`);
  }, [selection, items]); // eslint-disable-line react-hooks/exhaustive-deps

  const setAirOn = (id: string, on: boolean) => {
    setFx((s) => s && { ...s, [id]: { ...s[id], on } });
    call('fx.set', { effect: id, values: { on } }).then(() => window.dispatchEvent(new Event('kf:picture-edited')));
  };
  const setItemOn = (id: number, on: boolean) => {
    setItems((l) => l && l.map((x) => (x.id === id ? { ...x, values: { ...x.values, on } } : x)));
    bridge.request('atmos.set', { id, values: { on } }).catch((e) => toast((e as Error).message, 'error'));
  };
  const add = async (type: 'volume' | 'smoke', kind: string) => {
    const id = await call<number>('atmos.add', { type, kind });
    if (id == null) return;
    loadItems();
    studioSelect([id]);
    setPick(`obj:${id}`);
    toast(`Added ${(type === 'volume' ? VOLUMES : SMOKES).find((x) => x.kind === kind)?.label ?? 'it'}: move it with Studio’s handles`);
  };

  // the ground fog's ground: where this character's feet are (maps put their floors at different heights)
  const groundAtFeet = async () => {
    if (!chara) return;
    const y = await call<number>('atmos.feet', { id: chara.id });
    if (y == null) return;
    await call('fx.set', { effect: 'mist', values: { height: Math.round(y * 1000) / 1000 } });
    window.dispatchEvent(new Event('kf:picture-changed'));
    toast(`Ground fog starts at ${displayName(chara)}'s feet (${y.toFixed(2)} m)`, 'done');
  };
  // under water: rippling light from above (a Caustics projector pointing down), bubbles from a mouth
  const addCaustics = async () => {
    const id = await call<number>('proj.add', { values: { shape: 'caustics', mode: 'light', color: [0.62, 0.92, 1, 0.8], angle: 75, range: 12, soft: 0.35, falloff: 0.25, count: 6, speed: 1 } });
    if (id == null) return;
    const cam = await call<{ target: number[] }>('camera.get');
    if (cam) await call('object.set', { ids: [id], pos: [cam.target[0], cam.target[1] + 4, cam.target[2]], rot: [90, 0, 0] });
    window.dispatchEvent(new Event('kf:lighting-changed'));
    toast('Caustics added 4 m above, pointing down: its settings are in Look › Lighting. Ctrl+Z to undo', 'done');
  };
  const addBubbles = async (charaId: number) => {
    const id = await call<number>('atmos.add', { type: 'smoke', kind: 'bubbles', values: { attachTo: charaId, bone: 'mouth' } });
    if (id == null) return;
    loadItems();
    setPick(`obj:${id}`);
    toast('Bubbles added. Ctrl+Z to undo', 'done');
  };
  const soak = async () => {
    const n = await call<number>('atmos.soak', {});
    if (n) toast(`Soaked in rain: ${n} character${n === 1 ? '' : 's'}. Ctrl+Z to undo`, 'done');
  };

  const followSum = (v: AtmosValues) => {
    const to = nodes[v.attachTo];
    if (v.attachTo < 0 || !to) return '';
    const part = to.type === 'Char' ? BONES.find((b) => b.v === v.bone)?.label.toLowerCase() : '';
    return `on ${displayName(to)}${part ? `’s ${part}` : ''}`;
  };
  const itemSum = (it: AtmosItem) => {
    const v = it.values;
    const where = followSum(v);
    const kindPart = it.name.replace(/^Smoke · /, '') === kindLabel(v) ? '' : kindLabel(v);
    return [kindPart, where || (v.type === 'volume' ? `${v.size.map(n2).join(' × ')} m` : 'stays put')].filter(Boolean).join(' · ').replace(/^./, (c) => c.toUpperCase());
  };

  // the picked entry (back to the ground fog when it's gone)
  const [kind, rawId] = pick.split(':');
  const picked = kind === 'obj' ? items?.find((x) => x.id === Number(rawId)) : undefined;
  const exists = (kind === 'air' && AIR.some((a) => a.id === rawId)) || (kind === 'add' && (rawId === 'volume' || rawId === 'smoke')) || (kind === 'obj' && (items == null || !!picked));
  const cur = exists ? pick : 'air:mist';
  const [ck, cid] = cur.split(':');
  const air = ck === 'air' ? AIR.find((a) => a.id === cid)! : null;

  const row = (p: { id: string; name: string; sum: string; on: boolean; toggle?: (v: boolean) => void; swatch?: number[] }) => (
    <div key={p.id} className={`pic-item ${cur === p.id ? 'on' : ''} ${p.on ? 'active' : ''}`}>
      <button className="pic-item-btn" aria-pressed={cur === p.id} onClick={() => (setPick(p.id), p.id.startsWith('obj:') && studioSelect([Number(p.id.slice(4))]))}>
        <span className={`pic-dot ${p.on ? 'on' : ''}`} />
        <span className="pic-item-name">{p.name}</span>
        <small className="pic-item-sum">{p.sum}</small>
      </button>
      {p.swatch && <span className="pj-swatch" style={{ background: `rgb(${p.swatch.slice(0, 3).map((c) => Math.round(Math.min(1, c) * 255)).join(',')})` }} />}
      {p.toggle && <Switch on={p.on} onChange={p.toggle} label={p.name} />}
    </div>
  );
  const placed = items ?? [];

  return (
    <Page max={1400}>
      <div className="pic2">
        <nav className="pic-list" aria-label="Atmosphere">
          <section>
            <h3 className="pic-list-group">
              The air{' '}
              <Help text="Everything here shows in Studio right away, can be undone (Ctrl+Z), is saved with the scene, and its values can be keyed on the Timeline (◆). Fog banks and smoke are folders in the scene: selecting one in Studio picks it here. Stills and videos use the best quality by themselves." />
            </h3>
            {AIR.map((a) => {
              const v = fx?.[a.id];
              const on = v?.on === true;
              return row({ id: `air:${a.id}`, name: a.title, sum: v ? (on ? a.sum(v) : 'Off') : '', on, toggle: v ? (x) => setAirOn(a.id, x) : undefined });
            })}
          </section>
          <section>
            <h3 className="pic-list-group">In this scene</h3>
            {placed.length === 0 && <div className="lt-empty">Nothing placed yet</div>}
            {placed.map((it) =>
              row({ id: `obj:${it.id}`, name: it.name.replace(/^Smoke · /, ''), sum: itemSum(it), on: it.values.on && it.visible, swatch: it.values.color, toggle: (x) => setItemOn(it.id, x) }),
            )}
          </section>
          <section>
            <h3 className="pic-list-group">Add</h3>
            {row({ id: 'add:volume', name: 'Fog bank or cloud', sum: 'Fog you place and size', on: false })}
            {row({ id: 'add:smoke', name: 'Smoke or steam', sum: 'Cigarette, breath, tea, campfire…', on: false })}
          </section>
        </nav>

        <section className="pic-editor" aria-label="Settings">
          {air && (
            <>
              <EditorHead title={air.title} sub={air.sub}>
                {air.id === 'mist' && chara && (
                  <button className="btn small solid" onClick={groundAtFeet} title="Set the fog's Ground height to where this character's feet are (maps put their floors at different heights)">
                    Ground at {displayName(chara)}'s feet
                  </button>
                )}
                {air.id === 'weather' && chara && (
                  <button className="btn small solid" onClick={soak} title="Give every character the Rain liquid (Wet page): with rain and Rain soaks on, they get wetter the longer it rains on the timeline">
                    <Icon name="drop" size={11} /> Soak the characters
                  </button>
                )}
                {air.id === 'underwater' && (
                  <>
                    <button className="btn small solid" onClick={addCaustics} title="Caustics: rippling light, as under water. A Caustics projector above what the view looks at, pointing down, ripples light over everything below it (Look › Lighting)">
                      Caustics above
                    </button>
                    {chara && (
                      <button className="btn small solid" onClick={() => addBubbles(chara.id)} title="Bubbles rising from this character's mouth, in bursts">
                        Bubbles from {displayName(chara)}
                      </button>
                    )}
                  </>
                )}
              </EditorHead>
              <div className="pic-editor-cards">
                <EffectsPage key={air.id} only={[air.id]} />
              </div>
            </>
          )}
          {ck === 'obj' && picked && (
            <>
              <EditorHead
                title={picked.name.replace(/^Smoke · /, '')}
                sub={picked.values.type === 'volume' ? 'A volume of fog placed in the scene' : 'A plume of smoke or steam'}
                help={
                  picked.values.type === 'volume'
                    ? 'A folder in the scene: move, turn and resize it with Studio’s handles or the size here. Lit by the lights like the ground fog, drifting with the wind; it can move with a character or an object. Outlined in Studio’s view while selected. Up to 8 show at once.'
                    : 'Smoke or steam that curls, rises and drifts with the wind, lit by the scene, swirling round characters who move through it. It can come from a character’s mouth or fingertip, or any item, and follow it. The timeline shows the same plume at any moment.'
                }
              />
              <AtmosEditor key={picked.id} item={picked} onChanged={loadItems} onRemoved={() => (loadItems(), setPick(`add:${picked.values.type}`))} />
            </>
          )}
          {ck === 'add' && (
            <>
              <EditorHead
                title={cid === 'volume' ? 'Add a fog bank or cloud' : 'Add smoke or steam'}
                sub="It appears where the view is looking; point at a kind for what it's like"
                help={cid === 'volume' ? 'Fog you place and size: a pocket of mist, haze filling a room, a cloud, rising steam. Saved with the scene.' : 'A plume from a preset. Attach it to a character’s mouth or fingertip, or to an item, and it follows. Saved with the scene.'}
              />
              <div className="pj-shape-grid lt-shapes">
                {(cid === 'volume' ? VOLUMES : SMOKES).map((x) => (
                  <button key={x.kind} className="btn solid" title={x.hint} disabled={status !== 'open'} onClick={() => add(cid === 'volume' ? 'volume' : 'smoke', x.kind)}>
                    {x.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </Page>
  );
}

/** ◆: Timeline tracks for these values on this object, keyed at the playhead. */
function Key({ id, models, what }: { id: number; models: string[]; what: string }) {
  const hasTimeline = useStore((s) => !!s.tl);
  if (!hasTimeline) return <span className="fx-tools" />;
  return (
    <span className="fx-tools">
      <button
        className="btn icon"
        title={`Animate ${what}: add a Timeline track, keyed at the playhead`}
        onClick={async () => {
          try {
            for (const m of models) await bridge.request('timeline.addTrack', { owner: 'Keyframe Studio', model: `atmos.${m}`, oci: id, keyAt: liveTime() });
            await refreshTimeline();
            toast(`Track${models.length > 1 ? 's' : ''} added and keyed at the playhead: ${what}`);
          } catch (e) {
            toast((e as Error).message, 'error');
          }
        }}
      >
        <Icon name="key" size={13} />
      </button>
    </span>
  );
}

function Group({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <div className="atm-group">
      <h4>
        {title}
        {help && <Help text={help} />}
      </h4>
      {children}
    </div>
  );
}

function AtmosEditor({ item, onChanged, onRemoved }: { item: AtmosItem; onChanged: () => void; onRemoved: () => void }) {
  const nodes = useStore((s) => s.nodes);
  const [v, setV] = useState(item.values);
  const [more, setMore] = useState(false);
  // drags: shown at once, sent at most once a frame; what the scene says is taken whenever no edit is on its way
  // (so an undo right after a drag shows at once)
  const pending = useRef<Partial<AtmosValues> | null>(null);
  const raf = useRef(0);
  const sending = useRef(0);
  useEffect(() => {
    if (!raf.current && !sending.current) setV(item.values);
  }, [item.values]);
  const flush = () => {
    raf.current = 0;
    const p = pending.current;
    pending.current = null;
    if (!p) return;
    sending.current++;
    bridge
      .request('atmos.set', { id: item.id, values: p })
      .then(() => ('on' in p || 'attachTo' in p || 'bone' in p || 'kind' in p) && onChanged())
      .catch((e) => toast((e as Error).message, 'error'))
      .finally(() => sending.current--);
  };
  const set = (patch: Partial<AtmosValues>) => {
    setV((s) => ({ ...s, ...patch }));
    pending.current = { ...(pending.current ?? {}), ...patch };
    if (raf.current) return;
    raf.current = requestAnimationFrame(flush);
  };
  // leaving mid-drag: the last change still goes
  useEffect(
    () => () => {
      if (raf.current) (cancelAnimationFrame(raf.current), flush());
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const remove = async () => {
    if (await call('atmos.remove', { id: item.id })) {
      toast(`Removed ${item.name.replace(/^Smoke · /, '')}, Ctrl+Z to undo`);
      onRemoved();
    }
  };

  // anything it can follow: characters (a part of them), items, folders, lights — not itself
  const targets = Object.values(nodes).filter((n) => n.id !== item.id && (n.type === 'Char' || n.type === 'Item' || n.type === 'Folder' || n.type === 'Light'));
  const followed = nodes[v.attachTo];
  const followsChara = followed?.type === 'Char';
  const smoke = v.type === 'smoke';
  const id = item.id;
  const k = (m: string, what: string) => <Key id={id} models={[m]} what={what} />;

  const xyz = (label: string, help: string, vals: V3, axes: string[], step: number, min: number, max: number, onSet: (x: V3) => void, key?: ReactNode) => (
    <div className="fx-row">
      <label>
        {label}
        <Help text={help} />
      </label>
      <div className="body-ed-xyz">
        {[0, 1, 2].map((i) => (
          <DragNumber
            key={i}
            label={axes[i]}
            color={['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'][i]}
            value={vals[i]}
            step={step}
            digits={step < 0.01 ? 3 : 2}
            min={min}
            max={max}
            onPreview={(n) => onSet(vals.map((x, j) => (j === i ? n : x)) as V3)}
            onCommit={(n) => onSet(vals.map((x, j) => (j === i ? n : x)) as V3)}
          />
        ))}
      </div>
      {key ?? <span className="fx-tools" />}
    </div>
  );

  const follow = (
    <Group title={smoke ? 'Comes from' : 'Moves with'} help={smoke ? 'What it comes from and follows as it moves: a part of a character (the mouth for breath, a fingertip for a cigarette) or an item (a cup, a chimney). Nothing: it stays where its folder is.' : 'A character (a part of them) or an object it moves with. Nothing: it stays where its folder is (move it with Studio’s handles).'}>
      <div className="fx-row">
        <label>Follows</label>
        <span className="atm-follow">
          <select
            className="input"
            value={v.attachTo}
            onChange={(e) => {
              const to = Number(e.target.value);
              const ch = nodes[to]?.type === 'Char';
              set({ attachTo: to, bone: ch ? v.bone || (!smoke ? 'hips' : v.kind === 'breath' ? 'mouth' : 'fingerR') : '' });
            }}
          >
            <option value={-1}>Nothing (stays put)</option>
            {v.attachTo >= 0 && !followed && <option value={v.attachTo}>(gone)</option>}
            {targets.map((c) => (
              <option key={c.id} value={c.id}>
                {displayName(c)}
              </option>
            ))}
          </select>
          {followsChara && (
            <select className="input" value={v.bone} onChange={(e) => set({ bone: e.target.value })}>
              {BONES.map((b) => (
                <option key={b.v} value={b.v}>
                  {b.label}
                </option>
              ))}
            </select>
          )}
        </span>
        <span className="fx-tools" />
      </div>
      {v.attachTo >= 0 && xyz('Nudge', 'Move it a little from what it follows: across, up and forward, in metres, in that thing’s own directions', v.offset, ['↔', '↕', '⤢'], 0.002, -2, 2, (offset) => set({ offset }))}
    </Group>
  );

  return (
    <div className={`look-card fx-card atm-card ${v.on && item.visible ? '' : 'off'}`}>
      <div className="look-card-head">
        <div>
          <b>{kindLabel(v)}</b>
        </div>
        <button className="btn icon" title="Select it in Studio to move or turn it with the handles" onClick={() => studioSelect([item.id])}>
          <Icon name="target" size={13} />
        </button>
        <Switch on={v.on} onChange={(on) => set({ on })} label="On" />
        <Key id={id} models={['on']} what="on / off" />
        <button className="btn small solid danger" onClick={remove} title="Remove it (Ctrl+Z brings it back)">
          <Icon name="trash" size={12} />
          Remove
        </button>
      </div>
      <div className="look-card-body">
        {!item.visible && <div className="fx-warn">Hidden in the scene list: it shows again when its folder does.</div>}
        {!smoke && (
          <>
            <Group title="Shape">
              {v.kind === 'fog' && (
                <div className="fx-row">
                  <label>Form</label>
                  <div className="seg">
                    {(['box', 'sphere'] as const).map((s) => (
                      <button key={s} className={v.shape === s ? 'on' : ''} onClick={() => set({ shape: s })}>
                        {s === 'box' ? 'Box' : 'Round'}
                      </button>
                    ))}
                  </div>
                  <span />
                </div>
              )}
              {xyz('Size', 'Width, height and depth in metres (Studio’s handles scale it too)', v.size, ['W', 'H', 'D'], 0.05, 0.1, 60, (size) => set({ size }), <Key id={id} models={['width', 'height', 'depth']} what="the size" />)}
            </Group>
            <Group title="Look">
              <div className="fx-row">
                <label>Colour</label>
                <span>
                  <ColorInput value={v.color} onChange={(c) => set({ color: [c[0], c[1], c[2], 1] })} />
                </span>
                {k('color', 'the colour')}
              </div>
              <NumRow label="Density" value={v.density} min={0} max={8} step={0.01} tools={k('density', 'density')} onChange={(density) => set({ density })} />
              <NumRow label="Soft edge" help="How gradually it fades out towards its edge" value={v.softness} min={0.02} max={1} step={0.01} tools={k('softness', 'the soft edge')} onChange={(softness) => set({ softness })} />
              <button className="fx-more" onClick={() => setMore((m) => !m)}>
                <Icon name={more ? 'chevronDown' : 'chevronRight'} size={12} /> More
              </button>
              {more && (
                <>
                  <NumRow label="Wisps" help="0 = even; 1 = tufts and gaps" value={v.wisps} min={0} max={1} step={0.01} tools={k('wisps', 'wisps')} onChange={(wisps) => set({ wisps })} />
                  <NumRow label="Rise" help="How fast its wisps drift up (m/s; below 0 they sink)" value={v.rise} min={-1} max={3} step={0.01} tools={k('rise', 'rise')} onChange={(rise) => set({ rise })} />
                </>
              )}
            </Group>
            {follow}
          </>
        )}
        {smoke && (
          <>
            {follow}
            <Group title="Plume">
              <div className="fx-row">
                <label>Colour</label>
                <span>
                  <ColorInput value={v.color} onChange={(c) => set({ color: [c[0], c[1], c[2], 1] })} />
                </span>
                {k('color', 'the colour')}
              </div>
              <NumRow label="Amount" help="How much comes out" value={v.amount} min={0} max={5} step={0.01} tools={k('amount', 'the amount')} onChange={(amount) => set({ amount })} />
              <NumRow label="Opacity" value={v.opacity} min={0} max={3} step={0.01} tools={k('opacity', 'opacity')} onChange={(opacity) => set({ opacity })} />
              <NumRow label="Puff size" value={v.puffSize} min={0.1} max={5} step={0.01} tools={k('puffSize', 'puff size')} onChange={(puffSize) => set({ puffSize })} />
              {(v.kind === 'campfire' || v.light > 0) && (
                <NumRow label="Firelight" help="A warm, flickering light from the fire, with embers rising (0 = smoke only). It lights characters too with Lights on characters on (Look › Lighting)" value={v.light} min={0} max={5} step={0.01} tools={k('light', 'the firelight')} onChange={(light) => set({ light })} />
              )}
              <button className="fx-more" onClick={() => setMore((m) => !m)}>
                <Icon name={more ? 'chevronDown' : 'chevronRight'} size={12} /> More
              </button>
              {more && (
                <>
                  <NumRow label="Speed" help="How fast it leaves and rises" value={v.speed} min={0} max={5} step={0.01} tools={k('speed', 'speed')} onChange={(speed) => set({ speed })} />
                  <NumRow label="Lasts" help="How long each puff lasts, as a share of the preset's own" value={v.life} min={0.2} max={4} step={0.01} onChange={(life) => set({ life })} />
                  <NumRow label="Curl" help="How much it curls and breaks up" value={v.turbulence} min={0} max={5} step={0.01} tools={k('turbulence', 'curl')} onChange={(turbulence) => set({ turbulence })} />
                  <NumRow label="Wind" help="How much the wind pushes it" value={v.wind} min={0} max={5} step={0.01} tools={k('wind', 'wind')} onChange={(wind) => set({ wind })} />
                </>
              )}
            </Group>
          </>
        )}
      </div>
    </div>
  );
}
