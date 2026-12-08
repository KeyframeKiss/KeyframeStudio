import { useEffect, useMemo, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { call, saveSceneFile, saveOverOn, copySelected, deleteSelectedKeys, displayName, duplicateSelectedToPlayhead, keyAllOfSelectedObjects, keyChanged, keySelected, lsSet, openLibrary, pasteAtPlayhead, redo, seek, selectAllKeys, selectedCharacters, setAutoKey, setTimelineUiVisible, setWorkspace, showTab, stop, studioSelect, toast, togglePlay, undo, useStore, setMiniMode } from '../state/store';
import { addRoute, addSceneCamera, addSceneLight, applyCurveToSelected, duplicateObjects, groupObjects } from '../state/store';
import { PRESETS, toFlat } from '../lib/curve';
import { Icon } from './Icon';
import { toggleGuides } from './CameraToolsCards';
import { keyWholePose } from '../lib/keyPose';
import { lookChanged } from './LookPresets';

import { isRecording, macros } from '../lib/macros';
import { runMacro } from './QuickActions';
import { toggleCleanStudio } from '../state/studioUi';
import { checkForUpdates } from '../lib/updates';
import { openAnimations } from '../lib/animation';
import { dropSelected } from '../lib/snapping';
import { copyTransform, pasteTransform, spaceOut } from '../lib/arrange';
interface Cmd {
  id: string;
  title: string;
  group: string;
  kbd?: string;
  keywords?: string;
  run: () => unknown;
}

const RECENT_KEY = 'studioex.palette.recent';

function recent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  } catch {
    return [];
  }
}

export function CommandPalette() {
  const open = useStore((s) => s.paletteOpen);
  if (!open) return null;
  return <PaletteInner />;
}

