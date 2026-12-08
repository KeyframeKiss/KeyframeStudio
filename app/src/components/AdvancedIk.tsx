import { call, toast, useStore } from '../state/store';
import { advIkTrack } from '../lib/posingTracks';
import { Columns, Panel, Section } from './Page';
import { Chips, EmptyState, NumRow, SwitchCard } from './EditorBits';
import { DragNumber } from './DragNumber';
import { KeyBtn } from './PosingKey';

/**
 * Character › Posing: the AdvIK plugin's options — shoulders that follow the arms, the spine, breathing, and fitting IK
 * targets to another body size. Set on every selected character. Bridge: advik.* (Api/AdvIkApi.cs).
 */

export interface AdvIk {
  [key: string]: number | boolean | Fit | null;
  fit: Fit | null;
}
interface Fit {
  centroid: string;
  chains: Record<string, boolean>;
  /** How far the body is from the one its targets were placed for (0 = they fit). */
  off: number;
}
interface Props {
  id: number;
  ids: number[];
  v: AdvIk | null;
  /** Show a change at once; the bridge's answer isn't awaited. */
  patch: (v: Partial<AdvIk>) => void;
  send: (key: string, run: () => void) => void;
  reload: () => void;
}

/** One number with its ◆. */
function Num({ p, k, label, help, min, max, step, percent, unit }: { p: Props; k: string; label: string; help?: string; min: number; max: number; step: number; percent?: boolean; unit?: string }) {
  const set = setter(p);
  const f = percent ? 100 : 1;
  return (
    <NumRow
      label={label}
      help={help}
      value={Number(p.v?.[k] ?? 0) * f}
      min={min * f}
      max={max * f}
      step={step * f}
      digits={percent || step >= 1 ? 0 : 2}
      unit={percent ? '%' : unit}
      onChange={(n) => set({ [k]: n / f })}
      tools={
        <span className="fx-tools">
          <KeyBtn id={p.id} ids={p.ids} track={advIkTrack(k)} label={label.toLowerCase()} />
        </span>
      }
    />
  );
}

const setter = (p: Props) => (v: Record<string, number | boolean>) => {
  p.patch(v);
  p.send(`advik|${Object.keys(v).join()}`, () => call('advik.set', { ids: p.ids, ...v }));
};

function Sw({ p, k, label, help }: { p: Props; k: string; label: string; help?: string }) {
  return <SwitchCard on={!!p.v?.[k]} label={label} help={help} onChange={(on) => setter(p)({ [k]: on })} />;
}

function Reset({ p, group }: { p: Props; group: 'shoulders' | 'joints' | 'breath' }) {
  return (
    <button className="btn small solid" onClick={() => call('advik.reset', { ids: p.ids, group }).then(p.reload)}>
      Reset
    </button>
  );
}

export function AdvIkMissing({ title }: { title: string }) {
  const feature = useStore((s) => s.hello?.features?.find((f) => f.id === 'advik'));
  if (feature?.status === 'off') return <EmptyState title={title}>{feature.reason}</EmptyState>;
  if (feature && feature.status !== 'missing') return <EmptyState title="AdvIK hasn't picked this character up yet" />;
  return <EmptyState title={title}>Install AdvIKPlugin, then restart CharaStudio.</EmptyState>;
}

