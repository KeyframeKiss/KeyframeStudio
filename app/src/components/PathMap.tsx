import { useMemo, useRef, useState } from 'react';

export type V3 = [number, number, number];
export interface MapPoint {
  id: string;
  pos: V3;
  label: string;
}
export interface MapContext {
  chars: { id: number; name: string; pos: V3 }[];
  camera: { pos: V3; forward: V3 } | null;
}

/** A smooth curve through points (centripetal Catmull–Rom, the same the bridge uses), on the ground (x, z). */
export function smoothLine(pts: V3[], closed: boolean, steps = 12): V3[] {
  const n = pts.length;
  if (n < 2) return pts;
  const loop = closed && n >= 3;
  const at = (i: number): V3 => {
    if (loop) return pts[((i % n) + n) % n];
    if (i < 0) return pts[0].map((v, k) => 2 * v - pts[1][k]) as V3;
    if (i >= n) return pts[n - 1].map((v, k) => 2 * v - pts[n - 2][k]) as V3;
    return pts[i];
  };
  const out: V3[] = [];
  const spans = loop ? n : n - 1;
  const knot = (a: V3, b: V3) => Math.max(1e-4, Math.pow((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 + (b[2] - a[2]) ** 2, 0.25));
  for (let i = 0; i < spans; i++) {
    const p0 = at(i - 1),
      p1 = at(i),
      p2 = at(i + 1),
      p3 = at(i + 2);
    const t0 = 0,
      t1 = t0 + knot(p0, p1),
      t2 = t1 + knot(p1, p2),
      t3 = t2 + knot(p2, p3);
    for (let k = 0; k < steps; k++) {
      const u = t1 + ((t2 - t1) * k) / steps;
      const mix = (a: V3, b: V3, ta: number, tb: number) => a.map((v, j) => ((tb - u) / (tb - ta)) * v + ((u - ta) / (tb - ta)) * b[j]) as V3;
      const A1 = mix(p0, p1, t0, t1),
        A2 = mix(p1, p2, t1, t2),
        A3 = mix(p2, p3, t2, t3);
      const B1 = mix(A1, A2, t0, t2),
        B2 = mix(A2, A3, t1, t3);
      out.push(mix(B1, B2, t1, t2));
    }
  }
  out.push(loop ? pts[0] : pts[n - 1]);
  return out;
}

/**
 * The ground from above (x across, z up the picture) with points to drag, fitted to them and the characters; scroll to
 * zoom, drag the ground to pan, double-click to add a point, Delete to remove the picked one.
 */
export function PathMap(p: {
  fitKey: string;
  points: MapPoint[];
  line: (pts: MapPoint[]) => V3[];
  color: string;
  others: V3[][];
  ctx: MapContext;
  picked: string | null;
  canDelete: boolean;
  onPick: (id: string) => void;
  onMove: (id: string, pos: V3, done: boolean) => void;
  onAdd: (pos: V3) => void;
  onDelete: (id: string) => void;
}) {
  const W = 760,
    H = 420;
  const ref = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<{ cx: number; cz: number; scale: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; z: number } | null>(null);
  const pending = useRef<{ id: string; pos: V3 } | null>(null);
  const last = useRef<{ id: string; pos: V3 } | null>(null);
  const raf = useRef(0);

  const fit = useMemo(() => {
    const xs = [...p.points.map((q) => q.pos[0]), ...p.ctx.chars.map((c) => c.pos[0])];
    const zs = [...p.points.map((q) => q.pos[2]), ...p.ctx.chars.map((c) => c.pos[2])];
    if (!xs.length) return { cx: 0, cz: 0, scale: 40 };
    const x0 = Math.min(...xs) - 1.5,
      x1 = Math.max(...xs) + 1.5,
      z0 = Math.min(...zs) - 1.5,
      z1 = Math.max(...zs) + 1.5;
    return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, scale: Math.max(4, Math.min(200, Math.min(W / (x1 - x0), H / (z1 - z0)))) };
  }, [p.fitKey, p.ctx.chars.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = view ?? fit;
  const sx = (x: number) => W / 2 + (x - v.cx) * v.scale;
  const sy = (z: number) => H / 2 - (z - v.cz) * v.scale;
  const wx = (px: number) => v.cx + (px - W / 2) / v.scale;
  const wz = (py: number) => v.cz - (py - H / 2) / v.scale;
  const local = (e: { clientX: number; clientY: number }) => {
    const b = ref.current!.getBoundingClientRect();
    return [((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H] as const;
  };
  /** The drag's latest place, at most once a frame while it goes on. */
  const flush = () => {
    raf.current = 0;
    const q = pending.current;
    pending.current = null;
    if (q) p.onMove(q.id, q.pos, false);
  };

  const pts = p.points.map((q) => (drag && drag.id === q.id ? { ...q, pos: [drag.x, q.pos[1], drag.z] as V3 } : q));
  const line = p.line(pts);
  const poly = (l: V3[]) => l.map((q) => `${sx(q[0])},${sy(q[2])}`).join(' ');
  const stepM = v.scale < 12 ? 5 : 1;
  const grid: JSX.Element[] = [];
  for (let gx = Math.floor(wx(0) / stepM) * stepM; gx <= wx(W); gx += stepM) grid.push(<line key={`x${gx}`} x1={sx(gx)} x2={sx(gx)} y1={0} y2={H} className={Math.abs(gx) < 1e-6 ? 'route-axis' : 'route-grid'} />);
  for (let gz = Math.floor(wz(H) / stepM) * stepM; gz <= wz(0); gz += stepM) grid.push(<line key={`z${gz}`} y1={sy(gz)} y2={sy(gz)} x1={0} x2={W} className={Math.abs(gz) < 1e-6 ? 'route-axis' : 'route-grid'} />);
  const cam = p.ctx.camera;

  return (
    <div className="route-map-wrap">
      <svg
        ref={ref}
        className="route-map"
        viewBox={`0 0 ${W} ${H}`}
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && p.picked != null && p.canDelete) {
            e.preventDefault();
            p.onDelete(p.picked);
          }
        }}
        onWheel={(e) => {
          const [px, py] = local(e);
          const scale = Math.max(2, Math.min(400, v.scale * Math.exp(-e.deltaY * 0.0015)));
          const x = wx(px),
            z = wz(py);
          setView({ scale, cx: x - (px - W / 2) / scale, cz: z + (py - H / 2) / scale });
        }}
        onPointerDown={(e) => {
          if ((e.target as Element).closest('.route-pt')) return;
          const start = local(e);
          const v0 = v;
          const move = (ev: PointerEvent) => {
            const [px, py] = local(ev);
            setView({ scale: v0.scale, cx: v0.cx - (px - start[0]) / v0.scale, cz: v0.cz + (py - start[1]) / v0.scale });
          };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest('.route-pt')) return;
          const [px, py] = local(e);
          const ref0 = p.points.find((q) => q.id === p.picked) ?? p.points[p.points.length - 1];
          p.onAdd([wx(px), ref0 ? ref0.pos[1] : 0, wz(py)]);
        }}
      >
        <rect x={0} y={0} width={W} height={H} className="route-ground" />
        {grid}
        {p.others.map((l, i) => (
          <polyline key={i} className="route-other" points={poly(l)} />
        ))}
        {p.ctx.chars.map((c) => (
          <g key={c.id} className="route-char" transform={`translate(${sx(c.pos[0])},${sy(c.pos[2])})`}>
            <circle r={7} />
            <text y={-11}>{c.name}</text>
          </g>
        ))}
        {cam && (
          <g className="route-cam" transform={`translate(${sx(cam.pos[0])},${sy(cam.pos[2])}) rotate(${(Math.atan2(cam.forward[0], cam.forward[2]) * 180) / Math.PI})`}>
            <path d="M0,-11 L7,6 L-7,6 Z" />
          </g>
        )}
        <polyline className="route-path" style={{ stroke: p.color }} points={poly(line)} />
        {pts.map((q) => (
          <g
            key={q.id}
            className={`route-pt ${q.id === p.picked ? 'on' : ''}`}
            transform={`translate(${sx(q.pos[0])},${sy(q.pos[2])})`}
            onPointerDown={(e) => {
              e.stopPropagation();
              p.onPick(q.id);
              ref.current?.focus();
              const orig = p.points.find((x) => x.id === q.id)!;
              const move = (ev: PointerEvent) => {
                const [px, py] = local(ev);
                const x = wx(px),
                  z = wz(py);
                setDrag({ id: q.id, x, z });
                pending.current = last.current = { id: q.id, pos: [x, orig.pos[1], z] };
                if (!raf.current) raf.current = requestAnimationFrame(flush);
              };
              const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                if (raf.current) cancelAnimationFrame(raf.current);
                raf.current = 0;
                pending.current = null;
                // let go: the final place (a click without a move changes nothing)
                const end = last.current;
                last.current = null;
                if (end) p.onMove(end.id, end.pos, true);
                window.setTimeout(() => setDrag(null), 400);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          >
            <circle r={q.id === p.picked ? 9 : 7} />
            <text dy={4}>{q.label}</text>
          </g>
        ))}
      </svg>
      <div className="route-map-tools">
        <span className="hint">{v.scale < 12 ? 'Grid: 5 m' : 'Grid: 1 m'} · drag points · double-click to add · scroll to zoom</span>
        <button className="btn small solid" disabled={!view} onClick={() => setView(null)}>
          Fit
        </button>
      </div>
    </div>
  );
}
