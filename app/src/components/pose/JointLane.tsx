import { useEffect, useRef, useState } from 'react';
import type { WireTrack } from '../../bridge/types';
import { editTimeline, seekNow, useStore } from '../../state/store';
import { Help } from '../Help';
import { Icon } from '../Icon';

/**
 * Under the pose editor's figure: the picked joint's keys over the whole timeline. Click or drag the lane to move the
 * playhead, a key to go to it; step between keys, key the joint here, or delete the key here.
 */
export function JointLane({ track, label, onKey }: { track: WireTrack | undefined; label: string; onKey: () => void }) {
  const tl = useStore((s) => s.tl);
  const lane = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(400);
  useEffect(() => {
    const el = lane.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, [!!tl]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!tl) return null;

  const duration = Math.max(0.001, tl.duration);
  const time = tl.time;
  const near = 0.5 / Math.max(1, tl.fps);
  const keys = (track?.keys ?? []).map((k) => k[0]).sort((a, b) => a - b);
  const here = keys.find((k) => Math.abs(k - time) < near);
  const prev = [...keys].reverse().find((k) => k < time - near);
  const next = keys.find((k) => k > time + near);
  const x = (t: number) => (t / duration) * w;
  const tAt = (clientX: number) => {
    const r = lane.current!.getBoundingClientRect();
    return Math.max(0, Math.min(tl.duration, ((clientX - r.left) / r.width) * tl.duration));
  };
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    void seekNow(tAt(e.clientX));
    const move = (ev: PointerEvent) => {
      // the button already let go (a release missed): stop following
      if (ev.buttons === 0) return up();
      void seekNow(tAt(ev.clientX));
    };
    const up = () => {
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

  return (
    <div className="pe-lane">
      <button className="btn icon" title="Previous key" aria-label="Previous key" disabled={prev == null} onClick={() => prev != null && void seekNow(prev)}>
        <Icon name="prevKey" size={12} />
      </button>
      <div
        className={`face-lane ${track ? '' : 'empty-lane'}`}
        ref={lane}
        onPointerDown={scrub}
        title={`${label}: ${track ? `${keys.length} key${keys.length === 1 ? '' : 's'}` : 'no keys yet (the key button makes the first)'}`}
      >
        {keys.map((kt) => (
          <span
            key={kt}
            className={`face-key ${kt === here ? 'here' : ''}`}
            style={{ left: x(kt) }}
            title={`${kt.toFixed(2)} s — click to go there`}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.button === 0) void seekNow(kt);
            }}
          />
        ))}
        <span className="face-playhead" style={{ left: x(time) }} />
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
      <Help text="The picked joint's keys over the whole timeline. Click or drag the lane to move the playhead (the pose follows), click a key to go to it, the arrows step between keys. The Timeline tab has every track and the curves." />
    </div>
  );
}
