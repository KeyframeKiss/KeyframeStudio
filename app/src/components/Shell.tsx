import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Help } from './Help';
import { Icon } from './Icon';
import { CheckRow } from './MenuBits';
import { ACCENTS, setAppearance, useAppearance } from '../lib/theme';
import { NumberField, TimeField } from './TopBar';
import { ViewCluster } from './ViewCluster';
import { PathsGhostsSync } from './ViewportControls';
import { OverlaySync } from './ViewportOverlays';
import { call, saveOverOn, saveSceneFile, setSaveOver, toast, jumpKey, keyChanged, lsSet, openLibrary, redo, seek, setAutoKey, setSettings, setTimelineUiVisible, setWorkspace, stepFrames, togglePlay, undo, useStore, useTlInfo, type Workspace, setMiniMode } from '../state/store';
import { parseTime } from '../lib/time';

import { applyLayout, DENSITIES, deleteLayout, resetLayout, saveLayout, savedLayouts, setDensity, setPanelSizes, useDensity, usePanelSizes } from '../lib/layout';
import { toggleCleanStudio, useStudioUi } from '../state/studioUi';
import { UpdateNotices } from './Updates';
import { setOnTop, useLayers } from '../lib/keyLayers';
const WORKSPACES: { id: Workspace; label: string; icon: string; hint: string }[] = [
  { id: 'animate', label: 'Animate', icon: 'animate', hint: 'Timeline, keys and curves (Ctrl+1)' },
  { id: 'pose', label: 'Character', icon: 'pose', hint: 'Pose, face, outfit and body (Ctrl+2)' },
  { id: 'look', label: 'Look', icon: 'look', hint: 'Lighting, effects and materials (Ctrl+3)' },
  { id: 'shoot', label: 'Shoot', icon: 'camera', hint: 'Camera, shots, audio and rendering (Ctrl+4)' },
  { id: 'library', label: 'Library', icon: 'library', hint: 'Scenes, characters, objects and templates (Ctrl+5)' },
];

export function Header() {
  const workspace = useStore((s) => s.workspace);
  const status = useStore((s) => s.status);
  const sceneName = useStore((s) => s.sceneName);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    window.studioEx?.getAlwaysOnTop().then(setPinned);
  }, []);

  return (
    <header className="header">
      <Popover placement="down" trigger={(_, toggle) => (
        <button className="brand scene-trigger" onClick={toggle} title={`Scene menu · ${sceneName ?? 'Current scene'}`}>
          <img className="brand-logo" src="brand/logo.png" alt="Keyframe Studio" draggable={false} />
          <span>{sceneName ?? 'Scene'} ▾</span>
        </button>
      )}>
        {(close) => <div className="layout-menu">
          <b>{sceneName ?? 'Current scene'}</b>
          <button className="menu-item" onClick={() => { close(); useStore.setState({ sceneFilter: 'recent' }); openLibrary('scenes'); }}>Open recent</button>
          <SaveItems close={close} />
        </div>}
      </Popover>
      <nav className="ws-tabs">
        {WORKSPACES.map((w) => (
          <button key={w.id} className={`ws-tab ${workspace === w.id ? 'active' : ''}`} onClick={() => setWorkspace(w.id)} title={w.hint}>
            <Icon name={w.icon} size={15} />
            {w.label}
          </button>
        ))}
      </nav>
      <div className="spacer" />
      <button className="palette-trigger" onClick={() => useStore.setState({ paletteOpen: true })} title="Search actions (Ctrl+K)">
        <Icon name="search" size={13} />
        <span>Search actions…</span>
        <span className="kbd">Ctrl K</span>
      </button>
      <div className="group">
        <button className="btn icon" data-tick="undo" title="Undo (Ctrl+Z)" onClick={undo} disabled={status !== 'open'}>
          <Icon name="undo" />
        </button>
        <button className="btn icon" data-tick="redo" title="Redo (Ctrl+Y)" onClick={redo} disabled={status !== 'open'}>
          <Icon name="redo" />
        </button>
      </div>
      <CleanStudioButton />
      <UpdateNotices />
      <span className={`conn ${status}`} title={status === 'open' ? 'Connected to CharaStudio' : status === 'connecting' ? 'Connecting…' : 'Waiting for CharaStudio'}>
        <span className={`status-dot ${status}`} />
        {status === 'open' ? 'Studio' : status === 'connecting' ? 'Connecting' : 'Offline'}
      </span>
      {pinned && (
        <button className="btn icon on" title="Kept on top (click to stop)" onClick={() => window.studioEx?.setAlwaysOnTop(false).then(setPinned)}>
          <Icon name="pin" />
        </button>
      )}
      <button className="btn icon" title="Mini mode (Ctrl+Shift+M)" onClick={() => setMiniMode(true)}>
        <Icon name="tracks" />
      </button>
      <button className="btn icon" title="Help & guide (F1)" aria-label="Help & guide" onClick={() => openLibrary('help')}>
        <Icon name="help" />
      </button>
      <AppMenu pinned={pinned} setPinned={setPinned} />
    </header>
  );
}

