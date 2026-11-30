/**
 * The pose editor's joints in a body's terms. Koikatsu's joints all rest at 0 (a T-pose), so each joint's three stored
 * angles (what joint posing keeps and Timeline keys) already turn about the body's own axes: here each gets a name
 * and the sign that makes "more" mean the same on both sides. Measured on a character: from a T-pose, each joint
 * turned +30° about each axis and where the next joint went.
 */

export type Side = 'L' | 'R' | '';
export type RegionId = 'head' | 'back' | 'armR' | 'armL' | 'handR' | 'handL' | 'legR' | 'legL';

export interface AxisDef {
  /** what the slider is called ("Bend", "Raise"…) */
  label: string;
  /** which stored angle: 0 = x, 1 = y, 2 = z */
  axis: 0 | 1 | 2;
  /** multiplies the stored angle into the shown one (so + means the same on both sides) */
  sign: 1 | -1;
  /** the slider's sweep (any angle can still be typed) */
  min: number;
  max: number;
  help?: string;
}

export interface JointDef {
  name: string;
  label: string;
  region: RegionId;
  side: Side;
  axes: AxisDef[];
  /**
   * Its angles when straight. 0 for almost every joint; a finger's base rests turned half a turn along its length
   * (with all zeros the fingers lie nails-down), so its angles are read and set from there.
   */
  rest?: number[];
}

export const REGIONS: { id: RegionId; label: string }[] = [
  { id: 'head', label: 'Head & neck' },
  { id: 'back', label: 'Back & hips' },
  { id: 'armR', label: 'Right arm' },
  { id: 'armL', label: 'Left arm' },
  { id: 'handR', label: 'Right hand' },
  { id: 'handL', label: 'Left hand' },
  { id: 'legR', label: 'Right leg' },
  { id: 'legL', label: 'Left leg' },
];

const ax = (label: string, axis: 0 | 1 | 2, sign: 1 | -1, min = -90, max = 90, help?: string): AxisDef => ({ label, axis, sign, min, max, help });

/** Back, neck and head: + bends forward, turns right, leans right. */
const trunk = (bend: string, turn = 'Turn', lean = 'Lean') => [
  ax(bend, 0, 1, -60, 90, 'Forward is +'),
  ax(turn, 1, 1, -90, 90, 'To the right is +'),
  ax(lean, 2, -1, -60, 60, 'To the right is +'),
];

/** An arm's joints, a hand or a finger, on one side (the two sides mirror). */
const armAxes = (side: 'L' | 'R', kind: 'shoulder' | 'arm' | 'elbow' | 'wrist' | 'finger' | 'thumb'): AxisDef[] => {
  const s = side === 'R' ? 1 : -1;
  // stored z raises a right arm / lowers a left one; stored y swings a right arm back / a left one forward
  const up = s as 1 | -1;
  const fwd = (-s) as 1 | -1;
  switch (kind) {
    case 'shoulder':
      return [ax('Raise', 2, up, -30, 45), ax('Forward', 1, fwd, -30, 30), ax('Twist', 0, 1, -30, 30)];
    case 'arm':
      return [ax('Raise', 2, up, -90, 120, 'Up is +, down to the side is −'), ax('Forward', 1, fwd, -60, 120, 'In front is +'), ax('Twist', 0, 1, -120, 120)];
    case 'elbow':
      return [ax('Bend', 1, fwd, -10, 150, 'The forearm folds forward toward the upper arm'), ax('Twist', 0, 1, -120, 120, 'Turn the forearm (palm up or down)'), ax('Sideways', 2, up, -30, 30)];
    case 'wrist':
      return [ax('Bend', 2, (-up) as 1 | -1, -80, 80, 'Palm toward the forearm is +'), ax('Side', 1, fwd, -40, 40, 'Toward the thumb is +'), ax('Twist', 0, 1, -60, 60)];
    // fingers in their resting frame (see `rest`): curling toward the palm is +z on the right, −z on the left
    case 'finger':
      return [ax('Curl', 2, up, -20, 100, 'Toward the palm is +'), ax('Spread', 1, fwd, -30, 30, 'Toward the thumb is +'), ax('Twist', 0, 1, -30, 30)];
    case 'thumb':
      return [ax('Curl', 2, up, -40, 80, 'Toward the palm is +'), ax('Across', 1, fwd, -60, 60), ax('Twist', 0, 1, -60, 60)];
  }
};

