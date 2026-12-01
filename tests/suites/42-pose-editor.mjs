import fs from 'node:fs';
import path from 'node:path';

export const name = 'Pose editor: rig, turning joints without jumps, one undo per drag, reach, the live feed, keys, saving a pose';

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
    const full = await ok('pose.rig', { id: chara.id });
    const n = full.joints.length, tn = full.targets.length;
    check('frames come while watching (joints, then targets)', !!f && f.id === chara.id && f.n === n && f.t === tn && f.f.length === 7 + n * 10 + tn * 3, f ? `${f.n} joints, ${f.t} targets, ${f.f.length} numbers` : 'none');
    await ok('undo');
    await ok('pose.watch', { on: false });
    await sleep(300);
    const quietFrom = t.studio.events.length;
    await ok('pose.rotate', { id: chara.id, joints: { cf_j_head: [null, 10, null] } });
    await sleep(600);
    check('and stop when it isn\'t', !t.studio.last('pose.frame', quietFrom));
    await ok('undo');
  });

  await t.step('targets, moving the whole body', async () => {
    const full = await ok('pose.rig', { id: chara.id });
    const hand = full.targets.find((x) => /hand_L$/.test(x.name));
    check('the rig lists the targets, with their limb', full.targets.length >= 9 && hand?.limb === 'armL', JSON.stringify(full.targets.map((x) => [x.name, x.limb])));
    const goal = [hand.pos[0], hand.pos[1] + 0.04, hand.pos[2]];
    await ok('pose.target', { id: chara.id, index: hand.index, to: goal, drag: 'suite-t' });
    await sleep(500);
    const after = await ok('pose.rig', { id: chara.id });
    const moved = after.targets.find((x) => x.index === hand.index).pos;
    check('the target went there', dist(moved, goal) < 0.003, dist(moved, goal).toFixed(4));
    check('its limb is posed by its target now', (await ok('posing.get', { id: chara.id })).limbs.find((l) => l.limb === 'armL')?.mode === 'ik');
    const handJoint = after.joints.find((j) => j.name === 'cf_j_hand_L').pos;
    check('the hand follows its target', dist(handJoint, goal) < 0.03, dist(handJoint, goal).toFixed(4));
    await ok('undo');
    await sleep(400);
    check('one undo puts the target and the limb back', (await ok('posing.get', { id: chara.id })).limbs.find((l) => l.limb === 'armL')?.mode !== 'ik');
    const head0 = (await rig()).cf_j_head.pos;
    await ok('pose.move', { id: chara.id, by: [0.05, 0, 0], drag: 'suite-m' });
    await ok('pose.move', { id: chara.id, by: [0.1, 0, 0], drag: 'suite-m' });
    await sleep(400);
    const head1 = (await rig()).cf_j_head.pos;
    check("moving the body moves all of it by the offset from the drag's start", Math.abs(head1[0] - head0[0] - 0.1) < 0.005 && Math.abs(head1[1] - head0[1]) < 0.005, `${head0} → ${head1}`);
    await ok('undo');
    await sleep(300);
    check('one undo for the whole move', dist((await rig()).cf_j_head.pos, head0) < 0.003);
  });

  await t.step("a saved pose's angles, read without changing anything", async () => {
    const poses = await ok('pose.list');
    const p = poses.find((x) => /\.(png|dat)$/i.test(x.path));
    if (!p) return check('a saved pose to read', false);
    const before = await rig();
    const r = await ok('pose.peek', { id: chara.id, path: p.path });
    await sleep(300);
    const after = await rig();
    check("angles for the body's joints", Object.keys(r.joints).length > 20 && Array.isArray(r.joints.cf_j_arm00_L), String(Object.keys(r.joints).length));
    const drift = Math.max(...Object.keys(before).map((n) => dist(before[n].pos, after[n].pos)));
    check('the character is exactly as it was', drift < 0.001, drift.toFixed(5));
    check('a missing file is refused', !(await req('pose.peek', { id: chara.id, path: 'C:\nope\none.png' })).ok);
  });

  if (t.hello.timeline)
    await t.step('keying single joints', async () => {
      await ok('timeline.setSettings', { duration: 10 });
      const n0 = (await ok('timeline.get')).tracks.length;
      const n = await ok('timeline.keyPose', { ids: [chara.id], t: 1, joints: ['cf_j_forearm01_R', 'cf_j_hand_R'] });
      check('two joints keyed, nothing else', n === 2, String(n));
      const tracks = (await ok('timeline.get')).tracks;
      check('a track made for each', tracks.length - n0 === 2, `${n0} → ${tracks.length}`);
      if (t.hello.commands.includes('timeline.jointTracks')) {
        const jt = await ok('timeline.jointTracks', { id: chara.id });
        const elbow = tracks.find((x) => x.id === jt.cf_j_forearm01_R);
        check("each keyed joint's track is found by its name (the lane under the figure)", !!elbow && !!tracks.find((x) => x.id === jt.cf_j_hand_R), JSON.stringify(jt));
        check('with its key at 1 s', !!elbow && elbow.keys.some((k) => Math.abs(k[0] - 1) < 1e-3));
        check('joints without keys have no track', jt.cf_j_forearm01_L == null);
      }
      await ok('undo');
      check('one undo takes them away', (await ok('timeline.get')).tracks.length === n0);
      check('no joints named: refused', !(await req('timeline.keyPose', { ids: [chara.id], joints: [] })).ok);
    });

  if (t.hello.commands.includes('recovery.state'))
    await t.step('saving a pose from the editor: into a library folder, with a picture', async () => {
      const r = await ok('pose.save', { id: chara.id, name: 'StudioEX Test Pose', folder: 'StudioEX Test', picture: true });
      const dir = path.dirname(r.path);
      t.defer(async () => {
        fs.rmSync(r.path, { force: true });
        const mine = (await ok('pose.list')).find((x) => x.path === r.path);
        if (mine?.thumb) fs.rmSync(mine.thumb, { force: true });
        try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* not empty */ }
      });
      check('saved as a pose file in that folder of the library', fs.existsSync(r.path) && path.basename(dir) === 'StudioEX Test', r.path);
      const listed = r.poses.find((x) => x.path === r.path);
      check('listed with its name and folder', listed?.name === 'StudioEX Test Pose' && listed?.folder === 'StudioEX Test', JSON.stringify(listed));
      check('with a picture of the character', !!listed?.thumb && fs.existsSync(listed.thumb) && fs.statSync(listed.thumb).size > 2000, listed?.thumb);
      check('a folder outside the library is refused', !(await req('pose.save', { id: chara.id, name: 'x', folder: '..\\..\\escape', picture: true })).ok);
    });
}
