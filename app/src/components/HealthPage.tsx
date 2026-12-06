import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { call, toast, useStore } from '../state/store';
import { ask } from './Dialogs';
import { IconTile } from './EditorBits';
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
  const [scan, setScan] = useState<HealthScan | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0); // only the newest scan's answer counts

  const run = useCallback(async () => {
    const n = ++latest.current;
    setBusy(true);
    try {
      const r = await bridge.request<HealthScan>('health.scan');
      if (n === latest.current) setScan(r);
    } catch (e) {
      if (n === latest.current) toast((e as Error).message, 'error');
    } finally {
      if (n === latest.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (status !== 'open' || !can || loading) return;
    void run();
    let timer = 0;
    // a new scene: what was found belonged to the old one (a load scans again when it's done; New does here)
    const off = bridge.on('scene.reset', () => {
      latest.current++;
      setScan(null);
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
            <Issue key={c.id} check={c} onFix={fix} />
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

function Issue({ check, onFix }: { check: HealthCheck; onFix: (p: Promise<unknown>) => Promise<void> }) {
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