/** A leg's joints on one side: + lifts forward, bends the knee, points the toes, goes out to the side. */
const legAxes = (side: 'L' | 'R', kind: 'thigh' | 'knee' | 'ankle' | 'foot' | 'toes'): AxisDef[] => {
  const out = (side === 'R' ? 1 : -1) as 1 | -1;
  switch (kind) {
    case 'thigh':
      return [ax('Lift', 0, -1, -45, 120, 'Forward is +'), ax('Out', 2, out, -30, 80, 'Away from the other leg is +'), ax('Twist', 1, out, -60, 60, 'Knee outward is +')];
    case 'knee':
      return [ax('Bend', 0, 1, -5, 150), ax('Twist', 1, out, -40, 40), ax('Sideways', 2, out, -20, 20)];
    case 'ankle':
      return [ax('Point', 0, 1, -40, 60, 'Toes down is +'), ax('Turn', 1, out, -40, 40, 'Toes outward is +'), ax('Roll', 2, out, -30, 30)];
    case 'foot':
      return [ax('Point', 0, 1, -40, 60, 'Toes down is +'), ax('Turn', 1, out, -40, 40, 'Toes outward is +'), ax('Roll', 2, out, -30, 30)];
    case 'toes':
      return [ax('Curl', 0, 1, -40, 60, 'Down is +'), ax('Turn', 1, out, -20, 20), ax('Roll', 2, out, -20, 20)];
  }
};

const TOES = ['Big toe', 'Second toe', 'Middle toe', 'Fourth toe', 'Little toe'];
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'little'] as const;
const FINGER_LABEL: Record<(typeof FINGERS)[number], string> = { thumb: 'Thumb', index: 'Index finger', middle: 'Middle finger', ring: 'Ring finger', little: 'Little finger' };
const SEGMENT = ['base', 'middle', 'tip'];

function build(): JointDef[] {
  const out: JointDef[] = [
    { name: 'cf_j_head', label: 'Head', region: 'head', side: '', axes: trunk('Nod', 'Turn', 'Tilt') },
    { name: 'cf_j_neck', label: 'Neck', region: 'head', side: '', axes: trunk('Bend') },
    { name: 'cf_j_spine02', label: 'Upper back', region: 'back', side: '', axes: trunk('Bend') },
    { name: 'cf_j_spine01', label: 'Lower back', region: 'back', side: '', axes: trunk('Bend') },
    { name: 'cf_j_waist01', label: 'Pelvis', region: 'back', side: '', axes: [ax('Tilt', 0, -1, -45, 45, 'Tipped back is +'), ax('Turn', 1, 1, -60, 60, 'To the right is +'), ax('Lean', 2, -1, -30, 30, 'To the right is +')] },
    { name: 'cf_j_hips', label: 'Whole body', region: 'back', side: '', axes: trunk('Lean', 'Turn', 'Tip') },
  ];
  for (const s of ['R', 'L'] as const) {
    const side = s === 'R' ? 'Right' : 'Left';
    const arm = `arm${s}` as RegionId;
    out.push(
      { name: `cf_j_shoulder_${s}`, label: 'Shoulder', region: arm, side: s, axes: armAxes(s, 'shoulder') },
      { name: `cf_j_arm00_${s}`, label: 'Upper arm', region: arm, side: s, axes: armAxes(s, 'arm') },
      { name: `cf_j_forearm01_${s}`, label: 'Elbow', region: arm, side: s, axes: armAxes(s, 'elbow') },
      { name: `cf_j_hand_${s}`, label: 'Wrist', region: arm, side: s, axes: armAxes(s, 'wrist') },
    );
    const hand = `hand${s}` as RegionId;
    for (const f of FINGERS)
      for (let k = 1; k <= 3; k++)
        out.push({
          name: `cf_j_${f}0${k}_${s}`,
          label: `${FINGER_LABEL[f]} · ${SEGMENT[k - 1]}`,
          region: hand,
          side: s,
          axes: armAxes(s, f === 'thumb' ? 'thumb' : 'finger'),
          rest: f !== 'thumb' && k === 1 ? [180, 0, 0] : undefined,
        });
    const leg = `leg${s}` as RegionId;
    out.push(
      { name: `cf_j_thigh00_${s}`, label: 'Thigh', region: leg, side: s, axes: legAxes(s, 'thigh') },
      { name: `cf_j_leg01_${s}`, label: 'Knee', region: leg, side: s, axes: legAxes(s, 'knee') },
      { name: `cf_j_leg03_${s}`, label: 'Ankle', region: leg, side: s, axes: legAxes(s, 'ankle') },
      { name: `cf_j_foot_${s}`, label: 'Foot', region: leg, side: s, axes: legAxes(s, 'foot') },
      { name: `cf_j_toes_${s}`, label: 'Toes', region: leg, side: s, axes: legAxes(s, 'toes') },
    );
    // bodies with separate toes (a mod): big toe to little toe, the middle three in two pieces
    TOES.forEach((t, k) => {
      out.push({ name: `cf_j_toes${k}_${s}`, label: t, region: leg, side: s, axes: legAxes(s, 'toes') });
      if (k >= 1 && k <= 3) out.push({ name: `cf_j_toes${k}0_${s}`, label: `${t} · tip`, region: leg, side: s, axes: legAxes(s, 'toes') });
    });
    void side;
  }
  return out;
}

