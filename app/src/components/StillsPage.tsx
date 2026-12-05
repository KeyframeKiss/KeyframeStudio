import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from './EditorBits';
import { bridge } from '../bridge/client';
import { toast, useStore } from '../state/store';
import { Help } from './Help';
import { DragNumber } from './DragNumber';
import { Switch } from './LookPanel';
import { FramingCard } from './RenderFraming';
import { lastVersions, sameSize, toWire, useRenderVersions, type RenderVersion } from '../lib/renderVersions';

const STILL_NOTE = 'stills.versions',
  STILL_LAST = 'kf.stills.versions';

// Shoot › Output › Pictures: pictures of Studio's camera — supersampled, PNG / JPG, transparent background (Screencap),
// one at a time or one per saved view / shot. Screencap (BepisPlugins) takes them when installed.

interface Status {
  screencap: boolean;
  useScreencap: boolean;
  folder: string;
  screen: [number, number];
  batch: { running: boolean; done: number; total: number; current: string | null; error: string | null; results: Shot[] };
}
interface Shot {
  path: string;
  folder: string;
  provider: string;
  width: number;
  height: number;
  thumb: string | null;
}

const SIZES: { label: string; w?: number; h?: number; hint: string }[] = [
  { label: 'Window', hint: "Studio's window size" },
  { label: '1080p', w: 1920, h: 1080, hint: 'Full HD' },
  { label: '1440p', w: 2560, h: 1440, hint: 'QHD' },
  { label: '4K', w: 3840, h: 2160, hint: 'UHD' },
  { label: 'Square', w: 2048, h: 2048, hint: 'Social posts' },
  { label: 'Portrait', w: 1600, h: 2000, hint: '4:5 posts' },
  { label: 'Vertical', w: 1080, h: 1920, hint: 'Phones, stories' },
  { label: 'Wallpaper', w: 3440, h: 1440, hint: 'Ultrawide' },
];
const QUALITY = [
  { n: 1, label: 'Draft', hint: 'No supersampling' },
  { n: 2, label: 'Good', hint: '2× supersampled' },
  { n: 3, label: 'Best', hint: '3×, slower' },
  { n: 4, label: 'Max', hint: '4×, for small sizes' },
];
const KEY = 'kf.stills';

function prefs() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<{ size: string; supersample: number; transparent: boolean; format: string; quality: number; samples: number; lens: boolean; fstop: number; bits16: boolean; focus2: number; tilt: number; rtshade: boolean }>;
  } catch {
    return {};
  }
}

