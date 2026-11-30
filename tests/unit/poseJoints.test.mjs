// The pose editor's joint table: names and signs, the plain form of three angles, mirroring (no Studio needed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JOINT_BY_NAME, canonical, mirrorAngles, mirrorName, shown, store } from '../../app/src/lib/poseJoints.ts';

test('the plain form of a turn: a knee kept as (39, 159, 176) is a 141° bend', () => {
  const c = canonical([38.66, 158.79, 176.2]);
  assert.ok(Math.abs(c[0] - 141.34) < 0.01 && Math.abs(c[1] + 21.21) < 0.01 && Math.abs(c[2] + 3.8) < 0.01, String(c));
  assert.deepEqual(canonical([-50, -49, -29]), [-50, -49, -29]);
});

test('shown and stored values round-trip, with each side signed so + means the same', () => {
  const r = JOINT_BY_NAME.cf_j_arm00_R, l = JOINT_BY_NAME.cf_j_arm00_L;
  const raise = (j) => j.axes.find((a) => a.label === 'Raise');
  assert.deepEqual(store([0, 0, 0], raise(r), 30), [0, 0, 30]);
  assert.deepEqual(store([0, 0, 0], raise(l), 30), [0, 0, -30]);
  assert.equal(shown([0, 0, -30], raise(l)), 30);
  const bend = JOINT_BY_NAME.cf_j_leg01_L.axes[0];
  assert.equal(bend.label, 'Bend');
  assert.equal(shown([90, 0, 0], bend), 90);
});

test('mirroring: left ↔ right names, the left–right turn kept and the other two flipped', () => {
  assert.equal(mirrorName('cf_j_hand_L'), 'cf_j_hand_R');
  assert.equal(mirrorName('cf_j_head'), 'cf_j_head');
  assert.deepEqual(mirrorAngles([10, 20, -30]), [10, -20, 30]);
  // a raised right arm mirrors to a raised left arm
  const rRaise = JOINT_BY_NAME.cf_j_arm00_R.axes[0], lRaise = JOINT_BY_NAME.cf_j_arm00_L.axes[0];
  assert.equal(shown(mirrorAngles(store([0, 0, 0], rRaise, 40)), lRaise), 40);
});

test('fingers read from their resting turn: the sample hand reads as a straight index and a curled middle finger', async () => {
  const { restOf } = await import('../../app/src/lib/poseJoints.ts');
  const base = JOINT_BY_NAME.cf_j_index01_R, mid = JOINT_BY_NAME.cf_j_middle02_R;
  const b = canonical([-2.47, 176.47, -175.45], restOf(base.name));
  const v = base.axes.map((a) => shown(b, a, restOf(base.name)));
  assert.ok(Math.abs(v[0] - 4.55) < 0.05 && Math.abs(v[1] - 3.53) < 0.05 && Math.abs(v[2] - 2.47) < 0.05, String(v)); // curl, spread, twist
  assert.ok(Math.abs(shown([0, 0, 106.72], mid.axes[0]) - 106.72) < 0.01); // curled toward the palm is +
  // straight is the resting turn, and setting a curl keeps it
  assert.deepEqual(store(restOf(base.name), base.axes[0], 30, restOf(base.name)), [180, 0, 30]);
  // the left hand mirrors
  assert.equal(shown(mirrorAngles([0, 0, 50]), JOINT_BY_NAME.cf_j_middle02_L.axes[0]), 50);
});
