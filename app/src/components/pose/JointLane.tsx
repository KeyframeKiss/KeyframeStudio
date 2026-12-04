import { useEffect, useRef, useState } from 'react';
import type { WireTrack } from '../../bridge/types';
import { editTimeline, seekNow, useStore } from '../../state/store';
import { Help } from '../Help';
import { Icon } from '../Icon';

/** Keys closer than this many pixels are drawn as one band. */
const BAND_PX = 6;
/** While scrubbing, the playhead snaps to a key this close (Shift moves freely). */
const SNAP_PX = 5;
/** How much of the timeline the lane shows, kept while the app runs so picking another joint doesn't reset it. */
let lastSpan = Infinity;

/** The index of the first key at or after t. */
function lowerBound(keys: number[], t: number) {
  let lo = 0,
    hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Keys as marks along a strip: single keys, and runs of keys too close to tell apart as bands. */
function marks(keys: number[], from: number, to: number, px: (t: number) => number, gap: number) {
  const out: { x0: number; x1: number; n: number }[] = [];
  for (let i = lowerBound(keys, from); i < keys.length && keys[i] <= to; i++) {
    const x = px(keys[i]);
    const last = out[out.length - 1];
    if (last && x - last.x1 < gap) {
      last.x1 = x;
      last.n++;
    } else out.push({ x0: x, x1: x, n: 1 });
  }
  return out;
}

/**
 * Under the pose editor's figure: the picked joint's keys. The wheel zooms in around the pointer (Shift+wheel pans);
 * the strip above shows the whole timeline and the part in view. Press anywhere to move the playhead (it snaps to keys;
 * Shift moves freely); step between keys, key the joint here, or delete the key here.
 */
export function JointLane({ track, label, onKey }: { track: WireTrack | undefined; label: string; onKey: () => void }) {
  const tl = useStore((s) => s.tl);
  const lane = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(400);
  const [span, setSpanState] = useState(lastSpan);
  const [start, setStart] = useState(() => (tl && Number.isFinite(lastSpan) ? tl.time - lastSpan / 2 : 0));
  const dragging = useRef(false);
  const setSpan = (v: number) => {
    lastSpan = v;
    setSpanState(v);
  };

  const duration = Math.max(0.001, tl?.duration ?? 1);
  const fps = Math.max(1, tl?.fps ?? 30);
  const time = tl?.time ?? 0;
  const minSpan = Math.min(duration, Math.max(0.25, 12 / fps));
  const s = Math.max(minSpan, Math.min(span, duration)); // the seconds in view
  const st = Math.max(0, Math.min(duration - s, start)); // the first second in view
  const zoomed = s < duration - 1e-6;
  const keys = (track?.keys ?? []).map((k) => k[0]).sort((a, b) => a - b);
  // the latest view, for listeners set up once
  const view = useRef({ st, s, w, duration, minSpan, keys });
  view.current = { st, s, w, duration, minSpan, keys };

  useEffect(() => {
    const el = lane.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    // the wheel zooms around the pointer; sideways (or Shift) pans
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      const r = el.getBoundingClientRect();
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (sideways) {
        const d = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        setStart(Math.max(0, Math.min(v.duration - v.s, v.st + (d / Math.max(1, r.width)) * v.s)));
        return;
      }
      const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
      const at = v.st + frac * v.s;
      const next = Math.max(v.minSpan, Math.min(v.duration, v.s * Math.exp(e.deltaY * 0.0015)));
      setSpan(next >= v.duration - 1e-6 ? Infinity : next);
      setStart(Math.max(0, Math.min(v.duration - next, at - frac * next)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, [!!tl]); // eslint-disable-line react-hooks/exhaustive-deps

  // the playhead moved out of view (playback, a step, the main timeline): bring it back to the middle
  useEffect(() => {
    if (dragging.current) return;
    const v = view.current;
    if (time < v.st || time > v.st + v.s) setStart(Math.max(0, Math.min(v.duration - v.s, time - v.s / 2)));
  }, [time]);

  if (!tl) return null;

  const near = 0.5 / fps;
  const here = keys.find((k) => Math.abs(k - time) < near);
  const prev = [...keys].reverse().find((k) => k < time - near);
  const next = keys.find((k) => k > time + near);
  const x = (t: number) => ((t - st) / s) * w;

  /** The time under the pointer, caught by a nearby key unless Shift is held. */
  const timeAt = (clientX: number, free: boolean) => {
    const v = view.current;
    const r = lane.current!.getBoundingClientRect();
    const t = Math.max(0, Math.min(v.duration, v.st + ((clientX - r.left) / Math.max(1, r.width)) * v.s));
    if (free || !v.keys.length) return t;
    const i = lowerBound(v.keys, t);
    let best = t,
      bestPx = SNAP_PX;
    for (const k of [v.keys[i - 1], v.keys[i]]) {
      if (k === undefined) continue;
      const d = (Math.abs(k - t) / v.s) * r.width;
      if (d <= bestPx) {
        best = k;
        bestPx = d;
      }
    }
    return best;
  };

  /** Follow the pointer with the playhead; past an edge of the lane, the view slides along. */
  const follow = (el: HTMLElement, e: React.PointerEvent, pick: (ev: PointerEvent | React.PointerEvent) => number, slide = true) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    dragging.current = true;
    const go = (ev: PointerEvent | React.PointerEvent) => {
      const t = pick(ev);
      const v = view.current;
      if (slide && t < v.st) setStart(Math.max(0, t));
      else if (slide && t > v.st + v.s) setStart(Math.min(v.duration - v.s, t - v.s));
      void seekNow(t);
    };
    go(e);
    const move = (ev: PointerEvent) => {
      // the button already let go (a release missed): stop following
      if (ev.buttons === 0) return up();
      go(ev);
    };
    const up = () => {
      dragging.current = false;
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('lostpointercapture', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  };
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => follow(e.currentTarget, e, (ev) => timeAt(ev.clientX, ev.shiftKey));
  // the overview: press to jump there (the view centres on it), drag to keep going
  const overview = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    follow(el, e, (ev) => {
      const r = el.getBoundingClientRect();
      const t = Math.max(0, Math.min(duration, ((ev.clientX - r.left) / Math.max(1, r.width)) * duration));
      setStart(Math.max(0, Math.min(duration - view.current.s, t - view.current.s / 2)));
      return t;
    }, false);
  };

  const pad = (BAND_PX / Math.max(1, w)) * s;
  const inView = marks(keys, st - pad, st + s + pad, x, BAND_PX);
  const whole = marks(keys, 0, duration, (t) => (t / duration) * w, 3);
  const zoomLabel = zoomed ? `${s < 10 ? s.toFixed(1) : Math.round(s)} s in view` : 'the whole timeline';

  return (
    <div className="pe-lane">
      <button className="btn icon" title="Previous key" aria-label="Previous key" disabled={prev == null} onClick={() => prev != null && void seekNow(prev)}>
        <Icon name="prevKey" size={12} />
      </button>
      <div className="pe-lane-strips">
        <div
          className={`pe-lane-over ${zoomed ? 'zoomed' : ''}`}
          onPointerDown={overview}
          onDoubleClick={() => setSpan(Infinity)}
          title={zoomed ? 'The whole timeline: press to jump, double-click to see all of it' : 'The whole timeline (the wheel over the lane below zooms in)'}
        >
          {whole.map((m, i) => (
            <span key={i} className="pe-lane-over-mark" style={{ left: m.x0 - 1, width: Math.max(2, m.x1 - m.x0 + 2) }} />
          ))}
          {zoomed && <span className="pe-lane-window" style={{ left: (st / duration) * w, width: Math.max(4, (s / duration) * w) }} />}
          <span className="pe-lane-over-ph" style={{ left: (time / duration) * w }} />
        </div>
        <div
          className={`pe-lane-keys ${track ? '' : 'empty'}`}
          ref={lane}
          onPointerDown={scrub}
          title={`${label}: ${track ? `${keys.length} key${keys.length === 1 ? '' : 's'}` : 'no keys yet (the key button makes the first)'} · ${zoomLabel}\nDrag to move the playhead (it snaps to keys; Shift moves freely) · wheel to zoom, Shift+wheel to pan`}
        >
          {inView.map((m, i) =>
            m.n === 1 ? (
              <span key={i} className={`pe-key ${here != null && Math.abs(x(here) - m.x0) < 0.5 ? 'here' : ''}`} style={{ left: m.x0 }} />
            ) : (
              <span key={i} className="pe-key-band" style={{ left: m.x0 - 3, width: m.x1 - m.x0 + 6 }} />
            ),
          )}
          <span className="pe-playhead" style={{ left: x(time) }} />
        </div>
      </div>
      <button className="btn icon" title="Next key" aria-label="Next key" disabled={next == null} onClick={() => next != null && void seekNow(next)}>
        <Icon name="nextKey" size={12} />
      </button>
      <span className="pe-lane-time">{time.toFixed(2)} s</span>
      <button className="btn icon solid" title="Key this joint at the playhead" aria-label="Key at the playhead" onClick={onKey}>
        <Icon name="key" size={12} />
      </button>
      <button
        className="btn icon solid"
        title={here != null ? 'Delete the key at the playhead' : 'No key at the playhead'}
        aria-label="Delete the key at the playhead"
        disabled={here == null || !track}
        onClick={() => track && here != null && void editTimeline('timeline.deleteKeys', { keys: [{ track: track.id, t: here }] })}
      >
        <Icon name="trash" size={12} />
      </button>
      <Help text="The picked joint's keys. Press or drag anywhere on the lane to move the playhead (the pose follows); it snaps to keys as it passes; hold Shift to move freely. The mouse wheel zooms in around the pointer and Shift+wheel pans; keys too close together show as a band until you zoom in. The thin strip above is the whole timeline with the part in view marked: press it to jump, double-click it to see everything. The arrows step between keys. The Timeline tab has every track and the curves." />
    </div>
  );
}
