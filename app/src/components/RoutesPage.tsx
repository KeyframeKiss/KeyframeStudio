import { PathMap, type MapContext } from './PathMap';
import { studioSelect } from '../state/store';
import { DragNumber } from './DragNumber';
import { Chips, EditorHead, Group, NumRow, SwitchCard } from './EditorBits';
import { Help } from './Help';
import { ColorInput, Switch } from './LookPanel';

type V3 = [number, number, number];
type RGBA = [number, number, number, number];
export interface RoutePoint {
  id: number;
  number: number;
  name: string;
  speed: number;
  ease: string;
  curve: boolean;
  link: boolean;
  pos: V3;
}
export interface Route {
  id: number;
  name: string;
  play: boolean;
  playing: boolean;
  loop: boolean;
  orient: 'None' | 'Y' | 'XY';
  line: boolean;
  color: RGBA;
  children: number;
  travellers: { id: number; name: string; type: string }[];
  points: RoutePoint[];
  added?: number;
}
export interface RouteMap extends MapContext {
  routes: Route[];
}

export const FACING: { id: Route['orient']; label: string; help: string }[] = [
  { id: 'None', label: 'Fixed', help: 'What travels keeps facing the same way' },
  { id: 'Y', label: 'Turns', help: 'Turns left and right to face the way it goes' },
  { id: 'XY', label: 'Tilts too', help: 'Turns to face the way it goes and tilts up and down with the path' },
];
export const EASES: { id: string; label: string }[] = [
  { id: 'linear', label: 'Steady' },
  { id: 'easeInQuad', label: 'Speeds up' },
  { id: 'easeOutQuad', label: 'Slows down' },
  { id: 'easeInOutQuad', label: 'Both' },
];

export const pointName = (p: RoutePoint) => (p.number === 0 ? 'Start' : `Point ${p.number}`);
export const css = (c: RGBA | number[]) => `rgb(${c.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)).join(',')})`;

