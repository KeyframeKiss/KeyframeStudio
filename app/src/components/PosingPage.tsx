import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, useStore } from '../state/store';
import { bustTrack, colliderTrack, dynTrack, ikTrack, } from '../lib/posingTracks';
import { Section } from './Page';
import { Help } from './Help';
import { Icon } from './Icon';
import { EmptyState, NumRow, SwitchCard } from './EditorBits';
import { DragNumber } from './DragNumber';
import { Slider } from './CharacterPanel';
import { Vec } from './AbmxSection';
import { REGIONS, boneLabel, boneRegion, type Region } from '../lib/boneNames';
import { keyPoseWithFace, keyWholePose, setKeyPoseWithFace } from '../lib/keyPose';
import { PoseEditor } from './pose/PoseEditor';
import { KeyBtn } from './PosingKey';
import { BreathingView, FitView, ShouldersAndSpine, type AdvIk } from './AdvancedIk';

/**
 * Character › Posing: how each part of the selected character is posed, in plain words, and KKPE's advanced posing
 * (target strength and bend goals, joint correction, copy to the other side, physics, every bone by number).
 * Bridge: posing.* (Api/PosingApi.cs); bones by number reuse face.get / face.set / face.reset.
 */

type Mode = 'ik' | 'fk' | 'anim';
type Limb = 'body' | 'legR' | 'legL' | 'armR' | 'armL';
interface IkRow {
  key: string;
  label: string;
  kind: 'effector' | 'bend';
  limb: Limb;
  pos?: number;
  rot?: number | null;
  bend?: number;
  edited: boolean;
}
interface BustRow {
  id: string;
  label: string;
  enabled: boolean;
  gravity: number[];
  force: number[];
  edited: boolean;
}
interface DynRow {
  path: string;
  name: string;
  label: string | null;
  enabled: boolean;
  weight: number;
  damping: number;
  elasticity: number;
  stiffness: number;
  inertia: number;
  radius: number;
  gravity: number[];
  force: number[];
  edited: boolean;
}
interface ColliderRow {
  path: string;
  name: string;
  center: number[];
  radius: number;
  height: number;
  /** the capsule's long axis: 0 X, 1 Y, 2 Z */
  direction: number;
  /** 0 pushes things out, 1 keeps them inside */
  bound: number;
  edited: boolean;
}
interface Posing {
  limbs: { limb: Limb; mode: Mode }[];
  fkExtras: { part: string; on: boolean }[];
  fk: boolean;
  ik: boolean;
  kkpe: 'ok' | 'missing' | 'notAttached' | 'off';
  advik?: AdvIk | null;
  ikWeights: IkRow[];
  joints: { crotch: boolean; ankleL: boolean; ankleR: boolean; optimizeIK: boolean } | null;
  bust: BustRow[];
  dyn: DynRow[];
  colliders?: ColliderRow[];
}

const LIMB_LABEL: Record<Limb, string> = { body: 'Body (hips)', armL: 'Left arm', armR: 'Right arm', legL: 'Left leg', legR: 'Right leg' };
const EXTRA_LABEL: Record<string, string> = { neck: 'Neck', handL: 'Left fingers', handR: 'Right fingers', hair: 'Hair', chest: 'Bust', skirt: 'Skirt' };
type View = 'pose' | 'strength' | 'shoulders' | 'breathing' | 'fit' | 'physics' | 'bones';
const VIEWS: { id: View; label: string; hint: string }[] = [
  { id: 'pose', label: 'Pose', hint: 'Pose each part' },
  { id: 'strength', label: 'Strength and joints', hint: 'IK strength and joint correction (KKPE)' },
  { id: 'shoulders', label: 'Shoulders and spine', hint: 'Shoulders, spine and toes (AdvIK)' },
  { id: 'breathing', label: 'Breathing', hint: 'Breathing (AdvIK)' },
  { id: 'fit', label: 'Fit to body', hint: 'Fit the targets to another body size (AdvIK)' },
  { id: 'physics', label: 'Physics', hint: 'Bust, hair, skirt and accessories (KKPE)' },
  { id: 'bones', label: 'Every bone', hint: 'Any bone, by numbers (KKPE)' },
];

