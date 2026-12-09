import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { newShotAt, newShotId } from '../lib/shots';
import { takeStill } from '../lib/stills';
import type { Angle, Shot } from '../state/store';
import { ASPECTS } from './CameraToolsCards';
import { Slide, Toggle } from './FloatingBits';
import { Icon } from './Icon';

interface Guides {
  thirds: boolean;
  center: boolean;
  safe: boolean;
  aspect: number;
}
interface Shots {
  shots: Shot[];
  liveCuts: boolean;
  angles: Angle[];
}

const FRAMES = ASPECTS.filter((a): a is { label: string; v: number } => typeof a.v === 'number');

/** The floating tools' Camera tab: framing in Studio's own view, with the lens, guides, angles, keys and pictures at hand. */
export function FloatingCamera({ say }: { say: (text: unknown) => void }) {
  const [fov, setFov] = useState<number | null>(null);
  const [guides, setGuides] = useState<Guides | null>(null);
  const [angles, setAngles] = useState<Angle[]>([]);
  const [timeline, setTimeline] = useState(false);
  const [busy, setBusy] = useState(false);
  const dragged = useRef(-1e9); // the lens slider was moved here: Studio's answer a moment later doesn't pull it back

  const read = useCallback(
    () =>
      bridge.request<{ fov?: number; guides: Guides }>('camtools.get').then((t) => {
        setGuides(t.guides);
        if (t.fov != null && performance.now() - dragged.current > 600) setFov(t.fov);
      }, () => {}),
    [],
  );
  const readAngles = useCallback(() => bridge.request<Shots>('shots.state').then((s) => setAngles(s.angles), () => {}), []);
  useEffect(() => {
    void read();
    void readAngles();
    bridge.request<{ timeline: boolean }>('hello').then((h) => setTimeline(!!h.timeline), () => {});
    const poll = window.setInterval(read, 1000); // the lens is changed with Studio's own keys too
    const off = [bridge.on('camtools.changed', read), bridge.on('shots.changed', readAngles)];
    return () => {
      window.clearInterval(poll);
      off.forEach((f) => f());
    };
  }, [read, readAngles]);

  const lens = (v: number) => {
    dragged.current = performance.now();
    setFov(v);
    bridge.request('camera.setFov', { fov: v }).catch(say);
  };
  const guide = (p: Partial<Guides>) => {
    setGuides((g) => g && { ...g, ...p });
    bridge.request('camtools.set', { guides: p }).catch(say);
  };
  const run = async (what: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    try {
      const text = await what();
      if (text) say(text);
    } catch (e) {
      say(e);
    } finally {
      setBusy(false);
    }
  };
  const go = (id: string) =>
    run(async () => {
      await bridge.request('angles.view', { id });
      dragged.current = -1e9;
      await read();
      return null;
    });
  const addAngle = async () => {
    setAngles((await bridge.request<Shots>('angles.add', {})).angles);
    return 'Angle added';
  };
  const key = async () => {
    const { time } = await bridge.request<{ time: number }>('timeline.state');
    await bridge.request('camera.key', { t: time, cut: false });
    return `Camera keyed at ${time.toFixed(2)} s`;
  };
  // as Shoot › Shots' own "Shot at playhead": Studio's view now, for 3 s or until the next shot
  const addShot = async () => {
    const [tl, st] = await Promise.all([bridge.request<{ time: number; duration: number }>('timeline.state'), bridge.request<Shots>('shots.state')]);
    const at = newShotAt(st.shots, Math.round(tl.time * 100) / 100, tl.duration);
    if (!at) return 'No room for a shot here';
    const id = newShotId();
    await bridge.request('shots.set', { shots: [...st.shots, { id, name: `Shot ${st.shots.length + 1}`, ...at, notes: '', status: 'idea', camMode: 'still' }], label: 'Add shot' });
    await bridge.request('shots.captureCamera', { id });
    if (!st.shots.length && !st.liveCuts) await bridge.request('shots.setLiveCuts', { on: true });
    return `Shot added ${at.start.toFixed(2)}–${at.end.toFixed(2)} s`;
  };

  return (
    <div className="ft-tools">
      {fov != null && <Slide label="Lens" value={fov} min={10} max={90} step={0.5} show={fov.toFixed(1)} onChange={lens} />}
      {guides && (
        <>
          <div className="seg sculpt-brushes" role="group" aria-label="Frame">
            {FRAMES.map((f) => {
              const on = Math.abs((guides.aspect ?? 0) - f.v) < 1e-3;
              return (
                <button key={f.label} className={on ? 'on' : ''} aria-pressed={on} onClick={() => guide({ aspect: f.v })}>
                  {f.v ? f.label : 'No frame'}
                </button>
              );
            })}
          </div>
          <div className="ft-toggles">
            <Toggle on={guides.thirds} label="Thirds" onClick={() => guide({ thirds: !guides.thirds })} />
            <Toggle on={guides.center} label="Centre" onClick={() => guide({ center: !guides.center })} />
            <Toggle on={guides.safe} label="Safe areas" onClick={() => guide({ safe: !guides.safe })} />
          </div>
        </>
      )}
      <div className="ft-angles" role="group" aria-label="Angles">
        {angles.map((a) => (
          <button key={a.id} title={a.name} onClick={() => void go(a.id)}>
            <span className="ft-angle-pic">{a.thumb ? <img src={a.thumb} alt="" draggable={false} /> : <Icon name="camera" size={14} />}</span>
            <span className="ft-angle-name">{a.name}</span>
          </button>
        ))}
        <button className="add" disabled={busy} onClick={() => void run(addAngle)}>
          <span className="ft-angle-pic">
            <Icon name="plus" size={14} />
          </span>
          <span className="ft-angle-name">Add angle</span>
        </button>
      </div>
      {timeline && (
        <div className="ft-pair">
          <button className="btn solid" disabled={busy} onClick={() => void run(key)}>
            Key camera
          </button>
          <button className="btn solid" disabled={busy} onClick={() => void run(addShot)}>
            Shot at playhead
          </button>
        </div>
      )}
      <button className="btn primary ft-take" disabled={busy} onClick={() => void run(takeStill)}>
        <Icon name="camera" size={13} /> Take picture
      </button>
    </div>
  );
}
