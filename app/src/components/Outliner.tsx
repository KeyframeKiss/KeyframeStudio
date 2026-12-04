import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, TypeIcon } from './Icon';
import { Popover } from './Shell';
import { AttachmentPanel } from './AttachmentPanel';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { ask } from './Dialogs';
import { addRoute, addSceneCamera, addSceneLight, call, displayName, duplicateObjects, groupObjects, lsSet, moveNodes, refreshScene, setNodeVisible, setNodesVisible, setWorkspace, showPanel, studioSelect, toast, useStore } from '../state/store';
import type { SceneNode } from '../bridge/types';

import { pressable } from '../lib/pressable';
import { openAnimations } from '../lib/animation';
type TypeKey = 'Char' | 'Item' | 'Light' | 'Folder' | 'Camera' | 'Route';
const TYPE_FILTERS: { key: TypeKey; label: string; title: string }[] = [
  { key: 'Char', label: '♀', title: 'Characters' },
  { key: 'Item', label: '◆', title: 'Items' },
  { key: 'Light', label: '☀', title: 'Lights' },
  { key: 'Folder', label: '▤', title: 'Folders' },
  { key: 'Camera', label: '◉', title: 'Cameras' },
  { key: 'Route', label: '↝', title: 'Routes' },
];
const typeKey = (t: string): TypeKey | null => (t === 'RoutePoint' ? 'Route' : (TYPE_FILTERS.find((f) => f.key === t)?.key ?? null));

/** What can be copied or grouped: real objects, not a route's points or a character's attach points. */
function copyable(ids: number[]) {
  const nodes = useStore.getState().nodes;
  return ids.filter((id) => id >= 0 && nodes[id] && nodes[id].type !== 'node' && nodes[id].type !== 'RoutePoint');
}

function lsBool(k: string, def: boolean) {
  try {
    const v = localStorage.getItem(k);
    return v == null ? def : v === '1';
  } catch {
    return def;
  }
}

