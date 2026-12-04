import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bridge } from '../../bridge/client';
import { Euler, MathUtils, Quaternion } from 'three';
import { displayName, editTimeline, liveTime, toast, useStore } from '../../state/store';
import { DragNumber, RangeNumber } from '../DragNumber';
import { CURL_SHARE, FINGER_NAMES, canonical, restOf, wrap, GRIPS, JOINT_BY_NAME, REGIONS, mirrorAngles, mirrorName, shown, store, type JointDef, type RegionId } from '../../lib/poseJoints';
import { EmptyState, NumRow, SwitchCard } from '../EditorBits';
import { Help } from '../Help';
import { Icon } from '../Icon';
import { PosePicker } from '../motion/PosePicker';
import { PoseFigure, type FigFrame, type FigMode, type FigTarget, type FigView } from './PoseFigure';
import { JointLane } from './JointLane';

/**
 * Character › Posing › Pose: the character as a stand-in figure in its own 3D view, its joints by body region, and
 * one editor for the picked joint — Bend, Raise, Twist… in degrees, live in Studio. Picking here or in Studio's
 * view picks the same joint in both.
 */

type Mode = 'ik' | 'fk' | 'anim';
type Limb = 'body' | 'legR' | 'legL' | 'armR' | 'armL';

interface RigJoint {
  name: string;
  index: number;
  label: string;
  part: string;
  parent: number;
  pos: number[];
  rot: number[];
  local: number[];
}
interface RigTarget {
  index: number;
  name: string;
  limb: string;
  pos: number[];
}
interface Rig {
  id: number;
  name: string;
  root: { pos: number[]; rot: number[] };
  joints: RigJoint[];
  targets: RigTarget[];
}
interface SavedPose {
  name: string;
  path: string;
  folder?: string;
}

/** A target in words: "Left hand target", "Hips target". */
function targetWords(name: string): string {
  const m = /^c[fm]_t_([a-z]+)(?:_([LR]))?$/i.exec(name);
  if (!m) return name;
  const part: Record<string, string> = { hips: 'Hips', shoulder: 'Shoulder', elbo: 'Elbow', elbow: 'Elbow', hand: 'Hand', waist: 'Thigh', knee: 'Knee', leg: 'Foot', foot: 'Foot' };
  const word = part[m[1].toLowerCase()] ?? m[1];
  return `${m[2] === 'L' ? 'Left ' : m[2] === 'R' ? 'Right ' : ''}${m[2] ? word.toLowerCase() : word} target`;
}

/** The target that places a joint when its limb is posed by targets (Koikatsu's targets: hips, shoulder, elbow, hand, thigh, knee, foot). */
function targetOf(joint: string): string | null {
  const m = /^cf_j_(.+?)(?:_([LR]))?$/.exec(joint);
  if (!m) return null;
  const s = m[2] ? `_${m[2]}` : '';
  const part = m[1];
  if (part === 'hips' || part === 'waist01' || /^spine/.test(part)) return 'cf_t_hips';
  if (part === 'shoulder' || part === 'arm00') return `cf_t_shoulder${s}`;
  if (part === 'forearm01') return `cf_t_elbo${s}`;
  if (part === 'hand') return `cf_t_hand${s}`;
  if (part === 'thigh00') return `cf_t_waist${s}`;
  if (part === 'leg01') return `cf_t_knee${s}`;
  if (part === 'leg03' || part === 'foot' || part === 'toes') return `cf_t_leg${s}`;
  return null;
}

/** Remembered on/off switches. */
function useFlag(key: string, initial = false): [boolean, (v: boolean) => void] {
  const [v, set] = useState(() => {
    try {
      const x = localStorage.getItem(key);
      return x == null ? initial : x === '1';
    } catch {
      return initial;
    }
  });
  return [
    v,
    (n: boolean) => {
      set(n);
      try {
        localStorage.setItem(key, n ? '1' : '0');
      } catch {
        /* not remembered */
      }
    },
  ];
}

/** Three angles (Unity's order) as a turn, and back. */
const toQ = (e: number[]) => new Quaternion().setFromEuler(new Euler(MathUtils.degToRad(e[0]), MathUtils.degToRad(e[1]), MathUtils.degToRad(e[2]), 'YXZ'));
const fromQ = (q: Quaternion) => {
  const e = new Euler().setFromQuaternion(q, 'YXZ');
  return [e.x, e.y, e.z].map((r) => Math.round(MathUtils.radToDeg(r) * 100) / 100);
};

export interface PoseEditorProps {
  id: number;
  limbs: { limb: Limb; mode: Mode }[];
  fkExtras: { part: string; on: boolean }[];
  setMode: (limb: Limb | null, mode: Mode) => void;
  /** a part posed by its joints or not (neck, fingers, hair…) */
  setExtra: (part: string, on: boolean) => void;
  /** posing switched (FK / IK taken over): read the modes again */
  onPosingChanged: () => void;
}

/** Studio's ready-made hand shapes, per hand (0 left, 1 right): what the fingers do while they aren't posed by joints. */
type HandShapes = { ptn: number; options: { name: string; nameEn?: string; no: number }[] }[];

const REGION_LIMB: Partial<Record<RegionId, Limb>> = { armR: 'armR', armL: 'armL', legR: 'legR', legL: 'legL', back: 'body' };
const REGION_EXTRA: Partial<Record<RegionId, string>> = { head: 'neck', handR: 'handR', handL: 'handL' };
const MODE_WORD: Record<Mode, string> = { fk: 'Joints', ik: 'Target', anim: 'Animation' };

/** A joint in words: "Right knee", "Upper back" (one the editor doesn't list: its own name, tidied). */
function jointWords(name: string): string {
  const d = JOINT_BY_NAME[name];
  if (!d) return name.replace(/^c[fm]_[jJ]_/, '').replace(/_/g, ' ');
  return d.side ? `${d.side === 'R' ? 'Right' : 'Left'} ${d.label[0].toLowerCase()}${d.label.slice(1)}` : d.label;
}

