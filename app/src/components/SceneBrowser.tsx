import { useEffect, useMemo, useState } from 'react';
import { parseTags, useLibMeta } from '../lib/libmeta';
import { pressable } from '../lib/pressable';
import { saveSceneFile, call, loadSceneFile, setWorkspace, toast, useStore } from '../state/store';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { PromptDialog, type PromptState } from './PromptDialog';
import { StarIcon } from './StarIcon';
import { Switch } from './LookPanel';
import { Popover } from './Shell';
import { Icon } from './Icon';
import { canPackage, exportLibrary, exportScenePackage, importPackage } from '../lib/packages';

type Show = 'all' | 'fav' | 'recent';
type Sort = 'modified' | 'opened' | 'name';
interface SceneFile {
  path: string;
  rel: string;
  size: number;
  modified: number;
}

const canThumb = !!window.studioEx?.isElectron;
const thumbUrl = (p: string) => `sximg://thumb/?p=${encodeURIComponent(p)}`;
const BLUR_KEY = 'kf.scenes.blur';
const AUTO_KEY = 'kf.scenes.autosavesOpen';
/** KK_Autosave writes studio/scene/_autosave every few minutes. */
const isAutosave = (s: SceneFile) => /^_autosave[\\/]/i.test(s.rel);
const folderOfPath = (p: string) => p.replace(/[\\/][^\\/]*$/, '');

