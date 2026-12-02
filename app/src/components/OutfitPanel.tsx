import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Help } from './Help';
import { ask } from './Dialogs';
import { call, displayName, selectedCharacters, toast, useStore } from '../state/store';
import { Icon } from './Icon';
import { pressable } from '../lib/pressable';

type Named = { name: string; nameEn?: string };
interface CharaState {
  name?: string;
  coordinate: number;
  coordinates: string[];
  shoesType: number;
  clothes: (Named & { slot: number; label: string; state: number; present: boolean })[];
  accessories: (Named & { slot: number; parent: string; visible: boolean })[];
}
/** An outfit card (in UserData/coordinate). */
interface OutfitCard {
  path: string;
  name: string;
  folder: string;
  time: number;
}
const canThumb = !!window.studioEx?.isElectron;
const cardImg = (path: string) => (canThumb ? `sximg://thumb/?p=${encodeURIComponent(path)}` : null);

/** How many outfit cards the picker shows at first, and how many more each "Show more" adds. */
const PAGE = 120;

/** Every outfit card, to pick one by its picture (search by name or folder; a big library a page at a time). */
function OutfitPicker({ cards, onPick, onClose }: { cards: OutfitCard[] | null; onPick: (c: OutfitCard) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const words = q.trim().toLowerCase();
  const list = (cards ?? []).filter((c) => !words || `${c.name} ${c.folder}`.toLowerCase().includes(words));
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog mo-pose-picker" onClick={(e) => e.stopPropagation()}>
        <div className="mo-picker-head">
          <h2>Put on an outfit</h2>
          <input
            className="input"
            autoFocus
            aria-label="Search outfits"
            placeholder="Search outfits…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setLimit(PAGE);
            }}
          />
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="mo-pose-grid outfit-grid">
          {!cards && <div className="empty">Loading outfits…</div>}
          {cards && !list.length && <div className="empty">{cards.length ? `No outfits match “${q}”.` : 'No outfit cards yet — save one below, or make them in the character maker.'}</div>}
          {list.slice(0, limit).map((c) => {
            const img = cardImg(c.path);
            return (
              <div {...pressable} key={c.path} className="mo-pose" onClick={() => onPick(c)} title={`${c.name}${c.folder ? `\n${c.folder}` : ''}\nClick to put it on`}>
                {img ? <img src={img} loading="lazy" alt="" /> : <span className="mo-pose-ph" />}
                <span className="name">{c.name}</span>
              </div>
            );
          })}
          {list.length > limit && (
            <button className="btn solid outfit-more" onClick={() => setLimit((n) => n + PAGE)}>
              Show more ({list.length - limit} left)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Where an accessory hangs, by its attach point (KK parent keys like a_n_hair_pony, a_n_hand_L). */
const AREAS: [string, RegExp][] = [
  ['Hair & head', /hair|head|megane|ear|mouth|nose|face|tooth/i],
  ['Upper body', /neck|bust|chest|back|shoulder|mune|nip/i],
  ['Arms & hands', /arm|elbow|wrist|hand|finger|ind|naka|ring|kosi|elbo/i],
  ['Lower body', /waist|kokan|ana|leg|knee|ankle|foot|shoe|hip|dan/i],
];
const areaOf = (parent: string) => AREAS.find(([, re]) => re.test(parent))?.[0] ?? 'Other';

/** Saved outfits, accessories by body area (solo, group switches) and hold-to-peek for clipping checks. */
export function OutfitPanel() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const selection = useStore((s) => s.studioSelection);
  const nodes = useStore((s) => s.nodes);
  useStore((s) => s.showEnglish);
  const chars = useMemo(() => selectedCharacters(), [selection, nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  const primary = chars[0];
  const [st, setSt] = useState<CharaState | null>(null);
  const [cards, setCards] = useState<OutfitCard[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [query, setQuery] = useState('');
  const [solo, setSolo] = useState<{ slot: number; before: boolean[] } | null>(null);
  const peek = useRef<{ kind: 'acc' | 'clothes'; before: boolean[] | number[] } | null>(null);

  const load = useCallback(() => {
    if (primary == null) return setSt(null);
    call<CharaState>('chara.get', { id: primary }).then((s) => s && setSt(s));
  }, [primary]);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, load, revision]);
  const loadCards = useCallback(() => {
    call<OutfitCard[]>('outfit.list').then((r) => setCards(r ?? []));
  }, []);
  useEffect(() => {
    if (status === 'open') loadCards();
  }, [status, loadCards]);
  useEffect(() => setSolo(null), [primary]);

  const set = async (args: Record<string, unknown>, ids = [primary]) => {
    const r = await call<CharaState>('chara.set', { ids, ...args });
    if (r && ids.length === 1 && ids[0] === primary) setSt(r);
    else load();
    return r;
  };
  const visArray = (s: CharaState, f: (a: CharaState['accessories'][number]) => boolean) => {
    const n = Math.max(0, ...s.accessories.map((a) => a.slot + 1));
    const out = new Array<boolean>(n).fill(true);
    for (const a of s.accessories) out[a.slot] = f(a);
    return out;
  };

  // ---------------- outfit cards ----------------
  const save = async () => {
    const name = saveName.trim();
    if (!name || primary == null) return;
    if ((cards ?? []).some((c) => !c.folder && c.name.toLowerCase() === name.toLowerCase()) && !(await ask(`Replace the outfit “${name}”?`, { title: 'Replace outfit?', ok: 'Replace', danger: true }))) return;
    const r = await call<{ path: string }>('outfit.save', { id: primary, name });
    if (r) {
      setSaveName('');
      loadCards();
      toast(`Saved the outfit “${name}” (an outfit card, also in the character maker)`, 'done');
    }
  };
  const apply = async (c: OutfitCard) => {
    setPicking(false);
    if (!chars.length) return toast('Select the character(s) to dress');
    const r = await call<{ dressed: number; states: boolean }>('outfit.apply', { ids: chars, path: c.path });
    if (!r) return;
    load();
    toast(
      `${c.name} put on${r.dressed > 1 ? ` ${r.dressed} characters` : ''}${r.states ? '' : ' — everything showing (this card was made elsewhere or before on/off was saved with outfits)'} — Ctrl+Z to undo`,
      'done',
    );
  };
  const recent = (cards ?? []).slice(0, 6);

  // ---------------- accessories ----------------
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const m = new Map<string, CharaState['accessories']>();
    for (const a of st?.accessories ?? []) {
      if (q && !`${a.name} ${a.nameEn ?? ''} ${a.parent}`.toLowerCase().includes(q)) continue;
      const k = areaOf(a.parent);
      m.set(k, [...(m.get(k) ?? []), a]);
    }
    return [...AREAS.map(([k]) => k), 'Other'].filter((k) => m.has(k)).map((k) => [k, m.get(k)!] as const);
  }, [st, query]);

  const [openAreas, setOpenAreas] = useState<Set<string>>(new Set());
  const setGroup = (items: CharaState['accessories'], on: boolean) => st && set({ accessoriesVisible: visArray(st, (a) => (items.includes(a) ? on : a.visible)), undoLabel: on ? 'Show accessories' : 'Hide accessories' });
  const soloOn = async (slot: number) => {
    if (!st) return;
    const before = visArray(st, (a) => a.visible);
    if (await set({ accessoriesVisible: visArray(st, (a) => a.slot === slot), undoLabel: 'Solo accessory' })) setSolo({ slot, before });
  };
  const soloOff = async () => {
    if (!solo) return;
    await set({ accessoriesVisible: solo.before, undoLabel: 'Restore accessories' });
    setSolo(null);
  };

  // ---------------- peek (hold): nothing goes in the undo history ----------------
  const peekStart = async (kind: 'acc' | 'clothes') => {
    if (!st || peek.current) return;
    if (kind === 'acc') {
      peek.current = { kind, before: visArray(st, (a) => a.visible) };
      await call('chara.set', { ids: [primary], accessoriesAll: false, noUndo: true });
    } else {
      peek.current = { kind, before: [...st.clothes].sort((a, b) => a.slot - b.slot).map((c) => c.state) };
      await call('chara.set', { ids: [primary], clothesAll: 3, noUndo: true });
    }
  };
  const peekEnd = async () => {
    const p = peek.current;
    if (!p) return;
    peek.current = null;
    await call('chara.set', { ids: [primary], ...(p.kind === 'acc' ? { accessoriesVisible: p.before } : { clothesStates: p.before }), noUndo: true });
    load();
  };

  if (primary == null) return <div className="empty">Select a character to dress.</div>;
  if (!st) return <div className="empty">Loading…</div>;

  return (
    <div className="panel-body outfit">
      <div className="section">
        <h3>
          Outfits
          <Help text="Outfits are Koikatsu's own outfit cards, kept in the game's outfit folder: the clothes and accessories, with what mods keep on the outfit. Saving here also keeps which accessories are hidden and what's half off, and puts that back with the card. Put a card on the selected characters and the outfit they're wearing now changes. Cards made here open in the character maker too." />
        </h3>
        {recent.length > 0 && (
          <div className="outfit-recent">
            {recent.map((c) => {
              const img = cardImg(c.path);
              return (
                <button key={c.path} className="outfit-card" onClick={() => apply(c)} title={`${c.name}\nClick to put it on`}>
                  {img ? <img src={img} loading="lazy" alt="" /> : <span className="mo-pose-ph" />}
                  <span>{c.name}</span>
                </button>
              );
            })}
          </div>
        )}
        <button className="btn solid" style={{ width: '100%' }} onClick={() => (loadCards(), setPicking(true))}>
          Choose an outfit…
        </button>
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input className="input" style={{ flex: 1, minWidth: 0 }} aria-label="Save this outfit as" placeholder="Save this outfit as…" value={saveName} onChange={(e) => setSaveName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
          <button className="btn primary" disabled={!saveName.trim()} onClick={save} title="Save what this character wears as an outfit card (with a picture from Studio's view)">
            Save
          </button>
        </div>
        {picking && <OutfitPicker cards={cards} onPick={apply} onClose={() => setPicking(false)} />}
      </div>

      <div className="section">
        <h3>Check clipping</h3>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn solid" style={{ flex: 1 }} onPointerDown={() => peekStart('acc')} onPointerUp={peekEnd} onPointerLeave={peekEnd} title="Hold to hide every accessory">
            Hold: no accessories
          </button>
          <button className="btn solid" style={{ flex: 1 }} onPointerDown={() => peekStart('clothes')} onPointerUp={peekEnd} onPointerLeave={peekEnd} title="Hold to take all clothes off">
            Hold: no clothes
          </button>
        </div>
      </div>

      <div className="section">
        <h3>
          Accessories <span className="spacer" />
          {!solo && st.accessories.length > 0 && (
            <>
              <button className="btn small" onClick={() => set({ accessoriesAll: true })} title="Show every accessory">
                All on
              </button>
              <button className="btn small" onClick={() => set({ accessoriesAll: false })} title="Hide every accessory">
                All off
              </button>
            </>
          )}
          {solo && (
            <button className="btn small on" onClick={soloOff} title="Show the accessories that were visible before">
              End solo
            </button>
          )}
        </h3>
        <input className="input" aria-label="Find an accessory" placeholder="Find an accessory…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: '100%', marginBottom: 6 }} />
        {groups.map(([area, items]) => {
          const anyOn = items.some((a) => a.visible);
          // many accessories: each area folds to one line ("8 of 10 shown") until opened
          const many = st.accessories.length > 12;
          const isOpen = !many || !!query.trim() || openAreas.has(area);
          return (
            <div key={area} className="outfit-group">
              <div className="outfit-group-head">
                {many && (
                  <button
                    className="toggle"
                    style={{ opacity: 1 }}
                    aria-expanded={isOpen}
                    title={isOpen ? 'Close' : 'Open'}
                    onClick={() =>
                      setOpenAreas((o) => {
                        const n = new Set(o);
                        if (n.has(area)) n.delete(area);
                        else n.add(area);
                        return n;
                      })
                    }
                  >
                    <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />
                  </button>
                )}
                <button className={`toggle eye ${anyOn ? '' : 'off'}`} title={anyOn ? `Hide all ${area.toLowerCase()} accessories` : `Show all ${area.toLowerCase()} accessories`} onClick={() => setGroup(items, !anyOn)}>
                  <Icon name={anyOn ? 'eye' : 'eyeOff'} size={13} />
                </button>
                <b>{area}</b>
                <small>{many ? `${items.filter((a) => a.visible).length} of ${items.length} shown` : items.length}</small>
              </div>
              {isOpen && items.map((a) => (
                <div key={a.slot} className={`outfit-acc ${a.visible ? '' : 'hidden'}`}>
                  <button className={`toggle eye ${a.visible ? '' : 'off'}`} onClick={() => set({ accessory: { slot: a.slot, visible: !a.visible } })} title={a.visible ? 'Hide' : 'Show'}>
                    <Icon name={a.visible ? 'eye' : 'eyeOff'} size={13} />
                  </button>
                  <span className="name" title={`Slot ${a.slot + 1} · ${a.parent}`}>
                    {displayName(a) || '(unnamed)'}
                  </span>
                  <button className={`btn small ${solo?.slot === a.slot ? 'on' : ''}`} onClick={() => (solo?.slot === a.slot ? soloOff() : soloOn(a.slot))} title="Show only this accessory">
                    Solo
                  </button>
                </div>
              ))}
            </div>
          );
        })}
        {!st.accessories.length && <div className="hint">No accessories in this outfit.</div>}
      </div>
    </div>
  );
}
