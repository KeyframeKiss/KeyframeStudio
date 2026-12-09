import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from './EditorBits';
import { bridge } from '../bridge/client';
import { toast, useStore } from '../state/store';
import { Help } from './Help';
import { DragNumber } from './DragNumber';
import { Switch } from './LookPanel';
import { FramingCard } from './RenderFraming';
import { sameSize, toWire, useRenderVersions, type RenderVersion } from '../lib/renderVersions';
import { captureStill, STILL_KEY, STILL_LAST, STILL_NOTE, STILL_SIZES, stillPrefs, stillSetup, type StillShot } from '../lib/stills';

// Shoot › Output › Pictures: pictures of Studio's camera — supersampled, PNG / JPG, transparent background (Screencap),
// one at a time or one per saved view / shot. Screencap (BepisPlugins) takes them when installed.

interface Status {
  screencap: boolean;
  useScreencap: boolean;
  folder: string;
  screen: [number, number];
  batch: { running: boolean; done: number; total: number; current: string | null; error: string | null; results: StillShot[] };
}
const QUALITY = [
  { n: 1, label: 'Draft', hint: 'No supersampling' },
  { n: 2, label: 'Good', hint: '2× supersampled' },
  { n: 3, label: 'Best', hint: '3×, slower' },
  { n: 4, label: 'Max', hint: '4×, for small sizes' },
];
export function StillsPage() {
  const status = useStore((s) => s.status);
  const [st, setSt] = useState<Status | null>(null);
  const [size, setSize] = useState(stillPrefs().size);
  const [ss, setSs] = useState(stillPrefs().supersample);
  const [transparent, setTransparent] = useState(stillPrefs().transparent);
  const [format, setFormat] = useState(stillPrefs().format);
  const [quality, setQuality] = useState(stillPrefs().quality);
  // quality stills: many renders averaged, a real lens, 16 bits
  const [samples, setSamples] = useState(stillPrefs().samples);
  const [lens, setLens] = useState(stillPrefs().lens);
  const [fstop, setFstop] = useState(stillPrefs().fstop);
  const [bits16, setBits16] = useState(stillPrefs().bits16);
  const [focus2, setFocus2] = useState(stillPrefs().focus2);
  const [tilt, setTilt] = useState(stillPrefs().tilt);
  const [rtshade, setRtshade] = useState(stillPrefs().rtshade);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<StillShot[]>([]);
  // the header glows once when pictures are saved
  const [glow, setGlow] = useState(0);
  const { versions: savedVersions, setVersions } = useRenderVersions(STILL_NOTE, STILL_LAST);

  useEffect(() => {
    try {
      localStorage.setItem(STILL_KEY, JSON.stringify({ size, supersample: ss, transparent, format, quality, samples, lens, fstop, bits16, focus2, tilt, rtshade }));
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

  const setup = stillSetup({ size, supersample: ss, transparent, format, quality, samples, lens, fstop, bits16, focus2, tilt, rtshade }, st.screen);
  const { opts, fine } = setup;
  const versions = setup.versions(savedVersions);
  const has = (x: { w?: number; h?: number }) => versions.some((v) => sameSize(v, x));
  const pickOnly = (x: (typeof STILL_SIZES)[number]) => {
    const keep = versions.find((v) => sameSize(v, x));
    setVersions([keep ?? { label: x.label, w: x.w ?? 0, h: x.h ?? 0, framing: { mode: 'timeline' } }]);
    setSize(x.label);
  };
  const toggle = (x: (typeof STILL_SIZES)[number]) => {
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
      const { shots, text } = await captureStill(setup, versions);
      setRecent((x) => [...shots, ...x].slice(0, 24));
      toast(text, 'done');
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
              {STILL_SIZES.map((x) => (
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
                Supersampling <Help text="Render bigger, then scale down." />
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
              <Switch on={bits16 && format === 'png'} disabled={format !== 'png'} onChange={setBits16} />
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
              <Switch on={transparent && format === 'png' && canTransparent} disabled={format !== 'png' || !canTransparent} onChange={setTransparent} />
            </div>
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
