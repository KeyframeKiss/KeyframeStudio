import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { displayName, liveTime, showTab, studioSelect, toast, useStore } from '../state/store';
import { ask } from './Dialogs';
import { DragNumber } from './DragNumber';
import { Chips, EditorHead, Group, NumRow, SwitchCard } from './EditorBits';
import { Help } from './Help';
import { ColorInput } from './LookPanel';
import { PathMap, smoothLine, type MapContext, type V3 } from './PathMap';
import { RouteEditor, css, type Route, type RouteMap } from './RoutesPage';

interface Rider {
  obj: number;
  name: string;
  type: string;
  mode: 'glide' | 'walk';
  start: number;
  duration: number;
  ease: string;
  face: boolean;
  turn: number;
  yaw: number;
  reverse: boolean;
  from: number;
}
interface PathInfo {
  id: string;
  name: string;
  closed: boolean;
  shown: boolean;
  color: number[];
  points: V3[];
  length: number;
  curve: V3[];
  riders: Rider[];
}

const EASE: { id: string; label: string }[] = [
  { id: 'linear', label: 'Steady' },
  { id: 'in', label: 'Speeds up' },
  { id: 'out', label: 'Slows down' },
  { id: 'inOut', label: 'Both' },
];
const secs = (v: number) => `${v.toFixed(2)} s`;

/**
 * Animate › Paths: Keyframe Studio's paths (smooth curves from a few points; what rides them is keyed on the
 * timeline, so scrubbing and renders match; a character can walk one with the Motion builder) and, below, Studio's
 * own routes.
 */
