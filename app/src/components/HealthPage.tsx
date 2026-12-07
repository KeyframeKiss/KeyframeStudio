import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { fetchMods, modsAsText, openWeb, webLink, type ModsUsed, type UsedMod } from '../lib/mods';
import { call, toast, useStore } from '../state/store';
import { ask } from './Dialogs';
import { IconTile } from './EditorBits';
import { Icon } from './Icon';
import { Help } from './Help';
import { Page } from './Page';

interface HealthObj {
  id: number;
  name: string;
  type: string;
  note?: string;
  /** the node to show: the object, or the folder hiding it */
  show?: number;
}
interface HealthCheck {
  id: string;
  level: 'warn' | 'info' | 'ok';
  objects?: HealthObj[];
  names?: string[];
}
interface HealthScan {
  stats: { fps: number | null; characters: number; items: number; lights: number; shadowLights: number; vertices: number; textureMB: number };
  checks: HealthCheck[];
}

type RowAction = { label: string; title?: string; run: (o: HealthObj) => Promise<unknown> };
type AllAction = { label: string; run: (list: HealthObj[]) => Promise<unknown> };

const select = (o: HealthObj) => call('scene.select', { ids: [o.id] });
const setLight = (ids: number[], light: Record<string, unknown>) => Promise.all(ids.map((id) => call('object.set', { id, light })));

async function remove(list: HealthObj[]) {
  const what = list.length === 1 ? `"${list[0].name}"` : `${list.length} objects`;
  if (!(await ask(`Delete ${what}? This can't be undone.`, { title: 'Delete', ok: 'Delete', danger: true }))) return;
  await call('object.delete', { ids: list.map((o) => o.id) });
}

async function copyNames(names: string[]) {
  try {
    await navigator.clipboard.writeText(names.join('\n'));
    toast('Copied', 'done');
  } catch {
    toast("Couldn't copy", 'error');
  }
}

/** What each check is called, and what can be done about it. */
const CHECKS: Record<string, { title: (n: number) => string; icon: string; help: string; row?: RowAction[]; all?: AllAction; copy?: boolean }> = {
  missingMods: {
    title: (n) => `${n} missing ${n === 1 ? 'mod' : 'mods'}`,
    icon: 'plug',
    help: "Sideloader couldn't find these when the scene or its characters loaded. Their items, clothes and accessories are left out.",
    copy: true,
  },
  outdatedMods: {
    title: (n) => `${n} outdated ${n === 1 ? 'mod' : 'mods'}`,
    icon: 'plug',
    help: 'Installed, but older than the scene needs. Some of their items are left out.',
    copy: true,
  },
  unknownItems: {
    title: (n) => `${n} unknown ${n === 1 ? 'thing' : 'things'}`,
    icon: 'help',
    help: "Saved from mods that aren't installed and didn't record their name.",
    copy: true,
  },
  hiddenChars: {
    title: (n) => `${n} hidden ${n === 1 ? 'character' : 'characters'}`,
    icon: 'eyeOff',
    help: 'Hidden characters still run physics and animation. Delete the ones you no longer need.',
    row: [
      { label: 'Show', run: (o) => call('scene.setVisible', { ids: [o.show ?? o.id], visible: true }) },
      { label: 'Delete', run: (o) => remove([o]) },
    ],
  },
  pointShadows: {
    title: (n) => `${n} point ${n === 1 ? 'light' : 'lights'} with shadows`,
    icon: 'bolt',
    help: "A point light's shadows are drawn six times every frame. Spot lights cost far less.",
    row: [{ label: 'Shadows off', run: (o) => setLight([o.id], { shadow: false }) }],
    all: { label: 'All shadows off', run: (l) => setLight(l.map((o) => o.id), { shadow: false }) },
  },
  darkLights: {
    title: (n) => `${n} ${n === 1 ? 'light' : 'lights'} at zero`,
    icon: 'bolt',
    help: 'Switched on at 0 intensity, so they light nothing.',
    row: [{ label: 'Switch off', run: (o) => setLight([o.id], { enable: false }) }],
    all: { label: 'Switch all off', run: (l) => setLight(l.map((o) => o.id), { enable: false }) },
  },
  duplicates: {
    title: (n) => `${n} duplicate ${n === 1 ? 'item' : 'items'}`,
    icon: 'grid',
    help: 'The same item twice in the same place. It draws twice and flickers.',
    row: [{ label: 'Delete', run: (o) => remove([o]) }],
    all: { label: 'Delete copies', run: (l) => remove(l) },
  },
  bigTextures: {
    title: (n) => `Large textures on ${n} ${n === 1 ? 'object' : 'objects'}`,
    icon: 'image',
    help: '4096 pixels or more. They use a lot of video memory; too many can make Studio stutter or crash.',
  },
  heavyItems: {
    title: (n) => `${n} heavy ${n === 1 ? 'item' : 'items'}`,
    icon: 'grid',
    help: '250,000 vertices or more. Hide them while you work if the view is slow.',
    row: [{ label: 'Hide', run: (o) => call('scene.setVisible', { ids: [o.id], visible: false }) }],
  },
};

