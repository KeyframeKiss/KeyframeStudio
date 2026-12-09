import { tick } from './lib/feel';
import { useEffect } from 'react';
import { CommandPalette } from './components/CommandPalette';
import { DialogHost } from './components/Dialogs';
import { Icon } from './components/Icon';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AnimationsOverlay } from './components/AnimationsOverlay';
import { RecordingBadge } from './components/QuickActions';
import { MessagesButton, ToastItem } from './components/Messages';
import { CameraTakeoverChip, toggleGuides } from './components/CameraToolsCards';
import { MotionOffChip } from './components/motion/MotionOffChip';
import { Header, MiniHeader, TransportBar } from './components/Shell';
import { DopeSheet } from './components/DopeSheet';
import { ShortcutList } from './components/ShortcutList';
import { SceneLoading } from './components/SceneLoading';
import { Disconnected, AnimateWorkspace, LibraryWorkspace, LookWorkspace, PoseWorkspace, SettingsWorkspace, ShootWorkspace } from './components/Workspaces';
import { PRESETS, toFlat } from './lib/curve';
import { isInteractive } from './lib/pressable';
import { startAutoTranslate } from './lib/translate';
import { startUpdateChecks } from './lib/updates';
import { installStudioHotkeys } from './lib/studioHotkeys';
import { watchTools } from './lib/floatingTools';
import {
  applyCurveToSelected,
  copySelected,
  deleteSelectedKeys,
  duplicateSelectedToPlayhead,
  initBridge,
  jumpKey,
  keyAllOfSelectedObjects,
  keyChanged,
  keySelected,
  lsSet,
  openLibrary,
  pasteAtPlayhead,
  redo,
  resetPose,
  seek,
  selectAllKeys,
  selectKeys,
  setAutoKey,
  setWorkspace,
  stepFrames,
  togglePlay,
  undo,
  useStore,
  useTlInfo,
  type Workspace,
  setMiniMode,
  saveSceneFile,
} from './state/store';
import { bridge } from './bridge/client';
import { ModNotices } from './components/ModNotices';
import { deleteEdit, useLayers } from './lib/keyLayers';

const WS_KEYS: Record<string, Workspace> = { '1': 'animate', '2': 'pose', '3': 'look', '4': 'shoot', '5': 'library' };

// development builds: the app's state for test scripts over the debugging connection (not in release builds)
if (import.meta.env.DEV) (window as unknown as { __kfStore: typeof useStore }).__kfStore = useStore;

