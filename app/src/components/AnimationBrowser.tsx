import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Help } from './Help';
import { Icon } from './Icon';
import { parseTags, useLibMeta } from '../lib/libmeta';
import { pressable } from '../lib/pressable';
import { call, displayName, useStore } from '../state/store';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { PromptDialog, type PromptState } from './PromptDialog';
import { StarIcon } from './StarIcon';

type Named = { name: string; nameEn?: string };
type Clip = Named & { no: number };
type Category = Named & { id: number; clips: Clip[] };
interface Group extends Named {
  id: number;
  categories: Category[];
}
export type AnimHit = { g: Group; c: Category; clip: Clip; key: string };

let cache: Group[] | null = null;
const FAV = -100,
  RECENT = -101,
  SCENE = -102;
/** Groups below this id come with the game (and its expansions); the rest are from mods. */
const GAME_GROUPS = 20;
export const clipKey = (g: number, c: number, no: number) => `${g}/${c}/${no}`;
/** "Group › Category" for a clip, once the catalog has loaded. */
export function animPlace(group: number, category: number): string {
  const g = cache?.find((x) => x.id === group);
  const c = g?.categories.find((x) => x.id === category);
  return g && c ? `${displayName(g)} › ${displayName(c)}` : '';
}

// per-machine conveniences: which groups are hidden, whether the mods are folded, who each recent clip went on
const lsRead = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
const lsWrite = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage unavailable */
  }
};

/** Clips tried with the arrow keys: each plays at once; Enter keeps the last, Esc puts back what was there. */
export interface Audition {
  play: (g: number, c: number, no: number, id: string, first: boolean) => Promise<unknown>;
  cancel: (id: string) => Promise<unknown>;
}