export const JOINTS: JointDef[] = build();
export const JOINT_BY_NAME: Record<string, JointDef> = Object.fromEntries(JOINTS.map((j) => [j.name, j]));

/** −180…180. */
export const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * The same turn written the plain way. Three angles in Unity's order have a twin for every turn — (x, y, z) and
 * (180 − x, y + 180, z + 180) — and Studio sometimes keeps the odd one (a knee bent 141° as 39° with two half-turns).
 * The one with the smaller angles is what a person means.
 */
export const canonical = (r: number[], rest: number[] = ZERO): number[] => {
  const a = [wrap(r[0]), wrap(r[1]), wrap(r[2])];
  const b = [wrap(180 - r[0]), wrap(r[1] + 180), wrap(r[2] + 180)];
  // the twin nearer the joint's straight angles
  const off = (v: number[]) => Math.abs(wrap(v[0] - rest[0])) + Math.abs(wrap(v[1] - rest[1])) + Math.abs(wrap(v[2] - rest[2]));
  return off(b) + 1e-6 < off(a) ? b : a;
};

const ZERO = [0, 0, 0];

/** A shown value (Bend 40°) from the stored angles, counted from the joint's straight angles. */
export const shown = (stored: number[], a: AxisDef, rest: number[] = ZERO) => Math.round(wrap((stored[a.axis] - rest[a.axis]) * a.sign) * 100) / 100;
/** The stored angles with one shown value changed. */
export const store = (stored: number[], a: AxisDef, v: number, rest: number[] = ZERO) => {
  const next = [...stored];
  next[a.axis] = wrap(rest[a.axis] + v * a.sign);
  return next;
};
/** A joint's straight angles. */
export const restOf = (name: string) => JOINT_BY_NAME[name]?.rest ?? ZERO;

/** The same joint on the other side (centre joints are their own). */
export const mirrorName = (name: string) => (name.endsWith('_L') ? name.slice(0, -2) + '_R' : name.endsWith('_R') ? name.slice(0, -2) + '_L' : name);
/** Angles mirrored across the body's middle: a turn about the left–right axis stays, the other two flip. */
export const mirrorAngles = (r: number[]) => [wrap(r[0]), wrap(-r[1]), wrap(-r[2])];

export const FINGER_NAMES = FINGERS;

/** A hand's grip as each finger's curl and spread (degrees), for the presets. */
export interface Grip {
  label: string;
  curl: Record<(typeof FINGERS)[number], number>;
  spread?: Partial<Record<(typeof FINGERS)[number], number>>;
}

export const GRIPS: Grip[] = [
  { label: 'Open', curl: { thumb: 0, index: 0, middle: 0, ring: 0, little: 0 }, spread: { index: 6, ring: -4, little: -8 } },
  { label: 'Relaxed', curl: { thumb: 10, index: 18, middle: 24, ring: 28, little: 32 } },
  { label: 'Fist', curl: { thumb: 40, index: 85, middle: 90, ring: 90, little: 90 } },
  { label: 'Point', curl: { thumb: 35, index: 0, middle: 88, ring: 90, little: 90 } },
  { label: 'Holding', curl: { thumb: 25, index: 50, middle: 55, ring: 58, little: 62 } },
  { label: 'Pinch', curl: { thumb: 35, index: 45, middle: 20, ring: 22, little: 25 } },
];

/** How a finger's curl spreads over its three joints (the base bends a little less, the tip a little less again). */
export const CURL_SHARE = [0.8, 1, 0.75];
