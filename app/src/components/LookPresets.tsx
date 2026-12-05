import { useEffect, useRef, useState } from 'react';
import { ask } from './Dialogs';
import { parseTags, useLibMeta } from '../lib/libmeta';
import { call, toast, useStore } from '../state/store';
import { bridge } from '../bridge/client';
import { PromptDialog, type PromptState } from './PromptDialog';
import { StarIcon } from './StarIcon';
import { Slider } from './CharacterPanel';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { Popover } from './Shell';
import { Icon } from './Icon';
import { SwitchCard } from './EditorBits';

import { pressable } from '../lib/pressable';
interface Preset {
  file: string;
  name: string;
  note: string;
  builtin: boolean;
  /** Colours standing in for a picture until it has one: light, mid-tone, shadow. */
  swatch?: string[];
  groups: string[];
  thumb?: string;
}

const GROUPS = [
  { id: 'effects', label: 'Effects' },
  { id: 'toon', label: 'Toon' },
  { id: 'lights', label: 'Lights' },
  { id: 'materials', label: 'Materials' },
  { id: 'fx', label: 'Built-in effects' },
  { id: 'projectors', label: 'Projectors' },
  { id: 'xukmi', label: 'xukmi FX' },
  { id: 'atmos', label: 'Fog banks & smoke' },
] as const;

/** Tell every look view to re-read the scene's look after a preset/reset. */
export const lookChanged = () => window.dispatchEvent(new CustomEvent('studioex:look-changed'));

/** Look preset gallery: apply (all or some groups, any strength), save, overwrite, delete. */
/** A look without a picture: a gradient of its colours, lit from the top left like a scene. */
const AUTO_KEY = 'kf.looks.autoPicture';
const lsBool = (k: string, d: boolean) => {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : v === '1';
  } catch {
    return d;
  }
};
const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

function swatchStyle(sw?: string[]): React.CSSProperties | undefined {
  if (!sw || sw.length < 2) return undefined;
  const [a, b, c = b] = sw;
  return {
    background: `radial-gradient(120% 90% at 18% 12%, ${a}cc 0%, transparent 55%), linear-gradient(135deg, ${a} 0%, ${b} 48%, ${c} 100%)`,
  };
}

