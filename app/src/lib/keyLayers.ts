// The timeline above single keys: clips (a folder's keys as one piece), edits on top of a motion, and how much each
// key moves (the shape inside the bars).
import { create } from 'zustand';
import { bridge } from '../bridge/client';
import type { WireGroup, WireTrack } from '../bridge/types';
import { call, editTimeline, toast, useStore } from '../state/store';
import { setSeq, useMotion, type Seq } from './motionSeq';

export interface KeyEdit {
  id: string;
  oci: number;
  name: string;
  on: boolean;
  strength: number;
  start: number;
  end: number;
  in: number;
  out: number;
  tracks: number[];
  bones: string[];
}

interface LayersState {
  edits: KeyEdit[];
  /** the picked edit */
  sel: string | null;
  /** keying goes on top of the motion */
  onTop: boolean;
  /** track → how much it moves after each key, 0-9 a-z */
  activity: Record<number, string>;
}
export const useLayers = create<LayersState>(() => ({ edits: [], sel: null, onTop: false, activity: {} }));

const can = (cmd: string) => !!useStore.getState().hello?.commands.includes(cmd);

// ---- edits on top

export async function refreshEdits() {
  if (!can('timeline.edits')) return;
  const edits = await bridge.request<KeyEdit[]>('timeline.edits').catch(() => null);
  if (edits) useLayers.setState((s) => ({ edits, sel: edits.some((e) => e.id === s.sel) ? s.sel : null }));
}

export async function setOnTop(on: boolean) {
  const r = await call<{ on: boolean }>('timeline.editMode', { on });
  if (r) useLayers.setState({ onTop: r.on });
}

/** Change an edit: shown at once, then made by Studio (one undo step). */
export async function setEdit(id: string, p: Partial<Pick<KeyEdit, 'start' | 'end' | 'in' | 'out' | 'strength' | 'on' | 'name'>>) {
  useLayers.setState((s) => ({ edits: s.edits.map((e) => (e.id === id ? { ...e, ...p } : e)) }));
  await editTimeline('timeline.editSet', { id, ...p });
  await refreshEdits();
}
export async function deleteEdit(id: string) {
  await editTimeline('timeline.editDelete', { ids: [id] });
  await refreshEdits();
}
export async function mergeEdit(id: string) {
  await editTimeline('timeline.editMerge', { ids: [id] });
  await refreshEdits();
}

// ---- clips

/** Every track in a folder, folders inside it included. */
export function folderTracks(gid: number, groups: WireGroup[], tracks: WireTrack[]): WireTrack[] {
  const ids = new Set([gid]);
  for (let n = 0; n !== ids.size; ) {
    n = ids.size;
    for (const g of groups) if (ids.has(g.parent)) ids.add(g.id);
  }
  return tracks.filter((t) => ids.has(t.group));
}

/** The character whose Motion builder motion this folder is, or null. */
export function motionOf(label: string, tracks: WireTrack[]): number | null {
  const oci = tracks[0]?.oci;
  if (oci === undefined || !label.startsWith('Motion: ') || tracks.some((t) => t.oci !== oci)) return null;
  return useMotion.getState().seqs[oci]?.blocks.length ? oci : null;
}

/** Move and stretch a clip: its first key goes to `start`, its length is multiplied by `scale`. */
export async function mapClip(label: string, tracks: WireTrack[], from: number, start: number, scale: number) {
  const oci = motionOf(label, tracks);
  if (oci !== null) {
    // the Motion builder's: its blocks move, and it builds the keys again
    const seq = useMotion.getState().seqs[oci];
    const at = (t: number) => Math.max(0, start + (t - from) * scale);
    const next: Seq = {
      ...seq,
      blocks: seq.blocks.map((b) => ({ ...b, start: at(b.start), len: b.len * scale, blend: b.blend * scale, ...(b.kind === 'pose' ? {} : { speed: (b.speed ?? 1) / scale }) })),
    };
    if (scale !== 1 && next.blocks.some((b) => b.kind !== 'pose' && (b.speed! < 0.05 || b.speed! > 10))) return toast('Too much of a stretch', 'error');
    return setSeq(oci, next, scale === 1 ? 'Move motion' : 'Stretch motion', { from, start, scale });
  }
  await editTimeline('timeline.clipMap', { tracks: tracks.map((t) => t.id), pivot: from, scale, dt: start - from });
}
export const cutClip = (tracks: WireTrack[], p: { from?: number; to?: number }) => editTimeline('timeline.clipCut', { tracks: tracks.map((t) => t.id), ...p });
export const repeatClip = (tracks: WireTrack[], times: number) => editTimeline('timeline.clipRepeat', { tracks: tracks.map((t) => t.id), times });

// ---- how much each key moves

/** Tracks with fewer keys than this never show as a bar worth a shape. */
const BUSY = 12;
let timer = 0;

/** Read again a moment after the tracks changed. */
function scheduleActivity() {
  window.clearTimeout(timer);
  timer = window.setTimeout(async () => {
    if (!can('timeline.activity')) return;
    const ids = useStore.getState().tracks.filter((t) => t.keys.length >= BUSY).map((t) => t.id);
    const got = ids.length ? await bridge.request<Record<number, string>>('timeline.activity', { tracks: ids }).catch(() => null) : {};
    if (got) useLayers.setState({ activity: got });
  }, 500);
}

let listening = false;
export function listenLayers() {
  if (listening) return;
  listening = true;
  let editsTimer = 0;
  const soon = () => {
    window.clearTimeout(editsTimer);
    editsTimer = window.setTimeout(refreshEdits, 60);
  };
  bridge.on('edits.changed', soon);
  const onHello = () => {
    if (can('timeline.editMode')) void bridge.request<{ on: boolean }>('timeline.editMode', {}).then((r) => useLayers.setState({ onTop: r.on })).catch(() => {});
    soon();
  };
  useStore.subscribe((s, was) => {
    if (s.hello !== was.hello) onHello();
    if (s.tracks === was.tracks) return;
    scheduleActivity();
    soon(); // a loaded scene's tracks arrive after its edits
  });
  onHello();
  scheduleActivity();
}