export function AnimationBrowser({
  current,
  onPick,
  onClose,
  embedded,
  title = 'Animations',
  audition,
  who,
  inUse,
  side,
}: {
  current: { group: number; category: number; no: number };
  onPick: (group: number, category: number, no: number) => void;
  onClose: () => void;
  /** the heading (e.g. who the clip goes on) */
  title?: string;
  /** Render inline (Pose workspace) instead of as a dialog. */
  embedded?: boolean;
  /** the arrow keys try clips on the character (without it they only move through the list) */
  audition?: Audition;
  /** who the clips go on, remembered with Recently used */
  who?: string;
  /** clip key → the characters in the scene playing it */
  inUse?: Record<string, string[]>;
  /** shown beside the list (the Animations page's Now playing panel) */
  side?: ReactNode;
}) {
  useStore((s) => s.showEnglish);
  const lib = useLibMeta('animations');
  const [groups, setGroups] = useState<Group[] | null>(cache);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState(current.group);
  const [category, setCategory] = useState(current.category);
  const [open, setOpen] = useState<Set<number>>(() => new Set(current.group >= 0 ? [current.group] : []));
  const [modsOpen, setModsOpenState] = useState(() => lsRead('kf.anim.modsOpen', true));
  const [hidden, setHiddenState] = useState<number[]>(() => lsRead('kf.anim.hidden', []));
  const [showHidden, setShowHidden] = useState(false);
  const [usedOn, setUsedOn] = useState<Record<string, string>>(() => lsRead('kf.anim.usedOn', {}));
  const [cursor, setCursor] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // the audition in progress: its id, whether a clip has played yet, the clip waiting to play (keys repeat fast)
  const session = useRef<{ id: string; first: boolean } | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef(0);
  const waiting = useRef<AnimHit | null>(null);

  const setModsOpen = (v: boolean) => (setModsOpenState(v), lsWrite('kf.anim.modsOpen', v));
  const setHidden = (v: number[]) => (setHiddenState(v), lsWrite('kf.anim.hidden', v));

  // Show the cached catalog at once, but refresh it (new English names from auto-translate, reconnects).
  const status = useStore((s) => s.status);
  const translating = useStore((s) => !!s.translateJob);
  useEffect(() => {
    if (status !== 'open' || translating) return;
    call<Group[]>('chara.animations').then((g) => {
      if (!g) return;
      cache = g;
      setGroups(g);
    });
  }, [status, translating]);

  // Embedded in the Pose workspace the current clip arrives after mount: follow it until the user browses.
  useEffect(() => {
    if (group < 0 && group !== FAV && group !== RECENT && group !== SCENE && current.group >= 0) {
      setGroup(current.group);
      setCategory(current.category);
      setOpen((s) => new Set([...s, current.group]));
    }
  }, [current.group, current.category]); // eslint-disable-line react-hooks/exhaustive-deps

  /** End an audition: kept (the clips tried stay, one undo step) or cancelled (what was there comes back). */
  const endAudition = (keep: boolean) => {
    window.clearTimeout(timer.current);
    waiting.current = null;
    const s = session.current;
    session.current = null;
    if (!s || keep || !audition) return;
    chain.current = chain.current.then(() => audition.cancel(s.id)).catch(() => {});
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || prompt || menu || e.defaultPrevented) return;
      // Esc in another dialog (tags, Ctrl+K) or a text box is theirs, not the try-out's
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || (t.closest('.dialog, .overlay') && !t.closest('.ab')))) return;
      if (session.current) {
        e.preventDefault();
        return endAudition(false);
      }
      if (!embedded) onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, prompt, menu]); // eslint-disable-line react-hooks/exhaustive-deps

  /** every clip by key, for favorites / recent / in use */
  const index = useMemo(() => {
    const m = new Map<string, AnimHit>();
    for (const g of groups ?? []) for (const c of g.categories) for (const clip of c.clips) m.set(clipKey(g.id, c.id, clip.no), { g, c, clip, key: clipKey(g.id, c.id, clip.no) });
    return m;
  }, [groups]);

  const q = query.trim().toLowerCase();
  const matches = (n: Named) => `${n.name} ${n.nameEn ?? ''}`.toLowerCase().includes(q);

  // search: every clip, grouped by where it lives
  const results = useMemo(() => {
    if (!groups || !q) return null;
    const byPlace = new Map<string, { g: Group; c: Category; hits: AnimHit[] }>();
    let n = 0;
    for (const h of index.values()) {
      if (!(matches(h.clip) || matches(h.c) || matches(h.g) || (lib.meta[h.key]?.tags ?? []).some((t) => t.toLowerCase().includes(q)))) continue;
      const k = `${h.g.id}/${h.c.id}`;
      if (!byPlace.has(k)) byPlace.set(k, { g: h.g, c: h.c, hits: [] });
      byPlace.get(k)!.hits.push(h);
      if (++n >= 600) break;
    }
    return { places: [...byPlace.values()], total: n };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, q, index, lib.meta]);

  const favorites = useMemo(
    () =>
      Object.entries(lib.meta)
        .filter(([, m]) => m.favorite)
        .map(([k]) => index.get(k))
        .filter((h): h is AnimHit => !!h)
        .sort((a, b) => displayName(a.clip).localeCompare(displayName(b.clip))),
    [lib.meta, index],
  );
  const recent = useMemo(
    () =>
      Object.entries(lib.meta)
        .filter(([, m]) => m.lastUsed)
        .sort((a, b) => (b[1].lastUsed ?? 0) - (a[1].lastUsed ?? 0))
        .map(([k]) => index.get(k))
        .filter((h): h is AnimHit => !!h)
        .slice(0, 40),
    [lib.meta, index],
  );
  const inScene = useMemo(
    () =>
      Object.keys(inUse ?? {})
        .map((k) => index.get(k))
        .filter((h): h is AnimHit => !!h),
    [inUse, index],
  );

  // the navigator: groups with clips, the game's first, then mods; hidden ones out unless asked for
  const shown = (groups ?? []).filter((g) => g.categories.some((c) => c.clips.length));
  const visible = shown.filter((g) => showHidden || !hidden.includes(g.id));
  const gameGroups = visible.filter((g) => g.id < GAME_GROUPS);
  const modGroups = visible.filter((g) => g.id >= GAME_GROUPS);
  const hiddenCount = shown.filter((g) => hidden.includes(g.id)).length;

  const special = group === FAV || group === RECENT || group === SCENE;
  const g = special ? undefined : (shown.find((x) => x.id === group) ?? shown[0]);
  const cats = g?.categories.filter((x) => x.clips.length) ?? [];
  const c = cats.find((x) => x.id === category) ?? cats[0];
  const isCurrent = (gi: number, ci: number, no: number) => gi === current.group && ci === current.category && no === current.no;

  // what the list shows, in order (the arrow keys walk it)
  const hits: AnimHit[] = results
    ? results.places.flatMap((p) => p.hits)
    : group === FAV
      ? favorites
      : group === RECENT
        ? recent
        : group === SCENE
          ? inScene
          : g && c
            ? c.clips.map((clip) => ({ g, c, clip, key: clipKey(g.id, c.id, clip.no) }))
            : [];
  const listKey = results ? `q:${q}` : `${group}/${c?.id ?? ''}`;
  // a new list: the cursor starts on the clip playing, if it's there
  useEffect(() => {
    const i = hits.findIndex((h) => isCurrent(h.g.id, h.c.id, h.clip.no));
    setCursor(i >= 0 ? i : null);
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (cursor == null) return;
    listRef.current?.querySelector(`[data-i="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const remember = (key: string) => {
    lib.markUsed(key);
    if (!who) return;
    const next = { ...lsRead<Record<string, string>>('kf.anim.usedOn', {}), [key]: who };
    // keep it small: the most recent 200
    const keys = Object.keys(next);
    if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete next[k];
    lsWrite('kf.anim.usedOn', next);
    setUsedOn(next);
  };
  const pick = (h: AnimHit) => {
    endAudition(true);
    onPick(h.g.id, h.c.id, h.clip.no);
    remember(h.key);
  };

  /** Move the cursor; with an audition, the clip under it plays (once the keys settle for a moment). */
  const moveTo = (i: number) => {
    if (!hits.length) return;
    const n = Math.max(0, Math.min(hits.length - 1, i));
    setCursor(n);
    if (!audition) return;
    const h = hits[n];
    if (!session.current) session.current = { id: `aud-${Date.now().toString(36)}`, first: true };
    window.clearTimeout(timer.current);
    waiting.current = h;
    timer.current = window.setTimeout(playWaiting, 110);
  };
  /** Play the clip the keys stopped on (part of the audition: one undo step with the rest). */
  const playWaiting = () => {
    const s = session.current;
    const h = waiting.current;
    waiting.current = null;
    if (!s || !h || !audition) return;
    const first = s.first;
    s.first = false;
    // queued behind the clip before: skipped if the try-out ended meanwhile (a click or Enter picked something else)
    chain.current = chain.current.then(() => (session.current?.id === s.id ? audition.play(h.g.id, h.c.id, h.clip.no, s.id, first) : undefined)).catch(() => {});
  };
  /** Enter: keep what's being tried (it's already on; playing it again would be a second undo step). */
  const keep = (h: AnimHit) => {
    if (!session.current) return pick(h);
    window.clearTimeout(timer.current);
    playWaiting();
    endAudition(true);
    remember(h.key);
  };
  /** Left / right: the category before or after, across groups. */
  const stepCategory = (by: number) => {
    const all = [...gameGroups, ...(modsOpen ? modGroups : [])].flatMap((x) => x.categories.filter((y) => y.clips.length).map((y) => ({ g: x, c: y })));
    const at = all.findIndex((x) => x.g.id === g?.id && x.c.id === c?.id);
    const next = all[Math.max(0, Math.min(all.length - 1, (at < 0 ? 0 : at) + by))];
    if (!next) return;
    setGroup(next.g.id);
    setCategory(next.c.id);
    setOpen((s) => new Set([...s, next.g.id]));
  };
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const page = Math.max(1, Math.floor((listRef.current?.clientHeight ?? 240) / 26) - 1);
    const at = cursor ?? -1;
    const keys: Record<string, () => void> = {
      ArrowDown: () => moveTo(at + 1),
      ArrowUp: () => moveTo(at < 0 ? hits.length - 1 : at - 1),
      PageDown: () => moveTo(at + page),
      PageUp: () => moveTo(at - page),
      Home: () => moveTo(0),
      End: () => moveTo(hits.length - 1),
      Enter: () => cursor != null && hits[cursor] && keep(hits[cursor]),
      ArrowRight: () => !results && !special && stepCategory(1),
      ArrowLeft: () => !results && !special && stepCategory(-1),
    };
    const f = keys[e.key];
    if (!f) return;
    e.preventDefault();
    f();
  };
  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      listRef.current?.focus();
      if (e.key === 'Enter' && hits[0]) pick(hits[0]);
      else moveTo(0);
    }
  };

  const openMenu = (e: React.MouseEvent, h: AnimHit) => {
    e.preventDefault();
    const m = lib.get(h.key);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { header: true, label: displayName(h.clip) },
        { label: 'Apply', action: () => pick(h) },
        { label: m.favorite ? 'Remove from favourites' : 'Add to favourites', action: () => lib.toggleFavorite(h.key) },
        {
          label: 'Edit tags…',
          action: () =>
            setPrompt({
              title: `Tags for “${displayName(h.clip)}”`,
              hint: 'Separate tags with commas, e.g. idle, dance, sitting',
              value: (m.tags ?? []).join(', '),
              placeholder: 'idle, dance, …',
              ok: (v) => lib.setTags(h.key, parseTags(v)),
            }),
        },
        { label: `Show ${displayName(h.g)} › ${displayName(h.c)}`, action: () => showPlace(h.g, h.c) },
      ],
    });
  };
  const groupMenu = (e: React.MouseEvent, x: Group) => {
    e.preventDefault();
    const off = hidden.includes(x.id);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { header: true, label: displayName(x) },
        { label: off ? 'Show this group again' : 'Hide this group', action: () => setHidden(off ? hidden.filter((h) => h !== x.id) : [...hidden, x.id]) },
      ],
    });
  };
  /** Open a category in the navigator (from a search result or a clip's menu). */
  const showPlace = (x: Group, y: Category) => {
    setQuery('');
    setGroup(x.id);
    setCategory(y.id);
    setOpen((s) => new Set([...s, x.id]));
    if (x.id >= GAME_GROUPS) setModsOpen(true);
  };

  /** A clip row: star, name, then where it lives / who it went on / tags, and a dot when it's playing in the scene. */
  const row = (h: AnimHit, i: number, sub?: string) => {
    const m = lib.get(h.key);
    const playing = inUse?.[h.key];
    const bits = [sub, m.tags?.length ? m.tags.join(' · ') : ''].filter(Boolean).join(' — ');
    return (
      <div
        {...pressable}
        key={`${i}:${h.key}`}
        data-i={i}
        className={`tree-row anim-row ${isCurrent(h.g.id, h.c.id, h.clip.no) ? 'selected' : ''} ${cursor === i ? 'cursor' : ''}`}
        onClick={() => {
          setCursor(i);
          pick(h);
        }}
        onDoubleClick={onClose}
        onContextMenu={(e) => openMenu(e, h)}
        title={`${h.clip.name}${h.clip.nameEn ? `\n${h.clip.nameEn}` : ''}${m.tags?.length ? `\nTags: ${m.tags.join(', ')}` : ''}${playing ? `\nPlaying on ${playing.join(', ')}` : ''}\nClick to apply · right-click for more`}
      >
        <button
          className={`row-star ${m.favorite ? 'on' : ''}`}
          tabIndex={-1}
          title={m.favorite ? 'Favourite (click to remove)' : 'Add to favourites'}
          onClick={(e) => {
            e.stopPropagation();
            lib.toggleFavorite(h.key);
          }}
        >
          <StarIcon filled={!!m.favorite} size={12} />
        </button>
        <span className="name">{displayName(h.clip)}</span>
        {bits && <span className="sub">{bits}</span>}
        {playing && <span className="anim-inuse" aria-label={`Playing on ${playing.join(', ')}`} />}
      </div>
    );
  };
  const where = (h: AnimHit) => `${displayName(h.g)} › ${displayName(h.c)}`;

  const navRow = (id: number, label: ReactNode, count: number, icon?: ReactNode) => (
    <div {...pressable} className={`tree-row ab-nav-row ${group === id ? 'selected' : ''}`} onClick={() => (setQuery(''), setGroup(id))}>
      {icon ?? <span className="ab-nav-ic" />}
      <span className="name">{label}</span>
      <span className="sub">{count}</span>
    </div>
  );
  const groupRows = (list: Group[]) =>
    list.map((x) => {
      const isOpen = open.has(x.id);
      const xc = x.categories.filter((y) => y.clips.length);
      const total = xc.reduce((n, y) => n + y.clips.length, 0);
      const playing = inUse && Object.keys(inUse).some((k) => k.startsWith(`${x.id}/`));
      return (
        <div key={x.id}>
          <div
            {...pressable}
            className={`tree-row ab-group ${hidden.includes(x.id) ? 'hidden' : ''} ${!isOpen && !special && !results && g?.id === x.id ? 'selected' : ''}`}
            aria-expanded={isOpen}
            onClick={() => {
              setOpen((s) => {
                const n = new Set(s);
                if (n.has(x.id)) n.delete(x.id);
                else n.add(x.id);
                return n;
              });
              // a group of one category: open it at once
              if (xc.length === 1) showPlace(x, xc[0]);
            }}
            onContextMenu={(e) => groupMenu(e, x)}
            title={`${displayName(x)}: ${total} clips · right-click to hide it`}
          >
            <span className="chev">
              <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={11} />
            </span>
            <span className="name">{displayName(x)}</span>
            {playing && <span className="anim-inuse" />}
            <span className="sub">{total}</span>
          </div>
          {isOpen &&
            xc.length > 1 &&
            xc.map((y) => (
              <div
                {...pressable}
                key={y.id}
                className={`tree-row ab-cat ${!special && !results && g?.id === x.id && y.id === c?.id ? 'selected' : ''}`}
                onClick={() => showPlace(x, y)}
              >
                <span className="name">{displayName(y)}</span>
                {inUse && Object.keys(inUse).some((k) => k.startsWith(`${x.id}/${y.id}/`)) && <span className="anim-inuse" />}
                <span className="sub">{y.clips.length}</span>
              </div>
            ))}
        </div>
      );
    });

  // the list, by what's picked in the navigator
  let i = 0;
  const list = !groups ? (
    <div className="empty">Loading animations…</div>
  ) : results ? (
    results.places.length ? (
      <>
        {results.places.map((p) => (
          <div key={`${p.g.id}/${p.c.id}`}>
            <div {...pressable} className="ab-place" onClick={() => showPlace(p.g, p.c)} title="Open this category">
              {displayName(p.g)} › {displayName(p.c)}
              <span className="sub">{p.hits.length}</span>
            </div>
            {p.hits.map((h) => row(h, i++))}
          </div>
        ))}
        {results.total >= 600 && <div className="hint ab-more">Showing the first 600: type more to narrow it down.</div>}
      </>
    ) : (
      <div className="empty">No animations match “{query}”.</div>
    )
  ) : group === FAV ? (
    favorites.length ? favorites.map((h) => row(h, i++, where(h))) : <div className="empty">Star an animation to keep it here.</div>
  ) : group === RECENT ? (
    recent.length ? recent.map((h) => row(h, i++, [usedOn[h.key] ? `on ${usedOn[h.key]}` : '', where(h)].filter(Boolean).join(' — '))) : <div className="empty">Animations you apply show up here.</div>
  ) : group === SCENE ? (
    inScene.length ? inScene.map((h) => row(h, i++, [inUse?.[h.key]?.join(', '), where(h)].filter(Boolean).join(' — '))) : <div className="empty">No character in the scene is playing a Studio clip.</div>
  ) : (
    g && c && c.clips.map((clip) => row({ g, c, clip, key: clipKey(g.id, c.id, clip.no) }, i++))
  );

  const keysHelp = audition
    ? 'Click a clip to put it on the character (it plays at once; joints or targets that would hold the body still are switched off). With the list focused, ↑ ↓ try clips one after another (each plays as you land on it), Enter keeps the one playing and Esc puts back what was there before: trying ten clips is one undo step. ← → go to the category before or after. ★ keeps a favourite, right-click for tags. Right-click a group to hide it. Ctrl+Z undoes.'
    : 'Click a clip to pick it · ↑ ↓ move through the list, Enter picks · ★ keeps a favourite · right-click for tags · right-click a group to hide it.';

  return (
    <div className={embedded ? 'page' : 'overlay'} onClick={embedded ? undefined : onClose}>
      <div className={`${embedded ? 'page-inner' : 'dialog ab-dialog'} ab`} onClick={(e) => e.stopPropagation()}>
        <div className="ab-head">
          <h2>
            {title}
            <Help text={keysHelp} />
          </h2>
          <input
            ref={searchRef}
            className="input"
            autoFocus
            placeholder="Search every animation (incl. mods) and your tags…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
          />
          {!embedded && (
            <button className="btn" onClick={onClose}>
              Close
            </button>
          )}
        </div>
        <div className={`ab-body ${side ? 'with-side' : ''}`}>
          <nav className="ab-nav panel-body" aria-label="Animation groups">
            {navRow(FAV, 'Favourites', favorites.length, <StarIcon filled size={12} />)}
            {navRow(RECENT, 'Recently used', recent.length, <Icon name="history" size={12} />)}
            {inUse && navRow(SCENE, 'In this scene', inScene.length, <span className="anim-inuse static" />)}
            <div className="ab-nav-head">Game</div>
            {groupRows(gameGroups)}
            {modGroups.length > 0 && (
              <>
                <button className="ab-nav-head fold" aria-expanded={modsOpen} onClick={() => setModsOpen(!modsOpen)}>
                  <Icon name={modsOpen ? 'chevronDown' : 'chevronRight'} size={11} />
                  From mods
                  <span className="sub">{modGroups.length}</span>
                </button>
                {modsOpen && groupRows(modGroups)}
              </>
            )}
            {hiddenCount > 0 && (
              <button className="btn small solid ab-hidden-toggle" onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? 'Hide them again' : `Show hidden groups (${hiddenCount})`}
              </button>
            )}
          </nav>
          <div className="ab-list panel-body" ref={listRef} tabIndex={0} onKeyDown={onListKey} aria-label="Clips">
            {list}
          </div>
          {side && <aside className="ab-side">{side}</aside>}
        </div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </div>
  );
}
