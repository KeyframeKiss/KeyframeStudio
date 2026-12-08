// The dope sheet's zoom levels: keys too close together to tell apart are drawn (and grabbed) as one bar.
// Keys standing on their own stay keys at any zoom.

/** Keys closer than this many pixels run together… */
export const RUN_PX = 6;
/** …when at least this many do. */
export const RUN_MIN = 5;

/** Stretches of keys standing closer than `gap` seconds, as [first, last, first, last…] indices (times sorted). */
export function denseRuns(ts: ArrayLike<number>, gap: number, min = RUN_MIN): number[] {
  const out: number[] = [];
  let a = 0;
  for (let i = 1; i <= ts.length; i++)
    if (i === ts.length || ts[i] - ts[i - 1] > gap) {
      if (i - a >= min) out.push(a, i - 1);
      a = i;
    }
  return out;
}

/** The run holding key i, as the index of its first number in `runs`; -1: none. */
export function runOf(runs: number[], i: number): number {
  let lo = 0,
    hi = runs.length / 2 - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (i < runs[m * 2]) hi = m - 1;
    else if (i > runs[m * 2 + 1]) lo = m + 1;
    else return m * 2;
  }
  return -1;
}

/** The part of run [a, b] around key i where every key is selected, or none is. */
export function sameSel(flags: ArrayLike<number> | null, a: number, b: number, i: number): [number, number] {
  if (!flags) return [a, b];
  let x = i,
    y = i;
  while (x > a && flags[x - 1] === flags[i]) x--;
  while (y < b && flags[y + 1] === flags[i]) y++;
  return [x, y];
}

/** How big a key is drawn (its radius) with its nearest neighbour `px` away. */
export const keyRadius = (px: number, full: number) => Math.max(3, Math.min(full, px / 2));

/** Index of the key nearest to t. */
export function nearestAt(ts: ArrayLike<number>, t: number): number {
  let lo = 0,
    hi = ts.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (ts[m] < t) lo = m + 1;
    else hi = m;
  }
  if (lo === ts.length) return lo - 1;
  return lo > 0 && t - ts[lo - 1] <= ts[lo] - t ? lo - 1 : lo;
}

/** Rows for things that overlap in time: each goes on the first row with room for it. */
export function lanes<T extends { start: number; end: number }>(list: T[]): T[][] {
  const out: T[][] = [];
  for (const x of [...list].sort((a, b) => a.start - b.start)) {
    const free = out.find((l) => l[l.length - 1].end <= x.start + 1e-4);
    if (free) free.push(x);
    else out.push([x]);
  }
  return out;
}

export interface EditSpan {
  start: number;
  end: number;
  in: number;
  out: number;
}
export type EditGrip = 'move' | 'start' | 'end' | 'in' | 'out';

/** An edit's span after one of its grips moved by dt: never shorter than its eases, never off the timeline. */
export function dragSpan(e: EditSpan, grip: EditGrip, dt: number, duration: number): EditSpan {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));
  const min = 0.05;
  if (grip === 'move') {
    const d = clamp(dt, -e.start, duration - e.end);
    return { ...e, start: e.start + d, end: e.end + d };
  }
  if (grip === 'in') return { ...e, in: clamp(e.in + dt, 0, e.end - e.start - e.out) };
  if (grip === 'out') return { ...e, out: clamp(e.out - dt, 0, e.end - e.start - e.in) };
  const start = grip === 'start' ? clamp(e.start + dt, 0, e.end - min) : e.start;
  const end = grip === 'end' ? clamp(e.end + dt, e.start + min, duration) : e.end;
  // shorter than its eases: they shrink together
  const k = Math.min(1, (end - start) / Math.max(1e-6, e.in + e.out));
  return { start, end, in: e.in * k, out: e.out * k };
}
