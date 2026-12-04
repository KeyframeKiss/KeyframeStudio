import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { useLibMeta } from '../lib/libmeta';
import { pressable } from '../lib/pressable';
import { call, displayName, toast, useStore } from '../state/store';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { ask } from './Dialogs';
import { DragNumber } from './DragNumber';
import { Help } from './Help';
import { Icon } from './Icon';
import { Switch } from './LookPanel';
import { StarIcon } from './StarIcon';

interface MapItem {
  no: number;
  name: string;
  nameEn?: string;
  /** 1: has a picture, 0: not yet */
  thumb: number;
}
interface MapNow {
  no: number;
  name: string;
  loading: boolean;
  hasSun: boolean;
  sun: number;
  suns: string[];
  hasOption: boolean;
  option: boolean;
  pos: [number, number, number];
  rot: [number, number, number];
}
interface Batch {
  running: boolean;
  queued: number;
  done: number;
}
interface MapCatalog {
  folder: string;
  items: MapItem[];
  current: MapNow;
  batch: Batch;
}
type Show = 'all' | 'fav' | 'recent';

const mapName = (m: { name: string; nameEn?: string }) => displayName({ name: m.name, nameEn: m.nameEn });
const key = (no: number) => String(no);

/**
 * Library › Maps: every map Studio has, its own and mods', with a picture of each (taken the first time it's loaded
 * from here, or all at once), search, favourites and recent. Click one to load it into the scene; the one in the
 * scene has its sun, extras and place on the left. Every change is one undo step.
 */
