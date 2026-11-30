export const name = 'Pose editor: rig, turning joints without jumps, one undo per drag, reach, the live feed';

export default async function (t) {
  const { ok, req, check, sleep } = t;
  if (!t.hello.commands.includes('pose.rig')) t.skip('bridge without the pose editor');
  const { chara } = await t.loadSample();
  const rig = async () => Object.fromEntries((await ok('pose.rig', { id: chara.id })).joints.map((j) => [j.name, j]));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const same = (a, b, e = 0.3) => a.every((v, i) => Math.abs(((((v - b[i]) % 360) + 540) % 360) - 180) <= e);

  let r0;
  await t.step('the rig', async () => {
    const full = await ok('pose.rig', { id: chara.id });
    r0 = Object.fromEntries(full.joints.map((j) => [j.name, j]));
    check('body, arms, legs, neck and fingers are there', ['cf_j_hips', 'cf_j_head', 'cf_j_arm00_R', 'cf_j_forearm01_L', 'cf_j_thigh00_L', 'cf_j_leg01_R', 'cf_j_index02_R'].every((n) => r0[n]), String(full.joints.length));
    check('hair, skirt, bust and private bones are left out', !full.joints.some((j) => /hair|skirt|bust|bnip|dan/i.test(j.name)));
    check('each joint knows its parent joint', r0.cf_j_forearm01_R.parent === full.joints.findIndex((j) => j.name === 'cf_j_arm00_R'));
    check('a handle index for each, to pick it in Studio', full.joints.every((j) => typeof j.index === 'number' && j.index >= 0));
    check('nothing asked of a missing character', !(await req('pose.rig', { id: 987654 })).ok);
  });

  await t.step('turning a joint: only it moves, its part goes to joints from the pose on screen', async () => {
    await ok('posing.mode', { id: chara.id, mode: 'anim' }); // the animation moves everything
    await sleep(600);
    const before = await rig();
    await ok('pose.rotate', { id: chara.id, joints: { cf_j_forearm01_R: [null, -30, null] }, drag: 'suite-a' });
    await sleep(400);
    const after = await rig();
    check('the elbow took the angle', Math.abs(after.cf_j_forearm01_R.set[1] + 30) < 0.5, String(after.cf_j_forearm01_R.set));
    const others = ['cf_j_head', 'cf_j_hand_L', 'cf_j_leg03_R', 'cf_j_leg03_L', 'cf_j_arm00_R'];
    const jump = Math.max(...others.map((n) => dist(before[n].pos, after[n].pos)));
    check('nothing else jumped (taken over from the pose on screen)', jump < 0.01, jump.toFixed(4));
    check('the hand below the elbow moved with it', dist(before.cf_j_hand_R.pos, after.cf_j_hand_R.pos) > 0.01);
    const posing = await ok('posing.get', { id: chara.id });
    check('its limb is posed by joints now', posing.limbs.find((l) => l.limb === 'armR')?.mode === 'fk', JSON.stringify(posing.limbs));
    // more of the same drag, then one undo
    await ok('pose.rotate', { id: chara.id, joints: { cf_j_forearm01_R: [null, -60, null] }, drag: 'suite-a' });
    await ok('pose.rotate', { id: chara.id, joints: { cf_j_forearm01_R: [null, -90, null] }, drag: 'suite-a' });
    await ok('undo');
    await sleep(400);
    const undone = await rig();
    check('one undo for the whole drag, back to the animation', dist(undone.cf_j_hand_R.pos, before.cf_j_hand_R.pos) < 0.005 && (await ok('posing.get', { id: chara.id })).limbs.find((l) => l.limb === 'armR')?.mode === 'anim');
    await ok('redo');
    await sleep(300);
    check('redo brings the bent elbow back', Math.abs((await rig()).cf_j_forearm01_R.set[1] + 90) < 0.5);
    check('an unknown joint is refused', !(await req('pose.rotate', { id: chara.id, joints: { cf_j_nope: [0, 0, 0] } })).ok);
  });

  await t.step('several joints in one step (a grip, a mirror)', async () => {
    const before = await rig();
    await ok('pose.rotate', { id: chara.id, joints: { cf_j_index01_L: [null, null, 40], cf_j_index02_L: [null, null, 50], cf_j_index03_L: [null, null, 38] } });
    await sleep(300);
    const after = await rig();
    check('every finger joint took its angle', Math.abs(after.cf_j_index02_L.set[2] - 50) < 0.5 && Math.abs(after.cf_j_index03_L.set[2] - 38) < 0.5);
    await ok('undo');
    await sleep(300);
    check('one undo for all of them', same((await rig()).cf_j_index02_L.local, before.cf_j_index02_L.local, 0.5));
  });

  await t.step('reach: the hand goes to a point, the arm bends to follow', async () => {
    const before = await rig();
    const hand = before.cf_j_hand_L.pos;
    const goal = [hand[0], hand[1] + 0.05, hand[2] + 0.03];
    const r1 = await ok('pose.reach', { id: chara.id, limb: 'armL', to: goal, drag: 'suite-reach' });
    await sleep(400);
    const after = await rig();
    check('the hand is at the point', dist(after.cf_j_hand_L.pos, goal) < 0.01, `${dist(after.cf_j_hand_L.pos, goal).toFixed(4)} (reached ${r1.reached})`);
    check('the shoulder stays where it was', dist(after.cf_j_arm00_L.pos, before.cf_j_arm00_L.pos) < 0.005);
    await ok('pose.reach', { id: chara.id, limb: 'armL', to: [goal[0], goal[1] + 0.02, goal[2]], drag: 'suite-reach' });
    await ok('undo');
    await sleep(400);
    check('one undo for the whole reach', dist((await rig()).cf_j_hand_L.pos, hand) < 0.005);
    check('an unknown limb is refused', !(await req('pose.reach', { id: chara.id, limb: 'tail', to: goal })).ok);
  });

  await t.step('the live feed for the figure', async () => {
    const since = t.studio.events.length;
    await ok('pose.watch', { id: chara.id, on: true });
    t.defer(async () => { await req('pose.watch', { on: false }); });
    await ok('pose.rotate', { id: chara.id, joints: { cf_j_head: [null, 25, null] } });
    let f;
    for (let k = 0; k < 20 && !f; k++) {
      await sleep(150);
      f = t.studio.last('pose.frame', since);
    }
    const n = (await ok('pose.rig', { id: chara.id })).joints.length;
    check('frames come while watching', !!f && f.id === chara.id && f.n === n && f.f.length === 7 + n * 10, f ? `${f.n} joints, ${f.f.length} numbers` : 'none');
    await ok('undo');
    await ok('pose.watch', { on: false });
    await sleep(300);
    const quietFrom = t.studio.events.length;
    await ok('pose.rotate', { id: chara.id, joints: { cf_j_head: [null, 10, null] } });
    await sleep(600);
    check('and stop when it isn\'t', !t.studio.last('pose.frame', quietFrom));
    await ok('undo');
  });
}
