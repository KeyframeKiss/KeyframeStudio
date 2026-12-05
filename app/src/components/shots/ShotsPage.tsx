import { useEffect, useMemo, useState } from 'react';
import { EmptyState } from '../EditorBits';
import { call, editTimeline, refreshShots, renderShots, saveShots, setLiveCuts, setSettings, setStudioEdit, toast, useStore } from '../../state/store';
import { byStart, covered, fixOverlaps, pastEnd, problems, trimToEnd } from '../../lib/shots';
import { ContextMenu, type MenuItem } from '../ContextMenu';
import { Help } from '../Help';
import { Icon } from '../Icon';
import { useCamLoader } from '../CameraPanel';
import { Monitor } from './Monitor';
import { AnglesBin } from './AnglesBin';
import { ShotTrack } from './ShotTrack';
import { ShotInspector } from './ShotInspector';
import { Storyboard, storyboardImage } from './Storyboard';
import { addShotAt, canRender } from './actions';

type View = 'track' | 'board';
const VIEW_KEY = 'kf.shots.view';

/**
 * Shoot › Shots & camera. The shots (a track along the timeline, or a storyboard), the picked shot's inspector
 * under them, and Studio's camera tools in a column on the right.
 */
export function ShotsPage() {
  const status = useStore((s) => s.status);
  const shots = useStore((s) => s.shots);
  const sel = useStore((s) => s.selShotId);
  const live = useStore((s) => s.liveCuts);
  const studioEdit = useStore((s) => s.studioEdit);
  const sceneName = useStore((s) => s.sceneName);
  const duration = useStore((s) => s.tl?.duration ?? 10);
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'track';
    } catch {
      return 'track';
    }
  });
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  useCamLoader();

  useEffect(() => {
    if (status === 'open') void refreshShots();
  }, [status]);

  const pick = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage blocked */
    }
  };

  const sorted = useMemo(() => byStart(shots), [shots]);
  const issues = useMemo(() => problems(shots), [shots]);
  const gaps = issues.filter((p) => p.kind === 'gap').length;
  const overlaps = issues.filter((p) => p.kind === 'overlap').length;
  const cur = sorted.find((s) => s.id === sel) ?? null;

  const bake = async () => {
    const n = await editTimeline<number>('shots.buildCuts', {});
    if (n)
      toast(
        `Camera keys written for ${n} cut${n > 1 ? 's' : ''}`,
      );
    else if (n === 0) toast('The cuts are already in camera keys');
  };
  const exportBoard = async () => {
    if (!shots.length) return;
    const title = (sceneName ?? 'Storyboard').replace(/\.png$/i, '');
    const png = await storyboardImage(shots, title);
    const save = window.studioEx?.savePng;
    if (!save) return toast('Only in the Keyframe Studio window');
    try {
      const path = await save(`${title} - storyboard`, png);
      if (path) toast(`Storyboard saved: ${path}`, 'done');
    } catch (e) {
      toast(`Couldn’t save the storyboard: ${(e as Error).message}`, 'error');
    }
  };
  const moreItems: MenuItem[] = [
    { label: 'Bake cuts into camera keys', action: bake },
    ...(canRender() ? [{ label: 'Render every shot', action: () => renderShots(sorted.map((s) => s.id)) }] : []),
    { label: 'Save the storyboard as a picture…', action: exportBoard },
    { label: 'New pictures for every shot', action: () => call<number>('shots.thumbs', {}).then((n) => n != null && toast(n ? `${n} picture${n > 1 ? 's' : ''} updated` : 'No still shots with a camera')) },
    ...(overlaps ? [{ label: 'Fix overlaps', action: () => saveShots(fixOverlaps(shots), 'Fix overlaps') }] : []),
  ];

  const past = pastEnd(shots, duration);
  const lastEnd = Math.max(0, ...shots.map((s) => s.end));
  const total = covered(trimToEnd(shots, duration));
  return (
    <div className="sq-page">
      <div className="sq-main">
        <header className="sq-head">
          <h2>
            Shots
            <Help text="Stretches of the timeline, each with its own camera." />
          </h2>
          <span className="sq-sum">
            {shots.length ? (
              <>
                {shots.length} shot{shots.length === 1 ? '' : 's'} · {total.toFixed(1)} of {duration.toFixed(1)} s
                {gaps > 0 && <span className="sq-warn gap"> · {gaps} gap{gaps > 1 ? 's' : ''}</span>}
                {past.length > 0 && (
                  <span className="sq-warn past">
                    {' · '}
                    {past.length === 1 ? `${past[0].name} runs` : `${past.length} shots run`} past the end —{' '}
                    <button className="sq-fix" onClick={() => saveShots(trimToEnd(shots, duration), 'Trim shots to the timeline')} title="Trim shots to the timeline">
                      trim to {duration.toFixed(1)} s
                    </button>{' '}
                    or{' '}
                    <button className="sq-fix" onClick={() => setSettings({ duration: Math.ceil(lastEnd * 10) / 10 })}>
                      make the timeline {(Math.ceil(lastEnd * 10) / 10).toFixed(1)} s
                    </button>
                  </span>
                )}
                {overlaps > 0 && (
                  <button className="sq-warn overlap" onClick={() => saveShots(fixOverlaps(shots), 'Fix overlaps')} title="End each shot where the next starts">
                    · {overlaps} overlap{overlaps > 1 ? 's' : ''} — fix
                  </button>
                )}
              </>
            ) : (
              'No shots yet'
            )}
          </span>
          <span className="sq-head-gap" />
          <div className="seg sq-viewpick" role="tablist" aria-label="Show shots as">
            <button role="tab" aria-selected={view === 'track'} className={view === 'track' ? 'on' : ''} onClick={() => pick('track')} title="Along the timeline">
              <Icon name="tracks" size={13} /> Track
            </button>
            <button role="tab" aria-selected={view === 'board'} className={view === 'board' ? 'on' : ''} onClick={() => pick('board')} title="Pictures with notes">
              <Icon name="grid" size={13} /> Storyboard
            </button>
          </div>
          <button
            className={`sq-live ${live ? 'on' : ''}`}
            role="switch"
            aria-checked={live}
            disabled={status !== 'open'}
            onClick={() => setLiveCuts(!live)}
            title={
              live
                ? 'Monitor and renders follow the shots'
                : 'Monitor and renders ignore the shots'
            }
          >
            <span className="sq-live-dot" />
            Play the edit
          </button>
          {live && (
            <button
              className={`sq-live ${studioEdit ? 'on' : ''}`}
              role="switch"
              aria-checked={studioEdit}
              disabled={status !== 'open'}
              onClick={() => setStudioEdit(!studioEdit)}
              title={
                studioEdit
                  ? 'Studio’s view follows the edit'
                  : 'Studio’s view stays your work camera'
              }
            >
              <span className="sq-live-dot" />
              In Studio’s view too
            </button>
          )}
          <button className="btn small primary" disabled={status !== 'open'} onClick={() => addShotAt()} title="A shot with Studio's current camera">
            <Icon name="plus" size={12} /> Shot at playhead
          </button>
          <button className="btn small solid icon-only" aria-label="More shot actions" disabled={!shots.length} onClick={(e) => setMore({ x: e.clientX, y: e.clientY })} title="More shot actions">
            <Icon name="more" size={14} />
          </button>
        </header>

        {view === 'track' ? <ShotTrack /> : <Storyboard />}

        {cur ? (
          <ShotInspector key={cur.id} shot={cur} index={sorted.indexOf(cur)} />
        ) : (
          shots.length > 0 && (
            <EmptyState
              title={
                <>
                  Pick a shot to edit it
                  <Help text="Drag to move, drag an edge to trim, double-click to look through." />
                </>
              }
            />
          )
        )}
        {!shots.length && status === 'open' && (
          <div className="sq-start">
            <b>Plan the edit</b>
            <ol>
              <li>Save views as angles</li>
              <li>Drag an angle onto the track, or press <b>+ Shot at playhead</b></li>
              <li>Press play</li>
            </ol>
          </div>
        )}
      </div>
      <aside className="sq-side">
        <Monitor />
        <AnglesBin />
      </aside>
      {more && <ContextMenu x={more.x} y={more.y} items={moreItems} onClose={() => setMore(null)} />}
    </div>
  );
}
