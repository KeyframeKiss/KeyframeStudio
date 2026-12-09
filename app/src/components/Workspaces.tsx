import { useEffect, useState, useSyncExternalStore } from 'react';
import { openLibrary, showTab, workingShot, renderShots, displayName, setOutputMode, useStore, type LibraryPage } from '../state/store';
import { EmptyState, PageEmpty } from './EditorBits';
import { featureWorks } from '../bridge/types';
import { BodySliders } from './AbmxSection';
import { PosingPage } from './PosingPage';
import { SculptPage } from './SculptPage';
import { WetPage } from './WetPage';
import { FaceAnimation } from './FaceAnimation';
import { Group, SelectionHeader, Stack } from './InspectorStack';
import { AudioPage } from './AudioPage';
import { ShotsPage } from './shots/ShotsPage';
import { TemplatesPanel } from './TemplatesPanel';
import { CharacterLibrary } from './CharacterLibrary';
import { QuickActionsPage } from './QuickActions';
import { putBrushAway } from '../lib/floatingTools';
import { columns, leftCss, rightCss, setPanelSizes, usePanelSizes } from '../lib/layout';
import { CleanupPanel } from './CleanupPanel';
import { PathsPage } from './PathsPage';
import { ClipsPanel } from './ClipsPanel';
import { AnimationsPage } from './AnimationsPage';
import { MotionPage } from './motion/MotionPage';
import { CharacterAnimationPanel } from './CharacterAnimation';
import { CharacterPanel } from './CharacterPanel';
import { DopeSheet } from './DopeSheet';
import { Icon } from './Icon';
import { Inspector, useGettingStarted } from './Inspector';
import { RenderPanel } from './RenderPanel';
import { OutfitPanel } from './OutfitPanel';
import { LightingPage } from './LightingPage';
import { AtmospherePage } from './AtmospherePage';
import { LookPanel, Switch } from './LookPanel';
import { FrameGuidesPanel, toggleGuides, useGuidesShowing } from './CameraToolsCards';
import { CameraMenu, useCamLoader } from './CameraPanel';
import { PicturePage } from './PicturePage';
import { MaterialEditorPage } from './MaterialEditor';
import { ItemLibrary } from './ItemLibrary';
import { BackgroundLibrary, MapLibrary } from './MapLibrary';
import { Col, Columns, Page, Section } from './Page';
import { StillsPage } from './StillsPage';
import { StudioWindowPage } from './StudioWindowPage';
import { LookPresets } from './LookPresets';
import { ModSettings } from './ModSettings';
import { AttachmentPanel } from './AttachmentPanel';
import { ObjectPanel } from './ObjectPanel';
import { Outliner } from './Outliner';
import { PosePanel } from './PosePanel';
import { SceneBrowser } from './SceneBrowser';
import { HealthPage } from './HealthPage';
import { TransportBar } from './Shell';
import { TranslatePanel } from './TranslatePanel';
import { FaceStudio } from './FaceStudio';
import { ErrorBoundary } from './ErrorBoundary';
import { FloatButton } from './FloatButton';
import { ShortcutList } from './ShortcutList';
import { PoseViewCluster } from './ViewCluster';
import { DiagnosticsPage } from './DiagnosticsPage';
import { HelpGuide } from './HelpGuide';
import { AppearancePage } from './AppearancePage';