export function ShouldersAndSpine(p: Props) {
  if (!p.v) return <AdvIkMissing title="Shoulders and spine need AdvIK" />;
  const on = !!p.v.shoulders;
  const sides = !!p.v.separate;
  return (
    <Section title="Shoulders and spine" help="For limbs on a target (IK).">
      <Columns>
        <Panel title="Shoulders" actions={<Reset p={p} group="shoulders" />}>
          <div className="ed-options">
            <Sw p={p} k="shoulders" label="Follow the arms" help="A shoulder moves along when its arm reaches." />
            {on && <Sw p={p} k="separate" label="Separate sides" />}
          </div>
          {on && (
            <>
              <Num p={p} k="weight" label={sides ? 'Left amount' : 'Amount'} min={0} max={5} step={0.05} />
              <Num p={p} k="offset" label={sides ? 'Left starts early' : 'Starts early'} help="How soon it joins in, before the arm is straight." min={0} max={1} step={0.01} />
              {sides && (
                <>
                  <Num p={p} k="weightR" label="Right amount" min={0} max={5} step={0.05} />
                  <Num p={p} k="offsetR" label="Right starts early" min={0} max={1} step={0.01} />
                </>
              )}
              <div className="ed-options">
                <Sw p={p} k="reverseL" label="Raise left" help="Goes up instead of down when the hand is low." />
                <Sw p={p} k="reverseR" label="Raise right" help="Goes up instead of down when the hand is low." />
                <Sw p={p} k="shoulderJoints" label="Add their joints" help="Adds the shoulders' FK turns on top." />
              </div>
            </>
          )}
        </Panel>
        <Panel title="Spine and toes" actions={<Reset p={p} group="joints" />}>
          <Num p={p} k="stiffness" label="Stiff spine" help="Resists when the shoulders and hips are pushed together." min={0} max={1} step={0.01} percent />
          <div className="ed-options">
            <Sw p={p} k="spineJoints" label="Add the spine's joints" help="Adds the spine's FK turns on top." />
            <Sw p={p} k="toeJoints" label="Add the toes' joints" help="Adds the toes' FK turns while FK is off." />
          </div>
        </Panel>
      </Columns>
    </Section>
  );
}

const BREATHS = [
  { id: 'asleep', label: 'Asleep', v: { bpm: 10, size: 1.2, inhale: 0.4, hold: 0.05, pause: 0.3, still: 0.8 } },
  { id: 'calm', label: 'Calm', v: { bpm: 12, size: 0.7, inhale: 0.45, hold: 0.1, pause: 0.15, still: 0.6 } },
  { id: 'normal', label: 'Normal', v: { bpm: 15, size: 1, inhale: 0.6, hold: 0.1, pause: 0.05, still: 0.5 } },
  { id: 'tired', label: 'Out of breath', v: { bpm: 40, size: 2, inhale: 0.5, hold: 0, pause: 0, still: 0.1 } },
];
const SHAPES: { k: string; label: string; min: number; max: number; step: number }[] = [
  { k: 'all', label: 'Everything', min: 0, max: 3, step: 0.01 },
  { k: 'chest', label: 'Upper chest', min: 0, max: 0.3, step: 0.001 },
  { k: 'ribs', label: 'Ribs', min: 0, max: 0.3, step: 0.001 },
  { k: 'belly', label: 'Belly', min: -0.2, max: 0.2, step: 0.001 },
];

export function BreathingView(p: Props) {
  if (!p.v) return <AdvIkMissing title="Breathing needs AdvIK" />;
  const set = setter(p);
  const same = BREATHS.find((b) => Object.entries(b.v).every(([k, x]) => Math.abs(Number(p.v?.[k]) - x) < 0.005));
  return (
    <Section title="Breathing" help="With the rate keyed, the breath follows the timeline: the same on every play and render." actions={<Reset p={p} group="breath" />}>
      <div className="ed-options advik-breath-top">
        <Sw p={p} k="breathing" label="Breathes" />
        <Chips list={BREATHS} value={p.v.breathing ? (same?.id ?? '') : ''} onPick={(b) => set({ breathing: true, ...BREATHS.find((x) => x.id === b)!.v })} />
      </div>
      <Columns>
        <Panel title="Breath" dim={!p.v.breathing}>
          <Num p={p} k="bpm" label="Breaths a minute" min={1} max={80} step={1} />
          <Num p={p} k="size" label="Size" min={0} max={3} step={0.01} />
          <Num p={p} k="inhale" label="Breathing in" help="How much of each breath goes in." min={0.05} max={0.95} step={0.01} percent />
          <Num p={p} k="hold" label="Hold" help="Held when full." min={0} max={0.95} step={0.01} percent />
          <Num p={p} k="pause" label="Pause" help="Rest when empty." min={0} max={0.95} step={0.01} percent />
          <Num p={p} k="still" label="Still shoulders" min={0} max={1} step={0.01} percent />
        </Panel>
        <Panel title="Shape" help="How much each part grows: width, height, depth." dim={!p.v.breathing}>
          {SHAPES.map((s) => (
            <div className="fx-row" key={s.k}>
              <label>{s.label}</label>
              <div className="posing-xyz">
                {['X', 'Y', 'Z'].map((a, i) => (
                  <DragNumber
                    key={a}
                    label={'WHD'[i]}
                    title={['Width', 'Height', 'Depth'][i]}
                    color={['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'][i]}
                    value={Number(p.v?.[s.k + a] ?? 0)}
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    digits={s.step < 0.01 ? 3 : 2}
                    onCommit={(n) => set({ [s.k + a]: n })}
                  />
                ))}
              </div>
            </div>
          ))}
        </Panel>
      </Columns>
    </Section>
  );
}