export function StillsPage() {
  const status = useStore((s) => s.status);
  const [st, setSt] = useState<Status | null>(null);
  const [size, setSize] = useState(prefs().size ?? '1080p');
  const [ss, setSs] = useState(prefs().supersample ?? 2);
  const [transparent, setTransparent] = useState(prefs().transparent ?? false);
  const [format, setFormat] = useState(prefs().format ?? 'png');
  const [quality, setQuality] = useState(prefs().quality ?? 95);
  // quality stills: many renders averaged, a real lens, 16 bits
  const [samples, setSamples] = useState(prefs().samples ?? 1);
  const [lens, setLens] = useState(prefs().lens ?? false);
  const [fstop, setFstop] = useState(prefs().fstop ?? 2.8);
  const [bits16, setBits16] = useState(prefs().bits16 ?? false);
  const [focus2, setFocus2] = useState(prefs().focus2 ?? 0);
  const [tilt, setTilt] = useState(prefs().tilt ?? 0);
  const [rtshade, setRtshade] = useState(prefs().rtshade ?? false);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<Shot[]>([]);
  // the header glows once when pictures are saved
  const [glow, setGlow] = useState(0);
  const { versions: savedVersions, setVersions } = useRenderVersions(STILL_NOTE, STILL_LAST);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ size, supersample: ss, transparent, format, quality, samples, lens, fstop, bits16, focus2, tilt, rtshade }));
    } catch {
      /* private mode */
    }
  }, [size, ss, transparent, format, quality, samples, lens, fstop, bits16, focus2, tilt, rtshade]);

  const load = useCallback(() => {
    bridge.request<Status>('still.status').then(setSt).catch(() => setSt(null));
  }, []);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, load]);
  // batches report when they're done
  useEffect(
    () =>
      bridge.on('still.batchDone', (d) => {
        const s = d as Status;
        setSt(s);
        setBusy(false);
        setRecent((r) => [...s.batch.results, ...r].slice(0, 24));
        toast(s.batch.error ? `Pictures taken, with a problem: ${s.batch.error}` : `${s.batch.results.length} picture${s.batch.results.length === 1 ? '' : 's'} saved`, s.batch.error ? 'error' : 'done');
        if (!s.batch.error) setGlow(Date.now());
      }),
    [],
  );
  // progress while a batch runs
  useEffect(() => {
    if (!st?.batch.running) return;
    const t = setInterval(load, 500);
    return () => clearInterval(t);
  }, [st?.batch.running, load]);

  if (!st) return status === 'open' ? <div className="empty">Loading…</div> : <EmptyState title="Not connected">Start CharaStudio</EmptyState>;

  const def = SIZES.find((x) => x.label === size) ?? SIZES[0];
  const [w, h] = def.w ? [def.w, def.h!] : st.screen;
  const fine = samples > 1 || lens || rtshade || (bits16 && format === 'png');
  const opts = { width: w, height: h, supersample: ss, transparent: transparent && format === 'png' && !fine, format, quality, samples, lens, fstop, bits16: bits16 && format === 'png', focus2: lens ? focus2 : 0, tilt: lens ? tilt : 0, rtshade };
  // versions: one picture each (its size and framing); a scene without its own starts from the ones used last
  const current: RenderVersion = { label: def.label, w: def.w ?? 0, h: def.h ?? 0, framing: { mode: 'timeline' } };
  const versions: RenderVersion[] = savedVersions ?? lastVersions(STILL_LAST) ?? [current];
  const has = (x: { w?: number; h?: number }) => versions.some((v) => sameSize(v, x));
  const pickOnly = (x: (typeof SIZES)[number]) => {
    const keep = versions.find((v) => sameSize(v, x));
    setVersions([keep ?? { label: x.label, w: x.w ?? 0, h: x.h ?? 0, framing: { mode: 'timeline' } }]);
    setSize(x.label);
  };
  const toggle = (x: (typeof SIZES)[number]) => {
    if (has(x)) {
      if (versions.length > 1) setVersions(versions.filter((v) => !sameSize(v, x)));
    } else setVersions([...versions, { label: x.label, w: x.w ?? 0, h: x.h ?? 0, framing: { mode: 'timeline' } }]);
  };
  const sizeOf = (v: RenderVersion) => (v.w ? `${v.w}×${v.h}` : `${st.screen[0]}×${st.screen[1]}`);
  const withVersions = { ...opts, versions: toWire(versions) };
  const canTransparent = st.screencap;
  const running = busy || st.batch.running;
  const provider = !fine && st.screencap && (st.useScreencap || opts.transparent) ? 'Screencap' : 'Keyframe Studio';

  const take = async () => {
    setBusy(true);
    try {
      // many renders take a while: wait longer than for a plain picture
      const got = await bridge.request<Shot | Shot[]>('still.capture', withVersions, fine ? 300000 : 10000);
      const shots = Array.isArray(got) ? got : [got];
      setRecent((x) => [...shots, ...x].slice(0, 24));
      toast(shots.length === 1 ? `Saved ${shots[0].path.replace(/^.*[\\/]/, '')} (${shots[0].width}×${shots[0].height})` : `Saved ${shots.length} pictures (${versions.map((v) => v.label).join(', ')})`, 'done');
      setGlow(Date.now());
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const batch = async (kind: 'views' | 'shots') => {
    setBusy(true);
    try {
      setSt(await bridge.request<Status>('still.batch', { kind, ...withVersions }));
    } catch (e) {
      setBusy(false);
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="render-page">
      <div key={glow} className={`render-hero ${running ? 'running' : ''} ${glow ? 'just-done' : ''}`}>
        <div className="render-hero-text">
          <b>{st.batch.running ? `Taking pictures… ${st.batch.done + 1} of ${st.batch.total}` : 'Still pictures'}</b>
          <span>
            {st.batch.running
              ? st.batch.current
              : [versions.length > 1 ? `${versions.length} versions (${versions.map((v) => v.label).join(', ')})` : sizeOf(versions[0]), ss > 1 ? `${ss}× supersampled` : 'no supersampling', opts.transparent ? 'transparent PNG' : format.toUpperCase(), `by ${provider}`].join(' · ')}
          </span>
          {st.batch.running && (
            <div className="render-progress">
              <span style={{ width: `${(100 * st.batch.done) / Math.max(1, st.batch.total)}%` }} />
            </div>
          )}
        </div>
        <div className="still-actions">
          <button className="btn solid" disabled={running} onClick={() => batch('views')} title="One picture per saved view">
            Each saved view
          </button>
          <button className="btn solid" disabled={running} onClick={() => batch('shots')} title="One picture per shot">
            Each shot
          </button>
          <button className="btn primary render-go" disabled={running} onClick={take} title="What Studio's camera sees now">
            Take picture
          </button>
        </div>
      </div>

      <div className="render-grid stills-layout">
        <div className="look-card">
          <div className="look-card-head">
            <div>
              <b>
                Size
                <Help text="The picture's size in pixels." />
              </b>
            </div>
          </div>
          <div className="look-card-body">
            <div className="render-sizes">
              {SIZES.map((x) => (
                <button key={x.label} className={`render-size ${has(x) ? 'on' : ''}`} disabled={running} onClick={() => pickOnly(x)} title={x.w ? `${x.w}×${x.h}` : `${st.screen[0]}×${st.screen[1]}`}>
                  <i style={x.w ? { aspectRatio: `${x.w} / ${x.h}` } : { aspectRatio: `${st.screen[0]} / ${st.screen[1]}`, borderStyle: 'dashed' }} />
                  <b>{x.label}</b>
                  <small>{x.hint}</small>
                  <span
                    className={`render-also ${has(x) ? 'on' : ''}`}
                    role="checkbox"
                    aria-checked={has(x)}
                    title={has(x) ? (versions.length > 1 ? 'Don’t make this version' : 'The only version') : 'Also take this size'}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!running) toggle(x);
                    }}
                  >
                    {has(x) ? '✓' : '+'}
                  </span>
                </button>
              ))}
            </div>
            {versions.length > 1 && <div className="render-versions-hint">{versions.length} versions, one picture each</div>}
            <div className="cleanup-row" style={{ marginTop: 10 }}>
              <span>
                Quality <Help text="Render bigger, then scale down." />
              </span>
              <div className="seg">
                {QUALITY.map((q) => (
                  <button key={q.n} className={ss === q.n ? 'on' : ''} disabled={running} onClick={() => setSs(q.n)} title={q.hint}>
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="look-card">
          <div className="look-card-head">
            <div>
              <b>
                Quality
                <Help text="Many renders averaged, for clean edges and real lens blur." />
              </b>
            </div>
          </div>
          <div className="look-card-body">
            <div className="cleanup-row">
              <span>Smooth</span>
              <div className="seg">
                {[
                  { n: 1, label: 'Off', hint: 'One render' },
                  { n: 16, label: '16', hint: '16 renders, quick' },
                  { n: 64, label: '64', hint: '64 renders, clean' },
                  { n: 256, label: '256', hint: '256 renders, smoothest' },
                ].map((q) => (
                  <button key={q.n} className={samples === q.n ? 'on' : ''} disabled={running} onClick={() => setSamples(q.n)} title={q.hint}>
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="cleanup-row">
              <span>
                Real lens blur <Help text="True depth of field from the lens." />
              </span>
              <Switch on={lens} onChange={setLens} />
            </div>
            {lens && (
              <div className="cleanup-row">
                <span>
                  Aperture (f-stop) <Help text="Lower is more blur." />
                </span>
                <DragNumber value={fstop} step={0.05} digits={1} min={0.7} max={32} width={70} onCommit={(v) => setFstop(Math.max(0.7, Math.min(32, v)))} />
              </div>
            )}
            {lens && (
              <div className="cleanup-row">
                <span>
                  Also sharp at <Help text="A second sharp distance in metres (0 is none)." />
                </span>
                <DragNumber value={focus2} step={0.01} digits={2} min={0} max={100} width={70} onCommit={(v) => setFocus2(Math.max(0, Math.min(100, v)))} />
              </div>
            )}
            {lens && (
              <div className="cleanup-row">
                <span>
                  Tilt focus <Help text="Tilts the sharp plane, in degrees." />
                </span>
                <DragNumber value={tilt} step={0.1} digits={1} min={-45} max={45} width={70} onCommit={(v) => setTilt(Math.max(-45, Math.min(45, v)))} />
              </div>
            )}
            <div className="cleanup-row">
              <span>
                Ray-traced shade <Help text="Soft shade where things meet." />
              </span>
              <Switch on={rtshade} onChange={setRtshade} />
            </div>
            <div className="cleanup-row">
              <span>
                16 bits per colour <Help text="Smoother gradients, bigger files. PNG only." />
              </span>
              <Switch on={bits16 && format === 'png'} onChange={(v) => (format === 'png' ? setBits16(v) : toast('16-bit pictures are PNG only', 'error'))} />
            </div>
          </div>
        </div>

        <div className="look-card">
          <div className="look-card-head">
            <div>
              <b>
                File
              </b>
            </div>
          </div>
          <div className="look-card-body">
            <div className="cleanup-row">
              <span>Format</span>
              <div className="seg">
                {['png', 'jpg'].map((f) => (
                  <button key={f} className={format === f ? 'on' : ''} disabled={running} onClick={() => setFormat(f)}>
                    {f.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            {format === 'jpg' && (
              <div className="cleanup-row">
                <span>JPG quality</span>
                <DragNumber value={quality} step={0.25} digits={0} min={50} max={100} width={70} onCommit={(v) => setQuality(Math.round(v))} />
              </div>
            )}
            <div className="cleanup-row">
              <span>
                Transparent background{' '}
                <Help text={canTransparent ? 'PNG only. Uses Screencap.' : 'Needs Screencap (BepisPlugins).'} />
              </span>
              <Switch on={transparent && format === 'png' && canTransparent} onChange={(v) => (canTransparent ? setTransparent(v) : toast('Transparent pictures need Screencap (BepisPlugins)', 'error'))} />
            </div>
            {st.screencap && (
              <div className="cleanup-row">
                <span>
                  Use Screencap <Help text="Off uses Keyframe Studio's own capture." />
                </span>
                <Switch on={st.useScreencap} onChange={(v) => bridge.request<Status>('still.set', { useScreencap: v }).then(setSt)} />
              </div>
            )}
          </div>
        </div>

        <FramingCard versions={versions} setVersions={setVersions} running={running} native={st.screen} />

        <div className="look-card wide">
          <div className="look-card-head">
            <div>
              <b>
                Pictures
                <Help text="Saved in UserData\cap." />
              </b>
            </div>
            {window.studioEx?.openFolder && (
              <button className="btn small solid" onClick={() => window.studioEx?.openFolder?.(st.folder)}>
                Open folder
              </button>
            )}
          </div>
          <div className="look-card-body">
            {recent.length === 0 ? (
              <div className="hint">No pictures yet</div>
            ) : (
              <div className="still-grid">
                {recent.map((r) => (
                  <figure key={r.path} className="still" title={r.path}>
                    {r.thumb ? <img src={r.thumb} alt="" /> : <span />}
                    <figcaption>
                      {r.path.replace(/^.*[\\/]/, '')}
                      <small>
                        {r.width}×{r.height} · {r.provider}
                      </small>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