/** CharaStudio isn't connected, or (`timeline`: a page that can't do without it) its Timeline plugin is missing. */
export function Disconnected({ timeline }: { timeline?: boolean }) {
  const status = useStore((s) => s.status);
  const hello = useStore((s) => s.hello);
  if (status === 'open' && (!timeline || !hello || hello.timeline)) return null;
  return (
    <div className="disconnected">
      <div className="card">
        {status === 'open' ? (
          <>
            <h2>Timeline plugin missing</h2>
            Install Timeline (part of the HSPE/KKPE packs).
          </>
        ) : (
          <>
            <span className={`status-dot ${status === 'connecting' ? 'connecting' : ''}`} style={{ display: 'inline-block' }} />
            <h2>Waiting for CharaStudio…</h2>
            Start <code>CharaStudio.exe</code>.
          </>
        )}
        <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
          <button className={`btn ${status === 'open' ? 'solid' : 'primary'}`} onClick={() => openLibrary('about')}>
            {status === 'open' ? 'Open diagnostics' : 'Set up the bridge'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The scene outliner: the left column of every 3-panel workspace. */
function ScenePanel() {
  return (
    <aside className="panel left">
      <div className="panel-title">Scene</div>
      <Outliner />
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Center sub-tabs (like Pose's): the big tools of a workspace, one at a time, at full width
// ---------------------------------------------------------------------------
interface SubTab {
  id: string;
  label: string;
  icon: string;
  hint?: string;
}

/** The workspace's current sub-tab: remembered, and switchable from elsewhere with showTab(ws, tab). */
function useCenterTab(ws: string, tabs: SubTab[], legacyKey?: string): [string, (id: string) => void] {
  const key = `kf.center.${ws}`;
  const valid = (t: string | null | undefined) => (t && tabs.some((x) => x.id === t) ? t : null);
  const [tab, setTab] = useState(() => {
    try {
      return valid(localStorage.getItem(key)) ?? valid(legacyKey ? localStorage.getItem(legacyKey) : null) ?? tabs[0].id;
    } catch {
      return tabs[0].id;
    }
  });
  const pick = (id: string) => {
    setTab(id);
    try {
      localStorage.setItem(key, id);
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ ws: string; tab: string }>).detail;
      if (d.ws === ws && valid(d.tab)) setTab(d.tab);
    };
    window.addEventListener('kf:center-tab', on);
    return () => window.removeEventListener('kf:center-tab', on);
  }, [ws]); // eslint-disable-line react-hooks/exhaustive-deps
  return [tab, pick];
}

function CenterTabBar({ tabs, tab, pick, extra }: { tabs: SubTab[]; tab: string; pick: (id: string) => void; extra?: React.ReactNode }) {
  return (
    <div className="center-tabs">
      {tabs.map((t) => (
        <button key={t.id} className={`ws-subtab ${tab === t.id ? 'active' : ''}`} onClick={() => pick(t.id)} title={t.hint}>
          <Icon name={t.icon} size={14} /> {t.label}
        </button>
      ))}
      {extra && (
        <>
          <span style={{ flex: 1 }} />
          {extra}
        </>
      )}
    </div>
  );
}

/** A scrolling page inside a sub-tab, centred and not wider than `max`. */
function SubPage({ max = 760, children }: { max?: number; children: React.ReactNode }) {
  return (
    <div className="subpage">
      <div className="subpage-inner" style={{ maxWidth: max }}>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Animate: scene | Timeline / Motion builder (+ clip shelf) / Face / Cleanup + transport | keys, selected object
// ---------------------------------------------------------------------------
export const ANIMATE_TABS: SubTab[] = [
  { id: 'timeline', label: 'Timeline', icon: 'tracks', hint: 'Dope sheet and graph editor (Tab)' },
  { id: 'motion', label: 'Motion builder', icon: 'animate', hint: 'Blend clips and poses into keys' },
  { id: 'face', label: 'Face', icon: 'target', hint: 'Expressions, lip-sync, blinks' },
  { id: 'routes', label: 'Paths', icon: 'map', hint: 'Paths that things follow' },
  { id: 'cleanup', label: 'Cleanup', icon: 'sliders', hint: 'Fix and tidy animation' },
];

export function AnimateWorkspace() {
  const shot = useStore(workingShot);
  const loop = useStore((s) => s.loopShot);
  const canRender = useStore((s) => s.hello?.features?.some((f) => f.id === 'render' && featureWorks(f)));
  const sizes = usePanelSizes('animate');
  const [tab, pick] = useCenterTab('animate', ANIMATE_TABS);
  return (
    <div className="ws ws-3" style={{ gridTemplateColumns: columns(sizes) }}>
      <Splitters ws="animate" />
      <ScenePanel />
      <main className="ws-center">
        <CenterTabBar tabs={ANIMATE_TABS} tab={tab} pick={pick} />
        {shot && <div className="working-shot">
          <b title={shot.name}>{shot.name}</b><span>{shot.start.toFixed(2)}–{shot.end.toFixed(2)} s</span>
          <button className={`btn small solid ${loop ? 'on' : ''}`} aria-pressed={loop} onClick={() => useStore.setState({ loopShot: !loop })}>Loop shot</button>
          {canRender && <button className="btn small solid" onClick={() => renderShots([shot.id])}>Render this shot</button>}
          <button className="btn small solid" onClick={() => {
            useStore.setState({ workingShotId: null, frameFullTimeline: true, loopShot: false });
            showTab('animate', 'timeline');
          }}>Show full timeline</button>
        </div>}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
          <ErrorBoundary key={tab} name={ANIMATE_TABS.find((t) => t.id === tab)?.label ?? tab}>
            {tab === 'timeline' && <DopeSheet />}
            {tab === 'motion' && <MotionWithShelf />}
            {tab === 'face' && <FaceAnimation />}
            {tab === 'cleanup' && (
              <SubPage max={1100}>
                <CleanupPanel />
              </SubPage>
            )}
            {tab === 'routes' && (
              <SubPage max={1400}>
                <PathsPage />
              </SubPage>
            )}
          </ErrorBoundary>
          <Disconnected timeline />
        </div>
        <TransportBar />
      </main>
      <AnimateInspector />
    </div>
  );
}

function AnimateInspector() {
  const keys = useStore((s) => s.selKeys.size);
  const tracks = useStore((s) => s.selTracks.size);
  const first = useStore((s) => s.studioSelection[0]);
  const node = useStore((s) => (first != null ? s.nodes[first] : undefined));
  const started = useGettingStarted();
  useStore((s) => s.showEnglish);
  return (
    <Stack>
      {keys > 0 || tracks > 0 ? (
        <Group ws="animate" id="keys" icon="key" title={keys ? `Keyframe${keys > 1 ? `s (${keys})` : ''}` : `Track${tracks > 1 ? `s (${tracks})` : ''}`}>
          <Inspector />
        </Group>
      ) : (
        <Group ws="animate" id="tips" title={started.done ? 'Shortcuts' : 'Getting started'}>
          <Inspector />
        </Group>
      )}
      {node?.type === 'Char' && (
        <Group
          ws="animate"
          id="charanim"
          icon="animate"
          title={
            <>
              Character animation <span className="group-sub">{displayName(node)}</span>
            </>
          }
        >
          <CharacterAnimationPanel id={node.id} />
        </Group>
      )}
      {node && (
        <Group
          ws="animate"
          id="object"
          icon="target"
          title={
            <>
              Object <span className="group-sub">{displayName(node)}</span>
            </>
          }
          defaultOpen={false}
          pinned
        >
          <ObjectPanel bare />
        </Group>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Character (internally 'pose'): scene | Poses / Animations / Face shape / Outfit / Body | the selected character's state
// ---------------------------------------------------------------------------
export const POSE_TABS: SubTab[] = [
  { id: 'poses', label: 'Poses', icon: 'pose', hint: 'Pose library' },
  { id: 'posing', label: 'Posing', icon: 'target', hint: 'Pose editor' },
  { id: 'anims', label: 'Animations', icon: 'animate', hint: "Studio's animations" },
  { id: 'face', label: 'Face shape', icon: 'target', hint: 'Face parts and expressions' },
  { id: 'outfit', label: 'Outfit', icon: 'look', hint: 'Clothes and accessories' },
  { id: 'body', label: 'Body', icon: 'sliders', hint: 'Body sliders (ABMX)' },
  { id: 'sculpt', label: 'Sculpt', icon: 'sparkle', hint: 'Shape meshes with a brush' },
  { id: 'wet', label: 'Wet', icon: 'drop', hint: 'Paint liquids' },
];

export function PoseWorkspace() {
  const sizes = usePanelSizes('pose');
  const [tab, pick] = useCenterTab('pose', POSE_TABS, 'studioex.pose.center');
  return (
    <div className="ws ws-3" style={{ gridTemplateColumns: columns(sizes) }}>
      <Splitters ws="pose" />
      <ScenePanel />
      <main className="ws-center">
        <CenterTabBar tabs={POSE_TABS} tab={tab} pick={pick} extra={(tab === 'posing' || tab === 'body') && <PoseViewCluster />} />
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
          <ErrorBoundary key={tab} name={POSE_TABS.find((t) => t.id === tab)?.label ?? tab}>
            {tab === 'poses' && <PosePanel wide />}
            {tab === 'anims' && <AnimationsPage />}
            {tab === 'face' && <FaceStudio />}
            {tab === 'outfit' && <OutfitPage />}
            {tab === 'body' && <BodyPage />}
            {tab === 'posing' && <PosingTab />}
            {tab === 'sculpt' && <SculptTab />}
            {tab === 'wet' && <WetTab />}
          </ErrorBoundary>
          <Disconnected />
        </div>
      </main>
      <PoseInspector />
    </div>
  );
}

/**
 * The Character workspace's right column: an item's attachment and the transform. How the character is posed is on
 * Character › Posing (its hand shapes in the pose editor's hand), its Studio clip on Character › Animations.
 */
function PoseInspector() {
  const item = useStore(s => s.studioSelection.length === 1 && s.nodes[s.studioSelection[0]]?.type === 'Item' ? s.studioSelection[0] : null);
  const any = useStore((s) => s.studioSelection.length > 0);
  const isChar = useStore((s) => s.studioSelection.length > 0 && s.nodes[s.studioSelection[0]]?.type === 'Char');
  const first = useStore((s) => (s.studioSelection.length ? s.nodes[s.studioSelection[0]] : undefined));
  return (
    <Stack>
      <SelectionHeader empty />
      {item !== null && <Group ws="pose" id="attachment" icon="target" title="Attachment">
        <AttachmentPanel key={item} id={item} />
      </Group>}
      {any && (
        <Group ws="pose" id={isChar ? 'object' : 'object-item'} icon="target" title={<>Object <span className="group-sub">{first ? displayName(first) : ''}</span></>} pinned={item !== null}>
          <ObjectPanel bare />
        </Group>
      )}
    </Stack>
  );
}

/** Character › Body: the selected character's body sliders (ABMX), on a page of their own. */
function BodyPage() {
  const id = useStore((s) => (s.studioSelection.length > 0 && s.nodes[s.studioSelection[0]]?.type === 'Char' ? s.studioSelection[0] : null));
  if (id == null)
    return <PageEmpty title="Select a character" />;
  return (
    <SubPage max={1400}>
      <BodySliders key={id} id={id} />
    </SubPage>
  );
}

/** Leaving Sculpt or Wet (or nothing selected any more) puts the brush away; choosing another character keeps it. */
function useBrushAway(id: number | null) {
  const using = useStore((s) => s.status === 'open') && id != null;
  useEffect(() => (using ? putBrushAway : undefined), [using]);
}

/** Character › Sculpt for the selected character. */
function SculptTab() {
  // the selected characters and items (the first is the one the page shows; the brush works on all of them)
  const selKey = useStore((s) => s.studioSelection.filter((i) => s.nodes[i]?.type === 'Char' || s.nodes[i]?.type === 'Item').join(','));
  const ids = selKey ? selKey.split(',').map(Number) : [];
  const [map, setMap] = useState(false);
  // selecting something leaves the map: deselecting again goes back to "select something", not to the map
  useEffect(() => {
    if (selKey) setMap(false);
  }, [selKey]);
  const id = ids.length ? ids[0] : map ? -2 : null;
  useBrushAway(id);
  if (id == null)
    return (
      <div className="pg">
        <div className="pg-inner" style={{ maxWidth: 760 }}>
          <EmptyState
            title="Select a character or an item"
            action={
              <button className="btn solid" onClick={() => setMap(true)}>
                Sculpt the map
              </button>
            }
          />
        </div>
      </div>
    );
  return (
    <SubPage max={1100}>
      <SculptPage key={id} id={id} ids={ids} />
    </SubPage>
  );
}

/** Character › Wet for the selected character (or item). */
function WetTab() {
  const selKey = useStore((s) => s.studioSelection.filter((i) => s.nodes[i]?.type === 'Char' || s.nodes[i]?.type === 'Item').join(','));
  const ids = selKey ? selKey.split(',').map(Number) : [];
  const [map, setMap] = useState(false);
  // selecting something leaves the map: deselecting again goes back to "select something", not to the map
  useEffect(() => {
    if (selKey) setMap(false);
  }, [selKey]);
  const id = ids.length ? ids[0] : map ? -2 : null;
  useBrushAway(id);
  if (id == null)
    return (
      <div className="pg">
        <div className="pg-inner" style={{ maxWidth: 760 }}>
          <EmptyState
            title="Select a character or an item"
            action={
              <button className="btn solid" onClick={() => setMap(true)}>
                Wet the map
              </button>
            }
          />
        </div>
      </div>
    );
  return (
    <SubPage max={1100}>
      <WetPage key={id} id={id} ids={ids} />
    </SubPage>
  );
}

/** Character › Posing for the selected character. */
function PosingTab() {
  const id = useStore((s) => (s.studioSelection.length > 0 && s.nodes[s.studioSelection[0]]?.type === 'Char' ? s.studioSelection[0] : null));
  const all = useStore((s) => s.studioSelection.filter((x) => s.nodes[x]?.type === 'Char').join());
  if (id == null)
    return (
      <div className="pg">
        <div className="pg-inner" style={{ maxWidth: 760 }}>
          <EmptyState title="Select a character" />
        </div>
      </div>
    );
  return (
    <SubPage max={1300}>
      <PosingPage key={id} id={id} ids={all.split(',').map(Number)} />
    </SubPage>
  );
}

/** Character › Outfit: what the character wears (clothes and their states), saved outfits, accessories. */
function OutfitPage() {
  const isChar = useStore((s) => s.studioSelection.length > 0 && s.nodes[s.studioSelection[0]]?.type === 'Char');
  if (!isChar)
    return <PageEmpty title="Select a character" />;
  return (
    <Page max={1100}>
      <Columns>
        <Col>
          <div className="outfit-col">
            <CharacterPanel />
          </div>
        </Col>
        <Col>
          <div className="outfit-col">
            <OutfitPanel />
          </div>
        </Col>
      </Columns>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Look: scene (for material targets) | Presets / Settings / Lighting (no side panel: everything is wide)
// ---------------------------------------------------------------------------
export const LOOK_TABS: SubTab[] = [
  { id: 'presets', label: 'Presets', icon: 'look', hint: 'Saved looks' },
  { id: 'picture', label: 'Picture', icon: 'sparkle', hint: 'Colour, lens and shading' },
  { id: 'lighting', label: 'Lighting', icon: 'bolt', hint: 'Lights, rigs and projectors' },
  { id: 'atmosphere', label: 'Atmosphere', icon: 'cloud', hint: 'Fog, weather, smoke and water' },
  { id: 'materials', label: 'Materials', icon: 'grid', hint: 'Material editor' },
];

/** Look › Materials: one material at a time (MaterialEditor), or one value across every material of a shader. */
function MaterialsTab() {
  const [mode, setMode] = useState<'one' | 'shader'>(() => {
    try {
      return localStorage.getItem('kf.materials.mode') === 'shader' ? 'shader' : 'one';
    } catch {
      return 'one';
    }
  });
  const pick = (m: 'one' | 'shader') => {
    setMode(m);
    try {
      localStorage.setItem('kf.materials.mode', m);
    } catch {
      /* a convenience only */
    }
  };
  return (
    <div className="subpage" style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="output-mode">
        <div className="seg" role="tablist" aria-label="How to edit materials">
          <button role="tab" aria-selected={mode === 'one'} className={mode === 'one' ? 'on' : ''} onClick={() => pick('one')}>
            One material
          </button>
          <button role="tab" aria-selected={mode === 'shader'} className={mode === 'shader' ? 'on' : ''} onClick={() => pick('shader')}>
            By shader
          </button>
        </div>
      </div>
      {mode === 'one' ? (
        <MaterialEditorPage />
      ) : (
        <Page max={1100}>
          <Section title="Materials by shader" help="Set one value on every material of a shader.">
            <LookPanel cards={['materials']} />
          </Section>
        </Page>
      )}
    </div>
  );
}

export function LookWorkspace() {
  const sizes = usePanelSizes('look');
  const [tab, pick] = useCenterTab('look', LOOK_TABS);
  return (
    <div className="ws ws-3" style={{ gridTemplateColumns: columns(sizes) }}>
      <Splitters ws="look" />
      <ScenePanel />
      <main className="ws-center" style={{ position: 'relative' }}>
        <CenterTabBar tabs={LOOK_TABS} tab={tab} pick={pick} />
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
          <ErrorBoundary key={tab} name={LOOK_TABS.find((t) => t.id === tab)?.label ?? tab}>
            {tab === 'presets' && (
              <div className="subpage">
                <div className="subpage-inner" style={{ maxWidth: 'none', padding: 16 }}>
                  <LookPresets wide />
                </div>
              </div>
            )}
            {tab === 'picture' && (
              <div className="subpage">
                <PicturePage />
              </div>
            )}
            {tab === 'materials' && <MaterialsTab />}
            {tab === 'atmosphere' && (
              <div className="subpage">
                <AtmospherePage />
              </div>
            )}
            {tab === 'lighting' && (
              <div className="subpage">
                <LightingPage />
              </div>
            )}
          </ErrorBoundary>
          <Disconnected />
        </div>
      </main>
      <ObjectInspector ws="look" noLight={tab === 'lighting'} />
    </div>
  );
}

/** Shoot's right column: frame guides and Studio's camera always at hand, the selected object below. */
function ShootInspector() {
  useCamLoader();
  const guidesOn = useGuidesShowing();
  const first = useStore((s) => s.studioSelection[0]);
  const node = useStore((s) => (first != null ? s.nodes[first] : undefined));
  useStore((s) => s.showEnglish);
  return (
    <Stack>
      <Group
        ws="shoot"
        id="guides"
        icon="grid"
        title="Frame guides"
        extra={<Switch on={guidesOn} onChange={() => toggleGuides()} />}
      >
        <FrameGuidesPanel bare />
      </Group>
      <Group ws="shoot" id="camera" icon="camera" title="Camera" extra={<FloatButton tab="camera" small />}>
        <CameraMenu />
      </Group>
      {node && (
        <Group
          ws="shoot"
          id="object"
          icon="target"
          title={
            <>
              Object <span className="group-sub">{displayName(node)}</span>
            </>
          }
          defaultOpen={false}
          pinned
        >
          <ObjectPanel bare />
        </Group>
      )}
    </Stack>
  );
}

/** The right column in Look: the selected object (a light, a camera, an item…), always at hand. */
function ObjectInspector({ ws, noLight }: { ws: string; noLight?: boolean }) {
  const first = useStore((s) => s.studioSelection[0]);
  const node = useStore((s) => (first != null ? s.nodes[first] : undefined));
  useStore((s) => s.showEnglish);
  return (
    <Stack>
      {node ? (
        <Group
          ws={ws}
          id="object"
          icon="target"
          title={
            <>
              Object <span className="group-sub">{displayName(node)}</span>
            </>
          }
        >
          <ObjectPanel bare noLight={noLight} />
        </Group>
      ) : (
        <EmptyState title="Nothing selected">Select a light, camera or item</EmptyState>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Shoot: scene | Shots & camera (over the timeline) / Render / Templates | audio track
// ---------------------------------------------------------------------------
const SHOOT_KEY = 'kf.shoot.top';
let shootTop = (() => {
  try {
    return Number(localStorage.getItem(SHOOT_KEY)) || 0.48;
  } catch {
    return 0.48;
  }
})();
const shootSubs = new Set<() => void>();
const subscribeShoot = (l: () => void) => {
  shootSubs.add(l);
  return () => {
    shootSubs.delete(l);
  };
};
const setShootTop = (v: number) => {
  shootTop = Math.max(0.2, Math.min(0.8, v));
  try {
    localStorage.setItem(SHOOT_KEY, String(shootTop));
  } catch {
    /* storage unavailable */
  }
  shootSubs.forEach((l) => l());
};

export const SHOOT_TABS: SubTab[] = [
  { id: 'shots', label: 'Shots & camera', icon: 'camera', hint: 'Shots and camera moves' },
  { id: 'audio', label: 'Audio', icon: 'pulse', hint: 'Clips, mix and sound effects' },
  { id: 'output', label: 'Output', icon: 'record', hint: 'Videos and pictures' },
];

export function ShootWorkspace() {
  const sizes = usePanelSizes('shoot');
  const [tab, pick] = useCenterTab('shoot', SHOOT_TABS);
  return (
    <div className="ws ws-3" style={{ gridTemplateColumns: columns(sizes) }}>
      <Splitters ws="shoot" />
      <ScenePanel />
      <main className="ws-center" style={{ position: 'relative' }}>
        <CenterTabBar tabs={SHOOT_TABS} tab={tab} pick={pick} />
        <ErrorBoundary key={tab} name={SHOOT_TABS.find((t) => t.id === tab)?.label ?? tab}>
          {tab === 'shots' && <ShotsAndCamera />}
          {tab === 'audio' && <AudioPage />}
          {tab === 'output' && <OutputPage />}
        </ErrorBoundary>
        <Disconnected timeline={tab === 'shots'} />
      </main>
      <ShootInspector />
    </div>
  );
}

/** Animate › Motion builder, with its motion clip shelf on the right when open (save, apply and manage clips). */
function MotionWithShelf() {
  const shelf = useStore((s) => s.clipShelf);
  return (
    <div className="mo-split">
      <div className="mo-split-main">
        <MotionPage />
      </div>
      {shelf && (
        <aside className="mo-shelf" aria-label="Motion clips">
          <ClipsPanel />
        </aside>
      )}
    </div>
  );
}

/** Shoot › Output: a video (VideoExport) or pictures, one tab with the mode on top. */
function OutputPage() {
  const mode = useStore((s) => s.outputMode);
  return (
    <div className="subpage">
      <div className="output-mode">
        <div className="seg" role="tablist" aria-label="What to make">
          <button role="tab" aria-selected={mode === 'video'} className={mode === 'video' ? 'on' : ''} onClick={() => setOutputMode('video')}>
            <Icon name="record" size={13} /> Video
          </button>
          <button role="tab" aria-selected={mode === 'pictures'} className={mode === 'pictures' ? 'on' : ''} onClick={() => setOutputMode('pictures')}>
            <Icon name="camera" size={13} /> Pictures
          </button>
        </div>
      </div>
      {mode === 'video' ? <RenderPanel /> : <StillsPage />}
    </div>
  );
}

function ShotsAndCamera() {
  const top = useSyncExternalStore(subscribeShoot, () => shootTop);
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const box = el.parentElement!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setShootTop((ev.clientY - box.top) / box.height);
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
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div className="shoot-top" style={{ flexBasis: `${top * 100}%` }}>
        <ShotsPage />
      </div>
      <div className="shoot-split" onPointerDown={drag} onDoubleClick={() => setShootTop(0.48)} title="Drag to resize, double-click to reset" />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative' }}>
        <DopeSheet />
      </div>
      <TransportBar />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Library (content) and Settings (the app): a page list on the left
// ---------------------------------------------------------------------------
interface PageDef {
  id: LibraryPage;
  label: string;
  icon: string;
  hint: string;
}
export const LIBRARY_PAGES: PageDef[] = [
  { id: 'scenes', label: 'Scenes', icon: 'scenes', hint: 'Load, import, save scenes' },
  { id: 'health', label: 'Scene check', icon: 'health', hint: 'Missing mods and what slows the scene' },
  { id: 'characters', label: 'Characters', icon: 'pose', hint: 'Cards: add or swap characters' },
  { id: 'items', label: 'Objects', icon: 'grid', hint: 'Items and mods' },
  { id: 'maps', label: 'Maps', icon: 'map', hint: 'Maps and mod maps' },
  { id: 'backgrounds', label: 'Backgrounds', icon: 'image', hint: 'Backgrounds and frames' },
  { id: 'templates', label: 'Templates', icon: 'library', hint: 'Reusable staging' },
  { id: 'macros', label: 'Quick actions', icon: 'bolt', hint: 'Recorded steps to replay' },
];
export const SETTINGS_PAGES: PageDef[] = [
  { id: 'help', label: 'Help & guide', icon: 'book', hint: 'Guide and fixes' },
  { id: 'appearance', label: 'Appearance', icon: 'look', hint: 'Dark or light theme, accent colour' },
  { id: 'settings', label: 'Mod settings', icon: 'settings', hint: 'Every plugin option' },
  { id: 'studio', label: 'Studio window', icon: 'eyeOff', hint: "Hide Studio's menus" },
  { id: 'translate', label: 'Translations', icon: 'translate', hint: 'Japanese to English names' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard', hint: 'Keyboard & mouse' },
  { id: 'about', label: 'About & diagnostics', icon: 'pulse', hint: 'Versions and bug reports' },
];

function PageNav({ title, pages, page, onPick }: { title: string; pages: PageDef[]; page: LibraryPage; onPick: (p: LibraryPage) => void }) {
  return (
    <aside className="panel left lib-nav">
      <div className="lib-nav-title">{title}</div>
      {pages.map((p) => (
        <button key={p.id} className={`lib-nav-item ${page === p.id ? 'active' : ''}`} onClick={() => onPick(p.id)} title={p.hint}>
          <Icon name={p.icon} size={16} />
          <span>
            <b>{p.label}</b>
          </span>
        </button>
      ))}
    </aside>
  );
}

export function LibraryWorkspace() {
  const page = useStore((s) => s.libraryPage);
  return (
    <div className="ws ws-lib">
      <PageNav title="Library" pages={LIBRARY_PAGES} page={page} onPick={(p) => useStore.setState({ libraryPage: p })} />
      <main className="ws-center" style={{ position: 'relative' }}>
        {page === 'scenes' && <SceneBrowser />}
        {page === 'health' && <HealthPage />}
        {page === 'characters' && <CharacterLibrary />}
        {page === 'items' && <ItemLibrary />}
        {page === 'maps' && <MapLibrary />}
        {page === 'backgrounds' && <BackgroundLibrary />}
        {page === 'templates' && <TemplatesPanel />}
        {page === 'macros' && <QuickActionsPage />}
        {page !== 'macros' && <Disconnected />}
      </main>
    </div>
  );
}

export function SettingsWorkspace() {
  const page = useStore((s) => s.settingsPage);
  return (
    <div className="ws ws-lib">
      <PageNav title="Settings" pages={SETTINGS_PAGES} page={page} onPick={(p) => useStore.setState({ settingsPage: p })} />
      <main className="ws-center" style={{ position: 'relative' }}>
        {page === 'translate' && (
          <Page max={900} title="Translations">
            <div className="tr-page">
              <TranslatePanel />
            </div>
          </Page>
        )}
        {page === 'settings' && <ModSettings />}
        {page === 'about' && <DiagnosticsPage />}
        {page === 'help' && <HelpGuide />}
        {page === 'appearance' && <AppearancePage />}
        {page === 'studio' && <StudioWindowPage />}
        {page === 'shortcuts' && (
          <Page max={900} title="Shortcuts">
            <ShortcutList />
          </Page>
        )}
        {page === 'settings' && <Disconnected />}
      </main>
    </div>
  );
}

/**
 * Drag handles on the side panels' inner edges: drag to resize, double-click to hide or bring back. Each has a small
 * tab in the middle that collapses or opens its panel with a click.
 */
function Splitters({ ws, right = true }: { ws: string; right?: boolean }) {
  const sz = usePanelSizes(ws);
  const drag = (side: 'left' | 'right') => (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.ws-split-tab')) return; // the tab clicks; it doesn't resize
    const el = e.currentTarget;
    const wsEl = el.parentElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX,
      // start from the width actually shown (a narrow window caps it)
      w0 = (wsEl?.querySelector(side === 'left' ? 'aside.left' : 'aside.right') as HTMLElement | null)?.offsetWidth ?? (side === 'left' ? sz.left : sz.right);
    if (side === 'left' ? sz.leftHidden : sz.rightHidden) setPanelSizes(ws, side === 'left' ? { leftHidden: false } : { rightHidden: false });
    const move = (ev: PointerEvent) => setPanelSizes(ws, side === 'left' ? { left: w0 + (ev.clientX - x0) } : { right: w0 - (ev.clientX - x0) });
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
  /** Hide or bring back a panel, sliding (only here: dragging and window resizes follow at once). */
  const toggle = (side: 'left' | 'right', from: HTMLElement) => {
    const wsEl = from.closest('.ws');
    wsEl?.classList.add('ws-anim');
    window.setTimeout(() => wsEl?.classList.remove('ws-anim'), 260);
    setPanelSizes(ws, side === 'left' ? { leftHidden: !sz.leftHidden } : { rightHidden: !sz.rightHidden });
  };
  const split = (side: 'left' | 'right') => {
    const hidden = side === 'left' ? sz.leftHidden : sz.rightHidden;
    const name = side === 'left' ? 'the scene list' : 'the right panel';
    // the chevron points the way the panel will go
    const icon = (side === 'left') === !hidden ? 'chevronLeft' : 'chevronRight';
    return (
      <div
        className={`ws-split ${side} ${hidden ? 'hidden' : ''}`}
        style={side === 'left' ? { left: `calc(${leftCss(sz)} - 3px)` } : { right: `calc(${rightCss(sz)} - 3px)` }}
        onPointerDown={drag(side)}
        onDoubleClick={(e) => {
          if (!(e.target as HTMLElement).closest('.ws-split-tab')) toggle(side, e.currentTarget);
        }}
        title="Drag to resize, double-click to hide"
      >
        <button
          type="button"
          className="ws-split-tab"
          onClick={(e) => toggle(side, e.currentTarget)}
          aria-label={`${hidden ? 'Show' : 'Hide'} ${name}`}
          aria-expanded={!hidden}
          title={`${hidden ? 'Show' : 'Hide'} ${name}`}
        >
          <Icon name={icon} size={12} />
        </button>
      </div>
    );
  };
  return (
    <>
      {split('left')}
      {right && split('right')}
    </>
  );
}