export function MapLibrary() {
  const status = useStore((s) => s.status);
  useStore((s) => s.showEnglish);
  const lib = useLibMeta('maps');
  const [cat, setCat] = useState<MapCatalog | null>(null);
  const [now, setNow] = useState<MapNow | null>(null);
  const [bust, setBust] = useState<Record<number, number>>({});
  const [batch, setBatch] = useState<Batch | null>(null);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const load = useCallback(async () => {
    const c = await call<MapCatalog>('maps.catalog');
    if (!c) return;
    setCat(c);
    setNow(c.current);
    setBatch(c.batch.running ? c.batch : null);
  }, []);
  useEffect(() => {
    if (status === 'open') void load();
  }, [status, load]);
  useEffect(() => {
    const off1 = bridge.on('maps.changed', (d) => setNow(d as MapNow));
    const off2 = bridge.on('maps.picture', (d) => {
      const { no, ok, queued, finished } = d as { no: number; ok: boolean; queued: number; finished?: boolean };
      if (no >= 0) {
        setCat((c) => c && { ...c, items: c.items.map((m) => (m.no === no ? { ...m, thumb: ok ? 1 : m.thumb } : m)) });
        setBust((b) => ({ ...b, [no]: Date.now() }));
      }
      setBatch((b) => (finished ? null : b ? { ...b, queued, done: b.done + 1 } : b));
      if (finished) void call<MapNow>('maps.current').then((c) => c && setNow(c));
    });
    const off3 = bridge.on('scene.reset', () => window.setTimeout(() => void call<MapNow>('maps.current').then((c) => c && setNow(c)), 1500));
    return () => (off1(), off2(), off3());
  }, []);

  const items = cat?.items ?? [];
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let list = items.filter((m) => {
      if (show === 'fav' && !lib.get(key(m.no)).favorite) return false;
      if (show === 'recent' && !lib.get(key(m.no)).lastUsed) return false;
      const hay = `${m.name} ${m.nameEn ?? ''} ${m.no}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    if (show === 'recent') list = [...list].sort((a, b) => (lib.get(key(b.no)).lastUsed ?? 0) - (lib.get(key(a.no)).lastUsed ?? 0));
    return list;
  }, [items, q, show, lib.meta]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (m: MapItem | null) => {
    if (now?.loading) return toast('A map is still loading');
    const r = await call('maps.set', { no: m ? m.no : -1 });
    if (r == null) return;
    if (m) lib.markUsed(key(m.no));
    setNow((n) => n && { ...n, loading: true });
    toast(m ? `Loading ${mapName(m)}… Ctrl+Z puts the last map back` : 'No map. Ctrl+Z puts it back');
  };
  const options = async (patch: Partial<Pick<MapNow, 'sun' | 'option' | 'pos' | 'rot'>>) => {
    setNow((n) => n && { ...n, ...patch });
    const r = await call<MapNow>('maps.options', patch);
    if (r) setNow(r);
  };
  const picture = async (fromView: boolean) => {
    if (await call('maps.picture', { fromView })) toast(fromView ? 'New picture from Studio’s view' : 'New picture', 'done');
  };
  const missing = items.filter((m) => !m.thumb).length;
  const makeAll = async () => {
    if (!(await ask(`Make the pictures of ${missing} map${missing === 1 ? '' : 's'}? Each map is loaded in turn (a second or two each; it waits while the timeline plays). The scene's own map and its settings come back afterwards.`, { title: 'Make map pictures', ok: 'Make them' }))) return;
    const b = await call<Batch>('maps.picturesAll', {});
    if (b) setBatch(b.running ? b : null);
  };

  if (!cat) return <div className="empty">{status === 'open' ? 'Reading Studio’s maps…' : 'Waiting for Studio…'}</div>;
  const url = (no: number) => `sximg://thumb/?p=${encodeURIComponent(`${cat.folder}\\${no}.jpg`)}${bust[no] ? `&v=${bust[no]}` : ''}`;
  const cur = now && now.no >= 0 ? items.find((m) => m.no === now.no) : undefined;

  return (
    <div className="items-lib maps-lib">
      <aside className="items-side">
        <h2 className="page-title">Maps</h2>
        <input className="input" placeholder={`Search ${items.length} maps…`} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg items-show">
          {(['all', 'fav', 'recent'] as Show[]).map((s) => (
            <button key={s} className={show === s ? 'on' : ''} onClick={() => setShow(s)}>
              {s === 'all' ? 'All' : s === 'fav' ? '★ Favourites' : 'Recent'}
            </button>
          ))}
        </div>
        <section className="maps-now">
          <h3>
            In this scene
            <Help text="The map loaded now and its own settings: Studio's sun (day, evening, night, on maps that have one), the map's extra objects (on maps that have them), and where the map sits. Ctrl+Z undoes any of it." />
          </h3>
          {!now || now.no < 0 ? (
            <p className="hint">No map</p>
          ) : (
            <>
              <div className="maps-now-name">
                {now.loading && <span className="items-wait" />}
                <b>{cur ? mapName(cur) : now.name}</b>
              </div>
              {now.hasSun && (
                <div className="maps-row">
                  <label>Sun</label>
                  <div className="seg">
                    {now.suns.map((s, i) => (
                      <button key={s} className={now.sun === i ? 'on' : ''} onClick={() => options({ sun: i })}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {now.hasOption && (
                <div className="maps-row">
                  <label>Extras</label>
                  <Switch on={now.option} onChange={(option) => options({ option })} label="The map's extra objects" />
                </div>
              )}
              <div className="maps-row wide">
                <label>
                  Position
                  <Help text="Where the map sits, in metres (across, up, forward), and how far it's turned: to line a map up with the characters instead of moving every character." />
                </label>
                <div className="maps-xyz">
                  {[0, 1, 2].map((i) => (
                    <DragNumber key={i} value={now.pos[i]} step={0.01} digits={2} label={['X', 'Y', 'Z'][i]} color={['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'][i]} onCommit={(v) => options({ pos: now.pos.map((x, j) => (j === i ? v : x)) as MapNow['pos'] })} />
                  ))}
                </div>
              </div>
              <div className="maps-row">
                <label>Turn</label>
                <div className="maps-xyz one">
                  <DragNumber value={now.rot[1]} step={1} digits={1} unit="°" onCommit={(v) => options({ rot: [now.rot[0], v, now.rot[2]] })} />
                  {(now.pos.some((v) => Math.abs(v) > 1e-4) || now.rot.some((v) => Math.abs(v) > 1e-4)) && (
                    <button className="btn small solid" onClick={() => options({ pos: [0, 0, 0], rot: [0, 0, 0] })} title="Back where the map was made to be">
                      Reset
                    </button>
                  )}
                </div>
              </div>
              <div className="maps-actions">
                <button className="btn small solid" onClick={() => picture(false)} title="Its picture again, from the standing view near its middle">
                  New picture
                </button>
                <button className="btn small solid" onClick={() => picture(true)} title="Its picture from Studio's view as it is now (the characters left out)">
                  Picture from the view
                </button>
                <button className="btn small solid" onClick={() => pick(null)} title="Take the map away (Ctrl+Z puts it back)">
                  No map
                </button>
              </div>
            </>
          )}
        </section>
      </aside>

      <section className="items-main">
        <div className="items-bar">
          <b>{shown.length}</b>
          <span className="pn-note">maps</span>
          <Help text="Click a map to load it into the scene (Ctrl+Z puts the last one back). A map gets its picture the first time it's loaded from here, from a standing view near its middle without the characters; or make them all at once. ★ keeps a favourite." />
          <span style={{ flex: 1 }} />
          {batch ? (
            <>
              <span className="pn-note">Making pictures… {batch.queued} to go</span>
              <button className="btn small solid" onClick={() => call('maps.picturesCancel')}>
                Stop
              </button>
            </>
          ) : (
            missing > 0 && (
              <button className="btn small solid" onClick={makeAll} title="Load each map without a picture in turn and take its picture; the scene's own map comes back after">
                Make {missing} picture{missing === 1 ? '' : 's'}
              </button>
            )
          )}
          <button className="btn small solid" onClick={load} title="Read Studio's map list again (after adding mods)">
            Refresh
          </button>
        </div>
        <div className="items-scroll">
          {!shown.length && <div className="empty">{show === 'fav' ? 'No favourites yet: star maps to keep them here.' : show === 'recent' ? 'Maps you load show up here.' : 'Nothing matches.'}</div>}
          <div className="maps-grid">
            {shown.map((m) => {
              const fav = !!lib.get(key(m.no)).favorite;
              const on = now?.no === m.no;
              return (
                <div
                  key={m.no}
                  {...pressable}
                  aria-label={mapName(m)}
                  className={`items-tile maps-tile ${on ? 'on' : ''}`}
                  onClick={() => !on && pick(m)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({
                      x: e.clientX,
                      y: e.clientY,
                      items: [
                        { header: true, label: on ? `${mapName(m)} (in the scene)` : mapName(m) },
                        ...(on ? [] : [{ label: 'Load into the scene', action: () => pick(m) }]),
                        { label: fav ? 'Remove from favourites' : 'Add to favourites', action: () => lib.toggleFavorite(key(m.no)) },
                        { label: m.thumb ? 'Take its picture again' : 'Take its picture', action: () => call('maps.picturesAll', { nos: [m.no] }).then((b) => b && setBatch(b as Batch)) },
                      ],
                    });
                  }}
                  title={`${mapName(m)}${on ? '\nIn the scene' : '\nClick to load it into the scene'}`}
                >
                  <div className="items-pic">
                    {m.thumb ? <img src={url(m.no)} alt="" loading="lazy" draggable={false} /> : <span className="maps-nopic"><Icon name="map" size={22} />no picture yet</span>}
                    {on && <span className="maps-badge">{now?.loading ? 'Loading…' : 'In the scene'}</span>}
                  </div>
                  <span className="items-name">{mapName(m)}</span>
                  <button
                    className={`items-star ${fav ? 'on' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      lib.toggleFavorite(key(m.no));
                    }}
                    title={fav ? 'Remove from favourites' : 'Add to favourites'}
                  >
                    <StarIcon filled={fav} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

// ================================================================== backgrounds and frames

interface BgList {
  kind: 'bg' | 'frame';
  folder: string;
  current: string;
  visible: boolean;
  files: { file: string; size: number }[];
}

/**
 * Library › Backgrounds: Studio's 2D pictures behind the scene (UserData/bg) and frames over it (UserData/frame), each
 * shown as itself. Click one to use it, None for none; add a picture from anywhere. Ctrl+Z undoes.
 */
export function BackgroundLibrary() {
  const status = useStore((s) => s.status);
  const lib = useLibMeta('backgrounds');
  const [kind, setKind] = useState<'bg' | 'frame'>('bg');
  const [got, setGot] = useState<BgList | null>(null);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<Show>('all');
  // a reply for the other kind (switched while it was on its way) is dropped, and never shown under this one
  const kindRef = useRef(kind);
  kindRef.current = kind;
  const setList = (l: BgList) => l.kind === kindRef.current && setGot(l);
  const list = got && got.kind === kind ? got : null;

  const load = useCallback(async () => {
    const l = await call<BgList>('bg.list', { kind });
    if (l && l.kind === kindRef.current) setGot(l);
  }, [kind]);
  useEffect(() => {
    if (status === 'open') void load();
  }, [status, load]);
  useEffect(() => bridge.on('bg.changed', () => void load()), [load]);

  const set = async (file: string) => {
    const l = await call<BgList>('bg.set', { kind, file });
    if (!l) return;
    setList(l);
    if (file) lib.markUsed(`${kind}:${file}`);
  };
  const addPicture = async () => {
    const p = await window.studioEx?.openImage?.();
    if (!p) return;
    const l = await call<BgList & { added: string }>('bg.add', { kind, path: p });
    if (!l) return;
    setList(l);
    await set(l.added);
    toast(`Added ${l.added} to UserData/${kind}`, 'done');
  };

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let files = (list?.files ?? []).filter((f) => {
    const m = lib.get(`${kind}:${f.file}`);
    if (show === 'fav' && !m.favorite) return false;
    if (show === 'recent' && !m.lastUsed) return false;
    return words.every((w) => f.file.toLowerCase().includes(w));
  });
  if (show === 'recent') files = [...files].sort((a, b) => (lib.get(`${kind}:${b.file}`).lastUsed ?? 0) - (lib.get(`${kind}:${a.file}`).lastUsed ?? 0));
  const url = (f: string) => `sximg://thumb/?p=${encodeURIComponent(`${list!.folder}\\${f}`)}`;
  const isBg = kind === 'bg';

  return (
    <div className="items-lib maps-lib">
      <aside className="items-side">
        <h2 className="page-title">Backgrounds</h2>
        <div className="seg items-show">
          <button className={isBg ? 'on' : ''} onClick={() => setKind('bg')} title="A picture behind the scene, where there's no map (or around it)">
            Backgrounds
          </button>
          <button className={!isBg ? 'on' : ''} onClick={() => setKind('frame')} title="A frame over the picture: a border, an overlay">
            Frames
          </button>
        </div>
        <input className="input" placeholder={`Search ${list?.files.length ?? 0} ${isBg ? 'backgrounds' : 'frames'}…`} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg items-show">
          {(['all', 'fav', 'recent'] as Show[]).map((s) => (
            <button key={s} className={show === s ? 'on' : ''} onClick={() => setShow(s)}>
              {s === 'all' ? 'All' : s === 'fav' ? '★ Favourites' : 'Recent'}
            </button>
          ))}
        </div>
        <section className="maps-now">
          <h3>
            In this scene
            <Help text={isBg ? 'Studio shows the background behind everything: on its own (no map) it fills the view; with a map it shows where the map has no sky. Saved with the scene.' : 'A frame is shown over Studio’s view: borders, vignettes, overlays (PNG with see-through parts). Saved with the scene.'} />
          </h3>
          <div className="maps-now-name">
            <b>{list?.current || 'None'}</b>
          </div>
          {isBg && list && (
            <div className="maps-row">
              <label>Shown</label>
              <Switch on={list.visible} onChange={(on) => call<BgList>('bg.visible', { on }).then((l) => l && setList(l))} label="Show the background" />
            </div>
          )}
          <div className="maps-actions">
            {window.studioEx?.openImage && (
              <button className="btn small solid" onClick={addPicture} title={`Copy a PNG or JPG into UserData/${kind} and use it`}>
                Add a picture…
              </button>
            )}
            {list && window.studioEx?.openFolder && (
              <button className="btn small solid" onClick={() => window.studioEx?.openFolder?.(list.folder)} title={`Open UserData/${kind}`}>
                Open the folder
              </button>
            )}
          </div>
        </section>
      </aside>
      <section className="items-main">
        <div className="items-bar">
          <b>{files.length}</b>
          <span className="pn-note">{isBg ? 'backgrounds' : 'frames'}</span>
          <Help text="Click one to use it in the scene, None to take it away. Ctrl+Z undoes. ★ keeps a favourite. Pictures in the folder show here as they are." />
          <span style={{ flex: 1 }} />
          <button className="btn small solid" onClick={load} title="Read the folder again">
            Refresh
          </button>
        </div>
        <div className="items-scroll">
          {list && !files.length && show !== 'all' && <div className="empty">{show === 'fav' ? `No favourites yet: star ${isBg ? 'backgrounds' : 'frames'} to keep them here.` : `${isBg ? 'Backgrounds' : 'Frames'} you use show up here.`}</div>}
          <div className="maps-grid">
            <div {...pressable} className={`items-tile maps-tile ${!list?.current ? 'on' : ''}`} onClick={() => set('')} title="No picture">
              <div className="items-pic">
                <span className="maps-nopic">None</span>
              </div>
              <span className="items-name">None</span>
            </div>
            {files.map((f) => {
              const k = `${kind}:${f.file}`;
              const fav = !!lib.get(k).favorite;
              const on = list?.current?.toLowerCase() === f.file.toLowerCase();
              return (
                <div key={f.file} {...pressable} className={`items-tile maps-tile ${on ? 'on' : ''} ${isBg ? '' : 'frame'}`} onClick={() => set(f.file)} title={`${f.file}\n${(f.size / 1048576).toFixed(1)} MB${on ? '\nIn the scene' : ''}`}>
                  <div className="items-pic">
                    <img src={url(f.file)} alt="" loading="lazy" draggable={false} />
                    {on && <span className="maps-badge">In the scene</span>}
                  </div>
                  <span className="items-name">{f.file.replace(/\.(png|jpe?g)$/i, '')}</span>
                  <button
                    className={`items-star ${fav ? 'on' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      lib.toggleFavorite(k);
                    }}
                    title={fav ? 'Remove from favourites' : 'Add to favourites'}
                  >
                    <StarIcon filled={fav} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
