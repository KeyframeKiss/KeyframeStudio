// How the app answers what you do, where CSS can't: views that glide to where they're sent, buttons that answer their
// shortcut. Everything jumps straight to the end under the system's "reduce animations" setting.

export const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The same curve as EASE_OUT, for canvases. */
export const easeOut = (p: number) => 1 - (1 - Math.min(1, Math.max(0, p))) ** 3;
export const EASE_OUT = 'cubic-bezier(0.33, 1, 0.68, 1)';

/** A timeline view: the time at the left edge, pixels per second, and the value range of a graph. */
export interface GlideView {
  t0: number;
  pps: number;
  yMin?: number;
  yMax?: number;
}

/** Between two views: zooming keeps the point that's in the same place in both exactly still. */
export function viewBetween(a: GlideView, b: GlideView, p: number): GlideView {
  if (p >= 1) return { ...b };
  const pps = a.pps * (b.pps / a.pps) ** p;
  const out: GlideView = { t0: a.t0 + (b.t0 - a.t0) * p, pps };
  if (Math.abs(b.pps / a.pps - 1) > 1e-4) {
    const still = (a.t0 * a.pps - b.t0 * b.pps) / (a.pps - b.pps);
    out.t0 = still - ((still - a.t0) * a.pps) / pps;
  }
  if (a.yMin != null && a.yMax != null && b.yMin != null && b.yMax != null) {
    out.yMin = a.yMin + (b.yMin - a.yMin) * p;
    out.yMax = a.yMax + (b.yMax - a.yMax) * p;
  }
  return out;
}

/** Moves a view (in place) to where it's sent over a moment. Moving the view by hand stops it. */
export class Glide {
  private run: { from: GlideView; to: GlideView; at: number; ms: number } | null = null;

  get on() {
    return !!this.run;
  }
  /** Where the view is headed (itself when it's still): what the next zoom step starts from. */
  target(view: GlideView): GlideView {
    return { ...(this.run?.to ?? view) };
  }
  to(view: GlideView, to: GlideView, ms = 200) {
    if (reducedMotion()) {
      this.run = null;
      Object.assign(view, to);
    } else this.run = { from: { ...view }, to: { ...to }, at: performance.now(), ms };
  }
  stop() {
    this.run = null;
  }
  /** Once per frame, before drawing. */
  step(view: GlideView, now = performance.now()) {
    const r = this.run;
    if (!r) return;
    const p = (now - r.at) / r.ms;
    Object.assign(view, viewBetween(r.from, r.to, p >= 1 ? 1 : easeOut(p)));
    if (p >= 1) this.run = null;
  }
}

const TICKS: Record<string, Keyframe[]> = {
  undo: [{ transform: 'none' }, { transform: 'rotate(-40deg)', offset: 0.35 }, { transform: 'none' }],
  redo: [{ transform: 'none' }, { transform: 'rotate(40deg)', offset: 0.35 }, { transform: 'none' }],
  no: [{ transform: 'none' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(-2px)' }, { transform: 'none' }],
  key: [{ boxShadow: '0 0 0 0 color-mix(in srgb, var(--accent) 60%, transparent)' }, { boxShadow: '0 0 0 7px transparent' }],
};

/** The button for something you just did answers, also when you used its shortcut (the button has data-tick={name}). */
export function tick(name: 'undo' | 'redo' | 'key', how: string = name) {
  if (typeof document === 'undefined' || reducedMotion()) return;
  for (const el of document.querySelectorAll(`[data-tick="${name}"]`)) el.animate(TICKS[how], { duration: how === 'key' ? 320 : 260, easing: 'ease-out' });
}
