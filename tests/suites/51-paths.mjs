import fs from 'node:fs';
import path from 'node:path';

export const name = 'Paths: smooth curves, gliding on the timeline with gradual turns, a Motion builder walk along one, undo, saved with the scene';

export default async function (t) {
  t.needs('timeline');
  const { ok, req, check, near, sleep, studio } = t;
  const { chara } = await t.loadSample();
  const id = chara.id;
  const tl0 = await ok('timeline.get');
  t.defer(async () => {
    for (const p of (await req('path.list', {})).result?.paths ?? []) await req('path.remove', { id: p.id });
    await req('motion.seq.clear', { id });
    await req('timeline.setSettings', { duration: tl0.duration });
  });
  await ok('timeline.setSettings', { duration: 10 });
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // an item at the top of the scene (its position is in the world's terms)
  const all = (await ok('scene.get')).nodes;
  const inside = new Set(all.flatMap((n) => n.children ?? []));
  const item = all.find((n) => n.type === 'Item' && !inside.has(n.id));
  if (!item) t.skip('no item at the top of the sample scene');

  let p;
  await t.step('a path: a smooth curve through its points', async () => {
    p = await ok('path.add', {});
    check('three points to start from', p.points.length === 3 && p.length > 2, JSON.stringify(p));
    p = await ok('path.set', { id: p.id, points: [[0, 0, 0], [2, 0, 2], [4, 0, 0], [6, 0, 2]] });
    check('it goes through every point', p.points.every((q) => p.curve.some((c) => dist(c, q) < 0.05)), JSON.stringify(p.curve.slice(0, 4)));
    // smooth: no sharp corner at the middle points (the direction turns a little each sample)
    let worst = 0;
    for (let i = 2; i < p.curve.length; i++) {
      const a = p.curve[i - 2],
        b = p.curve[i - 1],
        c = p.curve[i];
      const u = [b[0] - a[0], b[2] - a[2]],
        v = [c[0] - b[0], c[2] - b[2]];
      const ang = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
      worst = Math.max(worst, ang);
    }
    // a sharp zigzag still turns hardest at its points, but spread over the curve (a corner would be 1.57)
    check('smooth (no corners)', worst < 1.0, String(worst));
    const was = JSON.stringify(p.points);
    await ok('path.set', { id: p.id, points: [[0, 0, 0], [3, 0, 3], [4, 0, 0], [6, 0, 2]], preview: true });
    p = await ok('path.set', { id: p.id, points: [[0, 0, 0], [3, 0, 4], [4, 0, 0], [6, 0, 2]] });
    await ok('undo');
    p = (await ok('path.list')).paths.find((x) => x.id === p.id);
    check('undoing a drag goes back to where it began', JSON.stringify(p.points) === was, JSON.stringify(p.points));
    check('a path needs two points', !(await req('path.set', { id: p.id, points: [[0, 0, 0]] })).ok);
  });

  await t.step('an item glides along it on the timeline, turning to face the way it goes', async () => {
    p = await ok('path.ride', { id: p.id, obj: item.id, start: 1, duration: 4, ease: 'linear' });
    const rider = p.riders.find((r) => r.obj === item.id);
    check('on it', rider && rider.mode === 'glide' && near(rider.start, 1) && near(rider.duration, 4), JSON.stringify(rider));
    const tl = await ok('timeline.get');
    const mine = tl.tracks.filter((x) => x.oci === item.id);
    const folderName = (g) => (tl.groups ?? []).find((x) => x.id === g)?.name ?? String(g);
    const pos = mine.find((x) => x.model === 'guideObjectPos'),
      rot = mine.find((x) => x.model === 'guideObjectRot');
    check('position and heading keys, in its Path folder', pos && rot && folderName(pos.group).startsWith('Path:') && pos.keys.length >= 2, JSON.stringify(mine.map((x) => [x.model, folderName(x.group), x.keys.length])));
    const at = async (s) => {
      await ok('timeline.seek', { t: s });
      await sleep(250);
      return (await ok('object.get', { id: item.id })).transform;
    };
    const t0 = await at(0.5);
    check('before it sets off: at the start', dist(t0.pos, [0, 0, 0]) < 0.05, JSON.stringify(t0.pos));
    const t1 = await at(3);
    check('halfway in time: in the middle', dist(t1.pos, [3, 0, 1]) < 0.6, JSON.stringify(t1.pos));
    const t2 = await at(5.5);
    check('after: at the end', dist(t2.pos, [6, 0, 2]) < 0.05, JSON.stringify(t2.pos));
    // heading: facing the way the path goes there, eased (no snap) — the middle span heads +x, −z (135°)
    const h = await at(3);
    const yaw = ((h.rot[1] % 360) + 360) % 360;
    check('faces the way it goes', Math.abs(yaw - 135) < 25, String(yaw));
    // moving a point moves what's on it
    p = await ok('path.set', { id: p.id, points: [[0, 0, 0], [2, 0, 2], [4, 0, 0], [6, 0, 5]] });
    const t3 = await at(5.5);
    check('a point moved: the keys follow', dist(t3.pos, [6, 0, 5]) < 0.05, JSON.stringify(t3.pos));
    await ok('undo');
    const t4 = await at(5.5);
    check('undo: back where it was', dist(t4.pos, [6, 0, 2]) < 0.05, JSON.stringify(t4.pos));
    const t5 = await ok('path.ride', { id: p.id, obj: item.id, reverse: true });
    const r5 = await at(5.5);
    check('backwards: ends at the first point', dist(r5.pos, [0, 0, 0]) < 0.05 && t5.riders[0].reverse, JSON.stringify(r5.pos));
    await ok('undo');
  });

  await t.step('a character walks it with the Motion builder', async () => {
    let cat = await ok('chara.animations');
    for (let i = 0; i < 20 && !cat.length; i++) (await sleep(1000), (cat = await ok('chara.animations')));
    const walk = { group: 0, category: 3, no: 0, name: 'Walking 1' };
    const refused = await req('path.ride', { id: p.id, obj: id, mode: 'walk' });
    check('no walk yet: says to make one', !refused.ok && /Motion builder/.test(refused.error), refused.error);
    let done = studio.waitFor('motion.build', (d) => d.done && d.id === id, 120000);
    await ok('motion.seq.set', { id, seq: { blocks: [{ id: 'w', kind: 'clip', start: 0, len: 3, blend: 0, ease: 'smooth', speed: 1, offset: 0, clip: walk, feet: true }] }, label: 'Walk' });
    let r = await done;
    check('a walk built', !r.error, r.error);
    done = studio.waitFor('motion.build', (d) => d.done && d.id === id, 120000);
    await ok('path.ride', { id: p.id, obj: id, mode: 'walk', turn: 0.3 });
    r = await done;
    check('rebuilt along the path', !r.error, r.error);
    const where = async (s) => {
      await ok('timeline.seek', { t: s });
      await sleep(300);
      return (await ok('object.get', { id })).transform;
    };
    const a = await where(0);
    const b = await where(2.9);
    check('starts at the path’s start', dist(a.pos, [0, 0, 0]) < 0.15, JSON.stringify(a.pos));
    const along = Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
    check('walks away along it', along > 0.8, `${along} m: ${JSON.stringify(b.pos)}`);
    // near the path: the closest curve sample within a hand's width or so (the hips sway)
    const off = Math.min(...p.curve.map((c) => Math.hypot(c[0] - b.pos[0], c[2] - b.pos[2])));
    check('stays on the path', off < 0.15, `${off} m off`);
    check('turned to face the way the path goes', Math.abs(b.rot[1]) > 1 || Math.abs(a.rot[1] - b.rot[1]) > 1, JSON.stringify([a.rot, b.rot]));
    done = studio.waitFor('motion.build', (d) => d.done && d.id === id, 120000);
    await ok('path.unride', { id: p.id, obj: id });
    r = await done;
    check('taken off: the walk straight again', !r.error, r.error);
  });

  await t.step('saved with the scene', async () => {
    const sceneDir = path.join(t.paths.userData, 'studio', 'scene');
    const before = new Set(fs.readdirSync(sceneDir));
    await ok('scene.save');
    let added = [];
    for (let i = 0; i < 20 && !added.length; i++) {
      await sleep(500);
      added = fs.readdirSync(sceneDir).filter((f) => !before.has(f));
    }
    t.defer(() => {
      for (const f of added) if (/^\d{4}_\d{4}_\d{4}_\d{2}_\d{3}\.png$/.test(f) && fs.existsSync(path.join(sceneDir, f))) fs.unlinkSync(path.join(sceneDir, f));
    });
    await ok('scene.new');
    await sleep(1500);
    check('a new scene: no paths', (await ok('path.list', {})).paths.length === 0);
    await ok('scene.load', { path: path.join(sceneDir, added[0]) });
    let list = [];
    for (let i = 0; i < 20 && !list.length; i++) {
      await sleep(700);
      list = (await ok('path.list', {})).paths;
    }
    const back = list[0];
    check('the path came back', back && back.points.length === 4 && near(back.points[3][2], 2), JSON.stringify(back?.points));
    check('with what’s on it', back?.riders.length === 1 && back.riders[0].mode === 'glide', JSON.stringify(back?.riders));
  });
}