export function PathsPage() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const selection = useStore((s) => s.studioSelection);
  const nodes = useStore((s) => s.nodes);
  const [paths, setPaths] = useState<PathInfo[]>([]);
  const [map, setMap] = useState<RouteMap | null>(null);
  const [pick, setPick] = useState<string>('');
  const [point, setPoint] = useState<number | null>(null);
  const [routePoint, setRoutePoint] = useState<number | null>(null);
  const lastEdit = useRef(-1e9);

  const load = useCallback(() => {
    if (performance.now() - lastEdit.current < 700) return;
    bridge.request<{ paths: PathInfo[] }>('path.list', {}).then((r) => setPaths(r.paths)).catch(() => undefined);
    bridge.request<RouteMap>('route.list', {}).then(setMap).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, revision, load]);
  useEffect(() => {
    const off = bridge.on('path.changed', () => load());
    const t = window.setInterval(load, 1500);
    return () => {
      off?.();
      window.clearInterval(t);
    };
  }, [load]);

  const routes = map?.routes ?? [];
  const [kind, id] = pick.split(':');
  const path = kind === 'path' ? paths.find((p) => p.id === id) : kind === 'route' ? undefined : paths[0];
  const route = kind === 'route' ? routes.find((r) => String(r.id) === id) : undefined;
  const pathPick = path ? `path:${path.id}` : '';

  /** A path's new state from the bridge, shown at once. */
  const took = (p: PathInfo) => setPaths((l) => l.map((x) => (x.id === p.id ? p : x)));
  const send = (cmd: string, args: Record<string, unknown>) => {
    lastEdit.current = performance.now();
    return bridge
      .request<PathInfo & { paths?: PathInfo[] }>(cmd, args)
      .then((r) => {
        if (r?.paths) setPaths(r.paths);
        else if (r?.id) took(r);
        return r;
      })
      .catch((e) => {
        toast((e as Error).message, 'error');
        return null;
      });
  };

  const addPath = async () => {
    const p = await send('path.add', {});
    if (p?.id) {
      setPaths((l) => (l.some((x) => x.id === p.id) ? l : [...l, p]));
      setPick(`path:${p.id}`);
      setPoint(null);
    }
  };

  const ctx: MapContext = { chars: map?.chars ?? [], camera: map?.camera ?? null };
  const selected = selection.filter((s) => s >= 0 && nodes[s] && nodes[s].type !== 'node' && nodes[s].type !== 'RoutePoint' && nodes[s].type !== 'Route');

  return (
    <div className="pic2 routes-page">
      <nav className="pic-list" aria-label="Paths">
        <section>
          <h3 className="pic-list-group">
            Paths <Help text="Smooth curves through a few points. What you put on a path follows it on the timeline — from a start time, for as long as you set — so scrubbing, playing and renders always match. A character can walk one with the Motion builder." />
          </h3>
          {paths.length === 0 && <div className="lt-empty">None yet</div>}
          {paths.map((p) => (
            <div key={p.id} className={`pic-item ${pathPick === `path:${p.id}` ? 'on' : ''} ${p.riders.length ? 'active' : ''}`}>
              <button className="pic-item-btn" aria-pressed={pathPick === `path:${p.id}`} onClick={() => (setPick(`path:${p.id}`), setPoint(null))}>
                <span className="pic-dot on" style={{ background: css(p.color), borderColor: css(p.color) }} />
                <span className="pic-item-name">{p.name}</span>
                <small className="pic-item-sum">
                  {p.length.toFixed(1)} m · {p.riders.length ? p.riders.map((r) => r.name).join(', ') : 'nothing on it'}
                </small>
              </button>
            </div>
          ))}
        </section>
        <section>
          <h3 className="pic-list-group">Add</h3>
          <div className="pic-item">
            <button className="pic-item-btn" onClick={addPath} title="From the selected character (ahead of them), else where the camera looks">
              <span className="pic-dot" />
              <span className="pic-item-name">A path</span>
              <small className="pic-item-sum">From the selected character, or the view</small>
            </button>
          </div>
        </section>
        {routes.length > 0 && (
          <section>
            <h3 className="pic-list-group">
              Studio's routes <Help text="Studio's own routes, in older scenes: they run on their own clock, not the timeline. Make a path from one to put it on the timeline." />
            </h3>
            {routes.map((r) => (
              <div key={r.id} className={`pic-item ${pick === `route:${r.id}` ? 'on' : ''} ${r.play ? 'active' : ''}`}>
                <button className="pic-item-btn" aria-pressed={pick === `route:${r.id}`} onClick={() => (setPick(`route:${r.id}`), setRoutePoint(null))}>
                  <span className="pic-dot on" style={{ background: css(r.color), borderColor: css(r.color) }} />
                  <span className="pic-item-name">{nodes[r.id] ? displayName(nodes[r.id]) : r.name}</span>
                  <small className="pic-item-sum">
                    {r.points.length} points · {r.travellers.length ? `${r.travellers.length} on it` : 'nothing on it'}
                  </small>
                </button>
              </div>
            ))}
          </section>
        )}
      </nav>

      <section className="pic-editor" aria-label="Path">
        {route && map ? (
          <>
            <div className="route-legacy">
              <span>Studio's route: it runs on its own clock, not the timeline.</span>
              <button
                className="btn small solid"
                onClick={async () => {
                  const p = await send('path.fromRoute', { route: route.id });
                  if (p?.id) setPick(`path:${p.id}`);
                }}
              >
                Make a path from it
              </button>
            </div>
            <RouteEditor
              key={route.id}
              route={route}
              name={nodes[route.id] ? displayName(nodes[route.id]) : route.name}
              map={map}
              point={routePoint}
              setPoint={setRoutePoint}
              send={(cmd, args) => {
                lastEdit.current = performance.now();
                return bridge
                  .request<Route>(cmd, args)
                  .then((r) => (setMap((m) => (m ? { ...m, routes: m.routes.map((x) => (x.id === r.id ? r : x)) } : m)), r))
                  .catch((e) => (toast((e as Error).message, 'error'), null));
              }}
              selection={selected}
            />
          </>
        ) : path ? (
          <PathEditor key={path.id} path={path} others={paths.filter((p) => p.id !== path.id).map((p) => p.curve)} ctx={ctx} point={point} setPoint={setPoint} send={send} took={took} selection={selected} onRemoved={() => (setPick(''), load())} />
        ) : (
          <EditorHead title="Paths" sub="Add a path, drag its points on the map, then put something on it" help="A path is a smooth curve in the scene. What you put on it follows it on the timeline." />
        )}
      </section>
    </div>
  );
}

