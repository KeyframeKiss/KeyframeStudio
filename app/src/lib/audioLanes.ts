/** Each audio clip's colour, by its place in the list, shared by the Timeline lanes and the Audio page. */
const LANE_RGB = ['90,169,255', '94,201,140', '186,146,255', '240,170,90', '255,128,170'];

/** "r,g,b" for rgba(): the colour of clip number `i`. */
export const laneRgb = (i: number) => LANE_RGB[i % LANE_RGB.length];

/** Loudest peak per waveform, so quiet files still fill their lane. */
const peakMax = new WeakMap<object, number>();
export function loudest(w: { peaks: number[] }) {
  let m = peakMax.get(w);
  if (m == null) {
    m = 0.05;
    for (const p of w.peaks) if (p > m) m = p;
    peakMax.set(w, m);
  }
  return m;
}

/** How a clip plays: where it starts, its trims and speed (the pitch follows the speed), and its loop. */
export interface ClipTiming {
  offset: number;
  speed: number;
  trimIn: number;
  trimOut: number;
  duration: number;
  /** Timeline seconds it plays for, repeating (0: once). */
  loopFor?: number;
  /** Where in the trimmed part a loop starts. */
  phase?: number;
}
const region = (c: ClipTiming) => Math.max(0.01, c.duration - c.trimIn - c.trimOut);
const loops = (c: ClipTiming) => (c.loopFor ?? 0) > 0.01;
/** Seconds the clip plays on the timeline. */
export const clipSpan = (c: ClipTiming) => (loops(c) ? c.loopFor! : region(c) / c.speed);
/** Timeline time → seconds into the file (loops wrap). */
export function fileTimeAt(c: ClipTiming, t: number) {
  const r = region(c);
  let p = (t - c.offset) * c.speed;
  if (loops(c)) p = ((((c.phase ?? 0) + p) % r) + r) % r;
  else p = Math.min(Math.max(p, 0), r);
  return c.trimIn + p;
}
/** Seconds into the file → timeline time (the first time it plays, for a loop). */
export function timelineTimeAt(c: ClipTiming, ft: number) {
  if (!loops(c)) return c.offset + (ft - c.trimIn) / c.speed;
  const r = region(c);
  return c.offset + ((((ft - c.trimIn - (c.phase ?? 0)) % r) + r) % r) / c.speed;
}
/** Where each repeat of a loop starts on the timeline (just its start when it doesn't loop). */
export function loopStarts(c: ClipTiming): number[] {
  if (!loops(c)) return [];
  const step = region(c) / c.speed;
  const first = c.offset + ((region(c) - (c.phase ?? 0)) % region(c)) / c.speed;
  const out: number[] = [];
  for (let t = first; t < c.offset + clipSpan(c) - 1e-3 && out.length < 500; t += step) if (t > c.offset + 1e-3) out.push(t);
  return out;
}
/** The volume keys' value (0..2) at `local` seconds into the clip (1 without keys). */
export function keyAt(keys: [number, number][] | undefined, local: number) {
  if (!keys || !keys.length) return 1;
  if (local <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++)
    if (local <= keys[i][0]) {
      const u = (local - keys[i - 1][0]) / Math.max(1e-5, keys[i][0] - keys[i - 1][0]);
      return keys[i - 1][1] + (keys[i][1] - keys[i - 1][1]) * u;
    }
  return keys[keys.length - 1][1];
}
/** The fade factor (0..1) at timeline time t. */
export function fadeAt(c: ClipTiming & { fadeIn: number; fadeOut: number }, t: number) {
  const local = t - c.offset,
    span = clipSpan(c);
  let g = 1;
  if (c.fadeIn > 0.001) g *= Math.min(1, Math.max(0, local / c.fadeIn));
  if (c.fadeOut > 0.001) g *= Math.min(1, Math.max(0, (span - local) / c.fadeOut));
  return g;
}

export const GROUPS = [
  { id: 'voice', label: 'Voice', hint: 'Dialogue and voices: music ducks under them' },
  { id: 'music', label: 'Music', hint: 'Songs and backing tracks' },
  { id: 'effects', label: 'Effects', hint: 'Sound effects and background sounds' },
] as const;