export function LookPresets({ wide }: { wide?: boolean }) {
  const status = useStore((s) => s.status);
  const rules = useStore((s) => s.lookRules);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [strength, setStrength] = useState(1);
  const [groups, setGroups] = useState<Set<string>>(new Set(['effects', 'toon', 'lights', 'materials', 'fx', 'projectors', 'xukmi', 'atmos']));
  const [saveName, setSaveName] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const deleteLook = async (p: Preset) => {
    const ok = await ask(`“${p.name}” will be deleted. Scenes using it keep it.`, { title: 'Delete look?', ok: 'Delete', danger: true });
    if (ok) call<Preset[]>('look.deletePreset', { file: p.file }).then((r) => r && setPresets(r));
  };
  const [query, setQuery] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const lib = useLibMeta('looks');
  // a look without a picture gets one the first time it's applied in full (can be switched off)
  const [autoPic, setAutoPicState] = useState(() => lsBool(AUTO_KEY, true));
  const setAutoPic = (on: boolean) => {
    setAutoPicState(on);
    try {
      localStorage.setItem(AUTO_KEY, on ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };
  // retaking every picture from the current scene: how far along, and whether to stop
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const stopBatch = useRef(false);

  useEffect(() => {
    if (status === 'open') call<Preset[]>('look.presets').then((p) => p && setPresets(p));
  }, [status]);

  const apply = async (p: Preset) => {
    if (!groups.size) return toast('No parts picked to apply');
    const ids = useStore.getState().studioSelection;
    const r = await call('look.applyPreset', { file: p.file, groups: [...groups], strength, ids });
    if (r) {
      lookChanged();
      lib.markUsed(p.file);
      toast(`Applied “${p.name}”${strength < 1 ? ` at ${Math.round(strength * 100)}%` : ''}`);
      // A look without a picture (the built-in starters) gets one the first time it's applied in full.
      if (autoPic && !p.thumb && strength >= 1 && groups.size === GROUPS.length)
        window.setTimeout(() => {
          bridge
            .request<Preset[]>('look.thumb', { file: p.file })
            .then((l) => l && setPresets(l))
            .catch(() => {});
        }, 900);
    }
  };

  const clearPicture = (p: Preset) =>
    call<Preset[]>('look.clearThumb', { file: p.file }).then((l) => l && (setPresets(l), toast(`Picture removed from “${p.name}”`)));

  const clearAll = async () => {
    if (!(await ask('Remove the pictures of all looks?'))) return;
    const l = await call<Preset[]>('look.clearThumb', { all: true });
    if (l) (setPresets(l), toast('Pictures removed'));
  };

  // apply each look in full, take its picture of the current view, then undo them all so the scene keeps its own look
  const retakeAll = async () => {
    const all = presets;
    if (!all.length || batch) return;
    if (!(await ask(`Retake the pictures of all ${all.length} looks from the current view?`))) return;
    stopBatch.current = false;
    let applied = 0;
    let latest: Preset[] | undefined;
    setBatch({ done: 0, total: all.length });
    try {
      for (const p of all) {
        if (stopBatch.current) break;
        if (!(await call('look.applyPreset', { file: p.file, groups: GROUPS.map((g) => g.id), strength: 1, ids: useStore.getState().studioSelection }))) break;
        applied++;
        await wait(900);
        latest = (await call<Preset[]>('look.thumb', { file: p.file })) ?? latest;
        setBatch({ done: applied, total: all.length });
      }
    } finally {
      for (let i = 0; i < applied; i++) await call('undo');
      lookChanged();
      if (latest) setPresets(latest);
      setBatch(null);
      toast(stopBatch.current ? `Stopped after ${applied} picture${applied === 1 ? '' : 's'}` : 'Pictures retaken');
    }
  };

  const save = async (name: string) => {
    if (!name.trim()) return toast('Name the look first');
    if (!groups.size) return toast('No parts picked to save');
    const r = await call<Preset[]>('look.savePreset', { name: name.trim(), groups: [...groups], materials: rules });
    if (r) {
      setPresets(r);
      setSaveName('');
      toast(`Saved look “${name.trim()}”`);
    }
  };

  const q = query.trim().toLowerCase();
  // favorites first, then most recently used, then the saved order
  const list = presets
    .filter((p) => {
      const m = lib.get(p.file);
      return (!q || `${p.name} ${p.note} ${(m.tags ?? []).join(' ')}`.toLowerCase().includes(q)) && (!favOnly || m.favorite) && tagFilter.every((t) => m.tags?.includes(t));
    })
    .map((p, i) => ({ p, i, m: lib.get(p.file) }))
    .sort((a, b) => Number(!!b.m.favorite) - Number(!!a.m.favorite) || (b.m.lastUsed ?? 0) - (a.m.lastUsed ?? 0) || a.i - b.i)
    .map((x) => x.p);

  return (
    <div className={wide ? 'look-gallery wide' : 'look-gallery'}>
      <div className="look-gallery-bar">
        {wide && <input className="input look-search" placeholder="Search looks and tags…" value={query} onChange={(e) => setQuery(e.target.value)} />}
        <button className={`btn solid ${favOnly ? 'on' : ''}`} title="Favourites only" onClick={() => setFavOnly(!favOnly)}>
          <StarIcon filled={favOnly} size={12} />
        </button>
        {wide && <span className="spacer" style={{ flex: 1 }} />}
        <div className="look-apply">
          <span className="look-apply-label">Apply</span>
          <Popover
            align="left"
            placement="down"
            width={220}
            trigger={(open, toggle) => (
              <button className={`btn solid look-parts-btn ${open ? 'on' : ''}`} onClick={toggle} title="Parts of a look to apply and save">
                {groups.size === GROUPS.length ? 'All parts' : groups.size === 0 ? 'No parts' : `${groups.size} of ${GROUPS.length} parts`}
                <Icon name="chevronDown" size={12} />
              </button>
            )}
          >
            <div className="layout-menu look-parts-menu">
              {GROUPS.map((g) => (
                <div
                  {...pressable}
                  key={g.id}
                  role="menuitemcheckbox"
                  aria-checked={groups.has(g.id)}
                  className="menu-item"
                  onClick={() =>
                    setGroups((s) => {
                      const n = new Set(s);
                      if (n.has(g.id)) n.delete(g.id);
                      else n.add(g.id);
                      return n;
                    })
                  }
                >
                  <span className="look-parts-check">{groups.has(g.id) ? <Icon name="check" size={13} /> : null}</span>
                  {g.label}
                </div>
              ))}
              <div className="menu-sep" />
              <div className="look-parts-all">
                <button className="btn small solid" onClick={() => setGroups(new Set(GROUPS.map((g) => g.id)))}>
                  All
                </button>
                <button className="btn small solid" onClick={() => setGroups(new Set())}>
                  None
                </button>
              </div>
            </div>
          </Popover>
          <span className="look-apply-label">Strength</span>
          <div className="look-apply-strength">
            <Slider value={strength} min={0} max={1} step={0.05} onChange={setStrength} />
          </div>
        </div>
        {batch ? (
          <button className="btn solid" onClick={() => (stopBatch.current = true)}>
            Taking pictures {batch.done}/{batch.total}… Stop
          </button>
        ) : (
          <Popover
            align="right"
            placement="down"
            width={300}
            trigger={(open, toggle) => (
              <button className={`btn solid icon ${open ? 'on' : ''}`} onClick={toggle} disabled={status !== 'open'} aria-label="More" title="More">
                <Icon name="more" size={14} />
              </button>
            )}
          >
            {(close) => (
              <div className="layout-menu look-pic-menu">
                <button className="menu-item" onClick={() => (close(), void call('look.resetDefault').then((r) => r && lookChanged()))}>
                  Reset the scene to the default look
                </button>
                <div className="menu-sep" />
                <button className="menu-item" onClick={() => (close(), void retakeAll())}>
                  Retake all pictures from this scene…
                </button>
                <button className="menu-item danger" onClick={() => (close(), void clearAll())}>
                  Remove all pictures…
                </button>
                <div className="menu-sep" />
                <SwitchCard on={autoPic} label="Picture on first use" help="Take a picture the first time a look is applied."onChange={setAutoPic} />
              </div>
            )}
          </Popover>
        )}
      </div>

      {wide && lib.allTags.length > 0 && (
        <div className="face-tagbar">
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
      <div className="look-grid">
        {list.map((p) => (
          <div {...pressable}
            key={p.file}
            className="look-thumb star-host"
            onClick={() => apply(p)}
            onContextMenu={(ev) => {
              ev.preventDefault();
              setMenu({
                x: ev.clientX,
                y: ev.clientY,
                items: [
                  { label: p.name, header: true },
                  { label: 'Apply', action: () => apply(p) },
                  { label: lib.get(p.file).favorite ? 'Remove from favourites' : 'Add to favourites', action: () => lib.toggleFavorite(p.file) },
                  {
                    label: 'Edit tags…',
                    action: () =>
                      setPrompt({
                        title: `Tags for “${p.name}”`,
                        hint: 'Separate with commas',
                        value: (lib.get(p.file).tags ?? []).join(', '),
                        placeholder: 'night, warm, …',
                        ok: (v) => lib.setTags(p.file, parseTags(v)),
                      }),
                  },
                  {
                    label: p.thumb ? 'Retake picture from the current view' : 'Take picture from the current view',
                    action: () => call<Preset[]>('look.thumb', { file: p.file }).then((l) => l && (setPresets(l), toast(`New picture for “${p.name}”`))),
                  },
                  ...(p.thumb ? [{ label: 'Remove picture (show its colours)', action: () => void clearPicture(p) }] : []),
                  { label: 'Overwrite with current look…', action: async () => (await ask(`Replace “${p.name}” with the current look? This can't be undone.`)) && save(p.name) },
                  { sep: true },
                  { label: 'Delete…', danger: true, action: () => void deleteLook(p) },
                ],
              });
            }}
            title={`${p.name}${p.note ? '\n' + p.note : ''}\nContains: ${p.groups.join(', ')}\nRight-click for more`}
          >
            <button
              className={`face-star ${lib.get(p.file).favorite ? 'on' : ''}`}
              tabIndex={-1}
              title={lib.get(p.file).favorite ? 'Remove from favourites' : 'Add to favourites'}
              onClick={(ev) => {
                ev.stopPropagation();
                lib.toggleFavorite(p.file);
              }}
            >
              <StarIcon filled={!!lib.get(p.file).favorite} />
            </button>
            {p.thumb ? <img src={p.thumb} alt="" /> : <div className="look-card-ph look-swatch" style={swatchStyle(p.swatch)} />}
            <div className="look-card-name">
              {p.name}
              {wide && p.note && <div className="look-card-note">{p.note}</div>}
            </div>
          </div>
        ))}
        <div className="look-thumb look-card-new">
          <div className="look-card-ph">
            <Icon name="plus" size={22} />
          </div>
          <div style={{ padding: 6, display: 'flex', gap: 4 }}>
            <input className="input" style={{ flex: 1, minWidth: 0, height: 24 }} placeholder="Save current look as…" value={saveName} onChange={(ev) => setSaveName(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && save(saveName)} />
            <button className="btn primary" style={{ height: 24 }} onClick={() => save(saveName)}>
              Save
            </button>
          </div>
        </div>
      </div>
      {rules.length > 0 && (
        <div className="hint">
          {rules.length} material tweak{rules.length > 1 ? 's' : ''} for the next look{' '}
          <a style={{ color: 'var(--accent)', cursor: 'pointer' }} onClick={() => useStore.setState({ lookRules: [] })}>
            Clear
          </a>
        </div>
      )}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </div>
  );
}