function PathEditor(p: {
  path: PathInfo;
  others: V3[][];
  ctx: MapContext;
  point: number | null;
  setPoint: (i: number | null) => void;
  send: (cmd: string, args: Record<string, unknown>) => Promise<PathInfo | null>;
  took: (x: PathInfo) => void;
  selection: number[];
  onRemoved: () => void;
}) {
  const { path: x, send } = p;
  const nodes = useStore((s) => s.nodes);
  const pts = x.points;
  const picked = p.point != null && p.point < pts.length ? p.point : null;
  const setPoints = (points: V3[], preview = false) => {
    p.took({ ...x, points, curve: smoothLine(points, x.closed) });
    return send('path.set', preview ? { id: x.id, points, preview: true } : { id: x.id, points });
  };
  const insertAfter = (i: number, pos: V3) => {
    const next = [...pts.slice(0, i + 1), pos, ...pts.slice(i + 1)];
    void setPoints(next).then(() => p.setPoint(i + 1));
  };
  const remove = (i: number) => {
    if (pts.length <= 2) return;
    void setPoints(pts.filter((_, k) => k !== i)).then(() => p.setPoint(null));
  };
  const addNext = () => {
    const i = picked ?? pts.length - 1;
    const a = pts[i],
      b = pts[i + 1];
    if (b) return insertAfter(i, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    const prev = pts[i - 1];
    let dx = prev ? a[0] - prev[0] : 1,
      dz = prev ? a[2] - prev[2] : 0;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) (dx = 1), (dz = 0);
    else (dx /= len), (dz /= len);
    insertAfter(i, [a[0] + dx, a[1], a[2] + dz]);
  };
  const ride = (r: Rider, patch: Partial<Rider>) => void send('path.ride', { id: x.id, obj: r.obj, ...patch });
  const isChar = (obj: number) => nodes[obj]?.type === 'Char';

  return (
    <>
      <EditorHead
        title={x.name}
        sub={`${x.length.toFixed(1)} m, ${pts.length} points${x.closed ? ', a loop' : ''}`}
        help="Drag the points on the map (from above; height is under Picked point). The curve goes smoothly through every point, so a few are enough. Whatever is on the path follows it on the timeline."
      >
        <button
          className="btn small solid"
          onClick={async () => {
            if (!(await ask(`Remove the path “${x.name}”? What's on it stops following it (its path keys go). Ctrl+Z brings it back.`, { title: 'Remove a path', ok: 'Remove' }))) return;
            const r = await send('path.remove', { id: x.id });
            if (r) p.onRemoved();
          }}
        >
          Remove
        </button>
      </EditorHead>
      <div className="pic-editor-cards">
        <div className="look-card fx-card atm-card">
          <div className="look-card-body">
            <Group title="Map" help="From above, north up. Drag a point to move it; double-click empty ground to add one after the picked point; Delete removes the picked one. Scroll to zoom, drag the ground to pan. Characters are the round marks, the camera the triangle; other paths are dashed.">
              <PathMap
                fitKey={x.id}
                points={pts.map((q, i) => ({ id: String(i), pos: q, label: String(i + 1) }))}
                line={(m) => smoothLine(m.map((q) => q.pos), x.closed)}
                color={css(x.color)}
                others={p.others}
                ctx={p.ctx}
                picked={picked == null ? null : String(picked)}
                canDelete={pts.length > 2}
                onPick={(id) => p.setPoint(Number(id))}
                onMove={(id, pos, done) => {
                  const i = Number(id);
                  void setPoints(pts.map((q, k) => (k === i ? pos : q)), !done);
                }}
                onAdd={(pos) => insertAfter(picked ?? pts.length - 1, pos)}
                onDelete={(id) => remove(Number(id))}
              />
              <div className="route-points-bar">
                <span className="route-points-label">Points</span>
                <Chips list={pts.map((_, i) => ({ id: String(i), label: String(i + 1) }))} value={picked == null ? '' : String(picked)} onPick={(id) => p.setPoint(Number(id))} />
                <span className="route-points-tools">
                  <button className="btn small solid" onClick={addNext} title={picked != null ? 'After the picked point, halfway to the next (or a metre on past the last)' : 'A metre on past the last'}>
                    + Add a point
                  </button>
                  <button className="btn small solid" disabled={picked == null || pts.length <= 2} onClick={() => picked != null && remove(picked)} title={pts.length <= 2 ? 'A path needs two points' : 'Remove the picked point'}>
                    Remove point
                  </button>
                </span>
              </div>
            </Group>
            {picked != null ? (
              <Group title={`Picked point · ${picked + 1}`}>
                <div className="fx-row">
                  <label>
                    Where
                    <Help text="Across (X) and along (Z) the ground, in metres." />
                  </label>
                  <span className="ed-pair route-xyz">
                    <DragNumber value={pts[picked][0]} step={0.01} digits={2} unit=" m" label="X" onCommit={(v) => void setPoints(pts.map((q, k) => (k === picked ? [v, q[1], q[2]] : q)))} />
                    <DragNumber value={pts[picked][2]} step={0.01} digits={2} unit=" m" label="Z" onCommit={(v) => void setPoints(pts.map((q, k) => (k === picked ? [q[0], q[1], v] : q)))} />
                  </span>
                  <span className="fx-tools" />
                </div>
                <div className="fx-row">
                  <label>
                    Height
                    <Help text="For a character walking it, the ground's height there." />
                  </label>
                  <span className="ed-pair">
                    <DragNumber value={pts[picked][1]} step={0.01} digits={2} unit=" m" onCommit={(v) => void setPoints(pts.map((q, k) => (k === picked ? [q[0], v, q[2]] : q)))} />
                  </span>
                  <span className="fx-tools" />
                </div>
              </Group>
            ) : (
              <p className="hint">Click a point on the map to move it by numbers or set its height.</p>
            )}
            <Group title="Path">
              <div className="fx-row">
                <label>Name</label>
                <input
                  className="input"
                  key={x.id + x.name}
                  defaultValue={x.name}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                  onBlur={(e) => e.target.value.trim() && e.target.value !== x.name && void send('path.set', { id: x.id, name: e.target.value })}
                />
                <span className="fx-tools" />
              </div>
              <SwitchCard on={x.closed} label="Loops round" help="The path closes, from the last point back to the first (three points at least)." onChange={(closed) => void send('path.set', { id: x.id, closed })} />
              <SwitchCard on={x.shown} label="Line in Studio's view" help="Drawn over Studio's picture while you work; never in renders." onChange={(shown) => void send('path.set', { id: x.id, shown })} />
              <div className="fx-row">
                <label>Colour</label>
                <span className="ed-pair">
                  <ColorInput value={x.color} onChange={(color) => void send('path.set', { id: x.id, color })} />
                </span>
                <span className="fx-tools" />
              </div>
            </Group>
            <Group title="On this path" help="What follows the path. An object glides along it on the timeline from a start time, for as long as you set. A character can glide too, or walk it: their Motion builder walk carries them along it, feet planted. What's on a path keeps its keys in a “Path:” folder (a walk in its Motion folder).">
              {x.riders.length === 0 && <p className="hint">Nothing yet: select something in the scene list or in Studio, then put it on.</p>}
              {x.riders.map((r) => (
                <div className="path-rider" key={r.obj}>
                  <div className="path-rider-head">
                    <b title={r.name}>{r.name}</b>
                    {isChar(r.obj) && (
                      <Chips
                        list={[
                          { id: 'glide', label: 'Glides', help: 'Moved along the path on the timeline, as it is' },
                          { id: 'walk', label: 'Walks', help: 'Their Motion builder walk carries them along the path, feet planted' },
                        ]}
                        value={r.mode}
                        onPick={(mode) => ride(r, { mode: mode as Rider['mode'] })}
                      />
                    )}
                    <span className="path-rider-tools">
                      <button className="btn small solid" onClick={() => studioSelect([r.obj])}>
                        Select
                      </button>
                      <button className="btn small solid" onClick={() => void send('path.unride', { id: x.id, obj: r.obj })} title="Take it off the path (its path keys go)">
                        Take off
                      </button>
                    </span>
                  </div>
                  {r.mode === 'glide' ? (
                    <>
                      <div className="fx-row">
                        <label>When</label>
                        <span className="ed-pair route-xyz">
                          <DragNumber value={r.start} step={0.01} digits={2} min={0} format={secs} label="From" title="When it sets off (timeline seconds)" onCommit={(start) => ride(r, { start })} />
                          <DragNumber value={r.duration} step={0.01} digits={2} min={0.05} format={secs} label="Takes" title="How long it takes to get to the end" onCommit={(duration) => ride(r, { duration })} />
                        </span>
                        <span className="fx-tools">
                          <button className="btn small solid" onClick={() => ride(r, { start: Math.round(liveTime() * 100) / 100 })} title="Set off at the playhead">
                            Playhead
                          </button>
                        </span>
                      </div>
                      <div className="fx-row">
                        <label>Easing</label>
                        <Chips list={EASE} value={r.ease} onPick={(ease) => ride(r, { ease })} />
                        <span className="fx-tools" />
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="hint path-walk-hint">
                        The walk's own pace sets how far along they get.{' '}
                        <button className="btn small solid" onClick={() => showTab('animate', 'motion')}>
                          Motion builder
                        </button>
                      </p>
                      <NumRow label="Starts" help="Metres along the path where the walk begins." value={r.from} min={0} max={Math.max(1, x.length)} step={0.05} digits={2} unit=" m" onChange={(from) => ride(r, { from })} />
                    </>
                  )}
                  {(r.mode === 'walk' || r.face) && <NumRow label="Turns over" help="How long a turn takes to settle: longer is lazier, 0 snaps to the way the path goes." value={r.turn} min={0} max={2} step={0.05} digits={2} unit=" s" onChange={(turn) => ride(r, { turn })} />}
                  {r.mode === 'glide' && <SwitchCard on={r.face} label="Faces the way it goes" help="Off: it keeps the way it faces now." onChange={(face) => ride(r, { face })} />}
                  {r.mode === 'glide' && r.face && !isChar(r.obj) && <NumRow label="Its front" help="Turn it if what should lead isn't its front (an item modelled facing sideways)." value={r.yaw} min={-180} max={180} step={1} digits={0} unit="°" onChange={(yaw) => ride(r, { yaw })} />}
                  <SwitchCard on={r.reverse} label="Backwards along it" help="From the last point to the first." onChange={(reverse) => ride(r, { reverse })} />
                </div>
              ))}
              <div className="fx-row">
                <label />
                <span className="ed-pair">
                  <button
                    className="btn small solid"
                    disabled={p.selection.length === 0}
                    onClick={async () => {
                      for (const obj of p.selection) await send('path.ride', { id: x.id, obj });
                    }}
                    title="Select objects or characters in the scene list or in Studio first"
                  >
                    {p.selection.length > 1 ? `Put the ${p.selection.length} selected on it` : 'Put the selected on it'}
                  </button>
                </span>
                <span className="fx-tools" />
              </div>
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}