/** Parse the bridge's feed into the figure's frame and each joint's angles. */
function parseFrame(n: number, t: number, f: number[]): { frame: FigFrame; local: number[][] } {
  const pos: number[][] = [], rot: number[][] = [], local: number[][] = [], targets: number[][] = [];
  for (let i = 0; i < n; i++) {
    const o = 7 + i * 10;
    pos.push([f[o], f[o + 1], f[o + 2]]);
    rot.push([f[o + 3], f[o + 4], f[o + 5], f[o + 6]]);
    local.push([f[o + 7], f[o + 8], f[o + 9]]);
  }
  for (let k = 0; k < t; k++) {
    const o = 7 + n * 10 + k * 3;
    targets.push([f[o], f[o + 1], f[o + 2]]);
  }
  return { frame: { root: { pos: [f[0], f[1], f[2]], rot: [f[3], f[4], f[5], f[6]] }, pos, rot, targets }, local };
}

/** The same skeleton (joints and targets by name, in order): the figure keeps its parts and its camera. */
function sameRig(a: Rig, b: Rig): boolean {
  const at = a.targets ?? [], bt = b.targets ?? [];
  return (
    a.joints.length === b.joints.length &&
    a.joints.every((j, i) => j.name === b.joints[i].name && j.parent === b.joints[i].parent && j.index === b.joints[i].index) &&
    at.length === bt.length &&
    at.every((t, i) => t.name === bt[i].name && t.index === bt[i].index && t.limb === bt[i].limb)
  );
}