export function RouteEditor(p: {
  route: Route;
  name: string;
  map: RouteMap;
  point: number | null;
  setPoint: (id: number | null) => void;
  send: (cmd: string, args: Record<string, unknown>) => Promise<Route | null>;
  selection: number[];
}) {
  const { route: r, send } = p;
  const picked = r.points.find((x) => x.id === p.point) ?? null;
  const setPt = (pt: RoutePoint, patch: Partial<RoutePoint>) => void send('route.setPoint', { id: pt.id, ...patch });
  const movePt = (pt: RoutePoint, pos: V3) => void send('route.movePoint', { id: pt.id, pos });
  const onIt = r.travellers;
  /** A point at a place, after the picked one (else at the end), then picked. */
  const addAt = (pos: V3) =>
    void send('route.addPoint', { id: r.id, pos, after: picked ? r.points.indexOf(picked) : r.points.length - 1 }).then((x) => x?.added != null && p.setPoint(x.added));
  /** The button's new point: halfway to the next one, or a metre on past the last in the way the route was going. */
  const addNext = () => {
    const pts = r.points;
    const i = picked ? pts.indexOf(picked) : pts.length - 1;
    const a = pts[i];
    const b = pts[i + 1];
    if (b) return addAt([(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2, (a.pos[2] + b.pos[2]) / 2]);
    const prev = pts[i - 1];
    let dx = prev ? a.pos[0] - prev.pos[0] : 1,
      dz = prev ? a.pos[2] - prev.pos[2] : 0;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) (dx = 1), (dz = 0); // on top of each other: just to one side
    else (dx /= len), (dz /= len);
    addAt([a.pos[0] + dx, a.pos[1], a.pos[2] + dz]);
  };
  const removePt = (pt: RoutePoint) => void send('route.deletePoint', { id: pt.id }).then(() => p.setPoint(null));
  return (
    <>
      <EditorHead
        title={p.name}
        sub={`${r.points.length} points${r.loop ? ', a loop' : ''}${r.play ? ', playing' : ''}`}
        help="Drag the points on the map (from above; their height is under Picked point). Double-click the map to add a point after the picked one, Delete removes it. Studio's handles move them too."
      >
        <button className="btn small solid" onClick={() => studioSelect([r.id])} title="Select the route in Studio (its handles move all of it)">
          Select in Studio
        </button>
      </EditorHead>
      <div className="pic-editor-cards">
        <div className="look-card fx-card atm-card">
          <div className="look-card-body">
            <Group title="Map" help="From above, north up. Drag a point to move it; double-click empty ground to add one after the picked point; Delete removes the picked one. Scroll to zoom, drag the ground to pan. Characters are the round marks, the camera the triangle.">
              <PathMap
                fitKey={`route${r.id}`}
                points={r.points.map((q, i) => ({ id: String(q.id), pos: q.pos, label: i === 0 ? 'S' : String(i) }))}
                line={(pts) => pathPoints(pts.map((q) => [q.pos[0], q.pos[2]] as [number, number]), pts.map((q) => r.points.find((x) => String(x.id) === q.id)?.curve ?? false), r.loop).map(([x, z]) => [x, 0, z] as V3)}
                color={css(r.color)}
                others={[]}
                ctx={p.map}
                picked={p.point == null ? null : String(p.point)}
                canDelete={r.points.length > 2}
                onPick={(id) => p.setPoint(Number(id))}
                onMove={(id, pos) => {
                  const pt = r.points.find((x) => String(x.id) === id);
                  if (pt) movePt(pt, pos);
                }}
                onAdd={addAt}
                onDelete={(id) => {
                  const pt = r.points.find((x) => String(x.id) === id);
                  if (pt) removePt(pt);
                }}
              />
              <div className="route-points-bar">
                <span className="route-points-label">Points</span>
                <Chips list={r.points.map((q) => ({ id: String(q.id), label: q.number === 0 ? 'Start' : String(q.number), help: pointName(q) }))} value={String(p.point ?? '')} onPick={(id) => p.setPoint(Number(id))} />
                <span className="route-points-tools">
                  <button className="btn small solid" onClick={addNext} title={picked ? 'A new point after the picked one, halfway to the next (or a metre on past the last)' : 'A new point a metre on past the last'}>
                    + Add a point
                  </button>
                  <button className="btn small solid" disabled={!picked || r.points.length <= 2} onClick={() => picked && removePt(picked)} title={r.points.length <= 2 ? 'A route needs two points' : picked ? `Remove ${pointName(picked)}` : 'Pick a point first'}>
                    Remove point
                  </button>
                </span>
              </div>
            </Group>
            {picked ? (
              <Group title={`Picked point · ${pointName(picked)}`}>
                <div className="fx-row">
                  <label>
                    Where
                    <Help text="Across (X) and along (Z) the ground, in metres. Height is how high above the ground's zero it is." />
                  </label>
                  <span className="ed-pair route-xyz">
                    <DragNumber value={picked.pos[0]} step={0.01} digits={2} unit=" m" label="X" onCommit={(v) => movePt(picked, [v, picked.pos[1], picked.pos[2]])} />
                    <DragNumber value={picked.pos[2]} step={0.01} digits={2} unit=" m" label="Z" onCommit={(v) => movePt(picked, [picked.pos[0], picked.pos[1], v])} />
                  </span>
                  <span className="fx-tools" />
                </div>
                <div className="fx-row">
                  <label>Height</label>
                  <span className="ed-pair">
                    <DragNumber value={picked.pos[1]} step={0.01} digits={2} unit=" m" onCommit={(v) => movePt(picked, [picked.pos[0], v, picked.pos[2]])} />
                  </span>
                  <span className="fx-tools" />
                </div>
                <NumRow label="Speed" help="How fast it travels from this point to the next." value={picked.speed} min={0.1} max={20} step={0.1} digits={1} limit={[0.01, 100]} onChange={(speed) => setPt(picked, { speed })} />
                <div className="fx-row">
                  <label>
                    Easing
                    <Help text="How the speed changes on the way to the next point." />
                  </label>
                  <Chips list={EASES} value={picked.ease} onPick={(ease) => setPt(picked, { ease })} />
                  <span className="fx-tools" />
                </div>
                <SwitchCard on={picked.curve} label="Curves through this point" help="On: a smooth curve here. Off: straight lines meet at a corner." onChange={(curve) => setPt(picked, { curve })} />
              </Group>
            ) : (
              <p className="hint">Click a point on the map to set its speed, easing and height.</p>
            )}
            <Group title="Route">
              <SwitchCard on={r.play} label="Plays" help="Whatever is on it travels along it while this is on (in Studio and in renders)." onChange={(play) => void send('route.set', { id: r.id, play })} />
              <SwitchCard on={r.loop} label="Loops" help="Starts again at the first point after the last (the path closes)." onChange={(loop) => void send('route.set', { id: r.id, loop })} />
              <div className="fx-row">
                <label>
                  Facing
                  <Help text="How what travels faces as it goes." />
                </label>
                <Chips list={FACING} value={r.orient} onPick={(orient) => void send('route.set', { id: r.id, orient })} />
                <span className="fx-tools" />
              </div>
              <div className="fx-row">
                <label>Line in Studio</label>
                <span className="ed-pair route-line">
                  <Switch on={r.line} onChange={(line) => void send('route.set', { id: r.id, line })} label="Line in Studio" />
                  <ColorInput value={r.color} onChange={(color) => void send('route.set', { id: r.id, color })} />
                </span>
                <span className="fx-tools" />
              </div>
            </Group>
            <Group title="On this route" help="What travels along it: objects inside the route. Its first point is where they start.">
              {onIt.length === 0 && <p className="hint">Nothing yet.</p>}
              {onIt.map((o) => (
                <div className="fx-row" key={o.id}>
                  <label className="route-traveller" title={o.name}>
                    {o.name}
                  </label>
                  <span className="ed-pair">
                    <button className="btn small solid" onClick={() => studioSelect([o.id])}>
                      Select
                    </button>
                    <button className="btn small solid" onClick={() => void send('route.detach', { ids: [o.id] })} title="Take it off the route (it stays in the scene)">
                      Take off
                    </button>
                  </span>
                  <span className="fx-tools" />
                </div>
              ))}
              <div className="fx-row">
                <label />
                <span className="ed-pair">
                  <button className="btn small solid" disabled={p.selection.length === 0} onClick={() => void send('route.attach', { id: r.id, ids: p.selection })} title="Select objects in the scene list or in Studio first">
                    {p.selection.length > 1 ? `Put the ${p.selection.length} selected on it` : 'Put the selected object on it'}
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

/** Points along a route as it's drawn: straight between points, curved through those that curve (Catmull–Rom). */
function pathPoints(pts: [number, number][], curve: boolean[], loop: boolean) {
  const n = pts.length;
  if (n < 2) return pts;
  const at = (i: number) => (loop ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const out: [number, number][] = [];
  const segs = loop ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1),
      p1 = at(i),
      p2 = at(i + 1),
      p3 = at(i + 2);
    const smooth = curve[i % n] || curve[(i + 1) % n];
    const steps = smooth ? 12 : 1;
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      if (!smooth) {
        out.push(p1);
        continue;
      }
      const t2 = t * t,
        t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(loop ? pts[0] : pts[n - 1]);
  return out;
}