export function PosingPage({ id, ids }: { id: number; ids: number[] }) {
  const [p, setP] = useState<Posing | null>(null);
  const [withFace, setWithFace] = useState(keyPoseWithFace);
  // one view at a time instead of six sections in one scroll; remembered
  const [view, setViewState] = useState<View>(() => {
    try {
      const v = localStorage.getItem('kf.posing.view') as View | null;
      return v && VIEWS.some((x) => x.id === v) ? v : 'pose';
    } catch {
      return 'pose';
    }
  });
  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem('kf.posing.view', v);
    } catch {
      /* not remembered; fine */
    }
  };
  const status = useStore((s) => s.status);
  const load = useCallback(() => call<Posing>('posing.get', { id }).then((r) => r && setP(r)), [id]);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, load]);
  const revision = useStore((s) => s.revision);
  useEffect(() => {
    if (status === 'open') load();
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = () => load();
    window.addEventListener('kf:history', h);
    window.addEventListener('focus', h);
    // grabbing a ring or a target in Studio's view switches a part too: look again now and then while it's open
    const tick = window.setInterval(() => document.visibilityState === 'visible' && load(), 2500);
    return () => {
      window.removeEventListener('kf:history', h);
      window.removeEventListener('focus', h);
      window.clearInterval(tick);
    };
  }, [load]);

  // sliders send at most once a frame per value; the page updates at once (the bridge's answer isn't awaited)
  const pending = useRef(new Map<string, () => void>());
  const frame = useRef(0);
  const send = (key: string, run: () => void) => {
    pending.current.set(key, run);
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const all = [...pending.current.values()];
      pending.current.clear();
      all.forEach((f) => f());
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  if (!p) return <div className="empty">Loading the pose…</div>;
  const modeOf = (l: Limb) => p.limbs.find((x) => x.limb === l)?.mode ?? 'anim';
  const setMode = (limb: Limb | null, mode: Mode) => call<Posing>('posing.mode', limb ? { id, limb, mode } : { id, mode }).then((r) => r && setP(r));
  const setExtra = (part: string, on: boolean) => call<Posing>('posing.mode', { id, part, mode: on ? 'fk' : 'off' }).then((r) => r && setP(r));
  const kkpe = p.kkpe === 'ok';
  const toggleFace = () => {
    setKeyPoseWithFace(!withFace);
    setWithFace(!withFace);
  };

  const patchIk = (key: string, v: Partial<IkRow>) => setP((s) => (s ? { ...s, ikWeights: s.ikWeights.map((r) => (r.key === key ? { ...r, ...v, edited: true } : r)) } : s));
  const setIk = (key: string, v: { pos?: number; rot?: number; bend?: number }) => {
    patchIk(key, v);
    send(`ik|${key}|${Object.keys(v).join()}`, () => call('posing.ik', { id, key, ...v }));
  };
  const resetIk = (key: string) => call<IkRow[]>('posing.ik', { id, key, reset: true }).then((r) => r && setP((s) => (s ? { ...s, ikWeights: r } : s)));

  const adv = {
    id,
    ids,
    v: p.advik ?? null,
    patch: (v: Partial<AdvIk>) => setP((s) => (s?.advik ? { ...s, advik: { ...s.advik, ...v } as AdvIk } : s)),
    send,
    reload: load,
  };

  return (
    <div className="posing">
      <div className="seg posing-views" role="tablist" aria-label="Posing">
        {VIEWS.map((v) => (
          <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? 'on' : ''} title={v.hint} onClick={() => setView(v.id)}>
            {v.label}
          </button>
        ))}
      </div>
      {view === 'pose' && (
        <>
          <div className="pe-bar">
            <button className="btn solid" onClick={() => setMode(null, 'fk')} title="Hold every limb by its joints">
              Hold this pose
            </button>
            <button className="btn solid" onClick={() => setMode(null, 'anim')} title="Turn FK and IK off">
              Let the animation play
            </button>
            <span className="pe-extras">
              Also by joints
              <Help text="Parts posed only by their joints." />
              {p.fkExtras
                .filter((x) => x.part !== 'handL' && x.part !== 'handR' && x.part !== 'neck')
                .map((x) => (
                  <button key={x.part} className={`btn chip ${x.on ? 'on' : ''}`} aria-pressed={x.on} onClick={() => setExtra(x.part, !x.on)}>
                    {EXTRA_LABEL[x.part] ?? x.part}
                  </button>
                ))}
            </span>
            <span className="pe-keyall">
              <SwitchCard on={withFace} label="With the face" help="Also key the face." onChange={toggleFace} />
              <button className="btn primary" onClick={() => keyWholePose([id], withFace).then(load)} title="Key the whole pose at the playhead">
                <Icon name="key" size={12} /> Key the whole pose
              </button>
            </span>
          </div>
          <PoseEditor id={id} limbs={p.limbs} fkExtras={p.fkExtras} setMode={setMode} setExtra={setExtra} onPosingChanged={load} />
        </>
      )}

      {(view === 'strength' || view === 'physics') && !kkpe && <KkpeMissing state={p.kkpe} id={id} reload={load} />}
      {kkpe && (
        <>

          {view === 'strength' && (
          <Section
            title="Target strength"
            help="How firmly each part follows its IK target."
          >
            <div className="posing-groups">
              {(['armL', 'armR', 'body', 'legL', 'legR'] as Limb[]).map((l) => {
                const rows = p.ikWeights.filter((r) => r.limb === l);
                if (!rows.length) return null;
                const active = modeOf(l) === 'ik';
                return (
                  <section key={l} className={`posing-card ${active ? '' : 'idle'}`}>
                    <header>
                      <b>{LIMB_LABEL[l]}</b>
                    </header>
                    {!active ? (
                      <div className="posing-idle">
                        Posed by {modeOf(l) === 'fk' ? 'its joints' : 'the animation'}.{' '}
                        <button className="btn small solid" onClick={() => setMode(l, 'ik')}>
                          Use a target
                        </button>
                      </div>
                    ) : rows.map((r) => (
                      <div key={r.key} className="posing-row ik">
                        <span className="posing-row-label">{r.kind === 'bend' ? `${r.label} bend` : r.label}</span>
                        <button className="btn icon" disabled={!r.edited} title="Back to how it was" onClick={() => resetIk(r.key)}>
                          <Icon name="undo" size={12} />
                        </button>
                        <div className="posing-row-controls">
                          {r.kind === 'bend' ? (
                            <div className="posing-keyed">
                              <Slider value={r.bend ?? 0} min={0} max={1} step={0.01} onChange={(v) => setIk(r.key, { bend: v })} />
                              <KeyBtn id={id} track={ikTrack(r.key, 'bend')} label={`${r.label} bend`} />
                            </div>
                          ) : (
                            <>
                              <div className="posing-keyed">
                                <Slider value={r.pos ?? 0} min={0} max={1} step={0.01} onChange={(v) => setIk(r.key, { pos: v })} />
                                <KeyBtn id={id} track={ikTrack(r.key, 'pos')} label={`${r.label} strength`} />
                              </div>
                              {r.rot != null && (
                                <div className="posing-sub">
                                  <small>Turn</small>
                                  <Slider value={r.rot} min={0} max={1} step={0.01} onChange={(v) => setIk(r.key, { rot: v })} />
                                  <KeyBtn id={id} track={ikTrack(r.key, 'rot')} label={`${r.label} turn strength`} />
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          </Section>
          )}

          {view === 'strength' && p.joints && (
            <Section title="Joint correction" help="KKPE's mesh fixes for sharply bent joints.">
              <div className="ed-options">
                <SwitchCard on={p.joints.crotch} label="Crotch" onChange={(v) => call('posing.joints', { id, crotch: v }).then(load)} />
                <SwitchCard on={p.joints.ankleL} label="Left ankle" onChange={(v) => call('posing.joints', { id, ankleL: v }).then(load)} />
                <SwitchCard on={p.joints.ankleR} label="Right ankle" onChange={(v) => call('posing.joints', { id, ankleR: v }).then(load)} />
                <SwitchCard
                  on={p.joints.optimizeIK}
                  label="Steadier targets"
                  help="KKPE's Optimize IK."
                  onChange={(v) => call('posing.joints', { id, optimizeIK: v }).then(load)}
                />
              </div>
            </Section>
          )}

          {view === 'physics' && <PhysicsSection id={id} p={p} setP={setP} send={send} reload={load} />}
        </>
      )}

      {view === 'shoulders' && <ShouldersAndSpine {...adv} />}
      {view === 'breathing' && <BreathingView {...adv} />}
      {view === 'fit' && <FitView {...adv} onTargets={p.limbs.some((l) => l.mode === 'ik')} />}

      {view === 'bones' && (p.kkpe !== 'missing' ? <BonesSection id={id} /> : <KkpeMissing state={p.kkpe} id={id} reload={load} />)}
    </div>
  );
}


function KkpeMissing({ state, id, reload }: { state: Posing['kkpe']; id: number; reload: () => void }) {
  if (state === 'off')
    return (
      <EmptyState
        title="KKPE is switched off for this character"
        action={
          <button className="btn primary" onClick={() => call('posing.kkpeOn', { id }).then(reload)}>
            Turn it on
          </button>
        }
      />
    );
  if (state === 'notAttached') return <EmptyState title="KKPE hasn't picked this character up yet">Select the character once in Studio.</EmptyState>;
  return (
    <EmptyState title="Advanced posing needs KKPE">
      Install KK Pose Editor, then restart CharaStudio.
    </EmptyState>
  );
}

// ------------------------------------------------------------------ physics

function Xyz({ v, step, onChange }: { v: number[]; step: number; onChange: (v: number[]) => void }) {
  return (
    <div className="posing-xyz">
      {[0, 1, 2].map((i) => (
        <DragNumber
          key={i}
          label={'XYZ'[i]}
          color={['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'][i]}
          value={v[i] ?? 0}
          step={step}
          digits={4}
          onCommit={(n) => onChange(v.map((x, j) => (j === i ? n : x)))}
        />
      ))}
    </div>
  );
}

/**
 * Physics as one list and one editor (like the pose editor): everything that moves — the body's soft parts, then
 * hair, skirt and accessories — each line with its switch and a short summary; the picked one's values beside it.
 */
function PhysicsSection({ id, p, setP, send, reload }: { id: number; p: Posing; setP: React.Dispatch<React.SetStateAction<Posing | null>>; send: (k: string, f: () => void) => void; reload: () => void }) {
  const [pick, setPickState] = useState<string | null>(() => {
    try {
      return localStorage.getItem('kf.physics.pick');
    } catch {
      return null;
    }
  });
  const setPick = (k: string) => {
    setPickState(k);
    try {
      localStorage.setItem('kf.physics.pick', k);
    } catch {
      /* not remembered */
    }
  };
  const [q, setQ] = useState('');
  const [openCol, setOpenCol] = useState<Set<string>>(new Set());
  const colliders = p.colliders ?? [];
  if (!p.bust.length && !p.dyn.length && !colliders.length) return null;
  const colLocal = (path: string, v: Partial<ColliderRow>) =>
    setP((s) => (s ? { ...s, colliders: (s.colliders ?? []).map((c) => (c.path === path ? { ...c, ...v, edited: true } : c)) } : s));
  const colSet = (path: string, v: Partial<ColliderRow>) => {
    colLocal(path, v);
    send(`col|${path}|${Object.keys(v).join()}`, () => call('posing.collider', { id, path, ...v }));
  };
  const colReset = (path: string) =>
    call<ColliderRow[]>('posing.collider', { id, path, reset: true }).then((r) => r && setP((s) => (s ? { ...s, colliders: r } : s)));
  const bust = (which: string, v: Record<string, unknown>) => call<BustRow[]>('posing.bust', { id, which, ...v }).then((r) => r && setP((s) => (s ? { ...s, bust: r } : s)));
  const dynLocal = (path: string, v: Partial<DynRow>) => setP((s) => (s ? { ...s, dyn: s.dyn.map((d) => (d.path === path ? { ...d, ...v, edited: true } : d)) } : s));
  const dyn = (path: string, v: Partial<DynRow>) => {
    dynLocal(path, v);
    send(`dyn|${path}|${Object.keys(v).join()}`, () => call('posing.dyn', { id, path, ...v }));
  };
  const words = q.trim().toLowerCase();
  const nice = (d: DynRow) => d.label || boneLabel(d.name);
  const busts = p.bust.filter((b) => !words || b.label.toLowerCase().includes(words));
  const list = p.dyn.filter((d) => !words || `${nice(d)} ${d.name}`.toLowerCase().includes(words));
  const kindOf = (d: DynRow) => (/hair/i.test(d.name) ? 'Hair' : /_sk_|skirt/i.test(d.name) ? 'Skirt' : /acs|acce/i.test(d.path) ? 'Accessories' : 'Other');
  const kinds = ['Hair', 'Skirt', 'Accessories', 'Other'].map((k) => ({ k, rows: list.filter((d) => kindOf(d) === k) })).filter((g) => g.rows.length);
  // colliders, by the body region they sit on (closed until opened, or while searching)
  const cols = colliders.filter((c) => !words || `${colliderName(c.name)} ${c.name}`.toLowerCase().includes(words));
  const colRegion = (c: ColliderRow) => boneRegion(colliderBone(c.name));
  const colGroups = REGIONS.map((r) => ({ r, rows: cols.filter((c) => colRegion(c) === r) })).filter((g) => g.rows.length);
  const curCol = pick?.startsWith('col:') ? colliders.find((c) => `col:${c.path}` === pick) : undefined;
  const colShort = (c: ColliderRow) => (c.height > c.radius * 2 ? `size ${c.radius.toFixed(3)} · length ${c.height.toFixed(3)}` : `size ${c.radius.toFixed(3)} · round`);
  // what's picked: a soft part of the body or a swaying part (else the first in the list)
  const curBust = pick?.startsWith('bust:') ? p.bust.find((b) => `bust:${b.id}` === pick) : undefined;
  const curDyn = !curBust ? p.dyn.find((d) => `dyn:${d.path}` === pick) : undefined;
  const fallbackBust = !curBust && !curDyn && !curCol ? (busts[0] ?? null) : null;
  const fallbackDyn = !curBust && !curDyn && !curCol && !fallbackBust ? (list[0] ?? null) : null;
  const b = curBust ?? fallbackBust ?? undefined;
  const cur = curDyn ?? fallbackDyn ?? undefined;
  const pickedKey = curCol ? `col:${curCol.path}` : b ? `bust:${b.id}` : cur ? `dyn:${cur.path}` : null;

  return (
    <div className="phys">
      <nav className="phys-list" aria-label="What moves">
        <input className="input search" aria-label="Find a part" placeholder={`Find a part (${p.bust.length + p.dyn.length + colliders.length})`} value={q} onChange={(e) => setQ(e.target.value)} />
        {busts.length > 0 && (
          <div>
            <div className="body-subhead">
              Body <small>{busts.length}</small>
              <Help text="Bust and buttocks physics." />
            </div>
            {busts.map((r) => (
              <div key={r.id} className={`posing-dyn-item ${pickedKey === `bust:${r.id}` ? 'on' : ''}`}>
                <button className={`switch ${r.enabled ? 'on' : ''}`} aria-pressed={r.enabled} title={r.enabled ? 'Physics on' : 'Physics off'} onClick={() => bust(r.id, { enabled: !r.enabled })}>
                  <span />
                </button>
                <button className="posing-dyn-pick" aria-pressed={pickedKey === `bust:${r.id}`} onClick={() => setPick(`bust:${r.id}`)}>
                  <span className="posing-dyn-name">{r.label}</span>
                  <small className={r.edited ? 'changed' : ''}>{r.enabled ? 'moves' : 'still'}{r.edited ? ' · changed' : ''}</small>
                </button>
              </div>
            ))}
          </div>
        )}
        {kinds.map((g) => (
          <div key={g.k}>
            <div className="body-subhead">
              {g.k} <small>{g.rows.length}</small>
            </div>
            {g.rows.map((d) => (
              <div key={d.path} className={`posing-dyn-item ${pickedKey === `dyn:${d.path}` ? 'on' : ''}`}>
                <button className={`switch ${d.enabled ? 'on' : ''}`} aria-pressed={d.enabled} title={d.enabled ? 'Physics on' : 'Physics off'} onClick={() => dyn(d.path, { enabled: !d.enabled })}>
                  <span />
                </button>
                <button className="posing-dyn-pick" aria-pressed={pickedKey === `dyn:${d.path}`} onClick={() => setPick(`dyn:${d.path}`)}>
                  <span className="posing-dyn-name">{nice(d)}</span>
                  <small className={d.edited ? 'changed' : ''}>
                    weight {d.weight.toFixed(2)} · stiffness {d.stiffness.toFixed(2)}
                  </small>
                </button>
              </div>
            ))}
          </div>
        ))}
        {colGroups.length > 0 && (
          <div>
            <div className="body-subhead">
              Colliders <small>{cols.length}</small>
              <Help text="Shapes on the body that hair and cloth bump into." />
            </div>
            {colGroups.map((g) => {
              const open = !!words || openCol.has(g.r) || (curCol != null && colRegion(curCol) === g.r);
              return (
                <div key={g.r}>
                  <button
                    className="phys-region"
                    aria-expanded={open}
                    onClick={() =>
                      setOpenCol((s0) => {
                        const n = new Set(s0);
                        if (n.has(g.r)) n.delete(g.r);
                        else n.add(g.r);
                        return n;
                      })
                    }
                  >
                    <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} />
                    {g.r} <small>{g.rows.length}</small>
                    {g.rows.some((c) => c.edited) && <span className="posing-changed-dot" title="Changed here" />}
                  </button>
                  {open &&
                    g.rows.map((c) => (
                      <div key={c.path} className={`posing-dyn-item phys-col ${pickedKey === `col:${c.path}` ? 'on' : ''}`}>
                        <button className="posing-dyn-pick" aria-pressed={pickedKey === `col:${c.path}`} onClick={() => setPick(`col:${c.path}`)}>
                          <span className="posing-dyn-name">{colliderName(c.name)}</span>
                          <small className={c.edited ? 'changed' : ''}>{colShort(c)}</small>
                        </button>
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
        {!busts.length && !kinds.length && !colGroups.length && <div className="empty">Nothing matches</div>}
      </nav>

      <div className="phys-editor">
        {curCol && <ColliderEditor id={id} cur={curCol} set={colSet} reset={colReset} />}
        {b && (
          <div className="posing-card">
            <header>
              <b>{b.label}</b>
              <span className="spacer" />
              <button className="btn small solid" disabled={!b.edited} onClick={() => bust(b.id, { reset: true })}>
                Reset
              </button>
            </header>
            <div className="posing-keyed">
              <SwitchCard on={b.enabled} label="Moves (physics on)" onChange={(v) => bust(b.id, { enabled: v })} />
              <KeyBtn id={id} track={bustTrack(b.id, 'enabled')} label={`${b.label} physics on/off`} />
            </div>
            <div className="posing-row stacked">
              <span className="posing-row-label">
                Gravity <KeyBtn id={id} track={bustTrack(b.id, 'gravity')} label={`${b.label} gravity`} />
              </span>
              <Xyz v={b.gravity} step={0.0005} onChange={(v) => bust(b.id, { gravity: v })} />
            </div>
            <div className="posing-row stacked">
              <span className="posing-row-label">
                Force <KeyBtn id={id} track={bustTrack(b.id, 'force')} label={`${b.label} force`} />
              </span>
              <Xyz v={b.force} step={0.0005} onChange={(v) => bust(b.id, { force: v })} />
            </div>
          </div>
        )}
        {cur && (
          <div className="posing-card posing-dyn-editor">
            <header>
              <b>{nice(cur)}</b>
              <span className="spacer" />
              <button className="btn small solid" disabled={!cur.edited} onClick={() => call('posing.dyn', { id, path: cur.path, reset: true }).then(reload)}>
                Reset
              </button>
            </header>
            <div className="posing-keyed">
              <SwitchCard on={cur.enabled} label="Sways (physics on)" onChange={(v) => dyn(cur.path, { enabled: v })} />
              <KeyBtn id={id} track={dynTrack(cur.path, 'enabled')} label={`${nice(cur)} physics on/off`} />
            </div>
            {(['weight', 'stiffness'] as const).map((k) => (
              <NumRow
                key={k}
                label={k === 'weight' ? 'Weight' : 'Stiffness'}
                value={cur[k]}
                min={0}
                max={1}
                step={0.01}
                onChange={(v) => dyn(cur.path, { [k]: v })}
                tools={
                  <span className="fx-tools">
                    <KeyBtn id={id} track={dynTrack(cur.path, k)} label={`${nice(cur)} ${k}`} />
                  </span>
                }
              />
            ))}
            <details className="face-more">
              <summary>Bounce, drag, size, gravity and force</summary>
              {(['elasticity', 'damping', 'inertia', 'radius'] as const).map((k) => (
                <NumRow
                  key={k}
                  label={{ elasticity: 'Bounce', damping: 'Drag', inertia: 'Inertia', radius: 'Size' }[k]}
                  value={cur[k]}
                  min={0}
                  max={1}
                  step={0.01}
                  onChange={(v) => dyn(cur.path, { [k]: v })}
                  tools={
                    <span className="fx-tools">
                      <KeyBtn id={id} track={dynTrack(cur.path, k)} label={`${nice(cur)} ${k}`} />
                    </span>
                  }
                />
              ))}
              <div className="posing-row stacked">
                <span className="posing-row-label">
                  Gravity <KeyBtn id={id} track={dynTrack(cur.path, 'gravity')} label={`${nice(cur)} gravity`} />
                </span>
                <Xyz v={cur.gravity} step={0.001} onChange={(v) => dyn(cur.path, { gravity: v })} />
              </div>
              <div className="posing-row stacked">
                <span className="posing-row-label">
                  Force <KeyBtn id={id} track={dynTrack(cur.path, 'force')} label={`${nice(cur)} force`} />
                </span>
                <Xyz v={cur.force} step={0.001} onChange={(v) => dyn(cur.path, { force: v })} />
              </div>
            </details>
          </div>
        )}
        {!b && !cur && !curCol && <EmptyState title="Pick a part" />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ every bone by number

interface BoneRow {
  name: string;
  label: string | null;
  depth: number;
  edited: boolean;
  fk: boolean;
}
interface BoneVals {
  name: string;
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
  edited: boolean;
}

function BonesSection({ id }: { id: number }) {
  const [bones, setBones] = useState<BoneRow[] | null>(null);
  const [q, setQ] = useState('');
  const [editedOnly, setEditedOnly] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [vals, setVals] = useState<BoneVals | null>(null);
  const [mirror, setMirror] = useState(false);
  const [region, setRegion] = useState<Region | 'All'>('All');
  const loadList = useCallback(() => call<BoneRow[]>('posing.bones', { id }).then((r) => r && setBones(r)), [id]);
  const loadBone = useCallback((name: string) => call<{ bones: BoneVals[] }>('face.get', { id, bones: [name] }).then((r) => setVals(r?.bones[0] ?? null)), [id]);
  useEffect(() => {
    loadList();
  }, [loadList]);
  useEffect(() => {
    if (sel) loadBone(sel);
  }, [sel, loadBone]);
  useEffect(() => {
    const h = () => {
      loadList();
      if (sel) loadBone(sel);
    };
    window.addEventListener('kf:history', h);
    return () => window.removeEventListener('kf:history', h);
  }, [loadList, loadBone, sel]);

  const words = q.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!bones) return [];
    return bones.filter((b) => (!editedOnly || b.edited) && (!words || b.name.toLowerCase().includes(words) || (b.label || boneLabel(b.name)).toLowerCase().includes(words)));
  }, [bones, words, editedOnly]);
  // where to look first: the body's regions, with how many bones each has (after search / Changed only)
  const counts = useMemo(() => {
    const m = new Map<Region, number>();
    for (const b of shown) m.set(boneRegion(b.name), (m.get(boneRegion(b.name)) ?? 0) + 1);
    return m;
  }, [shown]);
  const inRegion = region === 'All' ? shown : shown.filter((b) => boneRegion(b.name) === region);
  const LIMIT = 200;
  const set = (ch: 'pos' | 'rot' | 'scale', v: [number, number, number]) => {
    if (!sel) return;
    setVals((s) => (s ? { ...s, [ch]: v, edited: true } : s));
    call<BoneVals>('face.set', { id, bone: sel, [ch]: v, mirror }).then((r) => {
      if (r) setBones((list) => list?.map((b) => (b.name === sel ? { ...b, edited: true } : b)) ?? list);
    });
  };
  const selRow = bones?.find((b) => b.name === sel);

  return (
    <Section
      title="Every bone"
      help="Move, turn or size any bone by numbers (KKPE)."
    >
      <div className="body-bar">
        <input className="input search" placeholder={bones ? `Find a bone (${bones.length})…` : 'Loading bones…'} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={`btn chip ${editedOnly ? 'on' : ''}`} aria-pressed={editedOnly} onClick={() => setEditedOnly(!editedOnly)}>
          Changed only
        </button>
      </div>
      <div className="ct-chips posing-bone-regions" role="group" aria-label="Region">
        {(['All', ...REGIONS.filter((r) => r !== 'Accessories')] as (Region | 'All')[]).map((r) => {
          const n = r === 'All' ? shown.length : counts.get(r) ?? 0;
          if (r !== 'All' && !n) return null;
          return (
            <button key={r} className={`btn chip ${region === r ? 'on' : ''}`} aria-pressed={region === r} onClick={() => setRegion(r)}>
              {r} <small>{n}</small>
            </button>
          );
        })}
      </div>
      <div className="posing-bones">
        <div className="posing-bone-list" role="listbox" aria-label="Bones">
          {inRegion.slice(0, LIMIT).map((b) => (
            <button key={b.name} role="option" aria-selected={sel === b.name} title={b.name} className={`posing-bone ${sel === b.name ? 'on' : ''}`} style={{ paddingLeft: 8 + Math.min(b.depth, 14) * (words || region !== 'All' ? 0 : 8) }} onClick={() => setSel(b.name)}>
              <span>{b.label || boneLabel(b.name)}</span>
              {b.fk && <span className="posing-tag">FK</span>}
              {b.edited && <span className="body-dot" />}
            </button>
          ))}
          {inRegion.length > LIMIT && <div className="pn-note">{inRegion.length - LIMIT} more</div>}
          {bones && !inRegion.length && <div className="pn-note">No bone matches.</div>}
        </div>
        <div className="posing-bone-edit">
          {!sel || !vals ? (
            <EmptyState title="Pick a bone" />
          ) : (
            <>
              <div className="posing-bone-title">
                <b>{selRow?.label || boneLabel(sel)}</b>
                <small>{sel}</small>
              </div>
              <div className="body-edit">
                <Vec label="Move" v={vals.pos} step={0.001} onChange={(v) => set('pos', v)} />
                {selRow?.fk ? <div className="pn-note">Turned by its FK joint</div> : <Vec label="Turn" v={vals.rot} step={0.5} onChange={(v) => set('rot', v)} />}
                <Vec label="Size" v={vals.scale} step={0.01} onChange={(v) => set('scale', v)} />
                <div className="body-edit-last">
                  {/_[LR]$/.test(sel) && <SwitchCard on={mirror} label="Both sides" onChange={setMirror} />}
                  <span className="spacer" />
                  <button
                    className="btn small solid"
                    disabled={!vals.edited}
                    onClick={() =>
                      call('face.reset', { id, bones: [sel], mirror }).then(() => {
                        loadBone(sel);
                        loadList();
                      })
                    }
                  >
                    Reset
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </Section>
  );
}

/** "cf_hit_thigh01_L" → "Thigh 1 (left)": colliders are named after the bone they sit on. */
/** The bone a collider sits on: "cf_hit_arm_L" and the KK_Colliders mod's "KK_Colliders_cf_s_arm02_L__2". */
function colliderBone(name: string): string {
  return name.replace(/^KK_Colliders_/i, '').replace(/__\d+$/, '').replace(/^c([fm])_hit_/i, 'c$1_j_');
}
function colliderName(name: string): string {
  const bone = colliderBone(name);
  const label = boneLabel(bone);
  const base = label && label !== bone ? label : bone.replace(/^c[fm]_[a-z]_/i, '').replace(/_/g, ' ');
  const nth = /__(\d+)$/.exec(name);
  return base + (nth ? ` #${nth[1]}` : '') + (/^KK_Colliders_/i.test(name) ? ' (extra)' : '');
}

/** One collider's values: size, length, outside / inside, and its place and direction folded away. */
function ColliderEditor({ id, cur, set, reset }: { id: number; cur: ColliderRow; set: (path: string, v: Partial<ColliderRow>) => void; reset: (path: string) => void }) {
  const nm = colliderName(cur.name);
  return (
    <div className="posing-card posing-dyn-editor">
      <header>
        <b>{nm}</b>
        <span className="spacer" />
        <button className="btn small solid" disabled={!cur.edited} onClick={() => reset(cur.path)}>
          Reset
        </button>
      </header>
      <NumRow
        label="Size"
        value={cur.radius}
        min={0}
        max={Math.max(0.3, cur.radius * 2)}
        step={0.001}
        onChange={(v) => set(cur.path, { radius: v })}
        tools={
          <span className="fx-tools">
            <KeyBtn id={id} track={colliderTrack(cur.path, 'radius')} label={`${nm} collider size`} />
          </span>
        }
      />
      <NumRow
        label="Length"
        value={cur.height}
        min={0}
        max={Math.max(0.6, cur.height * 2)}
        step={0.001}
        onChange={(v) => set(cur.path, { height: v })}
        tools={
          <span className="fx-tools">
            <KeyBtn id={id} track={colliderTrack(cur.path, 'height')} label={`${nm} collider length`} />
          </span>
        }
      />
      <div className="fx-row">
        <label>
          Holds things
        </label>
        <div className="seg">
          {['Outside', 'Inside'].map((w, i) => (
            <button key={w} className={cur.bound === i ? 'on' : ''} onClick={() => set(cur.path, { bound: i })}>
              {w}
            </button>
          ))}
        </div>
        <span className="fx-tools">
          <KeyBtn id={id} track={colliderTrack(cur.path, 'bound')} label={`${nm} collider outside/inside`} />
        </span>
      </div>
      <details className="face-more">
        <summary>Place and direction</summary>
        <div className="posing-row stacked">
          <span className="posing-row-label">
            Centre <KeyBtn id={id} track={colliderTrack(cur.path, 'center')} label={`${nm} collider centre`} />
          </span>
          <Xyz v={cur.center} step={0.001} onChange={(v) => set(cur.path, { center: v })} />
        </div>
        <div className="fx-row">
          <label>
            Runs along <Help text="The axis a long collider stretches along." />
          </label>
          <div className="seg">
            {['X', 'Y', 'Z'].map((w, i) => (
              <button key={w} className={cur.direction === i ? 'on' : ''} onClick={() => set(cur.path, { direction: i })}>
                {w}
              </button>
            ))}
          </div>
          <span className="fx-tools">
            <KeyBtn id={id} track={colliderTrack(cur.path, 'direction')} label={`${nm} collider direction`} />
          </span>
        </div>
      </details>
    </div>
  );
}
