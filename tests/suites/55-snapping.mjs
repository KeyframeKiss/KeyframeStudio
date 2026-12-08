export const name = 'Snapping: drop onto what is below, drag onto a surface (turned to match it), line up with boxes, undo';

export default async function (t) {
  const { ok, req, check, near, sleep } = t;
  const { chara } = await t.loadSample();
  check('no surfaces kept from another scene', (await ok('snap.view')).surfaces === 0);
  const added = [];
  const sim = (a) => ok('gizmo.simulate', a);
  const frame = () => sleep(160);
  t.defer(async () => {
    await sim({ end: true });
    await ok('gizmo.set', { gizmo: { on: false, surface: false, align: false, edges: false, mode: 0 }, pick: { characters: true, accessories: true, items: true, lights: true, cameras: true } });
    await ok('gizmo.target', { kind: 'none' });
    if (added.length) await req('object.delete', { ids: added });
  });

  // Studio's cube, high above the sample (nothing else up there), Studio's camera looking down at it
  const cat = await ok('items.catalog', {}, 120000);
  const cube = cat.items.find((e) => e.g === 0 && e.c === 1 && /^cube/i.test(e.name)) ?? { g: 0, c: 1, n: 8 };
  const P = [0, 40, 0];
  await ok('snap.view', { aim: { target: P, distance: 5, pitch: 35, yaw: 0 } });
  await sleep(300);
  const add = async (pos, scale, rot = [0, 0, 0]) => {
    const id = await ok('items.add', { group: cube.g, category: cube.c, no: cube.n });
    added.push(id);
    await ok('object.set', { ids: [id], pos, rot, scale });
    await sleep(200);
    return id;
  };
  const box = (id) => ok('snap.bounds', { id });
  const sub = (a, b) => a.map((v, k) => v - b[k]);
  const mid = (b) => b.min.map((v, k) => (v + b.max[k]) / 2);

  // the cube's size, then a wide slab to land on and a small block (sizes in metres)
  const probe = await add(P, [1, 1, 1]);
  const pb = await box(probe);
  const u = pb.max[0] - pb.min[0];
  await req('object.delete', { ids: [probe] });
  added.splice(added.indexOf(probe), 1);
  const m = (v) => v.map((x) => x / u);
  const slab = await add([P[0], P[1] - 0.6, P[2]], m([2.5, 0.1, 2.5]));
  const s0 = await box(slab);
  const block = await add([P[0], P[1] + 0.8, P[2]], m([0.25, 0.25, 0.25]));
  const b0 = await box(block);
  check('the two are where they were put', s0.max[1] < b0.min[1], JSON.stringify([s0, b0]));
  const slabName = (await ok('scene.get')).nodes.find((n) => n.id === slab)?.name;

  await t.step('drop onto what is below', async () => {
    const r = await ok('snap.drop', { ids: [block] });
    const b1 = await box(block);
    check('it lands on the slab', near(b1.min[1], s0.max[1], 0.01), `${b1.min[1]} vs ${s0.max[1]}`);
    check('straight down', near(b1.min[0], b0.min[0], 1e-3) && near(b1.min[2], b0.min[2], 1e-3));
    check('says onto what', r.moved[0]?.onto === slabName, JSON.stringify(r));
    const s = await ok('snap.view');
    check('the hidden surfaces are off again', s.switchedOn === 0 && s.surfaces > 0, JSON.stringify(s));
    await ok('undo');
    const b2 = await box(block);
    check('undo puts it back up', near(b2.min[1], b0.min[1], 1e-3), `${b2.min[1]} vs ${b0.min[1]}`);
    // sunk a little into the slab: dropping lifts it onto the top
    const pivotUp = (await ok('object.get', { id: block })).transform.pos[1] - b2.min[1];
    await ok('object.set', { ids: [block], pos: [P[0], s0.max[1] - 0.04 + pivotUp, P[2]] });
    await ok('snap.drop', { ids: [block] });
    check('a block sunk into it comes up onto it', near((await box(block)).min[1], s0.max[1], 0.01));
    const none = await ok('snap.drop', { ids: [block, slab] });
    check('several at once, the lowest first', none.moved.length + none.nothingBelow.length === 2, JSON.stringify(none));
    await ok('undo');
    const { id: folder } = await ok('object.group', { ids: [block], name: 'Snap test' });
    added.push(folder);
    await ok('object.set', { ids: [folder], pos: [P[0], P[1] + 1, P[2]] });
    const both = await ok('snap.drop', { ids: [folder, block] });
    check('a folder and what is in it: dropped once', both.moved.length === 1 && both.moved[0].id === folder && near((await box(block)).min[1], s0.max[1], 0.01), JSON.stringify(both));
    await ok('undo'); // the drop
    await ok('undo'); // the move
    await ok('undo'); // the folder
    await ok('object.set', { ids: [block], pos: [P[0], P[1] + 0.8, P[2]] }); // out of the next step's way
  });

  await t.step('drop: what it stands on counts, not what reaches over', async () => {
    const top = s0.max[1];
    // a post with a wide board on it, the board reaching over a crate beside it
    const post = await add([P[0], top + 0.5, P[2]], m([0.2, 1, 0.2]));
    const board = await add([P[0], top + 1.05, P[2]], m([1.6, 0.1, 1.6]));
    const crate = await add([P[0] + 0.6, top + 0.35, P[2]], m([0.3, 0.7, 0.3]));
    const { id: lamp } = await ok('object.group', { ids: [post, board], name: 'Snap lamp' });
    added.push(lamp);
    const y0 = (await ok('object.get', { id: lamp })).transform.pos[1];
    await ok('object.set', { ids: [lamp], pos: [null, y0 + 0.1, null] });
    await ok('snap.drop', { ids: [lamp] });
    const b = await box(lamp);
    check('stays on the slab beside the crate', near(b.min[1], top, 0.01), `${b.min[1]} vs ${top}`);
    // a sheet lying right on the slab doesn't fall through it
    const sheet = await add([P[0] - 0.8, top + 0.3, P[2]], m([0.4, 0.0005, 0.4]));
    for (let k = 0; k < 3; k++) await ok('snap.drop', { ids: [sheet] });
    check('a flat sheet stays on it', near((await box(sheet)).min[1], top, 0.005), JSON.stringify(await box(sheet)));
    const gone = [lamp, post, board, crate, sheet];
    await req('object.delete', { ids: gone });
    for (const id of gone) added.splice(added.indexOf(id), 1);
    check('the next selection after a delete takes', (await ok('scene.select', { ids: [block] })).includes(block));
  });

  await t.step('what is under the pointer', async () => {
    const top = [(s0.min[0] + s0.max[0]) / 2 + 0.6, s0.max[1], (s0.min[2] + s0.max[2]) / 2 + 0.3];
    const scr = await sim({ project: top });
    const r = await ok('snap.cast', { at: [scr[0], scr[1]] });
    t.metric('first look under the pointer', r.ms, 'ms');
    check('the slab, at its top, facing up', r.hit && r.owner === slabName && near(r.point[1], s0.max[1], 0.01) && r.normal[1] > 0.99, JSON.stringify(r));
    check('on the layer other raycasts leave out', r.onLayer);
  });

  // dragging the handles' middle with surface snapping on
  await ok('gizmo.set', { gizmo: { on: true, mode: 0, world: true, surface: true, align: false, edges: false }, pick: { characters: false, accessories: false } });
  async function dragTo(id, worldGoal) {
    await ok('object.set', { ids: [id], pos: [P[0] - 0.9, P[1] + 0.5, P[2] - 0.6] });
    await ok('scene.select', { ids: [id] }); // (the handles follow Studio's selection)
    await ok('gizmo.target', { kind: 'object', id, index: -1 });
    await frame();
    const a = (await sim({ at: [5, 5] })).anchor;
    const from = [a.center[0], a.center[1]];
    const goal = await sim({ project: worldGoal });
    const undoBefore = await box(id);
    await sim({ at: from });
    await frame();
    const h = await sim({ at: from });
    await sim({ at: from, press: true });
    await frame();
    for (let k = 1; k <= 6; k++) {
      await sim({ at: [from[0] + ((goal[0] - from[0]) * k) / 6, from[1] + ((goal[1] - from[1]) * k) / 6] });
      await sleep(90);
    }
    await sim({ at: [goal[0], goal[1]] });
    await frame();
    await sim({ release: true });
    await frame();
    return { hover: h.hover, undoBefore };
  }

  await t.step('drag onto a surface', async () => {
    const spot = [(s0.min[0] + s0.max[0]) / 2 - 0.5, s0.max[1], (s0.min[2] + s0.max[2]) / 2 - 0.2];
    const { hover, undoBefore } = await dragTo(block, spot);
    check('grabbed by the middle', hover === 'Free', hover);
    const b = await box(block);
    check('rests on the slab', near(b.min[1], s0.max[1], 0.01), `${b.min[1]} vs ${s0.max[1]}`);
    const c = mid(b);
    check('its middle over the pointer', Math.hypot(c[0] - spot[0], c[2] - spot[2]) < 0.05, JSON.stringify(sub(c, spot)));
    check('nothing left switched on', (await ok('snap.view')).switchedOn === 0);
    await ok('undo');
    const u = await box(block);
    check('one undo step', near(u.min[1], undoBefore.min[1], 1e-3) && near(u.min[0], undoBefore.min[0], 1e-3), JSON.stringify([u, undoBefore]));
  });

  await t.step('a press without moving leaves it alone', async () => {
    await ok('scene.select', { ids: [block] });
    await frame();
    const before = await box(block);
    const c = (await sim({ at: [5, 5] })).anchor.center;
    const off = [c[0] + 6, c[1]]; // off the middle: snapping would pull the object over
    await sim({ at: off });
    await frame();
    await sim({ at: off, press: true });
    await frame();
    const held = await box(block);
    check('nothing jumps under the pointer', near(held.min[0], before.min[0], 1e-4) && near(held.min[1], before.min[1], 1e-4), JSON.stringify([before, held]));
    await sim({ release: true });
    await frame();
    await ok('gizmo.set', { gizmo: { mode: 0 } }); // (the click switched to Rotate)
  });

  await t.step('turned to match a slanted surface', async () => {
    const ramp = await add([P[0] + 0.3, P[1] - 0.2, P[2]], m([1.2, 0.1, 1.2]), [0, 0, 25]);
    const r0 = await box(ramp);
    await ok('gizmo.set', { gizmo: { align: true } });
    // the ramp's top face, in front: its up is (−sin 25°, cos 25°, 0)
    const up = [-Math.sin((25 * Math.PI) / 180), Math.cos((25 * Math.PI) / 180), 0];
    const c = mid(r0);
    const half = 0.05;
    const spot = c.map((v, k) => v + up[k] * half);
    const d = await dragTo(block, spot);
    const onRamp = await box(block);
    const rot = (await ok('object.get', { id: block })).transform.rot;
    const blockUp = upOf(rot);
    const dot = blockUp[0] * up[0] + blockUp[1] * up[1] + blockUp[2] * up[2];
    check('its up follows the surface', dot > 0.98, JSON.stringify({ rot, blockUp, up, hover: d.hover, onRamp, r0, spot }));
    await ok('undo');
    const back = upOf((await ok('object.get', { id: block })).transform.rot);
    check('undo turns it back', back[1] > 0.999, JSON.stringify(back));
    await ok('gizmo.set', { gizmo: { align: false } });
    await req('object.delete', { ids: [ramp] });
    added.splice(added.indexOf(ramp), 1);
  });

  await t.step('line up with boxes', async () => {
    const b = await box(block);
    const w = b.max[0] - b.min[0];
    const pivotToMin = (await ok('object.get', { id: block })).transform.pos[0] - b.min[0];
    // nearly against the slab's right side, a little high: lands flush against it
    const want = s0.max[0] + pivotToMin;
    const r = await ok('snap.edges', { id: block, to: [want + 0.02, s0.max[1] - 0.2, P[2]], tol: 0.05 });
    check('side by side with the slab', near(r.pos[0], want, 1e-3) && r.with.includes(slabName), JSON.stringify(r));
    const far = await ok('snap.edges', { id: block, to: [want + 0.3, s0.max[1] + 1.5, P[2] + 0.013], tol: 0.05 });
    check('nothing to line up with far away: stays put', near(far.pos[0], want + 0.3, 1e-4), JSON.stringify(far));
    t.metric('block width', w * 100, 'cm');
  });

  if (!chara) return;
  await t.step('characters: dropped, snapped onto, at any size', async () => {
    await ok('object.set', { ids: [block], pos: [P[0] + 30, P[1], P[2]] });
    await ok('chara.set', { ids: [chara.id], animeSpeed: 0 }); // held still to be measured
    const heights = [];
    for (const size of [1, 1.5]) {
      await ok('object.set', { ids: [chara.id], pos: [P[0], P[1] + 0.5, P[2]], rot: [0, 0, 0], scale: [size, size, size] });
      await sleep(500);
      const r = await ok('snap.drop', { ids: [chara.id] });
      await sleep(300);
      const b = await box(chara.id);
      const foot = (await sim({ id: chara.id, bone: 'cf_j_foot_L' })).world[1];
      heights.push(b.max[1] - b.min[1]);
      check(`size ${size}: stands on the slab`, r.moved[0]?.onto === slabName && near(b.min[1], s0.max[1], 0.03) && foot > s0.max[1] - 0.02 && foot < s0.max[1] + 0.3 * size, JSON.stringify({ r, b, foot, top: s0.max[1] }));
      const chest = (await sim({ id: chara.id, bone: 'cf_j_spine02' })).world;
      await ok('snap.view', { aim: { target: chest, distance: 5, pitch: 5, yaw: 0 } });
      await sleep(300);
      const at = await sim({ project: chest });
      const hit = await ok('snap.cast', { at: [at[0], at[1]] });
      check(`size ${size}: the pointer lands on the body`, hit.hit && hit.owner !== slabName && Math.hypot(...sub(hit.point, chest)) < 0.35 * size, JSON.stringify({ hit, chest }));
    }
    check('half as tall again at 1.5', near(heights[1] / heights[0], 1.5, 0.08), heights.join(' / '));
  });

  await t.step('a hand on IK goes right onto the surface', async () => {
    await ok('object.set', { ids: [chara.id], scale: [1, 1, 1] });
    await ok('snap.view', { aim: { target: [P[0], P[1] + 0.3, P[2]], distance: 7, pitch: 30, yaw: 0 } });
    await ok('scene.select', { ids: [chara.id] });
    await ok('gizmo.target', { kind: 'ik', id: chara.id, index: 3 });
    await ok('gizmo.value', { pos: (await ok('gizmo.get')).target.pos });
    await sleep(400);
    const from = (await sim({ at: [5, 5] })).anchor.center.slice(0, 2);
    const spot = [P[0] + 0.8, s0.max[1], P[2] - 0.5];
    const goal = await sim({ project: spot });
    await sim({ at: from });
    await frame();
    await sim({ at: from, press: true });
    await frame();
    for (let k = 1; k <= 6; k++) {
      await sim({ at: [from[0] + ((goal[0] - from[0]) * k) / 6, from[1] + ((goal[1] - from[1]) * k) / 6] });
      await sleep(90);
    }
    await frame();
    await sim({ release: true });
    await frame();
    const w = (await sim({ id: chara.id, ik: 3 })).world;
    check('its target is on the slab, under the pointer', Math.hypot(...sub(w, spot)) < 0.03, JSON.stringify([w, spot]));
  });
}

/** An object's up from Studio's rotation (Unity Euler degrees: Z, then X, then Y). */
function upOf(rotDeg) {
  const [x, y, z] = rotDeg.map((d) => (d * Math.PI) / 180);
  // R = Ry · Rx · Rz applied to (0, 1, 0)
  const v0 = [-Math.sin(z), Math.cos(z), 0];
  const v1 = [v0[0], v0[1] * Math.cos(x) - v0[2] * Math.sin(x), v0[1] * Math.sin(x) + v0[2] * Math.cos(x)];
  return [v1[0] * Math.cos(y) + v1[2] * Math.sin(y), v1[1], -v1[0] * Math.sin(y) + v1[2] * Math.cos(y)];
}