export function Outliner() {
  const nodes = useStore((s) => s.nodes);
  const [attachmentId, setAttachmentId] = useState<number | null>(null);
  const roots = useStore((s) => s.roots);
  const selection = useStore((s) => s.studioSelection);
  const tracks = useStore((s) => s.tracks);
  useStore((s) => s.showEnglish);

  const [query, setQuery] = useState('');
  // Expanded (not collapsed) set: big scenes start fully collapsed and readable.
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [showAttach, setShowAttach] = useState(() => lsBool('studioex.outliner.attach', false));
  const [hideHidden, setHideHidden] = useState(() => lsBool('studioex.outliner.hideHidden', false));
  const [animatedOnly, setAnimatedOnly] = useState(false);
  const [follow, setFollow] = useState(() => lsBool('studioex.outliner.follow', true));
  const [types, setTypes] = useState<Set<TypeKey>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);

  const commitRename = async (ids: number[], name: string) => {
    setRenaming(null);
    const n = name.trim();
    if (!n) return;
    const r = await call<{ persists: boolean }>('scene.rename', { ids, name: n });
    if (r && !r.persists) toast('Renamed. Saving keeps it only with KK_TreeNodeNaming', 'info');
    refreshScene();
  };
  const anchor = useRef<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // drag across rows: the rows it would select (shown before it's let go)
  const [dragSel, setDragSel] = useState<number[] | null>(null);
  // dragging rows by their grip: where they'd go
  const [drop, setDrop] = useState<{ ids: number[]; target: number | null; place: 'before' | 'after' | 'inside' } | null>(null);
  const skipClick = useRef(false);

  // reset view state on scene change
  useEffect(() => {
    const reset = () => { setExpanded(new Set()); setAttachmentId(null); };
    window.addEventListener('studioex:scene-reset', reset);
    return () => window.removeEventListener('studioex:scene-reset', reset);
  }, []);

  const parentOf = useMemo(() => {
    const m = new Map<number, number>();
    for (const n of Object.values(nodes)) for (const c of n.children) m.set(c, n.id);
    return m;
  }, [nodes]);

  const animated = useMemo(() => {
    const m = new Map<number, number>();
    for (const t of tracks) if (t.oci >= 0) m.set(t.oci, (m.get(t.oci) ?? 0) + 1);
    return m;
  }, [tracks]);

  // Memoized "does this subtree contain a node passing pred" helper.
  const subtreeHas = (pred: (n: SceneNode) => boolean) => {
    const memo = new Map<number, boolean>();
    const visit = (id: number): boolean => {
      const hit = memo.get(id);
      if (hit !== undefined) return hit;
      const n = nodes[id];
      const r = !!n && (pred(n) || n.children.some(visit));
      memo.set(id, r);
      return r;
    };
    return visit;
  };

  const q = query.trim().toLowerCase();
  const filtering = !!q || types.size > 0 || animatedOnly;

  // Characters expose dozens of attach points ("Group: Hair" / "Part: Ponytail") as plain tree nodes:
  // only show those when something real hangs beneath them.
  const hasReal = useMemo(() => subtreeHas((n) => n.type !== 'node'), [nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  const matchesSelf = (n: SceneNode) =>
    (!q || `${n.name} ${n.nameEn ?? ''}`.toLowerCase().includes(q)) &&
    (types.size === 0 || (typeKey(n.type) !== null && types.has(typeKey(n.type)!))) &&
    (!animatedOnly || animated.has(n.id));
  const subtreeMatches = useMemo(() => subtreeHas(matchesSelf), [nodes, q, types, animatedOnly, animated]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows: { node: SceneNode; depth: number; hasKids: boolean; open: boolean }[] = [];
  const walk = (id: number, depth: number) => {
    const n = nodes[id];
    if (!n) return;
    if (n.type === 'node' && !showAttach && !hasReal(n.id)) return;
    if (hideHidden && !n.visible) return;
    if (filtering && !subtreeMatches(id)) return;
    const kids = n.children.filter((c) => nodes[c] && (showAttach || nodes[c].type !== 'node' || hasReal(c)));
    const open = filtering ? true : expanded.has(id);
    rows.push({ node: n, depth, hasKids: kids.length > 0, open });
    if (open) kids.forEach((c) => walk(c, depth + 1));
  };
  roots.forEach((r) => walk(r, 0));
  const visibleIds = rows.map((r) => r.node.id);
  const sel = new Set(selection);
  const shownSel = dragSel ? new Set(dragSel) : sel;

  // ---------- expansion helpers ----------
  const descendants = (id: number, out: number[] = []) => {
    for (const c of nodes[id]?.children ?? []) {
      out.push(c);
      descendants(c, out);
    }
    return out;
  };
  const setOpen = (ids: number[], open: boolean) =>
    setExpanded((e) => {
      const n = new Set(e);
      ids.forEach((id) => (open ? n.add(id) : n.delete(id)));
      return n;
    });
  const toggle = (id: number) => setOpen([id], !expanded.has(id));
  const expandAll = () => setExpanded(new Set(Object.values(nodes).filter((n) => n.children.length).map((n) => n.id)));
  const collapseAll = () => setExpanded(new Set());
  const reveal = (ids: number[], scroll = true) => {
    const anc: number[] = [];
    for (const id of ids) for (let p = parentOf.get(id); p !== undefined; p = parentOf.get(p)) anc.push(p);
    if (anc.some((a) => !expanded.has(a))) setOpen(anc, true);
    if (scroll && ids.length)
      requestAnimationFrame(() => bodyRef.current?.querySelector(`[data-id="${ids[0]}"]`)?.scrollIntoView({ block: 'nearest' }));
  };

  // Follow Studio's selection: expand ancestors and scroll to it.
  const selKey = selection.join(',');
  useEffect(() => {
    if (follow && selection.length) reveal(selection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey, follow]);

  // ---------- selection ----------
  const onRowClick = (e: React.MouseEvent, id: number) => {
    if (skipClick.current) {
      skipClick.current = false;
      return;
    }
    if (e.shiftKey && anchor.current != null) {
      const a = visibleIds.indexOf(anchor.current);
      const b = visibleIds.indexOf(id);
      if (a >= 0 && b >= 0) {
        studioSelect(visibleIds.slice(Math.min(a, b), Math.max(a, b) + 1));
        return;
      }
    }
    anchor.current = id;
    if (e.ctrlKey) {
      if (sel.has(id)) studioSelect(selection.filter((x) => x !== id));
      else studioSelect([id], true);
    } else studioSelect([id]);
  };

  /** Delete objects (asks first): what's inside a folder goes with it; projectors come back with Ctrl+Z, the rest can't. */
  const deleteObjects = async (ids: number[]) => {
    const real = ids.filter((id) => id >= 0 && nodes[id] && nodes[id].type !== 'node');
    if (!real.length) return;
    // each object counted once: one picked inside a picked folder is part of "inside", not counted again
    const within = new Set<number>();
    for (const id of real) for (const c of descendants(id)) if (nodes[c]?.type !== 'node') within.add(c);
    const top = real.filter((id) => !within.has(id));
    const inside = within.size;
    const what = top.length === 1 ? `“${displayName(nodes[top[0]])}”` : `${top.length} objects`;
    const ok = await ask(`${what}${inside ? ` and the ${inside} object${inside === 1 ? '' : 's'} inside` : ''} will be removed from the scene. Like Studio's own Delete, this can't be undone (projectors can).`, {
      title: `Delete ${what}?`,
      ok: 'Delete',
      danger: true,
    });
    if (!ok) return;
    const r = await call<{ deleted: number; undoable: boolean }>('object.delete', { ids: real });
    if (r) {
      toast(`Deleted ${r.deleted === 1 ? what : `${r.deleted} objects`}${r.undoable ? ' (Ctrl+Z brings it back)' : ''}`, 'done');
      refreshScene();
    }
  };

  /** What an action on a row works on: the whole selection when the row is part of it, else that row. Read fresh, not from the last render. */
  const targetsFor = (id: number) => {
    const now = useStore.getState().studioSelection;
    return now.includes(id) && now.length > 1 ? now : [id];
  };
  /** Hide them all if any is shown, else show them all. */
  const toggleVisible = (ids: number[]) => {
    const all = useStore.getState().nodes;
    const anyShown = ids.some((x) => all[x]?.visible);
    setNodesVisible(ids, !anyShown);
  };

  /** Alt+Up / Alt+Down: objects one step up or down among their siblings. */
  const nudge = (dir: -1 | 1) => nudgeIds(selection.filter((x) => x >= 0), dir);
  const nudgeIds = (ids: number[], dir: -1 | 1) => {
    if (!ids.length) return;
    const p = parentOf.get(ids[0]);
    if (ids.some((x) => parentOf.get(x) !== p)) return toast('Pick objects side by side to move them up or down', 'info');
    const sibs = (p != null ? nodes[p]?.children : roots) ?? [];
    const idx = ids.map((x) => sibs.indexOf(x)).filter((i) => i >= 0).sort((a, b) => a - b);
    if (!idx.length) return;
    const target = sibs[dir < 0 ? idx[0] - 1 : idx[idx.length - 1] + 1];
    if (target == null) return;
    void moveNodes(ids, target, dir < 0 ? 'before' : 'after');
  };

  // ---------- dragging: across rows to select, by the grip to move ----------
  const rowAt = (clientY: number): number | null => {
    const els = [...(bodyRef.current?.querySelectorAll<HTMLElement>('.tree-row[data-id]') ?? [])];
    if (!els.length) return null;
    for (const el of els) if (clientY < el.getBoundingClientRect().bottom) return Number(el.dataset.id);
    return Number(els[els.length - 1].dataset.id);
  };
  const autoScroll = (clientY: number) => {
    const body = bodyRef.current;
    if (!body) return;
    const r = body.getBoundingClientRect();
    if (clientY < r.top + 20) body.scrollTop -= Math.min(16, r.top + 20 - clientY);
    else if (clientY > r.bottom - 20) body.scrollTop += Math.min(16, clientY - (r.bottom - 20));
  };
  const canHold = (n: SceneNode | undefined) => !!n && (n.type === 'Folder' || n.type === 'Item' || n.type === 'Route' || n.type === 'node');

  /** Press on a row (or below the rows) and drag: the rows passed over get selected (Ctrl / Shift: added). */
  const startSelectDrag = (e: React.PointerEvent, fromId: number | null) => {
    if (e.button !== 0) return;
    const startY = e.clientY;
    const base = e.ctrlKey || e.shiftKey ? [...selection] : [];
    const first = fromId ?? rowAt(e.clientY);
    if (first == null) return;
    const order = visibleIds;
    let dragging = false;
    let last: number[] | null = null;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.abs(ev.clientY - startY) < 5) return;
      dragging = true;
      autoScroll(ev.clientY);
      const cur = rowAt(ev.clientY);
      const a = order.indexOf(first);
      const b = cur != null ? order.indexOf(cur) : a;
      if (a < 0 || b < 0) return;
      last = [...new Set([...base, ...order.slice(Math.min(a, b), Math.max(a, b) + 1)])];
      setDragSel(last);
    };
    const up = (ev: Event) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      // cancelled (the window lost the pointer): nothing changes
      if (ev.type !== 'pointerup') return setDragSel(null);
      if (dragging && last) {
        skipClick.current = fromId != null;
        window.setTimeout(() => (skipClick.current = false), 0);
        anchor.current = first;
        studioSelect(last);
        window.setTimeout(() => setDragSel(null), 150); // until Studio answers
      } else {
        setDragSel(null);
        if (fromId == null) studioSelect([]); // a click on empty space: nothing selected
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  };

  /** Drag a row by its grip: before or after another row, or into a folder or item (the middle of its row). */
  const startMoveDrag = (e: React.PointerEvent, id: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const ids = targetsFor(id).filter((x) => x >= 0);
    if (!ids.length) return;
    // not into itself or anything inside it
    const inside = new Set<number>(ids);
    for (const x of ids) for (const d of descendants(x)) inside.add(d);
    const startY = e.clientY;
    let dragging = false;
    let state: { target: number | null; place: 'before' | 'after' | 'inside' } = { target: null, place: 'after' };
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.abs(ev.clientY - startY) < 4) return;
      dragging = true;
      autoScroll(ev.clientY);
      const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('.tree-row[data-id]') ?? null;
      const tid = el ? Number(el.dataset.id) : null;
      if (el == null || tid == null || inside.has(tid)) state = { target: null, place: 'after' };
      else {
        const r = el.getBoundingClientRect();
        const f = (ev.clientY - r.top) / r.height;
        state = { target: tid, place: canHold(nodes[tid]) ? (f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'inside') : f < 0.5 ? 'before' : 'after' };
      }
      setDrop({ ids, ...state });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrop(null);
      if (!dragging || state.target == null) return;
      if (state.place === 'inside') setOpen([state.target], true);
      void moveNodes(ids, state.target, state.place);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const cur = selection.length ? selection[selection.length - 1] : null;
    const idx = cur != null ? visibleIds.indexOf(cur) : -1;
    const k = e.key;
    let handled = true;
    if ((k === 'ArrowUp' || k === 'ArrowDown') && e.altKey) nudge(k === 'ArrowUp' ? -1 : 1);
    else if (k === 'ArrowDown') {
      const next = visibleIds[Math.min(visibleIds.length - 1, idx + 1)];
      if (next != null) {
        studioSelect(e.shiftKey && cur != null ? [...selection, next] : [next]);
        anchor.current = next;
        reveal([next]);
      }
    } else if (k === 'ArrowUp') {
      const prev = visibleIds[Math.max(0, idx - 1)];
      if (prev != null) {
        studioSelect(e.shiftKey && cur != null ? [...selection, prev] : [prev]);
        anchor.current = prev;
        reveal([prev]);
      }
    } else if (k === 'ArrowRight' && cur != null) {
      if (e.shiftKey) setOpen([cur, ...descendants(cur)], true);
      else if (!expanded.has(cur) && nodes[cur]?.children.length) setOpen([cur], true);
      else {
        const first = nodes[cur]?.children.find((c) => visibleIds.includes(c));
        if (first != null) studioSelect([first]);
      }
    } else if (k === 'ArrowLeft' && cur != null) {
      if (e.shiftKey) setOpen([cur, ...descendants(cur)], false);
      else if (expanded.has(cur)) setOpen([cur], false);
      else {
        const p = parentOf.get(cur);
        if (p != null) {
          studioSelect([p]);
          reveal([p]);
        }
      }
    } else if (k === 'Home' && visibleIds.length) studioSelect([visibleIds[0]]);
    else if (k === 'End' && visibleIds.length) studioSelect([visibleIds[visibleIds.length - 1]]);
    else if (k === 'h' && cur != null) toggleVisible(selection);
    else if (k === 'F2' && cur != null && cur >= 0) setRenaming(cur);
    else if (k === 'Delete' && selection.length) void deleteObjects(selection);
    else if ((k === 'd' || k === 'D') && (e.ctrlKey || e.metaKey) && copyable(selection).length) void duplicateObjects(copyable(selection));
    else if ((k === 'g' || k === 'G') && (e.ctrlKey || e.metaKey) && copyable(selection).length) void groupObjects(copyable(selection));
    else if (k === '*' && cur != null) setOpen([cur, ...descendants(cur)], true);
    else if (k === 'Escape') studioSelect([]);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation(); // keep arrows from also stepping the timeline
    }
  };

  const contextMenu = (e: React.MouseEvent, n: SceneNode) => {
    e.preventDefault();
    // the whole selection when this row is part of it (read now: the last render may be behind)
    const now = useStore.getState().studioSelection;
    const many = now.includes(n.id) && now.length > 1;
    if (!now.includes(n.id)) studioSelect([n.id]);
    const ids = many ? now : [n.id];
    const real = ids.filter((id) => id >= 0 && nodes[id] && nodes[id].type !== 'node');
    const kids = [...new Set(ids.flatMap((id) => descendants(id)))].filter((id) => nodes[id]?.type !== 'node' && !ids.includes(id));
    const anyShown = ids.some((id) => nodes[id]?.visible);
    const items: MenuItem[] = [{ label: many ? `${ids.length} selected` : displayName(n), header: true }];
    if (!many && n.children.length) {
      items.push({ label: 'Expand all below', kbd: 'Shift →', action: () => setOpen([n.id, ...descendants(n.id)], true) });
      items.push({ label: 'Collapse all below', kbd: 'Shift ←', action: () => setOpen([n.id, ...descendants(n.id)], false) });
    }
    if (kids.length) items.push({ label: `Select children (${kids.length})`, action: () => studioSelect([...ids, ...kids]) });
    items.push({ sep: true });
    if (n.id >= 0) items.push({ label: many ? `Rename ${ids.length} objects… (numbered)` : 'Rename…', kbd: 'F2', action: () => setRenaming(n.id) });
    items.push({ label: many ? `${anyShown ? 'Hide' : 'Show'} ${ids.length} objects` : n.visible ? 'Hide' : 'Show', kbd: 'H', action: () => toggleVisible(ids) });
    items.push({
      label: many ? 'Show only these in the dope sheet' : 'Show only this in the dope sheet',
      action: () => {
        studioSelect(ids);
        useStore.setState({ filter: 'selected' });
        lsSet('studioex.filter', 'selected');
      },
    });
    if (!many && n.type === 'Item') items.push({ label: 'Attach to…', action: () => setAttachmentId(n.id) });
    const charas = ids.filter((id) => nodes[id]?.type === 'Char');
    if (charas.length) {
      items.push({ label: charas.length > 1 ? `Change animation (${charas.length} characters)…` : 'Change animation…', action: () => openAnimations(charas) });
      if (!many) items.push({ label: 'Open Character panel', action: () => showPanel('pose', 'character') });
    }
    items.push({
      label: 'Add animation track…',
      action: () => {
        if (useStore.getState().workspace !== 'animate' && useStore.getState().workspace !== 'shoot') setWorkspace('animate');
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('kf:add-track')), 50);
      },
    });
    if (real.length) {
      items.push({ sep: true });
      items.push({ label: 'Move up', kbd: 'Alt ↑', action: () => nudgeIds(real, -1) });
      items.push({ label: 'Move down', kbd: 'Alt ↓', action: () => nudgeIds(real, 1) });
    }
    const copies = copyable(real);
    if (copies.length) {
      items.push({ sep: true });
      items.push({ label: copies.length > 1 ? `Duplicate ${copies.length} objects` : 'Duplicate', kbd: 'Ctrl D', action: () => void duplicateObjects(copies) });
      items.push({ label: copies.length > 1 ? `Group ${copies.length} objects into a folder` : 'Put in a new folder', kbd: 'Ctrl G', action: () => void groupObjects(copies) });
    }
    items.push({ sep: true });
    items.push({ label: many ? 'Copy names' : 'Copy name', action: () => navigator.clipboard?.writeText(ids.map((id) => (nodes[id] ? displayName(nodes[id]) : '')).filter(Boolean).join('\n')) });
    if (real.length) items.push({ label: real.length > 1 ? `Delete ${real.length} objects…` : 'Delete…', kbd: 'Del', danger: true, action: () => void deleteObjects(real) });
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const toggleType = (t: TypeKey, solo: boolean) =>
    setTypes((cur) => {
      if (solo) return cur.size === 1 && cur.has(t) ? new Set() : new Set([t]);
      const n = new Set(cur);
      if (n.has(t)) n.delete(t);
      else n.add(t);
      return n;
    });

  const flip = (key: string, v: boolean, setter: (b: boolean) => void) => {
    setter(v);
    lsSet(key, v ? '1' : '0');
  };

  const total = Object.values(nodes).filter((n) => n.type !== 'node').length;
  const typeCounts = useMemo(() => {
    const c: Partial<Record<TypeKey, number>> = {};
    for (const n of Object.values(nodes)) {
      const k = typeKey(n.type);
      if (k) c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [nodes]);
  const activeFilters = types.size + (animatedOnly ? 1 : 0);
  const clearFilters = () => {
    setTypes(new Set());
    setAnimatedOnly(false);
  };

  return (
    <>
      <div className="outliner-head">
        <div className="outliner-search">
          <input className="input search" placeholder="Filter objects…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
          <Popover
            align="right"
            placement="down"
            width={240}
            trigger={(open, toggle) => (
              <button className={`btn icon filter-btn ${open || activeFilters > 0 ? 'on' : ''}`} onClick={toggle} title="Filter by type, animated only, view options">
                <Icon name="funnel" size={13} />
                {activeFilters > 0 && <span className="filter-badge">{activeFilters}</span>}
              </button>
            )}
          >
            <div className="filter-menu">
              <div className="menu-label">Show only</div>
              {TYPE_FILTERS.map((f) => (
                <label key={f.key} className="filter-row" title="Alt+click: only this type">
                  <input type="checkbox" checked={types.has(f.key)} onChange={(e) => toggleType(f.key, (e.nativeEvent as MouseEvent).altKey === true)} />
                  <TypeIcon type={f.key} sex={1} />
                  <span>{f.title}</span>
                  <small>{typeCounts[f.key] ?? 0}</small>
                </label>
              ))}
              <label className="filter-row">
                <input type="checkbox" checked={animatedOnly} onChange={(e) => setAnimatedOnly(e.target.checked)} />
                <span className="type-icon" style={{ color: 'var(--accent)' }}>◆</span>
                <span>Animated</span>
                <small>{animated.size}</small>
              </label>
              <div className="menu-sep" />
              <div className="menu-label">View</div>
              <label className="filter-row">
                <input type="checkbox" checked={hideHidden} onChange={(e) => flip('studioex.outliner.hideHidden', e.target.checked, setHideHidden)} />
                <span>Hide objects hidden in Studio</span>
              </label>
              <label className="filter-row" title="Character attach points (Group/Part nodes) with nothing attached">
                <input type="checkbox" checked={showAttach} onChange={(e) => flip('studioex.outliner.attach', e.target.checked, setShowAttach)} />
                <span>Show empty attach points</span>
              </label>
              <div className="menu-sep" />
              <div className="filter-actions">
                <button className="btn small" onClick={expandAll}>
                  Expand all
                </button>
                <button className="btn small" onClick={collapseAll}>
                  Collapse all
                </button>
                <span style={{ flex: 1 }} />
                <button className="btn small" disabled={!activeFilters} onClick={clearFilters}>
                  Clear
                </button>
              </div>
            </div>
          </Popover>
          <Popover
            align="right"
            placement="down"
            width={220}
            trigger={(open, toggle) => (
              <button className={`btn icon ${open ? 'on' : ''}`} onClick={toggle} title="Add a light, a camera, a folder or a route" aria-label="Add">
                <Icon name="plus" size={13} />
              </button>
            )}
          >
            {(close) => (
              <div className="filter-menu">
                <div className="menu-label">Add to the scene</div>
                <button className="menu-item" onClick={() => (close(), void addSceneLight('spot'))} title="Where the camera is, shining where it looks">
                  Spot light
                </button>
                <button className="menu-item" onClick={() => (close(), void addSceneLight('point'))} title="A little above what the camera looks at">
                  Point light
                </button>
                <button className="menu-item" onClick={() => (close(), void addSceneLight('sun'))} title="Light from one direction over everything, from where the camera looks">
                  Sun light
                </button>
                <button className="menu-item" onClick={() => (close(), void addSceneCamera())} title="One of Studio's cameras, where the view is now">
                  Camera
                </button>
                <button className="menu-item" onClick={() => (close(), void groupObjects([]))} title="An empty folder (Ctrl+G puts the selected objects in a new one)">
                  Folder
                </button>
                <button className="menu-item" onClick={() => (close(), void addRoute())} title="A path that what you put in it travels along">
                  Route
                </button>
              </div>
            )}
          </Popover>
          <button
            className={`btn icon ${follow ? 'on' : ''}`}
            title={follow ? 'Following the selection made in Studio (click to stop)' : 'Follow the selection made in Studio: expand and scroll to it'}
            onClick={() => {
              flip('studioex.outliner.follow', !follow, setFollow);
              if (!follow && selection.length) reveal(selection);
            }}
          >
            <Icon name="target" size={13} />
          </button>
        </div>
        {(types.size > 0 || animatedOnly) && (
          <div className="filter-chips">
            {TYPE_FILTERS.filter((f) => types.has(f.key)).map((f) => (
              <button key={f.key} className="filter-chip" onClick={() => toggleType(f.key, false)} title="Remove this filter">
                <TypeIcon type={f.key} sex={1} /> {f.title} <span>×</span>
              </button>
            ))}
            {animatedOnly && (
              <button className="filter-chip" onClick={() => setAnimatedOnly(false)} title="Remove this filter">
                ◆ Animated <span>×</span>
              </button>
            )}
          </div>
        )}
      </div>
      <div
        className="panel-body outliner-body"
        ref={bodyRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          // the scrollbar: just scrolling
          const body = e.currentTarget.getBoundingClientRect();
          if (e.clientX >= body.left + e.currentTarget.clientLeft + e.currentTarget.clientWidth) return;
          // below the rows: drag to select from the last one, a click lets go of the selection
          if (!(e.target as HTMLElement).closest('.tree-row') && (e.target as HTMLElement).closest('.tree, .outliner-body') && rows.length) startSelectDrag(e, null);
        }}
      >
        {rows.length === 0 ? (
          <div className="empty">
            <strong>{roots.length ? 'No matches' : 'Empty scene'}</strong>
            {roots.length ? 'Try a different filter.' : 'Add characters or items in Studio — they show up here.'}
          </div>
        ) : (
          <div className="tree">
            {rows.map(({ node, depth, hasKids, open }) => {
              const count = animated.get(node.id);
              const dim = filtering && !matchesSelf(node);
              return (
                <div {...pressable}
                  key={node.id}
                  data-id={node.id}
                  className={`tree-row ${shownSel.has(node.id) ? 'selected' : ''} ${node.visible ? '' : 'hidden'} ${drop?.ids.includes(node.id) ? 'moving' : ''} ${drop?.target === node.id ? `drop-${drop.place}` : ''}`}
                  style={{ paddingLeft: 6 + depth * 14, opacity: drop?.ids.includes(node.id) ? 0.45 : dim ? 0.55 : 1 }}
                  onClick={(e) => onRowClick(e, node.id)}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('.chev, .eye, .grip, input')) return;
                    startSelectDrag(e, node.id);
                  }}
                  onDoubleClick={() => hasKids && toggle(node.id)}
                  onContextMenu={(e) => contextMenu(e, node)}
                  title={node.nameEn ? `${node.name}\n${node.nameEn}` : node.name}
                >
                  <span
                    {...pressable}
                    aria-label={open ? 'Close' : 'Open'}
                    className="chev"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.shiftKey || e.altKey) setOpen([node.id, ...descendants(node.id)], !open);
                      else toggle(node.id);
                    }}
                    title="Shift/Alt+click: expand or collapse the whole branch"
                  >
                    {hasKids && <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />}
                  </span>
                  <TypeIcon type={node.type} sex={node.sex} />
                  {renaming === node.id ? (
                    <input
                      className="input"
                      style={{ height: 20, flex: 1, minWidth: 0 }}
                      autoFocus
                      defaultValue={node.name}
                      onFocus={(e) => e.target.select()}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={(e) => {
                        const ids = sel.has(node.id) && selection.length > 1 ? selection.filter((x) => x >= 0) : [node.id];
                        if (e.target.value.trim() !== node.name) commitRename(ids, e.target.value);
                        else setRenaming(null);
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        if (e.key === 'Escape') {
                          // Unmounting a focused input can fire blur: restore the name first so it can't commit.
                          (e.target as HTMLInputElement).value = node.name;
                          setRenaming(null);
                        }
                      }}
                    />
                  ) : (
                    <span
                      className="name"
                      onDoubleClick={(e) => {
                        if (node.id < 0) return;
                        e.stopPropagation();
                        setRenaming(node.id);
                      }}
                    >
                      {displayName(node)}
                    </span>
                  )}
                  {hasKids && !open && <span className="sub">{node.children.length}</span>}
                  {count ? <span className="sub" title={`${count} animated track(s)`}>◆{count}</span> : null}
                  {node.id >= 0 && node.type !== 'RoutePoint' && (
                    <span className="grip" title="Drag to move: between rows, or onto a folder or item to put it inside" onPointerDown={(e) => startMoveDrag(e, node.id)} onClick={(e) => e.stopPropagation()}>
                      <Icon name="grip" size={12} />
                    </span>
                  )}
                  <span
                    {...pressable}
                    aria-label={node.visible ? 'Hide' : 'Show'}
                    className={`toggle eye ${node.visible ? '' : 'off'}`}
                    title={node.visible ? 'Hide (the selection too, when this one is in it)' : 'Show (the selection too, when this one is in it)'}
                    onClick={(e) => {
                      e.stopPropagation();
                      const ids = targetsFor(node.id);
                      if (ids.length > 1) setNodesVisible(ids, !node.visible);
                      else setNodeVisible(node.id, !node.visible);
                    }}
                  >
                    <Icon name={node.visible ? 'eye' : 'eyeOff'} size={14} />
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="hint" style={{ padding: '4px 10px 6px', margin: 0, borderTop: '1px solid var(--line-soft)', display: 'flex', gap: 8 }}>
        <span>
          {selection.length ? `${selection.length} selected · ` : ''}
          {rows.length} shown / {total} objects
        </span>
        <span className="spacer" style={{ flex: 1 }} />
        <span title="Drag across rows to select · drag a row's grip to move it (onto a folder or item: inside) · Keyboard: ↑↓ select · Alt+↑↓ move up / down · ←→ collapse/expand · Shift+→ expand branch · H hide · Ctrl+D duplicate · Ctrl+G group into a folder · Esc deselect">⌨ ↑↓←→</span>
      </div>
      {attachmentId !== null && nodes[attachmentId]?.type === 'Item' && (
        <AttachmentDialog key={attachmentId} id={attachmentId} name={displayName(nodes[attachmentId])} close={() => {
          setAttachmentId(null);
          window.dispatchEvent(new CustomEvent('kf:attachment-dialog-closed', { detail: attachmentId }));
        }} />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  );
}


function AttachmentDialog({ id, name, close }: { id: number; name: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className="dialog attachment-dialog" aria-label={`Attach ${name}`}
      onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
      <h2>Attach {name}</h2>
      <AttachmentPanel id={id} focusSearch />
      <button className="btn" onClick={close}>Done</button>
    </dialog>
  );
}