/** Small anchored popover (click outside / Esc closes). */
export function Popover({
  trigger,
  children,
  align = 'left',
  width = 260,
  placement = 'up',
  openEvent,
}: {
  trigger: (open: boolean, toggle: () => void) => ReactNode;
  /** content, or a function of `close` for menus whose items should close it */
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'left' | 'right';
  width?: number;
  placement?: 'up' | 'down';
  /** a window event that opens it (e.g. from a context menu elsewhere) */
  openEvent?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // The menu is position:fixed (so no panel's overflow can clip it); place it from the trigger's
  // on-screen rect, flipping up/down if there isn't room, and keep it inside the window.
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(width, vw - 16);
    const h = menuRef.current?.offsetHeight ?? 0;
    let up = placement === 'up';
    if (h) {
      if (up && r.top - 6 - h < 8 && vh - r.bottom > r.top) up = false;
      else if (!up && r.bottom + 6 + h > vh - 8 && r.top > vh - r.bottom) up = true;
    }
    let left = align === 'right' ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    setPos({
      left,
      width: w,
      maxHeight: (up ? r.top : vh - r.bottom) - 14,
      overflowY: 'auto',
      ...(up ? { bottom: vh - r.top + 6 } : { top: r.bottom + 6 }),
    });
  };

  useEffect(() => {
    if (!openEvent) return;
    const on = () => setOpen(true);
    window.addEventListener(openEvent, on);
    return () => window.removeEventListener(openEvent, on);
  }, [openEvent]);

  useLayoutEffect(() => {
    if (!open) return setPos(null);
    place();
    // second pass once the menu has a measured height (for flipping)
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const t = e.target;
      if (t instanceof Node && (ref.current?.contains(t) || menuRef.current?.contains(t))) return;
      // a menu opened from inside this one (e.g. Length · fps in the transport's ··· menu) keeps this one open
      if (t instanceof Element && t.closest('.menu.popover')) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const reflow = () => place();
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', reflow);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', reflow);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-flex' }}>
      {trigger(open, () => setOpen((o) => !o))}
      {/* drawn at the top of the page: a menu inside another one (which animates in with a transform) would be
          placed and clipped inside it otherwise */}
      {open &&
        createPortal(
          <div ref={menuRef} className="menu popover" style={pos ?? { visibility: 'hidden', left: 0, top: 0, width }}>
            {typeof children === 'function' ? children(() => setOpen(false)) : children}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** Everything for playing and keying, under the timeline (Animate workspace). */
export function TransportBar() {
  const status = useStore((s) => s.status);
  const tl = useTlInfo();
  const pending = useStore((s) => s.pending);
  const autoKey = useStore((s) => s.autoKey);
  const autoKeyNew = useStore((s) => s.autoKeyNew);
  const onTop = useLayers((s) => s.onTop);
  const snap = useStore((s) => s.snap);
  const disabled = status !== 'open' || !tl.has;

  const bar = useRef<HTMLDivElement>(null);
  const [barWidth, setBarWidth] = useState(0);
  const compact = barWidth < 1150; // below this the length chip folds into ··· and View loses its label
  const modesInline = barWidth >= 1060; // below this Move / Rotate / Scale leave the bar (they're in the handles' menu too)
  const viewInline = barWidth >= 965; // below this the View group folds into ···
  const narrow = barWidth < 660;
  useLayoutEffect(() => {
    const el = bar.current!;
    const update = () => setBarWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const navigation = (
    <div className="group">
      <button className="btn icon" title="Go to start (Home)" onClick={() => seek(0)} disabled={disabled}>
        <Icon name="toStart" />
      </button>
      <button className="btn icon" title="Previous key (Shift+←)" onClick={() => jumpKey(-1)} disabled={disabled}>
        <Icon name="prevKey" />
      </button>
      <button className="btn icon" title="Previous frame (←)" onClick={() => stepFrames(-1)} disabled={disabled}>
        <Icon name="prevFrame" />
      </button>
      <button className="btn icon" title="Next frame (→)" onClick={() => stepFrames(1)} disabled={disabled}>
        <Icon name="nextFrame" />
      </button>
      <button className="btn icon" title="Next key (Shift+→)" onClick={() => jumpKey(1)} disabled={disabled}>
        <Icon name="nextKey" />
      </button>
    </div>
  );
  const settings = (
    <Popover
      trigger={(open, toggle) => (
        <button className={`btn chip ${open ? 'on' : ''}`} onClick={toggle} disabled={disabled} title="Length, frame rate, playback speed">
          {(tl?.duration ?? 0).toFixed(2)}s · {tl?.fps ?? 60} fps{tl.has && tl.speed !== 1 ? ` · ${tl.speed.toFixed(2)}×` : ''}
          <Icon name="chevronDown" size={11} />
        </button>
      )}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr', gap: 8, alignItems: 'center', padding: 6 }}>
        <span className="hint" style={{ margin: 0 }}>Length</span>
        <NumberField value={tl?.duration ?? 10} format={(v) => v.toFixed(2) + 's'} parse={(s) => parseTime(s.replace(/s$/, ''), tl?.fps ?? 60)} onCommit={(v) => v > 0 && setSettings({ duration: Math.min(3600, v) })} />
        <span className="hint" style={{ margin: 0 }}>Frame rate</span>
        <NumberField value={tl?.fps ?? 60} format={(v) => `${v} fps`} parse={(s) => Math.round(Number(s.replace(/fps/i, ''))) || null} onCommit={(v) => setSettings({ fps: Math.max(1, Math.min(240, Math.round(v))) })} />
        <span className="hint" style={{ margin: 0 }}>Speed</span>
        <NumberField
          value={tl?.speed ?? 1}
          format={(v) => v.toFixed(2) + '×'}
          parse={(s) => {
            const n = Number(s.replace('×', ''));
            return Number.isFinite(n) ? n : null;
          }}
          onCommit={(v) => v > 0 && setSettings({ speed: Math.min(10, v) })}
        />
      </div>
    </Popover>
  );
  const viewOptions = <ViewCluster label={!compact} modes={modesInline || !viewInline} />;
  const snapKeys = useStore((s) => s.snapKeys);
  const setSnapKeys = (v: 'track' | 'all' | 'none') => {
    useStore.setState({ snapKeys: v, snap: true });
    lsSet('studioex.snapKeys', v);
  };
  const snapButton = (
    <div className="split-btn">
    <button className={`btn icon ${snap ? 'on' : ''}`} title="Snap (hold Alt to place freely)" aria-pressed={snap} onClick={() => useStore.setState({ snap: !snap })}>
      <Icon name="magnet" />
    </button>
    <Popover
      align="right"
      width={250}
      trigger={(open, toggle) => (
        <button className={`btn icon split-btn-more ${open ? 'on' : snap ? 'on' : ''}`} onClick={toggle} title="What snapping lands on">
          <Icon name="chevronDown" size={11} />
        </button>
      )}
    >
      <div className="layout-menu">
        <div className="layout-menu-h">Snap to keys on…</div>
        {(
          [
            ['track', 'This track only', 'Keys on the same tracks'],
            ['all', 'All tracks', 'Any key on any track'],
            ['none', 'No keys', 'Playhead, ticks and frames only'],
          ] as const
        ).map(([v, label, hint]) => (
          <CheckRow key={v} on={snapKeys === v} label={label} hint={hint} onChange={() => setSnapKeys(v)} />
        ))}
      </div>
    </Popover>
    </div>
  );
  const topButton = useStore.getState().hello?.commands.includes('timeline.editMode') && (
    <button className={`btn icon ${onTop ? 'on' : ''}`} aria-pressed={onTop} aria-label="Key on top of the motion" title="Key on top of the motion" onClick={() => setOnTop(!onTop)} disabled={disabled}>
      <Icon name="layers" />
    </button>
  );
  const changed = (
    <button className={`btn solid ${pending > 0 ? 'attention' : ''}`} onClick={keyChanged} disabled={disabled} title="Key what you changed (Shift+Enter)">
      Key changes{pending > 0 ? <span className="badge">{pending}</span> : null}
    </button>
  );

  return (
    <div ref={bar} className={`transport ${compact ? 'compact-transport' : ''}`}>
      <PathsGhostsSync />
      <OverlaySync />
      <button className={`btn play ${tl?.playing ? 'on' : ''}`} title="Play / Pause (Space)" onClick={togglePlay} disabled={disabled}>
        <Icon key={String(!!tl?.playing)} name={tl?.playing ? 'pause' : 'play'} />
      </button>
      {!narrow && navigation}
      <TimeField />
      {!compact && settings}
      <div className="spacer" />
      {viewInline && viewOptions}
      {viewInline && <span className="sep" />}
      {!narrow && snapButton}
      {!narrow && topButton}
      {!narrow && changed}
      <div className="split-btn">
        <button className={`btn ${autoKey ? 'rec' : 'solid'}`} onClick={() => setAutoKey(!autoKey)} disabled={disabled} title="Auto-key (R)">
          <span className="rec-dot" /> Auto
        </button>
        <Popover
          align="right"
          width={270}
          trigger={(open, toggle) => (
            <button className={`btn ${open ? 'on' : autoKey ? 'rec' : 'solid'} split-btn-more`} onClick={toggle} disabled={disabled} title="Auto-key options">
              <Icon name="chevronDown" size={11} />
            </button>
          )}
        >
          <div className="layout-menu">
            <div className="layout-menu-h">
              Auto-key
              <Help text="Key changes at the playhead as you make them." />
            </div>
            <CheckRow on={autoKey} label={<>On <span className="kbd">R</span></>} onChange={(v) => setAutoKey(v)} />
            <CheckRow on={autoKeyNew} label="Also animate things that aren't animated yet" hint="Creates tracks as needed" onChange={(v) => setAutoKey(autoKey, v)} />
            <CheckRow on={onTop} label="Key on top of the motion" onChange={(v) => setOnTop(v)} />
          </div>
        </Popover>
      </div>
      <button className="btn primary" data-tick="key" onClick={() => window.dispatchEvent(new CustomEvent('studioex:key'))} disabled={disabled} title="Key selected tracks at playhead (K)">
        <Icon name="key" size={13} /> Key
      </button>
      <Popover
        align="right"
        width={240}
        trigger={(open, toggle) => (
          <button className={`btn icon ${open ? 'on' : ''}`} onClick={toggle} title="More timeline options">
            <Icon name="more" />
          </button>
        )}
      >
        <div className="transport-menu">
          {narrow && navigation}
          {compact && settings}
          {!viewInline && viewOptions}
          {narrow && <>{snapButton}{changed}</>}
          <TimelineMoreMenu />
        </div>
      </Popover>
    </div>
  );
}

/** Save over the open scene (Ctrl+S, when set), save as a new file (Ctrl+Shift+S), the Ctrl+S setting, backups. */
function SaveItems({ close }: { close: () => void }) {
  const status = useStore((s) => s.status);
  const sceneName = useStore((s) => s.sceneName);
  const canOver = useStore((s) => !!s.hello?.commands.includes('scene.backups'));
  const [over, setOver] = useState(saveOverOn);
  useEffect(() => {
    const on = () => setOver(saveOverOn());
    window.addEventListener('kf:save-mode', on);
    return () => window.removeEventListener('kf:save-mode', on);
  }, []);
  const off = status !== 'open';
  const openBackups = async () => {
    const dir = await call<string>('scene.backupFolder');
    const r = dir ? await window.studioEx?.openFolder?.(dir) : 'no';
    if (r) toast('No backups yet');
  };
  return (
    <>
      {canOver && sceneName && (
        <button className="menu-item" disabled={off} onClick={() => { close(); void saveSceneFile('over'); }} title="Old version goes to backups">
          Save over {sceneName} {over && <span className="kbd">Ctrl S</span>}
        </button>
      )}
      <button className="menu-item" disabled={off} onClick={() => { close(); void saveSceneFile('new'); }}>
        Save as new scene file <span className="kbd">{over && canOver ? 'Ctrl Shift S' : 'Ctrl S'}</span>
      </button>
      {canOver && (
        <>
          <CheckRow on={over} label="Ctrl+S saves over the open scene" hint="Old versions go to scene-backups" onChange={setSaveOver} />
          <button className="menu-item" onClick={() => { close(); void openBackups(); }}>Open scene backups</button>
        </>
      )}
    </>
  );
}

function TimelineMoreMenu() {
  const showEnglish = useStore((s) => s.showEnglish);
  const tl = useTlInfo();
  return (
    <div>
      <CheckRow on={showEnglish} label="English names" hint="Show AutoTranslator translations" onChange={(v) => { useStore.setState({ showEnglish: v }); lsSet('studioex.english', v ? '1' : '0'); }} />
      <CheckRow on={!!tl?.uiVisible} label="Show Timeline's own window" hint="Timeline's UI inside Studio" disabled={!tl.has} onChange={(v) => setTimelineUiVisible(v)} />
    </div>
  );
}

/** The one header menu: settings, help, window and layout. */
/** Hide / show CharaStudio's menus (Settings › Studio window has the details). */
function CleanStudioButton() {
  const ui = useStudioUi((s) => s.ui);
  if (!ui) return null;
  return (
    <button className={`btn icon ${ui.clean ? 'on' : ''}`} onClick={toggleCleanStudio} title={ui.clean ? "Show Studio's menus" : "Hide Studio's menus"}>
      <Icon name={ui.clean ? 'eyeOff' : 'eye'} />
    </button>
  );
}

function AppMenu({ pinned, setPinned }: { pinned: boolean; setPinned: (v: boolean) => void }) {
  const ws = useStore((s) => s.workspace);
  const density = useDensity();
  const sz = usePanelSizes(ws);
  const [list, setList] = useState(savedLayouts);
  const [name, setName] = useState('');
  const hasSides = ws !== 'library' && ws !== 'settings';
  const look = useAppearance();
  return (
    <Popover
      align="right"
      placement="down"
      width={290}
      trigger={(open, toggle) => (
        <button
          className={`btn icon ${open || ws === 'settings' ? 'on' : ''}`}
          title="Menu"
          onClick={() => {
            setList(savedLayouts());
            toggle();
          }}
        >
          <Icon name="settings" />
        </button>
      )}
    >
      {(close) => (
        <div className="layout-menu app-menu">
          <button className="menu-item" onClick={() => (close(), openLibrary('settings'))}>
            <Icon name="settings" size={13} /> Settings <span className="kbd">Ctrl ,</span>
          </button>
          <button className="menu-item" onClick={() => (close(), openLibrary('appearance'))}>
            <Icon name="sparkle" size={13} /> Appearance
          </button>
          <button className="menu-item" onClick={() => (close(), openLibrary('help'))}>
            <Icon name="book" size={13} /> Help &amp; guide <span className="kbd">F1</span>
          </button>
          <button className="menu-item" onClick={() => (close(), useStore.setState({ helpOpen: true }))}>
            <Icon name="keyboard" size={13} /> Shortcuts <span className="kbd">?</span>
          </button>
          <button className="menu-item" onClick={() => (close(), openLibrary('about'))}>
            <Icon name="pulse" size={13} /> About &amp; diagnostics
          </button>
          <div className="menu-sep" />
          <div className="layout-menu-h">Theme</div>
          <div className="am-theme">
            <div className="seg" role="radiogroup" aria-label="Theme">
              {(
                [
                  ['dark', 'Dark'],
                  ['light', 'Light'],
                  ['system', 'Auto'],
                ] as const
              ).map(([id, label]) => (
                <button key={id} role="radio" aria-checked={look.theme === id} className={look.theme === id ? 'on' : ''} onClick={() => setAppearance({ theme: id })} title={id === 'system' ? "Follow Windows' setting" : undefined}>
                  {label}
                </button>
              ))}
            </div>
            <div className="am-accents" role="radiogroup" aria-label="Accent colour">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  role="radio"
                  aria-checked={look.accent === a.id}
                  aria-label={a.label}
                  title={a.label}
                  className={`am-accent ${look.accent === a.id ? 'on' : ''}`}
                  style={{ background: a[look.resolved] }}
                  onClick={() => setAppearance({ accent: a.id })}
                />
              ))}
            </div>
          </div>
          <div className="menu-sep" />
          <div className="layout-menu-h">Window</div>
          <button className="menu-item" onClick={() => (close(), setMiniMode(true))}>
            <Icon name="tracks" size={13} /> Mini mode <span className="kbd">Ctrl Shift M</span>
          </button>
          {window.studioEx?.isElectron && <CheckRow on={pinned} label="Keep on top of Studio" onChange={(v) => void window.studioEx!.setAlwaysOnTop(v).then(setPinned)} />}
          <div className="am-theme">
            <span className="am-label">Size</span>
            <div className="seg" role="radiogroup" aria-label="Interface size">
              {DENSITIES.map((d) => (
                <button key={d.id} role="radio" aria-checked={density === d.id} className={density === d.id ? 'on' : ''} onClick={() => setDensity(d.id)}>
                  {d.label}
                </button>
              ))}
            </div>
          </div>
          {hasSides && (
            <>
              <CheckRow on={!sz.leftHidden} label="Left panel" onChange={(v) => setPanelSizes(ws, { leftHidden: !v })} />
              <CheckRow on={!sz.rightHidden} label="Right panel" onChange={(v) => setPanelSizes(ws, { rightHidden: !v })} />
            </>
          )}
          <div className="menu-sep" />
          <div className="layout-menu-h">
            Saved layouts
            <Help text="Panel sizes, compact mode and window position." />
          </div>
          {list.map((l) => (
            <div key={l.name} className="am-layout">
              <button className="menu-item" onClick={() => applyLayout(l)} title={l.bounds ? 'Panels, compact mode and window' : 'Panels and compact mode'}>
                <Icon name="grid" size={13} /> {l.name}
              </button>
              <button
                className="btn icon small am-layout-del"
                title={`Delete ${l.name}`}
                aria-label={`Delete ${l.name}`}
                onClick={() => {
                  deleteLayout(l.name);
                  setList(savedLayouts());
                }}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          ))}
          <form
            className="am-save"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!name.trim()) return;
              await saveLayout(name.trim());
              setName('');
              setList(savedLayouts());
            }}
          >
            <input className="input" placeholder="Save current as…" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn small primary" disabled={!name.trim()}>
              Save
            </button>
          </form>
          <button className="menu-item" onClick={resetLayout}>
            <Icon name="undo" size={13} /> Reset layout to default
          </button>
        </div>
      )}
    </Popover>
  );
}

/** Mini mode's title bar: what's open, whether Studio is there, and the way back. Drag it to move the window. */
export function MiniHeader() {
  const status = useStore((s) => s.status);
  const sceneName = useStore((s) => s.sceneName);
  return (
    <header className="header mini-header">
      <b className="mini-title">Keyframe Studio</b>
      <span className="mini-scene" title={sceneName ?? ''}>
        {sceneName ? sceneName.replace(/\.png$/i, '') : 'Untitled scene'}
      </span>
      <span className={`status-dot ${status}`} title={status === 'open' ? 'Connected to CharaStudio' : 'Waiting for CharaStudio'} />
      <span style={{ flex: 1 }} />
      <button className="btn small solid" onClick={() => setMiniMode(false)} title="Full window (Ctrl+Shift+M)">
        <Icon name="fit" size={13} /> Full window
      </button>
    </header>
  );
}