const PASSED: Record<string, string> = {
  missingMods: 'Mods',
  outdatedMods: 'Mod versions',
  hiddenChars: 'Hidden characters',
  pointShadows: 'Shadows',
  darkLights: 'Lights',
  duplicates: 'Duplicates',
  bigTextures: 'Textures',
  heavyItems: 'Heavy items',
};

const SHOW = 6;

const big = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/** Library › Scene check: what in the open scene is missing or slowing it down, each with its fix. */
export function HealthPage() {
  const status = useStore((s) => s.status);
  const can = useStore((s) => !!s.hello?.commands.includes('health.scan'));
  const loading = useStore((s) => !!s.sceneBusy);
  const sceneName = useStore((s) => s.sceneName);
  const canMods = useStore((s) => !!s.hello?.commands.includes('mods.used'));
  const [scan, setScan] = useState<HealthScan | null>(null);
  const [mods, setMods] = useState<ModsUsed | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0); // only the newest scan's answer counts

  const run = useCallback(async () => {
    const n = ++latest.current;
    setBusy(true);
    try {
      const [r, m] = await Promise.all([bridge.request<HealthScan>('health.scan'), canMods ? fetchMods().catch(() => null) : Promise.resolve(null)]);
      if (n === latest.current) {
        setScan(r);
        setMods(m);
      }
    } catch (e) {
      if (n === latest.current) toast((e as Error).message, 'error');
    } finally {
      if (n === latest.current) setBusy(false);
    }
  }, [canMods]);

  useEffect(() => {
    if (status !== 'open' || !can || loading) return;
    void run();
    let timer = 0;
    // a new scene: what was found belonged to the old one (a load scans again when it's done; New does here)
    const off = bridge.on('scene.reset', () => {
      latest.current++;
      setScan(null);
      setMods(null);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), 1500);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [status, can, loading, sceneName, run]);

  const fix = async (p: Promise<unknown>) => {
    await p;
    await run();
  };

  const issues = scan?.checks.filter((c) => c.level !== 'ok' && CHECKS[c.id]) ?? [];
  const passed = scan?.checks.filter((c) => c.level === 'ok' && PASSED[c.id]) ?? [];
  const s = scan?.stats;

  return (
    <Page
      max={900}
      title={
        <>
          Scene check
          <Help text="What in the open scene is missing or slowing it down." />
        </>
      }
    >
      {status !== 'open' ? null : !can ? (
        <div className="hint">Needs the latest plugin</div>
      ) : (
        <>
          <div className="hc-stats">
            <Stat label="Studio FPS" value={s?.fps != null ? String(s.fps) : '–'} warn={s?.fps != null && s.fps < 30} />
            <Stat label="Characters" value={s ? String(s.characters) : '–'} />
            <Stat label="Items" value={s ? String(s.items) : '–'} />
            <Stat label="Lights" value={s ? `${s.lights}` : '–'} sub={s && s.shadowLights ? `${s.shadowLights} with shadows` : undefined} />
            <Stat label="Vertices" value={s ? big(s.vertices) : '–'} />
            <Stat label="Textures" value={s ? (s.textureMB >= 1024 ? `${(s.textureMB / 1024).toFixed(1)} GB` : `${s.textureMB} MB`) : '–'} />
            <button className="btn solid hc-again" disabled={busy || loading} onClick={() => void run()}>
              {busy ? 'Checking…' : 'Check again'}
            </button>
          </div>

          {scan && !issues.length && (
            <div className="ed-empty">
              <b>Nothing to fix</b>
            </div>
          )}

          {issues.map((c) => (
            <Issue key={c.id} check={c} onFix={fix} links={c.id === 'missingMods' ? heardLinks(mods?.missing) : c.id === 'outdatedMods' ? heardLinks(mods?.outdated) : undefined} />
          ))}

          {passed.length > 0 && (
            <div className="hc-passed">
              <span className="hc-passed-label">Fine</span>
              {passed.map((c) => (
                <span key={c.id} className="hc-pass">
                  {PASSED[c.id]}
                </span>
              ))}
            </div>
          )}

          {mods?.sideloader && <ModList data={mods} />}
        </>
      )}
    </Page>
  );
}