export function SceneBrowser() {
  const [scenes, setScenes] = useState<SceneFile[]>([]);
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; action: string; run: () => void } | null>(null);
  const show = useStore((s) => s.sceneFilter);
  const setShow = (sceneFilter: Show) => useStore.setState({ sceneFilter });
  const [sort, setSort] = useState<Sort>('modified');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const lib = useLibMeta('scenes');
  const [blur, setBlurState] = useState(() => {
    try {
      return localStorage.getItem(BLUR_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setBlur = (on: boolean) => {
    setBlurState(on);
    try {
      localStorage.setItem(BLUR_KEY, on ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };
  const [autoOpen, setAutoOpenState] = useState(() => {
    try {
      return localStorage.getItem(AUTO_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setAutoOpen = (on: boolean) => {
    setAutoOpenState(on);
    try {
      localStorage.setItem(AUTO_KEY, on ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };
  const close = () => setWorkspace('animate');

  const load = () => call<SceneFile[]>('scene.list').then((s) => s && setScenes(s.sort((a, b) => b.modified - a.modified)));
  // (Re)load once Studio is connected: the app often starts on this page before the bridge is up.
  const status = useStore((s) => s.status);
  useEffect(() => {
    if (status === 'open') load();
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const folders = useMemo(() => {
    const set = new Set<string>();
    scenes.forEach((s) => {
      const i = s.rel.lastIndexOf('\\');
      set.add(i > 0 ? s.rel.slice(0, i) : '');
    });
    return [...set].sort();
  }, [scenes]);
  const [folder, setFolder] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const folderOf = (s: SceneFile) => (s.rel.lastIndexOf('\\') > 0 ? s.rel.slice(0, s.rel.lastIndexOf('\\')) : '');
  const list = scenes
    .filter((s) => {
      const m = lib.get(s.rel);
      return (
        (!q || `${s.rel} ${(m.tags ?? []).join(' ')}`.toLowerCase().includes(q)) &&
        (folder === null || folderOf(s) === folder) &&
        (show !== 'fav' || m.favorite) &&
        (show !== 'recent' || m.lastUsed) &&
        tagFilter.every((t) => m.tags?.includes(t))
      );
    })
    .sort((a, b) => {
      const ma = lib.get(a.rel),
        mb = lib.get(b.rel);
      if (show === 'recent') return (mb.lastUsed ?? 0) - (ma.lastUsed ?? 0);
      return (
        Number(!!mb.favorite) - Number(!!ma.favorite) ||
        (sort === 'name' ? a.rel.localeCompare(b.rel) : sort === 'opened' ? (mb.lastUsed ?? 0) - (ma.lastUsed ?? 0) || b.modified - a.modified : b.modified - a.modified)
      );
    });
  // Autosaves go in their own group at the end unless their folder is picked.
  const groupAutos = folder === null;
  const mainList = groupAutos ? list.filter((s) => !isAutosave(s)) : list;
  const autoList = groupAutos ? list.filter(isAutosave) : [];
  const autosShown = autoOpen || (!!q && !mainList.length);
  const selected = scenes.find((s) => s.path === sel);

  const ask = (title: string, action: string, run: () => void) => setConfirm({ title, action, run });

  const loadScene = (s: SceneFile) =>
    ask(`Load “${s.rel}”?`, 'Load scene', async () => {
      if (await loadSceneFile(s.path)) {
        lib.markUsed(s.rel);
        close();
      }
    });

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-toolbar">
          <h2 className="page-title">Scenes</h2>
          <input className="input" autoFocus placeholder="Search scenes…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 260 }} />
          {folders.length > 1 && (
            <select className="input" style={{ width: 'auto', maxWidth: 220 }} value={folder ?? '*'} onChange={(e) => setFolder(e.target.value === '*' ? null : e.target.value)}>
              <option value="*">All folders</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f || '(root)'}
                </option>
              ))}
            </select>
          )}
          <div className="seg">
            <button className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>
              All
            </button>
            <button className={show === 'fav' ? 'on' : ''} onClick={() => setShow('fav')}>
              <StarIcon filled={show === 'fav'} size={12} /> Favourites
            </button>
            <button className={show === 'recent' ? 'on' : ''} onClick={() => setShow('recent')} title="Recently opened">
              Recent
            </button>
          </div>
          {show !== 'recent' && (
            <select className="input" style={{ width: 'auto' }} value={sort} onChange={(e) => setSort(e.target.value as Sort)} title="Sort">
              <option value="modified">Last saved</option>
              <option value="opened">Last opened</option>
              <option value="name">Name</option>
            </select>
          )}
          {canThumb && (
            <label className="tb-toggle" title="Blur scene pictures, e.g. while screen sharing">
              <Switch on={blur} onChange={setBlur} label="Blur pictures" />
              Blur pictures
            </label>
          )}
          <div className="page-toolbar-actions">
          {canPackage() && (
            <Popover
              align="right"
              placement="down"
              width={290}
              trigger={(open, toggle) => (
                <button className={`btn solid ${open ? 'on' : ''}`} onClick={toggle} title="Export, import or back up">
                  <Icon name="download" size={13} /> Move or share
                </button>
              )}
            >
              {(closeMenu) => (
                <div className="layout-menu">
                  <button className="menu-item" onClick={() => (closeMenu(), void exportScenePackage().then(() => window.setTimeout(load, 1500)))}>
                    Export this scene as a package…
                  </button>
                  <button
                    className="menu-item"
                    onClick={async () => {
                      closeMenu();
                      const scene = await importPackage();
                      await load();
                      if (scene) {
                        const name = scene.split(/[\\/]/).pop() ?? scene;
                        ask(`Load the imported scene “${name.replace(/\.png$/i, '')}”?`, 'Load scene', async () => {
                          if (await loadSceneFile(scene)) close();
                        });
                      }
                    }}
                  >
                    Import a package or backup…
                  </button>
                  <div className="menu-sep" />
                  <button className="menu-item" onClick={() => (closeMenu(), void exportLibrary())}>
                    Back up my library…
                  </button>
                </div>
              )}
            </Popover>
          )}
          <button
            className="btn solid"
            onClick={() =>
              ask('Start a new scene?', 'Start new scene', async () => {
                if ((await call('scene.new')) !== undefined) close();
              })
            }
          >
            New scene
          </button>
          <button
            className="btn primary"
            title="Save as a new file (Ctrl+Shift+S)"
            onClick={async () => {
              if ((await saveSceneFile('new')) !== undefined) {
                window.setTimeout(load, 1500);
              }
            }}
          >
            Save current
          </button>
          </div>
        </div>
        {lib.allTags.length > 0 && (
          <div className="face-tagbar" style={{ padding: '8px 16px 0' }}>
            {lib.allTags.slice(0, 30).map((t) => (
              <button key={t} className={`face-tag-chip ${tagFilter.includes(t) ? 'on' : ''}`} onClick={() => setTagFilter(tagFilter.includes(t) ? tagFilter.filter((x) => x !== t) : [...tagFilter, t])}>
                {t}
              </button>
            ))}
            {tagFilter.length > 0 && (
              <button className="face-tag-chip clear" onClick={() => setTagFilter([])}>
                Clear
              </button>
            )}
          </div>
        )}
        <div className="panel-body" style={{ padding: 12 }}>
          {[mainList, autoList].map((group, gi) =>
            !group.length ? null : (
          <div key={gi}>
          {gi === 1 && (
            <button className={`scene-auto-head ${autosShown ? 'open' : ''}`} aria-expanded={autosShown} onClick={() => setAutoOpen(!autosShown)}>
              <Icon name={autosShown ? 'chevronDown' : 'chevronRight'} size={12} />
              Autosaves
              <span className="scene-auto-count">{group.length}</span>
            </button>
          )}
          {(gi === 0 || autosShown) && (
          <div className={`scene-grid ${blur ? 'blurred' : ''}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }}>
            {group.map((s) => {
              const m = lib.get(s.rel);
              return (
              <div {...pressable}
                key={s.path}
                className="star-host"
                onClick={() => setSel(s.path)}
                onDoubleClick={() => loadScene(s)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSel(s.path);
                  setMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      { header: true, label: s.rel.replace(/\.png$/i, '') },
                      { label: 'Load…', action: () => loadScene(s) },
                      ...(window.studioEx?.showItem || window.studioEx?.openFolder
                        ? [{ label: 'Show in folder', action: () => void (window.studioEx?.showItem ? window.studioEx.showItem(s.path) : window.studioEx?.openFolder?.(folderOfPath(s.path))) }]
                        : []),
                      { sep: true as const },
                      { label: m.favorite ? 'Remove from favourites' : 'Add to favourites', action: () => lib.toggleFavorite(s.rel) },
                      {
                        label: 'Edit tags…',
                        action: () =>
                          setPrompt({
                            title: 'Tags for this scene',
                            hint: 'Separate with commas',
                            value: (m.tags ?? []).join(', '),
                            placeholder: 'beach, wip, …',
                            ok: (v) => lib.setTags(s.rel, parseTags(v)),
                          }),
                      },
                    ],
                  });
                }}
                style={{
                  position: 'relative',
                  borderRadius: 8,
                  overflow: 'hidden',
                  cursor: 'pointer',
                  background: 'var(--bg-2)',
                  border: `2px solid ${sel === s.path ? 'var(--accent)' : 'transparent'}`,
                }}
                title={`${s.rel}\n${(s.size / 1024 / 1024).toFixed(1)} MB · ${new Date(s.modified).toLocaleString()}${m.tags?.length ? `\nTags: ${m.tags.join(', ')}` : ''}${m.lastUsed ? `\nOpened ${new Date(m.lastUsed).toLocaleString()}` : ''}`}
              >
                <button
                  className={`face-star ${m.favorite ? 'on' : ''}`}
                  tabIndex={-1}
                  title={m.favorite ? 'Remove from favourites' : 'Add to favourites'}
                  onClick={(e) => {
                    e.stopPropagation();
                    lib.toggleFavorite(s.rel);
                  }}
                >
                  <StarIcon filled={!!m.favorite} />
                </button>
                <div className="scene-pic" style={{ aspectRatio: '16 / 9', background: 'var(--bg-0)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-3)' }}>
                  {canThumb ? <img src={thumbUrl(s.path)} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} alt="" /> : 'PNG'}
                </div>
                <div style={{ padding: '6px 8px' }}>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-0)' }}>{(gi === 1 ? s.rel.replace(/^_autosave[\\/]/i, '') : s.rel).replace(/\.png$/i, '')}</div>
                  <div className="sub" style={{ color: 'var(--text-3)', fontSize: 10 }}>
                    {new Date(s.modified).toLocaleDateString()} · {(s.size / 1024 / 1024).toFixed(1)} MB
                    {m.tags?.length ? ` · ${m.tags.join(' · ')}` : ''}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
          )}
          </div>
            ),
          )}
          {!list.length && (
            <div className="empty">
              {!scenes.length
                ? 'No scenes in UserData/studio/scene'
                : show === 'fav'
                  ? 'No favourite scenes yet'
                  : show === 'recent'
                    ? 'No recent scenes'
                    : 'No scenes match'}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '10px 16px', borderTop: '1px solid var(--line)' }}>
          <span style={{ color: 'var(--text-2)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {selected ? (
              selected.rel
            ) : (
              <>
                <b style={{ color: 'var(--text-0)' }}>{list.length.toLocaleString()}</b> <span className="pn-note">scenes</span>
              </>
            )}
          </span>
          <button
            className="btn solid"
            disabled={!selected}
            title="Add its objects to the current scene"
            onClick={async () => {
              if (selected && (await call('scene.import', { path: selected.path })) !== undefined) {
                lib.markUsed(selected.rel);
                toast('Scene imported');
                close();
              }
            }}
          >
            Import (merge)
          </button>
          <button className="btn primary" disabled={!selected} onClick={() => selected && loadScene(selected)}>
            Load
          </button>
        </div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
      {confirm && (
        <div className="overlay" onClick={(e) => { e.stopPropagation(); setConfirm(null); }}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="scene-confirm-title" onKeyDown={(e) => { if (e.key === 'Escape') setConfirm(null); }} style={{ width: 420 }} onClick={(e) => e.stopPropagation()}>
            <h2 id="scene-confirm-title">{confirm.title}</h2>
            <p style={{ color: 'var(--text-1)', lineHeight: 1.6 }}>Unsaved changes will be lost.</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" autoFocus onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  const run = confirm.run;
                  setConfirm(null);
                  run();
                }}
              >
                {confirm.action}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