export function App() {
  const status = useStore((s) => s.status);
  const hello = useStore((s) => s.hello);
  const tl = useTlInfo();
  const toasts = useStore((s) => s.toasts);
  const miniMode = useStore((s) => s.miniMode);
  const workspace = useStore((s) => s.workspace);
  const helpOpen = useStore((s) => s.helpOpen);
  const nodeCount = useStore((s) => Object.values(s.nodes).filter((n) => n.type !== 'node').length);
  const trackCount = useStore((s) => s.tracks.length);
  const keyCount = useStore((s) => s.tracks.reduce((n, t) => n + t.keys.length, 0));
  const pending = useStore((s) => s.pending);
  const autoKey = useStore((s) => s.autoKey);
  const poseStale = useStore((s) => s.poseStale);

  const translateJob = useStore((s) => s.translateJob);

  useEffect(() => {
    initBridge();
    startAutoTranslate();
    startUpdateChecks();
    watchTools();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useStore.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // Global, even while typing
      if (ctrl && k === 'k') {
        e.preventDefault();
        useStore.setState({ paletteOpen: !st.paletteOpen });
        return;
      }
      // mini mode on/off, from anywhere
      if (ctrl && e.shiftKey && k === 'm') {
        e.preventDefault();
        setMiniMode(!st.miniMode);
        return;
      }
      // Ctrl+S anywhere (even in a text box): save the scene in CharaStudio — over the open file or as a new one,
      // as set in the scene menu; Ctrl+Shift+S always makes a new file
      if (ctrl && !e.altKey && k === 's') {
        e.preventDefault();
        if (!e.repeat) void saveSceneFile(e.shiftKey ? 'new' : undefined);
        return;
      }
      if (st.paletteOpen) return;
      if (st.helpOpen && (k === 'escape' || k === 'f1')) useStore.setState({ helpOpen: false });
      if (st.helpOpen && k === 'escape') return e.preventDefault();
      if (ctrl && WS_KEYS[k]) {
        e.preventDefault();
        setWorkspace(WS_KEYS[k]);
        return;
      }
      if (k === 'f1' && !ctrl) {
        e.preventDefault();
        openLibrary('help');
        return;
      }
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      // Help overlay open: only its own keys (Esc / ?) — never delete keys etc. behind it.
      if (document.querySelector('.overlay, dialog[open]') && !st.helpOpen) return;
      if (st.helpOpen && k !== 'escape' && e.key !== '?') return;
      // Holding a key: only stepping/zooming should repeat; K, Delete, Ctrl+Z… would spam edits.
      // Keyboard navigation: a control reached with the keyboard handles its own Enter/Space. (After a mouse
      // click focus stays on the button but isn't "visible", so Space still plays.) Tab moves focus, except
      // with the pointer over the timeline, where it switches Dope sheet ↔ Graph.
      if ((k === ' ' || k === 'enter') && !ctrl && isInteractive(el) && el.matches(':focus-visible')) return;
      if (k === 'tab' && (ctrl || e.altKey || !document.querySelector('.center:hover'))) return;
      if (e.repeat && !k.startsWith('arrow') && k !== '+' && k !== '-' && k !== '=') {
        e.preventDefault();
        return;
      }
      const editsSelection = ctrl ? ['a', 'c', 'v', 'd', 'g'].includes(k)
        : ['delete', 'backspace', 'k', 'i', 'tab', 'f', '+', '=', '-'].includes(k) || /^[1-5]$/.test(k);
      if (editsSelection) {
        const sheet = document.querySelector('[data-timeline-editor]');
        const inspector = el?.closest?.('[data-group="keys"]');
        const otherPanel = el?.closest?.('.panel, .shoot-top');
        if (!inspector && (!sheet || otherPanel)) return;
      }
      let handled = true;
      if (ctrl && k === 'z' && !e.shiftKey) undo();
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
      else if (ctrl && k === 'o') openLibrary('scenes');
      else if (ctrl && k === ',') openLibrary(st.settingsPage);
      else if (!ctrl && (k === '?' || (k === '/' && e.shiftKey)) && !st.miniMode) useStore.setState({ helpOpen: !st.helpOpen });
      else if ((st.workspace === 'library' || st.workspace === 'settings') && !st.miniMode) handled = false; // timeline keys only where there's a timeline
      else if (k === ' ') togglePlay();
      else if (ctrl && k === 'c') copySelected();
      else if (ctrl && k === 'v') pasteAtPlayhead();
      else if (ctrl && k === 'd') duplicateSelectedToPlayhead();
      else if (ctrl && k === 'a') selectAllKeys();
      else if (ctrl && k === 'g') window.dispatchEvent(new CustomEvent('studioex:group'));
      else if (ctrl) handled = false;
      else if (k === 'tab') {
        const v = st.centerView === 'dope' ? 'graph' : 'dope';
        useStore.setState({ centerView: v });
        lsSet('studioex.view', v);
      } else if (k === 'arrowleft') e.shiftKey ? jumpKey(-1) : stepFrames(-1);
      else if (k === 'arrowright') e.shiftKey ? jumpKey(1) : stepFrames(1);
      else if (k === 'home') seek(0);
      else if (k === 'end') seek(st.tl?.duration ?? 0);
      else if ((k === 'k' || k === 'i') && e.shiftKey) keyAllOfSelectedObjects();
      else if (k === 'k' || k === 'i') {
        if (!useLayers.getState().onTop && (st.selTracks.size || st.selKeys.size)) keySelected();
        else keyChanged();
      } else if (k === 'enter' && e.shiftKey) keyChanged();
      else if (k === 'r') setAutoKey(!st.autoKey);
      else if (k === 'g') toggleGuides();
      else if (k === 'm') {
        const ids = st.studioSelection.filter((id) => st.nodes[id]?.type === 'Char');
        if (ids.length) bridge.request('pose.mirror', { ids }).catch(() => {});
      } else if (k === 'delete' || k === 'backspace') {
        const picked = useLayers.getState().sel;
        if (picked && !st.selKeys.size) void deleteEdit(picked);
        else deleteSelectedKeys();
      }
      else if (k === 'escape') {
        selectKeys([]);
        useLayers.setState({ sel: null });
        useStore.setState({ selTracks: new Set() });
      } else if (k === 'f' && e.shiftKey) window.dispatchEvent(new CustomEvent('studioex:zoom', { detail: 'duration' }));
      else if (k === 'f') window.dispatchEvent(new CustomEvent('studioex:frame'));
      else if (k === '=' || k === '+') window.dispatchEvent(new CustomEvent('studioex:zoom', { detail: 'in' }));
      else if (k === '-' || k === '_') window.dispatchEvent(new CustomEvent('studioex:zoom', { detail: 'out' }));
      else if (/^[1-5]$/.test(k)) {
        const p = PRESETS.find((x) => x.hotkey === k);
        if (p) applyCurveToSelected(toFlat(p.curve));
      } else handled = false;
      if (handled) e.preventDefault();
    };
    const onKeyEvt = () => {
      tick('key');
      return useLayers.getState().onTop ? keyChanged() : keySelected();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('studioex:key', onKeyEvt);
    const offStudioKeys = installStudioHotkeys();
    return () => {
      offStudioKeys();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('studioex:key', onKeyEvt);
    };
  }, []);

  const toastStack = (
  <div className="toasts">
    {poseStale && pending > 0 && (
      <div className="toast notice" role="status">
        <div>
          <b>Key edits not shown yet.</b> {pending} unkeyed change{pending > 1 ? 's' : ''} in Studio.
        </div>
        <div className="toast-actions">
          <button className="btn primary" onClick={keyChanged} title="Key changes (Shift+Enter)">
            Key changes
          </button>
          <button className="btn solid" onClick={resetPose} title="Discard unkeyed changes">
            Reset pose to keys
          </button>
        </div>
      </div>
    )}
    <ModNotices />
    {toasts.map((t) => (
      <ToastItem key={t.id} t={t} />
    ))}
  </div>
  );

  // Mini mode: just the timeline and its transport, in a small window kept on top of other windows
  if (miniMode)
    return (
      <div className="shell mini">
        <MiniHeader />
        <main className="ws-center mini-center">
          {status === 'open' ? (
            <ErrorBoundary name="The timeline">
              <DopeSheet compact />
            </ErrorBoundary>
          ) : null}
          <Disconnected timeline />
        </main>
        {status === 'open' && <TransportBar />}
        {toastStack}
        <CommandPalette />
        <DialogHost />
        <SceneLoading />
      </div>
    );

  return (
    <div className="shell">
      <Header />
      <ErrorBoundary key={workspace} name={workspace === 'pose' ? 'Character' : workspace[0].toUpperCase() + workspace.slice(1)}>
        {status !== 'open' && workspace !== 'library' && workspace !== 'settings' ? (
          <main style={{ position: 'relative', flex: 1 }}><Disconnected /></main>
        ) : (
          <>
            {workspace === 'animate' && <AnimateWorkspace />}
            {workspace === 'pose' && <PoseWorkspace />}
            {workspace === 'look' && <LookWorkspace />}
            {workspace === 'shoot' && <ShootWorkspace />}
          </>
        )}
        {workspace === 'library' && <LibraryWorkspace />}
        {workspace === 'settings' && <SettingsWorkspace />}
      </ErrorBoundary>

      <footer className="statusbar">
        {status === 'open' ? (
          <>
            <span>
              <b>{nodeCount}</b> objects · <b>{trackCount}</b> tracks · <b>{keyCount}</b> keys
            </span>
            {tl.has && (
              <span>
                {tl.duration.toFixed(2)}s @ {tl.fps} fps
              </span>
            )}
            {autoKey && <span style={{ color: 'var(--playhead)' }}>● Auto-key on</span>}
            {pending > 0 && !autoKey && <span style={{ color: 'var(--accent)' }}>{pending} unkeyed change{pending > 1 ? 's' : ''}</span>}
            <RecordingBadge />
            {hello && !hello.translator && <span>AutoTranslator not detected</span>}
            {translateJob && (
              <span className="sb-job" title="Translating Japanese names">
                Translating {translateJob.done}/{translateJob.total} · {translateJob.engine}
                <span className="sb-progress">
                  <span style={{ width: `${(100 * translateJob.done) / Math.max(1, translateJob.total)}%` }} />
                </span>
              </span>
            )}
          </>
        ) : (
          <span>{status === 'connecting' ? 'Connecting to CharaStudio…' : 'Waiting for CharaStudio'}</span>
        )}
        <div className="spacer" />
        <MotionOffChip />
        <CameraTakeoverChip />
        <MessagesButton />
        <span>
          <span className="kbd">Ctrl K</span> actions · <span className="kbd">?</span> shortcuts
        </span>
      </footer>

      {toastStack}

      <CommandPalette />
      <DialogHost />

      <AnimationsOverlay />
      <SceneLoading />
      {helpOpen && (
        <div className="overlay" onClick={() => useStore.setState({ helpOpen: false })}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <div className="dialog-head">
              <h2>Shortcuts</h2>
              <button className="btn icon" aria-label="Close" title="Close (Esc)" onClick={() => useStore.setState({ helpOpen: false })}>
                <Icon name="close" size={13} />
              </button>
            </div>
            <ShortcutList autoFocus />
          </div>
        </div>
      )}
    </div>
  );
}