const ANCHORS = [
  { id: 'AUTO', label: 'Auto' },
  { id: 'BODY', label: 'Body' },
  { id: 'FEET', label: 'Feet', help: 'Standing' },
  { id: 'THIGH', label: 'Hips', help: 'Sitting' },
  { id: 'KNEE', label: 'Knees', help: 'Kneeling' },
  { id: 'HAND', label: 'Hands', help: 'Hanging' },
  { id: 'ELBOW', label: 'Elbows', help: 'Lying' },
  { id: 'SHOULDER', label: 'Shoulders', help: 'Lying' },
];
const LIMBS: [string, string][] = [
  ['LEFT_ARM', 'Left arm'],
  ['RIGHT_ARM', 'Right arm'],
  ['LEFT_LEG', 'Left leg'],
  ['RIGHT_LEG', 'Right leg'],
];

export function FitView(p: Props & { onTargets: boolean }) {
  const f = p.v?.fit;
  if (!f) return <AdvIkMissing title="Fit to body needs AdvIK" />;
  const [part, side = ''] = f.centroid.split('_');
  const save = (v: { centroid?: string; chains?: Record<string, boolean> }) => {
    p.patch({ fit: { ...f, ...v, chains: { ...f.chains, ...v.chains } } });
    call('advik.set', { ids: p.ids, ...v }).then(p.reload);
  };
  const pick = (a: string, s = side || 'CENTER') => save({ centroid: a === 'AUTO' || a === 'BODY' ? a : `${a}_${s}` });
  const fit = async () => {
    const r = await call<{ moved: number; keyed: boolean }>('advik.fit', { ids: p.ids });
    if (r) toast(r.keyed ? 'Fitted. Keyed targets go back at the next key' : 'Targets fitted', r.keyed ? 'info' : 'done');
    p.reload();
  };
  const state = !p.onTargets ? 'No limb is on a target' : f.off ? `The body changed by ${Math.round(f.off * 100)}%` : 'The targets fit';
  return (
    <Section title="Fit to body" help="After a swap or a size change: moves the targets so the pose fits the new body.">
      <Panel
        title={state}
        actions={
          <button className="btn primary" disabled={!p.onTargets || !f.off} onClick={fit}>
            Fit the targets
          </button>
        }
      >
        <div className="fx-row">
          <label>Stays in place</label>
          <Chips list={ANCHORS} value={part} onPick={(a) => pick(a)} />
        </div>
        {side && (
          <div className="fx-row">
            <label>Side</label>
            <div className="seg">
              {[
                ['CENTER', 'Both'],
                ['LEFT', 'Left'],
                ['RIGHT', 'Right'],
              ].map(([s, l]) => (
                <button key={s} className={side === s ? 'on' : ''} onClick={() => pick(part, s)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="ed-options">
          {LIMBS.map(([k, l]) => (
            <SwitchCard key={k} on={f.chains[k] !== false} label={l} onChange={(on) => save({ chains: { [k]: on } })} />
          ))}
        </div>
      </Panel>
    </Section>
  );
}