export function PoseEditor(props: PoseEditorProps) {
  const { id } = props;
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const [rig, setRig] = useState<Rig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<FigFrame | null>(null);
  const [local, setLocal] = useState<number[][]>([]);
  const [picked, setPickedState] = useState<string | null>(() => {
    try {
      return localStorage.getItem('kf.pose.pick');
    } catch {
      return null;
    }
  });
  const [view, setView] = useState<{ v: FigView; n: number }>({ v: 'front', n: 0 });
  const [focus, setFocus] = useState<{ name: string; n: number } | null>(null);
  const [openRegions, setOpenRegions] = useState<Set<RegionId>>(() => new Set(['armR', 'armL', 'back', 'head']));
  const [mirrorLive, setMirrorLive] = useFlag('kf.pose.mirror');
  const [limits, setLimits] = useFlag('kf.pose.limits');
  /** The finger shown in the Fingers card when the wrist is picked (a picked finger shows itself). */
  const [fingerSel, setFingerSel] = useState<(typeof FINGER_NAMES)[number]>('index');
  // Studio's hand shapes, read again when the character or how its fingers are posed changes
  const [handShapes, setHandShapes] = useState<HandShapes | null>(null);
  const handsRev = useStore((s) => s.revision); // undo / redo / scene changes: read again
  const [handsAgain, setHandsAgain] = useState(0);
  const fingersKey = props.fkExtras.filter((x) => x.part === 'handL' || x.part === 'handR').map((x) => `${x.part}${x.on}`).join();
  useEffect(() => {
    let live = true;
    bridge
      .request<{ hands: HandShapes }>('chara.get', { id })
      .then((c) => live && setHandShapes(c.hands))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, fingersKey, handsRev, handsAgain]);
  const setHandShape = (side: 0 | 1, no: number) => {
    setHandShapes((h) => (h ? h.map((x, i) => (i === side ? { ...x, ptn: no } : x)) : h));
    bridge.request('chara.set', { ids: [id], [side === 0 ? 'handLeft' : 'handRight']: no, undoLabel: 'Hand shape' }).catch((e) => (toast(String(e?.message ?? e), 'error'), setHandsAgain((n) => n + 1)));
  };
  /** Joints turned along with the picked one (Ctrl- or Shift-clicked): the same change in body terms. */
  const [group, setGroup] = useState<string[]>([]);
  /** Each joint's Timeline turn track, where it has one (its keys in the lane under the figure). */
  const [jointTracks, setJointTracks] = useState<Record<string, number>>({});
  const tracks = useStore((s) => s.tracks);
  const peRef = useRef<HTMLDivElement>(null);

  // ---- the rig, and the live feed while the editor is open
  const loadRig = useCallback(() => {
    bridge.request<Rig>('pose.rig', { id }).then((r) => {
      // the same joints (a key set, a pose applied): keep the rig, so the figure isn't rebuilt or reframed
      setRig((old) => (old && sameRig(old, r) ? old : r));
      setError(null);
      setFrame({ root: r.root, pos: r.joints.map((j) => j.pos), rot: r.joints.map((j) => j.rot), targets: (r.targets ?? []).map((t) => t.pos) });
      setLocal(r.joints.map((j) => j.local));
    }, () => {});
  }, [id]);
  useEffect(() => {
    if (status !== 'open') return;
    bridge.request<Rig>('pose.rig', { id }).then(
      (r) => {
        setRig(r);
        setError(null);
        setFrame({ root: r.root, pos: r.joints.map((j) => j.pos), rot: r.joints.map((j) => j.rot), targets: (r.targets ?? []).map((t) => t.pos) });
        setLocal(r.joints.map((j) => j.local));
      },
      (e) => setError(String(e?.message ?? e)),
    );
    bridge.request('pose.watch', { id, on: true }).catch(() => {});
    const off = bridge.on('pose.frame', (d) => {
      const m = d as { id: number; n: number; t?: number; f: number[] };
      if (m.id !== id) return;
      const p = parseFrame(m.n, m.t ?? 0, m.f);
      setFrame(p.frame);
      setLocal(p.local);
    });
    return () => {
      off();
      bridge.request('pose.watch', { on: false }).catch(() => {});
    };
  }, [id, status]);
  // a pose applied, the body changed, a character swapped: the joints may differ
  useEffect(() => {
    if (status === 'open' && rig) loadRig();
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- which joints have keys (their tracks), again whenever tracks come or go
  const trackCount = tracks.length;
  useEffect(() => {
    if (status !== 'open' || !rig) return;
    bridge.request<Record<string, number>>('timeline.jointTracks', { id }).then(setJointTracks, () => setJointTracks({}));
  }, [id, status, rig, trackCount]);

  // ---- picking, in step with Studio's handles
  const setPicked = useCallback(
    (name: string | null, tell = true) => {
      setPickedState(name);
      try {
        if (name) localStorage.setItem('kf.pose.pick', name);
      } catch {
        /* not remembered */
      }
      if (name) setGroup((g) => (g.includes(name) ? g.filter((x) => x !== name) : g));
      const j = name && rig ? rig.joints.find((x) => x.name === name) : null;
      if (tell && j) bridge.request('gizmo.target', { kind: 'bone', id, index: j.index }).catch(() => {});
    },
    [rig, id],
  );
  useEffect(
    () =>
      bridge.on('gizmo.target', (t) => {
        const g = t as { kind: string; id: number; index: number } | null;
        if (!g || g.kind !== 'bone' || g.id !== id || !rig) return;
        const j = rig.joints.find((x) => x.index === g.index);
        if (j && JOINT_BY_NAME[j.name]) setPicked(j.name, false);
      }),
    [rig, id, setPicked],
  );

  // ---- how each joint is posed (its colour, and the editor's switch)
  const limbMode = (l: Limb): Mode => props.limbs.find((x) => x.limb === l)?.mode ?? 'anim';
  const extraOn = (part: string) => !!props.fkExtras.find((x) => x.part === part)?.on;
  const regionMode = useCallback(
    (r: RegionId): Mode => {
      const l = REGION_LIMB[r];
      if (l) return limbMode(l);
      const x = REGION_EXTRA[r];
      return x && extraOn(x) ? 'fk' : 'anim';
    },
    [props.limbs, props.fkExtras], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const modeOf = useCallback((name: string): FigMode => (JOINT_BY_NAME[name] ? regionMode(JOINT_BY_NAME[name].region) : 'anim'), [regionMode]);

  // ---- turning joints: at most once a frame, one undo step per drag
  const pending = useRef<Record<string, number[]>>({});
  const raf = useRef(0);
  const dragKey = useRef<string | null>(null);
  const newKey = () => (dragKey.current = `pe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const flush = () => {
    raf.current = 0;
    const joints = pending.current;
    pending.current = {};
    if (!Object.keys(joints).length) return;
    bridge.request('pose.rotate', { id, joints, drag: dragKey.current ?? newKey(), label: 'Pose' }).catch((e) => toast(String(e?.message ?? e), 'error'));
  };
  /** Within the joint's natural range (its sliders' sweep), when that's switched on. */
  const limit = (name: string, r: number[]) => {
    const d = JOINT_BY_NAME[name];
    if (!limits || !d) return r;
    let out = r;
    for (const a of d.axes) {
      const v = shown(out, a, restOf(name));
      const c = Math.min(a.max, Math.max(a.min, v));
      if (c !== v) out = store(out, a, c, restOf(name));
    }
    return out;
  };
  /**
   * One joint changed while others are picked with it: each of them gets the same change in body terms (Bend, Raise,
   * Twist… by name), so both shoulders raise together and a chain bends as one.
   */
  const together = (given: Record<string, number[]>) => {
    const names = Object.keys(given);
    if (!group.length || !picked || names.length !== 1 || names[0] !== picked) return given;
    const d = JOINT_BY_NAME[picked];
    if (!d) return given;
    const from = anglesOf(picked), to = given[picked];
    const deltas = d.axes.map((a) => ({ label: a.label, axis: a.axis, v: wrap(shown(to, a, restOf(picked)) - shown(from, a, restOf(picked))) }));
    const out = { ...given };
    for (const n of group) {
      const dn = JOINT_BY_NAME[n];
      if (!dn || !indexOf.has(n)) continue;
      let e = anglesOf(n);
      for (const dl of deltas) {
        if (Math.abs(dl.v) < 1e-6) continue;
        const a = dn.axes.find((x) => x.label === dl.label) ?? dn.axes.find((x) => x.axis === dl.axis);
        if (a) e = store(e, a, shown(e, a, restOf(n)) + dl.v, restOf(n));
      }
      out[n] = e;
    }
    return out;
  };
  const send = (input: Record<string, number[]>) => {
    const given = together(input);
    const joints: Record<string, number[]> = {};
    for (const [n, r] of Object.entries(given)) joints[n] = limit(n, r);
    // mirror as you pose: the same joint on the other side, mirrored (unless it's being set too)
    if (mirrorLive)
      for (const [n, r] of Object.entries(joints)) {
        const twin = mirrorName(n);
        if (twin !== n && !(twin in given) && indexOf.has(twin)) joints[twin] = limit(twin, mirrorAngles(r));
      }
    Object.assign(pending.current, joints);
    // show it at once in the sliders
    if (rig) setLocal((cur) => cur.map((v, i) => joints[rig.joints[i].name] ?? v));
    if (!raf.current) raf.current = requestAnimationFrame(flush);
  };
  const done = () => {
    if (raf.current) {
      cancelAnimationFrame(raf.current);
      flush();
    }
    dragKey.current = null;
    window.setTimeout(props.onPosingChanged, 120);
  };
  const nudge = useRef(0);
  // closing the editor mid-turn: the last turn still goes to Studio; a run of key presses just ends
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(
    () => () => {
      if (raf.current) {
        cancelAnimationFrame(raf.current);
        flushRef.current();
      }
      window.clearTimeout(nudge.current);
    },
    [],
  );
  const placeDrag = useRef<{ key: string; from: number[] } | null>(null);
  // mixing: the pose picked, how much, the angles it started from, the saved poses' angles read so far
  const [mixPose, setMixPose] = useState<SavedPose | null>(null);
  const [mix, setMix] = useState(0);
  const [mixWhole, setMixWhole] = useState(true);
  const [picking, setPicking] = useState(false);
  const mixBase = useRef<Record<string, number[]> | null>(null);
  const peeks = useRef(new Map<string, Record<string, number[]>>());
  /** One per mix (a new pose, a release of the slider): a saved pose read too late for its mix is dropped. */
  const mixSession = useRef(0);
  const peek = (path: string) =>
    bridge.request<{ joints: Record<string, number[]> }>('pose.peek', { id, path }).then((r) => {
      peeks.current.set(path, r.joints);
      return r.joints;
    });

  const indexOf = useMemo(() => new Map((rig?.joints ?? []).map((j, i) => [j.name, i])), [rig]);
  const figTargets = useMemo<FigTarget[]>(() => (rig?.targets ?? []).map((t) => ({ index: t.index, label: targetWords(t.name), limb: t.limb })), [rig]);
  const anglesOf = (name: string) => canonical(local[indexOf.get(name) ?? -1] ?? restOf(name), restOf(name));

  /** A click on a joint (add: Ctrl or Shift held — into the group turned with the picked one, or out of it). */
  const pick = (n: string | null, add = false) => {
    if (add) {
      if (n && picked && n !== picked && JOINT_BY_NAME[n]) setGroup((g) => (g.includes(n) ? g.filter((x) => x !== n) : [...g, n]));
      else if (n && !picked && JOINT_BY_NAME[n]) setPicked(n);
      return;
    }
    setGroup([]);
    if (n && JOINT_BY_NAME[n]) setPicked(n);
    else if (n === null) setPickedState(null);
  };

  if (error) return <EmptyState title="The pose editor can't read this character">{error}</EmptyState>;
  if (!rig) return <div className="empty">Loading the skeleton…</div>;

  const present = (j: JointDef) => indexOf.has(j.name);
  const def = picked ? JOINT_BY_NAME[picked] : null;
  const region = def?.region;

  // ---- the editor's actions
  const setAxis = (name: string, axis: JointDef['axes'][number], v: number) => {
    if (!dragKey.current) newKey();
    send({ [name]: store(anglesOf(name), axis, v, restOf(name)) });
  };
  /** One of the joint's stored angles (X, Y or Z) set directly. */
  const setRaw = (name: string, k: number, v: number) => {
    if (!dragKey.current) newKey();
    const a = [...anglesOf(name)];
    a[k] = wrap(v);
    send({ [name]: a });
  };
  const mirrorJoint = (name: string) => {
    const other = mirrorName(name);
    if (other === name || !indexOf.has(other)) return;
    newKey();
    send({ [other]: mirrorAngles(anglesOf(name)) });
    done();
    toast(`${JOINT_BY_NAME[other].label} on the other side now matches`, 'done');
  };
  const mirrorRegion = (r: RegionId) => {
    const joints: Record<string, number[]> = {};
    for (const j of Object.values(JOINT_BY_NAME)) if (j.region === r && present(j) && indexOf.has(mirrorName(j.name))) joints[mirrorName(j.name)] = mirrorAngles(anglesOf(j.name));
    if (!Object.keys(joints).length) return;
    newKey();
    send(joints);
    done();
    toast(`${REGIONS.find((x) => x.id === r)?.label} copied to the other side`, 'done');
  };
  const straighten = (names: string[]) => {
    newKey();
    send(Object.fromEntries(names.filter((n) => indexOf.has(n)).map((n) => [n, [...restOf(n)]])));
    done();
  };
  const onFigureRotate = (name: string, euler: number[], drag: string, fin: boolean) => {
    dragKey.current = drag;
    // past ±90° three.js gives the twin (a knee bent 141° as 39° with two half-turns): the plain one, before limits
    send({ [name]: canonical(euler, restOf(name)) });
    if (fin) done();
  };
  /** A point mirrored across the body's middle (for posing both sides at once). */
  const across = (p: number[]) => {
    if (!frame) return p;
    const q = new Quaternion(...(frame.root.rot as [number, number, number, number]));
    const n = { x: 1, y: 0, z: 0 } as { x: number; y: number; z: number };
    const v = new Quaternion(n.x, n.y, n.z, 0);
    const r = q.clone().multiply(v).multiply(q.clone().invert()); // the body's left–right axis
    const c = frame.root.pos;
    const d = (p[0] - c[0]) * r.x + (p[1] - c[1]) * r.y + (p[2] - c[2]) * r.z;
    return [p[0] - 2 * d * r.x, p[1] - 2 * d * r.y, p[2] - 2 * d * r.z];
  };
  const twinLimb = (l: string) => (l.endsWith('L') ? l.slice(0, -1) + 'R' : l.endsWith('R') ? l.slice(0, -1) + 'L' : l);
  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');
  const onReach = (limb: string, to: number[], drag: string, fin: boolean) => {
    bridge.request('pose.reach', { id, limb, to, drag }).catch(fail);
    if (mirrorLive) bridge.request('pose.reach', { id, limb: twinLimb(limb), to: across(to), drag: drag + '-m' }).catch(() => {});
    if (fin) window.setTimeout(props.onPosingChanged, 120);
  };
  const onTarget = (index: number, to: number[], drag: string, fin: boolean) => {
    bridge.request('pose.target', { id, index, to, drag }).catch(fail);
    if (mirrorLive && rig) {
      const t = rig.targets.find((x) => x.index === index);
      const twinName = t ? mirrorName(t.name) : null;
      const tw = twinName && twinName !== t?.name ? rig.targets.find((x) => x.name === twinName) : undefined;
      if (tw) bridge.request('pose.target', { id, index: tw.index, to: across(to), drag: drag + '-m' }).catch(() => {});
    }
    if (fin) window.setTimeout(props.onPosingChanged, 120);
  };
  /**
   * Place X / Y / Z: joints only turn (a limb's bones keep their length), so what can be placed is the whole body (the
   * hips) and, when a limb is posed by its target, that target. In the scene's units, like Studio's own.
   */
  const placeRow = () => {
    if (!def || !rig || !frame) return null;
    const tName = targetOf(def.name);
    const t = tName ? rig.targets.find((x) => x.name === tName) : undefined;
    const limb = (t?.limb ?? '') as Limb;
    const byTarget = !!t && limbMode(limb) === 'ik';
    const body = def.name === 'cf_j_hips';
    if (!byTarget && !body) return null;
    const ti = t ? rig.targets.indexOf(t) : -1;
    const at = byTarget ? (frame.targets?.[ti] ?? t!.pos) : frame.root.pos;
    const setAxis = (k: number, v: number, fin: boolean) => {
      if (!placeDrag.current) placeDrag.current = { key: `pe-place-${Date.now()}`, from: [...at] };
      const p = placeDrag.current;
      if (byTarget) {
        const to = [...at];
        to[k] = v;
        onTarget(t!.index, to, p.key, fin);
      } else {
        const by = [0, 0, 0];
        by[k] = v - p.from[k];
        // the offset from where this drag began (several axes in one drag add up)
        const was = p.from.map((x, i) => (i === k ? 0 : at[i] - x));
        onMove(by.map((x, i) => x + was[i]), p.key, fin);
      }
      if (fin) placeDrag.current = null;
    };
    return (
      <div className="fx-row pe-stack">
        <label>
          Place
          <Help text={byTarget ? `Where the ${targetWords(t!.name).replace(/^./, (c) => c.toLowerCase())} is, in the scene (Studio's units). This limb is posed by its target: move it here, or drag its target diamond on the figure.` : "Where the whole character stands, in the scene (Studio's units) — the same as dragging the hips on the figure. Joints themselves only turn: a limb's bones keep their length."} />
        </label>
        <span className="pe-xyz">
          {[0, 1, 2].map((k) => (
            <DragNumber
              key={k}
              label={'XYZ'[k]}
              color={['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'][k]}
              value={at[k]}
              step={0.002}
              digits={3}
              onPreview={(v) => setAxis(k, v, false)}
              onCommit={(v) => setAxis(k, v, true)}
            />
          ))}
        </span>
        <span className="fx-tools" />
      </div>
    );
  };
  const onMove = (by: number[], drag: string, fin: boolean) => {
    bridge.request('pose.move', { id, by, drag }).catch(fail);
    if (fin) window.setTimeout(props.onPosingChanged, 120);
  };

  // ---- keys: just these joints, at the playhead
  const keyJoints = async (names: string[], what: string) => {
    const real = names.filter((n) => indexOf.has(n));
    if (!real.length) return;
    const n = await editTimeline<number>('timeline.keyPose', { ids: [id], t: liveTime(), joints: real });
    if (n != null) toast(`Keyed ${what} at ${liveTime().toFixed(2)} s`, 'done');
    window.setTimeout(props.onPosingChanged, 120);
  };

  // fingers: a curl spread over a finger's three joints, a spread on its base
  const hand = region === 'handR' || region === 'handL' ? region : def && /^cf_j_hand_/.test(def.name) ? (`hand${def.side}` as RegionId) : null;
  const handSide = hand === 'handR' ? 'R' : 'L';
  const fingerJoint = (f: string, k: number) => `cf_j_${f}0${k}_${handSide}`;
  // the finger in the card: the picked one, or (the wrist picked) the one chosen there
  const pickedFinger = def ? FINGER_NAMES.find((f) => def.name.startsWith(`cf_j_${f}0`)) : undefined;
  const finger = pickedFinger ?? fingerSel;
  const curlOf = (f: string) => {
    const d = JOINT_BY_NAME[fingerJoint(f, 2)];
    return d ? shown(anglesOf(d.name), d.axes[0], restOf(d.name)) : 0;
  };
  const spreadOf = (f: string) => {
    const d = JOINT_BY_NAME[fingerJoint(f, 1)];
    return d ? shown(anglesOf(d.name), d.axes[1], restOf(d.name)) : 0;
  };
  const curlJoints = (f: string, v: number): Record<string, number[]> => {
    const out: Record<string, number[]> = {};
    for (let k = 1; k <= 3; k++) {
      const d = JOINT_BY_NAME[fingerJoint(f, k)];
      if (d && indexOf.has(d.name)) out[d.name] = store(out[d.name] ?? anglesOf(d.name), d.axes[0], v * CURL_SHARE[k - 1], restOf(d.name));
    }
    return out;
  };
  const setCurl = (f: string, v: number) => {
    if (!dragKey.current) newKey();
    send(curlJoints(f, v));
  };
  const setSpread = (f: string, v: number) => {
    const d = JOINT_BY_NAME[fingerJoint(f, 1)];
    if (!d) return;
    if (!dragKey.current) newKey();
    send({ [d.name]: store(anglesOf(d.name), d.axes[1], v, restOf(d.name)) });
  };
  const grip = (g: (typeof GRIPS)[number]) => {
    const all: Record<string, number[]> = {};
    for (const f of FINGER_NAMES) {
      Object.assign(all, curlJoints(f, g.curl[f]));
      const base = JOINT_BY_NAME[fingerJoint(f, 1)];
      if (base && indexOf.has(base.name)) all[base.name] = store(all[base.name] ?? anglesOf(base.name), base.axes[1], g.spread?.[f] ?? 0, restOf(base.name));
    }
    newKey();
    send(all);
    done();
  };

  // the whole back as one: a bend shared by the lower and upper back
  const backJoints = ['cf_j_spine01', 'cf_j_spine02'].filter((n) => indexOf.has(n));
  const backSum = (k: number) => backJoints.reduce((s, n) => s + shown(anglesOf(n), JOINT_BY_NAME[n].axes[k], restOf(n)), 0);
  const setBack = (k: number, v: number) => {
    if (!dragKey.current) newKey();
    const each = v / Math.max(1, backJoints.length);
    send(Object.fromEntries(backJoints.map((n) => [n, store(anglesOf(n), JOINT_BY_NAME[n].axes[k], each, restOf(n))])));
  };

  const limbOfRegion = region ? REGION_LIMB[region] : undefined;
  const extraOfRegion = region ? REGION_EXTRA[region] : undefined;

  // the joints in the list's order (Tab steps through them)
  const order = REGIONS.flatMap((r) => Object.values(JOINT_BY_NAME).filter((j) => j.region === r.id && present(j)).map((j) => j.name));
  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.getAttribute('role') === 'spinbutton' || t.isContentEditable) return;
    if (e.key === 'Tab' && order.length) {
      const at = picked ? order.indexOf(picked) : -1;
      const next = order[(at + (e.shiftKey ? -1 : 1) + order.length) % order.length];
      setPicked(next);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const which: Record<string, [number, number]> = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowRight: [1, 1], ArrowLeft: [1, -1], PageUp: [2, 1], PageDown: [2, -1] };
    const w = which[e.key];
    if (!w || !def || !present(def) || !def.axes[w[0]]) return;
    const a = def.axes[w[0]];
    const step = e.shiftKey ? 0.25 : e.ctrlKey ? 5 : 1;
    // a run of presses is one undo step
    if (!nudge.current) newKey();
    window.clearTimeout(nudge.current);
    nudge.current = window.setTimeout(() => {
      nudge.current = 0;
      done();
    }, 700);
    send({ [def.name]: store(anglesOf(def.name), a, shown(anglesOf(def.name), a, restOf(def.name)) + w[1] * step, restOf(def.name)) });
    e.preventDefault();
    e.stopPropagation();
  };

  // ---- mixing in a saved pose
  const mixScope = mixWhole || !region ? null : region;
  const mixJoints = () => Object.values(JOINT_BY_NAME).filter((j) => present(j) && (!mixScope || j.region === mixScope)).map((j) => j.name);
  const setMixAmount = async (v: number) => {
    setMix(v);
    if (!mixPose) return;
    let target = peeks.current.get(mixPose.path);
    if (!target) {
      const session = mixSession.current;
      try {
        target = await peek(mixPose.path);
      } catch (e) {
        fail(e);
        return;
      }
      // the slider was let go (or the pose changed) while it was read: that mix is over
      if (session !== mixSession.current) return;
    }
    if (!mixBase.current) {
      newKey();
      mixBase.current = Object.fromEntries(mixJoints().map((n) => [n, anglesOf(n)]));
    }
    const k = Math.max(0, Math.min(1, v / 100));
    const out: Record<string, number[]> = {};
    for (const [n, base] of Object.entries(mixBase.current)) {
      const to = target[n];
      if (!to) continue;
      out[n] = fromQ(toQ(base).slerp(toQ(to), k));
    }
    send(out);
  };
  const mixDone = () => {
    mixSession.current++;
    mixBase.current = null;
    setMix(0);
    done();
  };

  return (
    <div className="pe" ref={peRef} tabIndex={-1} onKeyDown={onKey}>
      {/* ---- the joints, by region */}
      <nav className="pe-nav" aria-label="Joints">
        {REGIONS.map((r) => {
          const js = Object.values(JOINT_BY_NAME).filter((j) => j.region === r.id && present(j));
          if (!js.length) return null;
          const fingers = r.id === 'handR' || r.id === 'handL';
          const rows = fingers ? js.filter((j) => /01_[LR]$/.test(j.name)) : js;
          const open = openRegions.has(r.id);
          const mode = regionMode(r.id);
          return (
            <div key={r.id} className="pe-region">
              <button
                className="pe-region-head"
                aria-expanded={open}
                onClick={() => setOpenRegions((s) => {
                  const n = new Set(s);
                  if (n.has(r.id)) n.delete(r.id);
                  else n.add(r.id);
                  return n;
                })}
              >
                <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} />
                <span className={`posing-dot ${mode}`} title={`Posed by: ${MODE_WORD[mode]}`} />
                {r.label}
              </button>
              {open &&
                rows.map((j) => {
                  const on = picked === j.name || (fingers && picked != null && picked.replace(/0[23]_/, '01_') === j.name);
                  const also = group.includes(j.name);
                  return (
                    <button
                      key={j.name}
                      className={`pe-joint ${on ? 'on' : also ? 'also' : ''}`}
                      aria-pressed={on}
                      title="Double-click to bring it into view; Ctrl-click to turn it together with the picked joint"
                      onClick={(e) => pick(j.name, e.ctrlKey || e.shiftKey)}
                      onDoubleClick={() => setFocus((f) => ({ name: j.name, n: (f?.n ?? 0) + 1 }))}
                    >
                      {fingers ? j.label.replace(/ · base$/, '') : j.label}
                    </button>
                  );
                })}
            </div>
          );
        })}
      </nav>

      {/* ---- the figure, and the picked joint's keys under it */}
      <div className="pe-mid">
      <div className="pe-stage" onPointerDown={() => peRef.current?.focus({ preventScroll: true })}>
        <PoseFigure
          joints={rig.joints}
          frame={frame}
          picked={picked}
          modeOf={modeOf}
          view={view}
          focus={focus}
          onPick={(n, add) => pick(n, add)}
          also={group}
          onRotate={onFigureRotate}
          onReach={onReach}
          labelOf={jointWords}
          targets={figTargets}
          targetShown={(l) => (l === 'body' || l === 'legR' || l === 'legL' || l === 'armR' || l === 'armL') && limbMode(l as Limb) === 'ik'}
          onTarget={onTarget}
          onMove={onMove}
          ringLabel={(n, k) => JOINT_BY_NAME[n]?.axes.find((a) => a.axis === k)?.label ?? 'XYZ'[k]}
        />
        <div className="pe-switches">
          <SwitchCard on={mirrorLive} label="Mirror" help="Mirror as you pose: turning a joint (or reaching, or moving a target) poses the other side too, mirrored." onChange={setMirrorLive} />
          <SwitchCard on={limits} label="Limits" help="Natural limits: joints stop where a body would (each slider's range). With this off, any angle can be typed." onChange={setLimits} />
        </div>
        <div className="pe-views seg" role="group" aria-label="View">
          {(['front', 'side', 'back', 'top'] as FigView[]).map((v) => (
            <button key={v} className={view.v === v ? 'on' : ''} onClick={() => setView((c) => ({ v, n: c.n + 1 }))}>
              {v[0].toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
        <div className="pe-legend">
          {(['fk', 'ik', 'anim'] as Mode[]).map((m) => (
            <span key={m}>
              <span className={`posing-dot ${m}`} /> {MODE_WORD[m]}
            </span>
          ))}
          <Help text="Drag to look around (right button: move, wheel: closer). Click a joint to pick it (Ctrl-click: more joints that turn together), double-click to bring it into view; drag its rings to turn it (Shift: finer). Drag a hand or ankle to reach, the hips to move the whole body, a target diamond to move it (limbs posed by a target). Keys: ↑ ↓ the first slider, ← → the second, Page Up / Down the third (Shift finer, Ctrl coarser); Tab / Shift+Tab the next or previous joint. Studio follows as you go, and its camera stays where it is." />
        </div>
      </div>

      {def && present(def) && (
        <JointLane
          track={jointTracks[def.name] != null ? tracks.find((t) => t.id === jointTracks[def.name]) : undefined}
          label={jointWords(def.name)}
          onKey={() => void keyJoints([def.name, ...group], group.length ? `${group.length + 1} joints` : jointWords(def.name).toLowerCase())}
        />
      )}
      </div>

      {/* ---- the picked joint */}
      <aside className="pe-editor">
        {!def || !present(def) ? (
          <EmptyState title="Pick a joint">Click one on the figure, in the list, or in Studio's view.</EmptyState>
        ) : (
          <>
            <div className="pe-title">
              <b>
                {def.side === 'R' ? 'Right ' : def.side === 'L' ? 'Left ' : ''}
                {def.label.replace(/^./, (c) => (def.side ? c.toLowerCase() : c))}
              </b>
              <span className="spacer" />
              {limbOfRegion && (
                <div className="seg" title="How this limb is posed">
                  {(['fk', 'ik'] as Mode[]).map((m) => (
                    <button key={m} className={limbMode(limbOfRegion) === m ? 'on' : ''} onClick={() => limbMode(limbOfRegion) !== m && props.setMode(limbOfRegion, m)}>
                      {MODE_WORD[m]}
                    </button>
                  ))}
                </div>
              )}
              {!limbOfRegion && extraOfRegion && <small className="pe-mode">{extraOn(extraOfRegion) ? 'Joints' : hand ? 'Hand shape' : 'Animation'}</small>}
              <button
                className="btn icon solid"
                title={group.length ? `Key these ${group.length + 1} joints at the playhead` : 'Key this joint at the playhead (a track is made if it has none)'}
                onClick={() => void keyJoints([def.name, ...group], group.length ? `${group.length + 1} joints` : jointWords(def.name).toLowerCase())}
              >
                <Icon name="key" size={12} />
              </button>
            </div>
            {group.length > 0 && (
              <div className="pe-group">
                <span>
                  Turning with it: {group.map((n) => jointWords(n)).join(', ')}
                  <Help text="Changes to the picked joint (its rings, sliders, X / Y / Z, the arrow keys) go to these joints too, the same in body terms: Raise raises each, Bend bends each. Ctrl-click a joint again to take it out." />
                </span>
                <button className="btn icon solid" title="Just the picked joint again" aria-label="Clear the group" onClick={() => setGroup([])}>
                  <Icon name="close" size={11} />
                </button>
              </div>
            )}
            {limbOfRegion && limbMode(limbOfRegion) === 'ik' && <div className="pe-note">This limb follows its target. Turning a joint here poses it by its joints instead, from where it is now.</div>}
            {def.axes.map((a) => (
              <NumRow
                key={a.label}
                label={a.label}
                help={a.help}
                value={shown(anglesOf(def.name), a, restOf(def.name))}
                min={a.min}
                max={a.max}
                step={0.5}
                digits={1}
                unit="°"
                limit={[-180, 180]}
                onChange={(v) => setAxis(def.name, a, v)}
                onCommit={() => done()}
              />
            ))}
            <div className="fx-row pe-stack">
              <label>
                X / Y / Z
                <Help text="The joint's three stored angles, as Studio's own joint posing shows them and Timeline keys them (turned in the order Z, X, then Y). The sliders above are the same turn in a body's words." />
              </label>
              <span className="pe-xyz">
                {[0, 1, 2].map((k) => (
                  <DragNumber
                    key={k}
                    label={'XYZ'[k]}
                    color={['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'][k]}
                    value={anglesOf(def.name)[k]}
                    step={0.5}
                    digits={1}
                    min={-180}
                    max={180}
                    onPreview={(v) => setRaw(def.name, k, v)}
                    onCommit={(v) => {
                      setRaw(def.name, k, v);
                      done();
                    }}
                  />
                ))}
              </span>
              <span className="fx-tools" />
            </div>
            {placeRow()}
            <div className="pe-actions">
              <button className="btn small solid" onClick={() => straighten([def.name, ...group])} title="Straight, as in a T-pose (a finger: flat)">
                Straighten
              </button>
              {mirrorName(def.name) !== def.name && (
                <button className="btn small solid" onClick={() => mirrorJoint(def.name)} title="Give the same joint on the other side this pose, mirrored">
                  Mirror to the other side
                </button>
              )}
              {region && (
                <button
                  className="btn small solid"
                  title={`Key every joint of the ${REGIONS.find((x) => x.id === region)!.label.toLowerCase()} at the playhead`}
                  onClick={() => void keyJoints(Object.values(JOINT_BY_NAME).filter((j) => j.region === region).map((j) => j.name), `the ${REGIONS.find((x) => x.id === region)!.label.toLowerCase()}`)}
                >
                  <Icon name="key" size={11} /> Key the {REGIONS.find((x) => x.id === region)!.label.replace(/^(Right|Left) /, '').toLowerCase()}
                </button>
              )}
              {region && (region.endsWith('R') || region.endsWith('L')) && (
                <button className="btn small solid" onClick={() => mirrorRegion(region)} title="Every joint of this arm, hand or leg, mirrored onto the other side (one undo step)">
                  Copy the whole {REGIONS.find((x) => x.id === region)!.label.replace(/^(Right|Left) /, '').toLowerCase()} across
                </button>
              )}
            </div>

            {hand && (
              <div className="pe-card">
                <div className="pe-card-head">
                  <b>Fingers</b>
                  <Help text="Joints: the fingers hold the pose you give them. The grips set every finger at once, then fine-tune one finger at a time: Curl bends it at all three joints together; Spread moves it toward or away from the thumb. Hand shape: one of Studio's ready-made hand shapes instead (the fingers aren't posed by their joints)." />
                  <span className="spacer" />
                  <div className="seg" role="group" aria-label="How the fingers are posed">
                    <button className={extraOn(hand) ? 'on' : ''} aria-pressed={extraOn(hand)} onClick={() => !extraOn(hand) && props.setExtra(hand, true)} title="The fingers hold the pose you give them here, from where they are now">
                      Joints
                    </button>
                    <button className={!extraOn(hand) ? 'on' : ''} aria-pressed={!extraOn(hand)} onClick={() => extraOn(hand) && props.setExtra(hand, false)} title="One of Studio's ready-made hand shapes">
                      Hand shape
                    </button>
                  </div>
                </div>
                {!extraOn(hand) ? (
                  <div className="fx-row">
                    <label>Hand shape</label>
                    <span className="fx-slider">
                      {handShapes?.[hand === 'handL' ? 0 : 1] ? (
                        <select
                          className="input"
                          aria-label={`${hand === 'handL' ? 'Left' : 'Right'} hand shape`}
                          value={handShapes[hand === 'handL' ? 0 : 1].ptn}
                          onChange={(e) => setHandShape(hand === 'handL' ? 0 : 1, Number(e.target.value))}
                        >
                          {handShapes[hand === 'handL' ? 0 : 1].options.map((o) => (
                            <option key={o.no} value={o.no}>
                              {displayName(o) || `Shape ${o.no}`}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="hint">…</span>
                      )}
                    </span>
                    <span className="fx-tools" />
                  </div>
                ) : (
                <>
                <div className="pe-grips">
                  {GRIPS.map((g) => (
                    <button key={g.label} className="btn small solid" onClick={() => grip(g)}>
                      {g.label}
                    </button>
                  ))}
                </div>
                <div className="seg pe-finger-pick" role="group" aria-label="Finger">
                  {FINGER_NAMES.map((f) => (
                    <button
                      key={f}
                      className={finger === f ? 'on' : ''}
                      aria-pressed={finger === f}
                      onClick={() => {
                        setFingerSel(f);
                        // a finger picked: pick this one instead (the list and the figure follow)
                        if (pickedFinger && indexOf.has(fingerJoint(f, 1))) setPicked(fingerJoint(f, 1));
                      }}
                    >
                      {f[0].toUpperCase() + f.slice(1)}
                    </button>
                  ))}
                </div>
                <NumRow label="Curl" value={curlOf(finger) / CURL_SHARE[1]} min={-20} max={100} step={0.5} digits={1} unit="°" limit={[-180, 180]} onChange={(v) => setCurl(finger, v)} onCommit={() => done()} />
                <NumRow label={JOINT_BY_NAME[fingerJoint(finger, 1)]?.axes[1].label ?? 'Spread'} value={spreadOf(finger)} min={-30} max={30} step={0.5} digits={1} unit="°" limit={[-180, 180]} onChange={(v) => setSpread(finger, v)} onCommit={() => done()} />
                </>
                )}
              </div>
            )}

            {region === 'back' && backJoints.length > 1 && (
              <div className="pe-card">
                <div className="pe-card-head">
                  <b>Whole back</b>
                  <Help text="One bend shared evenly by the lower and upper back — a smooth curve instead of a kink." />
                </div>
                {['Bend', 'Turn', 'Lean'].map((label, k) => (
                  <NumRow key={label} label={label} value={backSum(k)} min={-90} max={90} step={0.5} digits={1} unit="°" limit={[-180, 180]} onChange={(v) => setBack(k, v)} onCommit={() => done()} />
                ))}
              </div>
            )}
          </>
        )}

        <div className="pe-card pe-mix">
          <div className="pe-card-head">
            <b>Mix in a saved pose</b>
            <Help text="Blend toward a pose from your library by any amount — the whole body, or only the picked joint's part (an arm, a hand…). Joint angles are blended (targets aren't). Let go of the slider to keep the mix; Ctrl+Z undoes it." />
          </div>
          {mixPose ? (
            <>
              <div className="pe-mix-pose">
                <span title={mixPose.path}>{mixPose.name}</span>
                <button className="btn small solid" onClick={() => setPicking(true)}>
                  Change
                </button>
                <button
                  className="btn icon solid"
                  title="Remove this pose (what's already mixed in stays; Ctrl+Z undoes it)"
                  aria-label="Remove the pose"
                  onClick={() => {
                    mixSession.current++;
                    setMixPose(null);
                    setMix(0);
                    mixBase.current = null;
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
              <div className="seg pe-mix-scope">
                <button className={mixWhole ? 'on' : ''} onClick={() => setMixWhole(true)}>
                  Whole body
                </button>
                <button className={!mixWhole ? 'on' : ''} disabled={!region} onClick={() => setMixWhole(false)} title={region ? '' : 'Pick a joint first'}>
                  {region ? REGIONS.find((x) => x.id === region)!.label : 'The picked part'}
                </button>
              </div>
              <RangeNumber value={mix} min={0} max={100} step={1} digits={0} unit="%" label="Mix" onChange={(v) => void setMixAmount(v)} onCommit={() => mixDone()} />
            </>
          ) : (
            <button className="btn solid" onClick={() => setPicking(true)}>
              Choose a pose…
            </button>
          )}
        </div>
        <SavePoseCard id={id} />
      </aside>
      {picking && (
        <PosePicker
          title="Mix in a saved pose"
          verb="mix it in"
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPicking(false);
            mixSession.current++;
            setMixPose({ name: p.nameEn || p.name, path: p.path });
            setMix(0);
            mixBase.current = null;
            // read it now, so the first move of the slider mixes at once
            if (!peeks.current.has(p.path)) peek(p.path).catch(() => {});
          }}
        />
      )}
    </div>
  );
}

/** Save the pose as it is into the pose library (Studio's own pose file), with a picture of the character. */
function SavePoseCard({ id }: { id: number }) {
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [folders, setFolders] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    bridge.request<{ folder?: string }[]>('pose.list').then(
      (l) => setFolders([...new Set(l.map((p) => p.folder ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b))),
      () => {},
    );
  }, []);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await bridge.request('pose.save', { id, name: name.trim(), folder, picture: true });
      toast(`Saved “${name.trim()}” to the pose library, with a picture`, 'done');
      setName('');
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pe-card pe-save">
      <div className="pe-card-head">
        <b>Save to the pose library</b>
        <Help text="The whole pose as it is now, as Studio's own pose file (it shows in Studio's pose list too), with a picture of the character for the library. Then it's in Library › Poses and the Mix popup." />
      </div>
      <form
        className="pe-save-row"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input className="input" placeholder="Pose name…" value={name} onChange={(e) => setName(e.target.value)} aria-label="Pose name" />
        <button className="btn solid" type="submit" disabled={!name.trim() || busy}>
          Save
        </button>
      </form>
      {folders.length > 0 && (
        <select className="input" value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder">
          <option value="">Top level of the library</option>
          {folders.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