function Stat({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className={`hc-stat ${warn ? 'warn' : ''}`} title={sub}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

/** The label a missing mod has in the check's list (as the bridge words it) → its website. */
function heardLinks(list: ModsUsed['missing'] | undefined): Record<string, string> | undefined {
  if (!list) return undefined;
  const out: Record<string, string> = {};
  for (const h of list) {
    const label = h.name && h.guid && h.name.toLowerCase() !== h.guid.toLowerCase() ? `${h.name} (${h.guid})` : (h.guid ?? h.name ?? '');
    const link = webLink(h.website);
    if (label && link) out[label] = link;
  }
  return out;
}

const MOD_SHOW = 8;

/** Every mod the scene uses, missing ones first: one line each, what uses it under the picked one. */
function ModList({ data }: { data: ModsUsed }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  type Row = { key: string; mod: Omit<Partial<UsedMod>, 'guid' | 'name'> & { name: string | null; guid: string | null }; missing?: 'missing' | 'outdated' };
  const rows: Row[] = [
    ...data.missing.map((h, i) => ({ key: `m${i}`, mod: { guid: h.guid, name: h.name, website: h.website }, missing: 'missing' as const })),
    ...data.outdated.map((h, i) => ({ key: `o${i}`, mod: { guid: h.guid, name: h.name, website: h.website }, missing: 'outdated' as const })),
    ...data.mods.map((m) => ({ key: m.guid, mod: m })),
  ];
  const needle = q.trim().toLowerCase();
  const found = needle
    ? rows.filter((r) => [r.mod.name, r.mod.guid, r.mod.author, ...(r.mod.uses ?? []).map((u) => u.name)].some((x) => x?.toLowerCase().includes(needle)))
    : rows;
  const shown = all || needle ? found : found.slice(0, MOD_SHOW);
  const nMissing = data.missing.length + data.outdated.length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(modsAsText(rows.map((r) => r.mod)));
      toast('Copied', 'done');
    } catch {
      toast("Couldn't copy", 'error');
    }
  };
  return (
    <section className="hc-mods">
      <header className="hc-mods-head">
        <h3>
          Mods
          <Help text="Every mod the scene and its characters use, as it is now. Move or share puts this list in the zip." />
        </h3>
        <span className="hc-mods-count">
          {data.mods.length}
          {nMissing > 0 && <span className="hc-miss"> · {nMissing} missing</span>}
        </span>
        <span className="spacer" />
        <input className="input hc-mods-search" placeholder="Search mods…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn solid" disabled={!rows.length} onClick={() => void copy()}>
          Copy list
        </button>
      </header>
      {!rows.length ? (
        <div className="tool-hint">This scene uses no mods.</div>
      ) : (
        <div className="hc-mod-list">
          {shown.map((r) => {
            const link = webLink(r.mod.website);
            const uses = r.mod.uses ?? [];
            const isOpen = open === r.key;
            return (
              <div key={r.key} className={`hc-mod ${isOpen ? 'open' : ''} ${r.missing ? 'missing' : ''}`}>
                <div className="hc-mod-row">
                  <button className="hc-mod-main" disabled={!uses.length} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.key)} title={r.mod.guid ?? undefined}>
                    <b>{r.mod.name || r.mod.guid}</b>
                    {r.mod.version && <span className="hc-mod-ver">v{r.mod.version.replace(/^v/i, '')}</span>}
                    {r.mod.author && <span className="hc-mod-by">{r.mod.author}</span>}
                    <span className="spacer" />
                    {r.missing ? <span className="hc-mod-tag">{r.missing === 'missing' ? 'Missing' : 'Outdated'}</span> : <span className="hc-mod-uses">{uses.length === 1 ? uses[0].name : `${uses.length} uses`}</span>}
                  </button>
                  {link ? (
                    <button className="btn icon small hc-mod-link" title={link} aria-label="Website" onClick={() => openWeb(link)}>
                      <Icon name="globe" size={13} />
                    </button>
                  ) : (
                    <span className="hc-mod-link" />
                  )}
                </div>
                {isOpen && (
                  <div className="hc-mod-uses-list">
                    {uses.map((u) => (
                      <button key={`${u.id}|${u.name}`} className="hc-mod-use" disabled={u.id < 0} onClick={() => void call('scene.select', { ids: [u.id] })} title={u.id < 0 ? undefined : 'Select'}>
                        <b>{u.name}</b>
                        {u.parts.length > 0 && <span>{u.parts.join(', ')}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!needle && found.length > MOD_SHOW && (
        <button className="btn small solid hc-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${found.length}`}
        </button>
      )}
    </section>
  );
}

function Issue({ check, onFix, links }: { check: HealthCheck; onFix: (p: Promise<unknown>) => Promise<void>; links?: Record<string, string> }) {
  const def = CHECKS[check.id];
  const [all, setAll] = useState(false);
  const objects = check.objects ?? [];
  const names = check.names ?? [];
  const n = objects.length + names.length;
  const shownObjects = all ? objects : objects.slice(0, SHOW);
  const shownNames = all ? names : names.slice(0, SHOW);
  return (
    <section className={`tool hc-issue ${check.level}`}>
      <div className="tool-about">
        <IconTile name={def.icon} />
        <h3>
          {def.title(n)}
          <Help text={def.help} />
        </h3>
      </div>
      <div className="tool-body">
        {(def.all && objects.length > 1) || (def.copy && names.length) ? (
          <div className="tool-actions">
            {def.all && objects.length > 1 && (
              <button className="btn solid" onClick={() => void onFix(def.all!.run(objects))}>
                {def.all.label}
              </button>
            )}
            {def.copy && names.length > 0 && (
              <button className="btn solid" onClick={() => void copyNames(names)}>
                Copy list
              </button>
            )}
          </div>
        ) : null}
        <div className="ed-list">
          {shownNames.map((name) => (
            <div key={name} className="ed-item">
              <div className="ed-jump hc-name" title={name}>
                <b>{name}</b>
              </div>
              {links?.[name] && (
                <button className="btn small solid" title={links[name]} onClick={() => openWeb(links[name])}>
                  Website
                </button>
              )}
            </div>
          ))}
          {shownObjects.map((o) => (
            <div key={o.id} className="ed-item">
              <button className="ed-jump" onClick={() => void select(o)} title="Select">
                <b>{o.name}</b>
                {o.note && <small>{o.note}</small>}
              </button>
              {def.row?.map((a) => (
                <button key={a.label} className="btn small solid" title={a.title} onClick={() => void onFix(a.run(o))}>
                  {a.label}
                </button>
              ))}
            </div>
          ))}
        </div>
        {n > SHOW && (
          <button className="btn small solid hc-more" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${n}`}
          </button>
        )}
      </div>
    </section>
  );
}
