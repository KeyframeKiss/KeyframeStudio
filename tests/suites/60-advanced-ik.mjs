export const name = 'Advanced IK (AdvIK): shoulders, spine, breathing with the timeline, fit to body; undo, saved with the scene';

export default async function (t) {
  const { ok, req, check, sleep, near, studio } = t;
  t.needs('advik');
  t.needs('timeline');
  t.needs('abmx');
  const fs = await import('node:fs');
  let { chara } = await t.loadSample();
  if (!chara) t.skip('the sample scene has no character');
  const id = chara.id;
  const get = () => ok('advik.get', { id });
  const set = (v) => ok('advik.set', { ids: [id], ...v });
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const spread = (l) => Math.max(...l.map((p) => dist(p, l[0])));
  /** Where a bone is at each moment of the timeline. */
  const path = async (bone, t0, t1, rate = 10) => {
    const done = studio.waitFor('motion.sample', () => true, 30000);
    await ok('motion.sample', { id, bones: [bone], t0, t1, rate });
    const r = await done;
    if (r.error) throw new Error(r.error);
    return r.bones[bone];
  };
  const joint = async (name) => (await ok('pose.rig', { id })).joints.find((x) => x.name === name).pos;
  await ok('timeline.setSettings', { duration: 8 });
  await ok('chara.set', { ids: [id], animeSpeed: 0 });

  const start = await get();
  t.defer(() => req('advik.reset', { ids: [id], group: 'shoulders' }));

  await t.step('values, undo, reset', async () => {
    check('AdvIK’s own values', start.weight === 1.5 && start.bpm === 15 && start.fit.centroid === 'AUTO', JSON.stringify(start));
    await set({ shoulders: true, weight: 3 });
    let v = await get();
    check('set', v.shoulders && v.weight === 3);
    await ok('undo');
    v = await get();
    check('one undo for both', !v.shoulders && v.weight === 1.5, JSON.stringify(v));
    v = await set({ hold: 1, inhale: 0, weight: 99 });
    check('kept in range', near(v.hold, 0.95) && near(v.inhale, 0.05) && v.weight === 5, JSON.stringify([v.hold, v.inhale, v.weight]));
    await ok('advik.reset', { ids: [id], group: 'breath' });
    v = await ok('advik.reset', { ids: [id], group: 'shoulders' });
    check('reset', near(v.hold, 0.1) && near(v.inhale, 0.6) && v.weight === 1.5);
    check('a wrong choice is refused', !(await req('advik.set', { ids: [id], centroid: 'NOWHERE' })).ok);
  });

  await t.step('two characters at once, each keeps its own on undo', async () => {
    const second = (await ok('object.duplicate', { ids: [id] })).ids[0];
    await sleep(2500);
    const two = [id, second];
    const both = () => Promise.all(two.map((x) => ok('advik.get', { id: x })));
    await ok('advik.set', { ids: [second], weight: 2 });
    await ok('advik.set', { ids: two, shoulders: true, weight: 4, breathing: true });
    let v = await both();
    check('set on both', v.every((x) => x.shoulders && x.weight === 4 && x.breathing), JSON.stringify(v.map((x) => x.weight)));
    await ok('undo');
    v = await both();
    check('one undo, own values back', v[0].weight === 1.5 && v[1].weight === 2 && v.every((x) => !x.shoulders && !x.breathing), JSON.stringify(v.map((x) => x.weight)));
    const fit = await req('advik.fit', { ids: two });
    check('targets that fit stay put on both', !fit.ok && /already fit/.test(JSON.stringify(fit)), JSON.stringify(fit));
    await ok('object.delete', { ids: [second] });
  });

  await t.step('breathing follows the timeline once its rate is keyed', async () => {
    await set({ breathing: true, size: 3, ribsX: 0.3, ribsY: 0.3, ribsZ: 0.3 });
    const bone = 'cf_j_bust01_L';
    const track = await ok('timeline.addTrack', { owner: 'Keyframe Studio', oci: id, model: 'advik.bpm', keyAt: 0 });
    await ok('timeline.seek', { t: 4 });
    await set({ bpm: 60 });
    await ok('timeline.addKeys', { tracks: [track], t: 4 });
    await sleep(400);
    const a = await path(bone, 0, 8, 30);
    await sleep(700);
    const b = await path(bone, 0, 8, 30);
    check('it breathes', spread(a) > 0.01, spread(a).toFixed(4));
    const off = Math.max(...a.map((p, i) => dist(p, b[i])));
    check('the same every time', off < 0.001, off.toFixed(5));
    const steps = a.slice(1).map((p, i) => dist(p, a[i]));
    t.metric('largest step between frames', Math.max(...steps), 'm');
    check('no jumps while the rate changes', Math.max(...steps) < spread(a) * 0.35, `${Math.max(...steps).toFixed(4)} of ${spread(a).toFixed(4)}`);
    // breaths: rises through the middle
    const ys = a.map((p) => dist(p, a[0]));
    const mid = Math.max(...ys) / 2;
    const rises = (l) => l.filter((y, i) => i && y >= mid && l[i - 1] < mid).length;
    check('faster after the key', rises(ys.slice(120)) >= 4 && rises(ys.slice(0, 60)) <= 2, `${rises(ys.slice(0, 60))} then ${rises(ys.slice(120))}`);
    await ok('timeline.removeTracks', { tracks: [track] });
    await ok('advik.reset', { ids: [id], group: 'breath' });
    await set({ breathing: false });
  });

  await t.step('shoulders follow a reaching arm', async () => {
    await ok('posing.mode', { id, mode: 'ik' });
    await sleep(300);
    const rig = await ok('pose.rig', { id });
    const hand = rig.targets.find((x) => /hand_L$/.test(x.name));
    const at = rig.joints.find((x) => x.name === 'cf_j_hand_L').pos;
    await ok('pose.target', { id, index: hand.index, to: [at[0], at[1] + 1, at[2]] });
    await sleep(400);
    const off = await joint('cf_j_arm00_L');
    await set({ shoulders: true });
    await sleep(400);
    const on = await joint('cf_j_arm00_L');
    t.metric('shoulder moved', dist(on, off), 'm');
    check('the shoulder moves with it', dist(on, off) > 0.005, dist(on, off).toFixed(4));
    await ok('undo');
    await sleep(400);
    check('undo: back', dist(await joint('cf_j_arm00_L'), off) < 0.002);
    const was = await joint('cf_j_spine02');
    await set({ spineJoints: true });
    await sleep(400);
    check('the spine’s joints on top', dist(await joint('cf_j_spine02'), was) > 0.01);
    await ok('undo');
  });

  await t.step('fit to body', async () => {
    check('nothing to do at first', (await get()).fit.off === 0 && !(await req('advik.fit', { ids: [id] })).ok, JSON.stringify((await get()).fit));
    const before = (await ok('pose.rig', { id })).targets.map((x) => x.pos);
    await ok('abmx.set', { id, bone: 'cf_n_height', location: 1, scale: [1.2, 1.2, 1.2] });
    await sleep(800);
    const off = (await get()).fit.off;
    check('a taller body is noticed', near(off, 0.2, 0.03), String(off));
    await set({ centroid: 'FEET_CENTER' });
    await ok('advik.fit', { ids: [id] });
    const after = (await ok('pose.rig', { id })).targets.map((x) => x.pos);
    check('the targets moved', Math.max(...after.map((p, i) => dist(p, before[i]))) > 0.05);
    check('they fit now', (await get()).fit.off === 0);
    await ok('undo');
    const back = (await ok('pose.rig', { id })).targets.map((x) => x.pos);
    check('undo: where they were, and it can be done again', Math.max(...back.map((p, i) => dist(p, before[i]))) < 0.002 && (await get()).fit.off > 0.1, JSON.stringify((await get()).fit));
    await ok('redo');
    check('redo', (await get()).fit.off === 0);
  });

  await t.step('saved with the scene', async () => {
    await set({ shoulders: true, separate: true, weightR: 2.5, breathing: true, bpm: 22 });
    const file = await ok('scene.save', { returnName: true });
    const saved = (await ok('scene.list')).find((x) => x.rel.endsWith(file));
    t.defer(async () => { if (saved) fs.rmSync(saved.path, { force: true }); });
    await ok('scene.load', { path: saved.path });
    for (let i = 0; i < 40; i++) { await sleep(1000); if ((await ok('scene.get')).nodes.length) break; }
    await sleep(4000);
    chara = (await ok('scene.get')).nodes.find((n) => n.type === 'Char');
    const v = await ok('advik.get', { id: chara.id });
    check('AdvIK brought them back', v.shoulders && v.separate && v.weightR === 2.5 && v.breathing && v.bpm === 22 && v.size === 1, JSON.stringify(v));
    check('the taller body isn’t taken for a misfit', v.fit.off === 0, String(v.fit.off));
  });
}
