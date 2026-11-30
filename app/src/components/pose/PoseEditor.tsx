import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bridge } from '../../bridge/client';
import { toast, useStore } from '../../state/store';
import { CURL_SHARE, FINGER_NAMES, canonical, restOf, GRIPS, JOINT_BY_NAME, REGIONS, mirrorAngles, mirrorName, shown, store, type JointDef, type RegionId } from '../../lib/poseJoints';
import { EmptyState, NumRow } from '../EditorBits';
import { Help } from '../Help';
import { Icon } from '../Icon';
import { PoseFigure, type FigFrame, type FigMode, type FigView } from './PoseFigure';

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
interface Rig {
  id: number;
  name: string;
  root: { pos: number[]; rot: number[] };
  joints: RigJoint[];
}

export interface PoseEditorProps {
  id: number;
  limbs: { limb: Limb; mode: Mode }[];
  fkExtras: { part: string; on: boolean }[];
  setMode: (limb: Limb | null, mode: Mode) => void;
  /** posing switched (FK / IK taken over): read the modes again */
  onPosingChanged: () => void;
}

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
function parseFrame(n: number, f: number[]): { frame: FigFrame; local: number[][] } {
  const pos: number[][] = [], rot: number[][] = [], local: number[][] = [];
  for (let i = 0; i < n; i++) {
    const o = 7 + i * 10;
    pos.push([f[o], f[o + 1], f[o + 2]]);
    rot.push([f[o + 3], f[o + 4], f[o + 5], f[o + 6]]);
    local.push([f[o + 7], f[o + 8], f[o + 9]]);
  }
  return { frame: { root: { pos: [f[0], f[1], f[2]], rot: [f[3], f[4], f[5], f[6]] }, pos, rot }, local };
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

  // ---- the rig, and the live feed while the editor is open
  const loadRig = useCallback(() => {
    bridge.request<Rig>('pose.rig', { id }).then((r) => {
      setRig(r);
      setError(null);
      setFrame({ root: r.root, pos: r.joints.map((j) => j.pos), rot: r.joints.map((j) => j.rot) });
      setLocal(r.joints.map((j) => j.local));
    }, () => {});
  }, [id]);
  useEffect(() => {
    if (status !== 'open') return;
    bridge.request<Rig>('pose.rig', { id }).then(
      (r) => {
        setRig(r);
        setError(null);
        setFrame({ root: r.root, pos: r.joints.map((j) => j.pos), rot: r.joints.map((j) => j.rot) });
        setLocal(r.joints.map((j) => j.local));
      },
      (e) => setError(String(e?.message ?? e)),
    );
    bridge.request('pose.watch', { id, on: true }).catch(() => {});
    const off = bridge.on('pose.frame', (d) => {
      const m = d as { id: number; n: number; f: number[] };
      if (m.id !== id) return;
      const p = parseFrame(m.n, m.f);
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

  // ---- picking, in step with Studio's handles
  const setPicked = useCallback(
    (name: string | null, tell = true) => {
      setPickedState(name);
      try {
        if (name) localStorage.setItem('kf.pose.pick', name);
      } catch {
        /* not remembered */
      }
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
  const send = (joints: Record<string, number[]>) => {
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
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const indexOf = useMemo(() => new Map((rig?.joints ?? []).map((j, i) => [j.name, i])), [rig]);
  const anglesOf = (name: string) => canonical(local[indexOf.get(name) ?? -1] ?? restOf(name), restOf(name));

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
    send({ [name]: euler });
    if (fin) done();
  };
  const onReach = (limb: string, to: number[], drag: string, fin: boolean) => {
    bridge.request('pose.reach', { id, limb, to, drag }).catch((e) => toast(String(e?.message ?? e), 'error'));
    if (fin) window.setTimeout(props.onPosingChanged, 120);
  };

  // fingers: a curl spread over a finger's three joints, a spread on its base
  const hand = region === 'handR' || region === 'handL' ? region : def && /^cf_j_hand_/.test(def.name) ? (`hand${def.side}` as RegionId) : null;
  const handSide = hand === 'handR' ? 'R' : 'L';
  const fingerJoint = (f: string, k: number) => `cf_j_${f}0${k}_${handSide}`;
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

  return (
    <div className="pe">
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
                  return (
                    <button
                      key={j.name}
                      className={`pe-joint ${on ? 'on' : ''}`}
                      aria-pressed={on}
                      title="Double-click to bring it into view"
                      onClick={() => setPicked(j.name)}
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

      {/* ---- the figure */}
      <div className="pe-stage">
        <PoseFigure
          joints={rig.joints}
          frame={frame}
          picked={picked}
          modeOf={modeOf}
          view={view}
          focus={focus}
          onPick={(n) => (n && JOINT_BY_NAME[n] ? setPicked(n) : n === null ? setPickedState(null) : undefined)}
          onRotate={onFigureRotate}
          onReach={onReach}
          labelOf={jointWords}
          ringLabel={(n, k) => JOINT_BY_NAME[n]?.axes.find((a) => a.axis === k)?.label ?? 'XYZ'[k]}
        />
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
          <Help text="Drag to look around (right button: move, wheel: closer). Click a joint to pick it; drag its rings to turn it (Shift: finer). Drag a hand or ankle to reach — the arm or leg bends to follow. The figure is the character's real skeleton; Studio follows as you go, and its camera stays where it is." />
        </div>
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
              {!limbOfRegion && extraOfRegion && <small className="pe-mode">{extraOn(extraOfRegion) ? 'Joints' : 'Animation'}</small>}
            </div>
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
            <div className="pe-actions">
              <button className="btn small solid" onClick={() => straighten([def.name])} title="Straight, as in a T-pose (a finger: flat)">
                Straighten
              </button>
              {mirrorName(def.name) !== def.name && (
                <button className="btn small solid" onClick={() => mirrorJoint(def.name)} title="Give the same joint on the other side this pose, mirrored">
                  Mirror to the other side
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
                  <Help text="Curl bends a finger at all three joints together; Spread moves it toward or away from the thumb. The grips set every finger at once — then fine-tune." />
                </div>
                <div className="pe-grips">
                  {GRIPS.map((g) => (
                    <button key={g.label} className="btn small solid" onClick={() => grip(g)}>
                      {g.label}
                    </button>
                  ))}
                </div>
                {FINGER_NAMES.map((f) => (
                  <div key={f} className="pe-finger">
                    <NumRow label={`${f[0].toUpperCase()}${f.slice(1)} curl`} value={curlOf(f) / CURL_SHARE[1]} min={-20} max={100} step={0.5} digits={1} unit="°" limit={[-180, 180]} onChange={(v) => setCurl(f, v)} onCommit={() => done()} />
                    <NumRow label="Spread" value={spreadOf(f)} min={-30} max={30} step={0.5} digits={1} unit="°" limit={[-180, 180]} onChange={(v) => setSpread(f, v)} onCommit={() => done()} />
                  </div>
                ))}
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
      </aside>
    </div>
  );
}