function PaletteInner() {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [looks, setLooks] = useState<{ file: string; name: string }[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const nodes = useStore((s) => s.nodes);
  const close = () => useStore.setState({ paletteOpen: false });

  useEffect(() => {
    call<{ file: string; name: string }[]>('look.presets').then((l) => l && setLooks(l));
  }, []);

  const commands = useMemo<Cmd[]>(() => {
    const st = useStore.getState();
    const c: Cmd[] = [
      { id: 'ws.animate', group: 'Workspace', title: 'Go to Animate', kbd: 'Ctrl 1', run: () => setWorkspace('animate') },
      { id: 'ws.pose', group: 'Workspace', title: 'Go to Character', kbd: 'Ctrl 2', keywords: 'pose', run: () => setWorkspace('pose') },
      { id: 'ws.look', group: 'Workspace', title: 'Go to Look', kbd: 'Ctrl 3', run: () => setWorkspace('look') },
      { id: 'ws.shoot', group: 'Workspace', title: 'Go to Shoot', kbd: 'Ctrl 4', keywords: 'camera shots audio render video export', run: () => setWorkspace('shoot') },
      { id: 'ws.library', group: 'Workspace', title: 'Go to Library', kbd: 'Ctrl 5', run: () => setWorkspace('library') },
      { id: 'scene.duplicate', group: 'Scene', title: 'Duplicate the selected objects', kbd: 'Ctrl D', keywords: 'copy clone', run: () => sceneIds().length ? duplicateObjects(sceneIds()) : toast('Select objects first', 'info') },
      { id: 'scene.group', group: 'Scene', title: 'Put the selected objects in a new folder', kbd: 'Ctrl G', keywords: 'group folder parent', run: () => groupObjects(sceneIds()) },
      { id: 'scene.drop', group: 'Scene', title: 'Drop the selected objects onto what is below', keywords: 'floor ground snap surface table land gravity', run: async () => toast(await dropSelected(), 'info') },
      { id: 'scene.space', group: 'Scene', title: 'Space the selected objects evenly', keywords: 'distribute spread arrange row gap', run: () => spaceOut(sceneIds()) },
      { id: 'scene.copyTransform', group: 'Scene', title: 'Copy position, rotation and scale', keywords: 'transform place match', run: () => copyTransform(sceneIds()[0]) },
      { id: 'scene.pastePos', group: 'Scene', title: 'Paste position', keywords: 'transform place match move same', run: () => pasteTransform(sceneIds(), ['pos']) },
      { id: 'scene.pasteRot', group: 'Scene', title: 'Paste rotation', keywords: 'transform turn match same', run: () => pasteTransform(sceneIds(), ['rot']) },
      { id: 'scene.pasteScale', group: 'Scene', title: 'Paste scale', keywords: 'transform size match same', run: () => pasteTransform(sceneIds(), ['scale']) },
      { id: 'scene.addSpot', group: 'Scene', title: 'Add a spot light from the view', keywords: 'light lamp add', run: () => addSceneLight('spot') },
      { id: 'scene.addPoint', group: 'Scene', title: 'Add a point light', keywords: 'light lamp bulb add', run: () => addSceneLight('point') },
      { id: 'scene.addSun', group: 'Scene', title: 'Add a sun light from the view', keywords: 'light directional moon add', run: () => addSceneLight('sun') },
      { id: 'scene.addCamera', group: 'Scene', title: 'Add a camera where the view is', keywords: 'camera object add', run: () => addSceneCamera() },
      { id: 'scene.addRoute', group: 'Scene', title: 'Add a route', keywords: 'path route move along add', run: () => addRoute() },
      { id: 'key.pose', group: 'Animate', title: 'Key the whole pose (selected character)', keywords: 'first key initial key pose character all bones set key', run: () => keyWholePose() },
      { id: 'shoot.guides', group: 'Shoot', title: 'Frame guides on / off', kbd: 'G', keywords: 'thirds centre center safe golden spiral diagonals frame aspect grid overlay', run: () => toggleGuides() },
      { id: 'shoot.render', group: 'Shoot', title: 'Render a video', keywords: 'output export mp4 webm gif videoexport', run: () => showTab('shoot', 'render') },
      { id: 'shoot.stills', group: 'Shoot', title: 'Take pictures', keywords: 'output stills screenshot png supersample transparent', run: () => showTab('shoot', 'stills') },
      { id: 'shoot.audio', group: 'Shoot', title: 'Audio track', keywords: 'wav sound voice music', run: () => showTab('shoot', 'audio') },
      { id: 'anim.face', group: 'Keys', title: 'Animate the face (expressions, lip-sync, blinks)', keywords: 'face mouth eyes brows lip sync blink expression vowels', run: () => showTab('animate', 'face') },
      { id: 'anim.track', group: 'Keys', title: 'Add animation track…', keywords: 'property animate new track', run: () => { if (useStore.getState().workspace !== 'shoot') setWorkspace('animate'); window.setTimeout(() => window.dispatchEvent(new CustomEvent('kf:add-track')), 50); } },
      { id: 'anim.clips', group: 'Keys', title: 'Motion clips (save / apply)', keywords: 'clip reuse segment wave nod walk cycle library', run: () => showTab('animate', 'clips') },
      { id: 'shoot.templates', group: 'Library', title: 'Templates (a scene\'s staging)', keywords: 'template staging setup reuse scene', run: () => showTab('shoot', 'templates') },
      { id: 'anim.cleanup', group: 'Keys', title: 'Clean up keys (smooth, retime, loop)', keywords: 'smooth retime loop pops sliding', run: () => showTab('animate', 'cleanup') },
      { id: 'chara.anim', group: 'Character', title: 'Change animation…', keywords: 'animation clip motion idle dance walk pose loop studio anime', run: () => openAnimations() },
      { id: 'anim.lock', group: 'Keys', title: 'Lock a foot or hand in place', keywords: 'lock pin plant foot hand sliding contact ik stick', run: () => showTab('animate', 'cleanup') },
      { id: 'lib.scenes', group: 'Scenes', title: 'Open scene browser', kbd: 'Ctrl O', keywords: 'load import', run: () => openLibrary('scenes') },
      { id: 'lib.health', group: 'Scenes', title: 'Scene check', keywords: 'health missing mods slow performance fps textures duplicates lights shadows', run: () => openLibrary('health') },
      { id: 'scene.save', group: 'Scenes', title: saveOverOn() ? 'Save scene (over the open file)' : 'Save scene (new file)', kbd: 'Ctrl S', keywords: 'save scene charastudio overwrite', run: () => { void saveSceneFile(); } },
      { id: 'scene.saveNew', group: 'Scenes', title: 'Save scene as a new file', kbd: 'Ctrl Shift S', keywords: 'save as copy new scene charastudio', run: () => { void saveSceneFile('new'); } },
      { id: 'lib.translate', group: 'Settings', title: 'Fix translations', keywords: 'english japanese names', run: () => openLibrary('translate') },
      { id: 'lib.settings', group: 'Settings', title: 'Mod settings', kbd: 'Ctrl ,', keywords: 'config plugins options', run: () => openLibrary('settings') },
      { id: 'studio.clean', group: 'Studio', title: "Clean Studio window (hide / show Studio's menus)", keywords: 'hide ui hideallui menus viewport', run: toggleCleanStudio },
      { id: 'lib.studio', group: 'Settings', title: 'Studio window settings', run: () => openLibrary('studio') },
      { id: 'lib.shortcuts', group: 'Settings', title: 'Keyboard shortcuts', kbd: '?', run: () => openLibrary('shortcuts') },
      { id: 'lib.help', group: 'Settings', title: 'Help & guide', kbd: 'F1', keywords: 'help guide how getting started tips troubleshoot bug report', run: () => openLibrary('help') },
      { id: 'lib.about', group: 'Settings', title: 'About & diagnostics', keywords: 'version bridge diagnostics bug report', run: () => openLibrary('about') },
      { id: 'app.update', group: 'Settings', title: 'Check for updates', keywords: 'update new version release download', run: () => { openLibrary('about'); void checkForUpdates(); } },
      { id: 'play', group: 'Playback', title: 'Play / pause', kbd: 'Space', run: togglePlay },
      { id: 'stop', group: 'Playback', title: 'Stop (back to start)', run: stop },
      { id: 'start', group: 'Playback', title: 'Go to start', kbd: 'Home', run: () => seek(0) },
      { id: 'key.selected', group: 'Keys', title: 'Key selected tracks at playhead', kbd: 'K', run: keySelected },
      { id: 'key.changed', group: 'Keys', title: 'Key everything changed in Studio', kbd: 'Shift Enter', keywords: 'pending', run: keyChanged },
      { id: 'key.object', group: 'Keys', title: 'Key all tracks of selected object', kbd: 'Shift K', run: keyAllOfSelectedObjects },
      { id: 'autokey', group: 'Keys', title: `${st.autoKey ? 'Turn off' : 'Turn on'} auto-key`, kbd: 'R', keywords: 'record', run: () => setAutoKey(!useStore.getState().autoKey) },
      { id: 'keys.all', group: 'Keys', title: 'Select all visible keys', kbd: 'Ctrl A', run: selectAllKeys },
      { id: 'keys.copy', group: 'Keys', title: 'Copy selected keys', kbd: 'Ctrl C', run: copySelected },
      { id: 'keys.paste', group: 'Keys', title: 'Paste keys at playhead', kbd: 'Ctrl V', run: pasteAtPlayhead },
      { id: 'keys.dup', group: 'Keys', title: 'Duplicate keys to playhead', kbd: 'Ctrl D', run: duplicateSelectedToPlayhead },
      { id: 'keys.delete', group: 'Keys', title: 'Delete selected keys', kbd: 'Del', run: deleteSelectedKeys },
      ...PRESETS.slice(0, 5).map((p) => ({ id: 'ease.' + p.id, group: 'Easing', title: `Set easing: ${p.label}`, kbd: p.hotkey, run: () => applyCurveToSelected(toFlat(p.curve)) })),
      { id: 'undo', group: 'Edit', title: 'Undo', kbd: 'Ctrl Z', run: undo },
      { id: 'redo', group: 'Edit', title: 'Redo', kbd: 'Ctrl Y', run: redo },
      { id: 'view.graph', group: 'View', title: 'Toggle dope sheet / graph editor', kbd: 'Tab', run: () => { const v = useStore.getState().centerView === 'dope' ? 'graph' : 'dope'; useStore.setState({ centerView: v, workspace: 'animate' }); lsSet('studioex.view', v); } },
      { id: 'pose.face', group: 'Character', title: 'Face shape', keywords: 'face studio eyes nose mouth brows kkpe adjust', run: () => showTab('pose', 'face') },
      { id: 'pose.body', group: 'Character', title: 'Body sliders (ABMX)', keywords: 'body abmx bone size slider shape', run: () => showTab('pose', 'body') },
      { id: 'pose.outfit', group: 'Character', title: 'Outfit (clothes, saved outfits, accessories)', keywords: 'clothes coordinate accessories outfit', run: () => showTab('pose', 'outfit') },
      { id: 'look.settings', group: 'Look', title: 'Picture (colour, lens, atmosphere, toon)', keywords: 'look settings effects bloom lut grade toon fog vignette dof grain sharpen aberration', run: () => showTab('look', 'picture') },
      { id: 'look.materials', group: 'Look', title: 'Materials', keywords: 'material editor shader texture', run: () => showTab('look', 'materials') },
      { id: 'look.lighting', group: 'Look', title: 'Lighting', keywords: 'lights rig three point rembrandt studio light map light projector', run: () => showTab('look', 'lighting') },
      { id: 'view.mini', group: 'View', title: 'Mini mode', kbd: 'Ctrl Shift M', keywords: 'small window compact always on top float', run: () => setMiniMode(!useStore.getState().miniMode) },
      { id: 'view.preview', group: 'View', title: 'Live preview (experimental)', keywords: 'stream viewport camera render', run: () => useStore.setState((s) => ({ previewOpen: !s.previewOpen })) },
      { id: 'view.frame', group: 'View', title: 'Frame all keys', kbd: 'F', run: () => window.dispatchEvent(new CustomEvent('studioex:frame')) },
      { id: 'view.length', group: 'View', title: 'Show whole timeline length', kbd: 'Shift F', run: () => window.dispatchEvent(new CustomEvent('studioex:zoom', { detail: 'duration' })) },
      { id: 'view.english', group: 'View', title: `${st.showEnglish ? 'Show original (Japanese) names' : 'Show English names'}`, run: () => { const v = !useStore.getState().showEnglish; useStore.setState({ showEnglish: v }); lsSet('studioex.english', v ? '1' : '0'); } },
      { id: 'view.legacy', group: 'View', title: "Toggle Timeline's own window in Studio", run: () => { const tl = useStore.getState().tl; if (tl) setTimelineUiVisible(!tl.uiVisible); } },
      { id: 'vp.paths', group: 'Viewport', title: 'Toggle motion paths', run: () => bridge.request<{ paths: boolean }>('viewport.get').then((v) => bridge.request('viewport.set', { paths: !v.paths })).then(() => useStore.setState((s) => ({ revision: s.revision + 1 }))) },
      { id: 'vp.ghosts', group: 'Viewport', title: 'Toggle ghosts (onion skin)', run: () => bridge.request<{ ghosts: boolean }>('viewport.get').then((v) => bridge.request('viewport.set', { ghosts: !v.ghosts })).then(() => useStore.setState((s) => ({ revision: s.revision + 1 }))) },
      { id: 'pose.mirror', group: 'Character', title: 'Mirror pose of selected characters', kbd: 'M', run: () => { const ids = selectedCharacters(); if (!ids.length) return toast('Select a character first'); call('pose.mirror', { ids }); } },
      { id: 'look.reset', group: 'Look', title: "Reset look to Studio's default", run: () => call('look.resetDefault').then(lookChanged) },
      { id: 'folder.new', group: 'Tracks', title: 'New folder from selected tracks', kbd: 'Ctrl G', run: () => window.dispatchEvent(new CustomEvent('studioex:group')) },
      { id: 'macro.record', group: 'Quick actions', title: isRecording() ? 'Stop recording the quick action' : 'Record a quick action', keywords: 'macro automate repeat', run: () => openLibrary('macros') },
      { id: 'macro.page', group: 'Quick actions', title: 'Quick actions (record, replay, manage)', keywords: 'macro automate repeat list', run: () => openLibrary('macros') },
      ...macros().map((m) => ({ id: 'macro.run.' + m.name, group: 'Quick actions', title: `Run: ${m.name}`, keywords: 'macro quick action', run: () => runMacro(m) })),
      ...looks.map((l) => ({ id: 'look.apply.' + l.file, group: 'Apply look', title: l.name, keywords: 'preset look', run: () => call('look.applyPreset', { file: l.file, strength: 1, ids: useStore.getState().studioSelection }).then((r) => { if (r) { lookChanged(); toast(`Applied “${l.name}”`); } }) })),
      ...Object.values(nodes)
        .filter((n) => n.type !== 'node')
        .map((n) => ({ id: 'select.' + n.id, group: 'Select', title: displayName(n), keywords: `${n.name} ${n.nameEn ?? ''} ${n.type}`, run: () => studioSelect([n.id]) })),
    ];
    return c;
  }, [looks, nodes]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const r = recent();
      const byId = new Map(commands.map((c) => [c.id, c]));
      const rec = r.map((id) => byId.get(id)).filter(Boolean) as Cmd[];
      return [...rec.map((c) => ({ ...c, group: 'Recent' })), ...commands.filter((c) => c.group !== 'Select' && c.group !== 'Apply look' && !r.includes(c.id))].slice(0, 60);
    }
    const tokens = q.split(/\s+/);
    return commands
      .map((c) => {
        const hay = `${c.title} ${c.group} ${c.keywords ?? ''}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return null;
        const title = c.title.toLowerCase();
        const score = (title.startsWith(q) ? 0 : title.includes(q) ? 1 : 2) + (c.group === 'Select' ? 0.5 : 0);
        return { c, score };
      })
      .filter(Boolean)
      .sort((a, b) => a!.score - b!.score)
      .slice(0, 60)
      .map((x) => x!.c);
  }, [query, commands]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const run = (c: Cmd) => {
    close();
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify([c.id, ...recent().filter((x) => x !== c.id)].slice(0, 6)));
    } catch {
      /* ignore */
    }
    c.run();
  };

  let lastGroup = '';
  return (
    <div className="overlay palette-overlay" onClick={close}>
      <div className="palette" onClick={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <Icon name="search" size={15} />
          <input
            autoFocus
            placeholder="Type an action, a look, or an object name…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && results[index]) run(results[index]);
              else if (e.key === 'Escape') close();
            }}
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette-list" ref={listRef}>
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <div key={c.id + i}>
                {header && <div className="palette-group">{header}</div>}
                <div data-i={i} className={`palette-item ${i === index ? 'active' : ''}`} onMouseEnter={() => setIndex(i)} onClick={() => run(c)}>
                  <span>{c.title}</span>
                  {c.kbd && <span className="kbd">{c.kbd}</span>}
                </div>
              </div>
            );
          })}
          {!results.length && <div className="empty">Nothing matches “{query}”</div>}
        </div>
      </div>
    </div>
  );
}

/** The selected objects that can be copied or grouped (not a route's points or a character's attach points). */
function sceneIds() {
  const { studioSelection, nodes } = useStore.getState();
  return studioSelection.filter((id) => id >= 0 && nodes[id] && nodes[id].type !== 'node' && nodes[id].type !== 'RoutePoint');
}
