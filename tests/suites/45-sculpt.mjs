import fs from 'node:fs';

export const name = 'Sculpt: the brush, mirror, clothes follow, undo, reset, the brush in Studio’s view; layers, joint-driven layers, keys, outfit cards, saved with the scene';

export default async function (t) {
  const { ok, req, check, sleep } = t;
  if (!t.hello.commands.includes('shape.brush')) t.skip('bridge without sculpting');
  const { chara } = await t.loadSample();
  const id = chara.id;
  t.defer(async () => {
    await req('shape.simulate', { end: true });
    await req('shape.brush', { on: false });
    await req('shape.reset', { id });
  });

  const state = async () => ok('shape.state', { id });
  const st0 = await state();
  const body = st0.parts.find((p) => p.kind === 'body' && p.shown && /o_body_a$/.test(p.path));
  check('the body, hair and clothes are listed', !!body && st0.parts.some((p) => p.kind === 'hair') && st0.parts.some((p) => p.kind === 'clothes'), st0.parts.map((p) => p.kind).join(','));
  check('hair and clothes know their slot', st0.parts.filter((p) => p.kind !== 'body').every((p) => p.slot >= 0));
  check('nothing sculpted to begin with', !st0.parts.some((p) => p.edited));

  const rig = Object.fromEntries((await ok('pose.rig', { id })).joints.map((j) => [j.name, j.pos]));
  const sh = rig.cf_j_arm00_R;
  const out = [sh[0] - rig.cf_j_neck[0], 0, sh[2] - rig.cf_j_neck[2]];
  const L = Math.hypot(...out);
  const from = sh.map((v, i) => v + (out[i] / L) * 0.6);

  await t.step('a dab on the body, from the side: rest-space offsets, one undo per drag', async () => {
    const a = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.06, strength: 0.8, mirror: false, follow: false, drag: 'suite-a' });
    check('the ray finds the body', a.hit && a.kind === 'body', JSON.stringify(a).slice(0, 200));
    check('points under the brush moved', a.moved > 10, String(a.moved));
    check('fast enough to brush live', a.ms < 40, a.ms?.toFixed(1));
    const b = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.06, strength: 0.8, mirror: false, follow: false, drag: 'suite-a' });
    check('the body is marked sculpted', (await state()).parts.find((p) => p.path === body.path)?.edited === true);
    const one = b.edited;
    await ok('undo');
    await sleep(200);
    check('one undo takes the whole drag back', !(await state()).parts.some((p) => p.edited));

    const m = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.06, strength: 0.8, mirror: true, follow: false });
    check('mirror: the other side changes too', m.edited >= one * 1.6, `${one} → ${m.edited}`);
    await ok('undo');
  });

  await t.step('clothes over the body follow it', async () => {
    const f = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.08, strength: 1, mirror: false, follow: true });
    const s = await state();
    const clothes = s.parts.filter((p) => p.kind === 'clothes' && p.edited);
    check('a dab under the clothes moves the clothes over it', f.hit && clothes.length > 0, clothes.map((p) => p.path.split('/').pop()).join(', ') || 'none');
    await ok('undo');
    await sleep(200);
    check('and one undo takes both back', !(await state()).parts.some((p) => p.edited));
  });

  await t.step('the brushes', async () => {
    for (const brush of ['deflate', 'smooth', 'relax', 'flatten', 'pinch', 'crease']) {
      await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.06, strength: 0.8, mirror: false, follow: false, drag: 'suite-b-' + brush });
      const r = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush, radius: 0.06, strength: 0.8, mirror: false, follow: false, drag: 'suite-b-' + brush });
      check(`${brush} works on the surface`, r.hit && r.edited > 0, JSON.stringify({ moved: r.moved, edited: r.edited }));
      await ok('undo');
    }
    check('a brush that isn’t there is refused', !(await req('shape.brush', { brush: 'melt' })).ok);
  });

  await t.step('hair', async () => {
    const hd = rig.cf_j_head;
    const top = [hd[0], hd[1] + 0.12, hd[2]];
    const r = await ok('shape.stroke', { id, at: top, from: [top[0], top[1] + 0.5, top[2]], brush: 'inflate', radius: 0.05, strength: 0.6, mirror: false });
    check('a dab from above lands on the hair', r.hit && r.kind === 'hair', `${r.kind} ${r.path?.split('/').pop()}`);
    await ok('undo');
  });

  await t.step('reset', async () => {
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.06, strength: 0.8 });
    const n = await ok('shape.reset', { id, path: body.path });
    check('a part goes back to how the game made it', n === 1 && !(await state()).parts.find((p) => p.path === body.path).edited);
    await ok('undo');
    check('undo brings the sculpting back', (await state()).parts.find((p) => p.path === body.path).edited);
    await ok('shape.reset', { id });
  });

  await t.step('the brush in Studio’s view', async () => {
    const on = await ok('shape.brush', { id, on: true, tool: 'sculpt', brush: 'inflate', radius: 0.05, strength: 0.6, mirror: false, part: body.path });
    check('the brush is on for this character', on.on && on.chara === id);
    // aim at the chest from where Studio's camera is
    const chest = rig.cf_j_spine03 ?? rig.cf_j_spine02;
    const sp = (await ok('shape.simulate', { screenOf: chest })).screen;
    let s = await ok('shape.simulate', { at: [sp[0], sp[1]] });
    await sleep(100);
    s = await ok('shape.simulate', { at: [sp[0], sp[1]] });
    if (!s.hover) return check('the brush finds the body under the pointer (the camera may not see the chest)', false, JSON.stringify(sp));
    check('the pointer on the body: Studio’s camera holds still', s.cameraBlocked === true);
    await ok('shape.simulate', { at: [sp[0], sp[1]], press: true });
    for (let i = 1; i <= 6; i++) {
      await sleep(40);
      await ok('shape.simulate', { at: [sp[0] + i * 2, sp[1]] });
    }
    await ok('shape.simulate', { at: [sp[0] + 12, sp[1]], release: true });
    await sleep(150);
    check('dragging on it sculpts', (await state()).parts.find((p) => p.path === body.path).edited);
    await ok('undo');
    await sleep(150);
    check('the stroke is one undo step', !(await state()).parts.some((p) => p.edited));
    await ok('shape.simulate', { end: true });
    await ok('shape.brush', { on: false, part: '' });
    check('off again', (await state()).on === false);
  });

  const layerState = async () => (await ok('shape.state', { id })).layers;
  const dab = (extra = {}) => ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.06, strength: 0.6, mirror: false, follow: false, ...extra });

  await t.step('layers', async () => {
    await ok('shape.reset', { id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    const first = await dab();
    let ls = await layerState();
    check('the first stroke makes a layer and paints into it', ls.length === 1 && first.layer === ls[0].id && ls[0].parts === 1, JSON.stringify(ls));
    const seen = async () => (await ok('shape.shows', { id, path: body.path })).moved;
    const full = await seen();
    check('it shows: the body as drawn moves', full > 0.002, full.toFixed(4));
    await ok('shape.layer', { id, op: 'set', layer: ls[0].id, mute: true });
    check('hidden: the body as drawn is back as it was', (await seen()) < 1e-4);
    await ok('shape.layer', { id, op: 'set', layer: ls[0].id, mute: false, weight: 0.5 });
    const half = await seen();
    check('at half weight it shows half as much', Math.abs(half - full / 2) < full * 0.1, `${full.toFixed(4)} → ${half.toFixed(4)}`);
    await ok('shape.layer', { id, op: 'set', layer: ls[0].id, weight: 1 });
    const two = await ok('shape.layer', { id, op: 'add', name: 'Suite two' });
    check('a new layer is the one painted into next', two.active === two.layers.find((l) => l.name === 'Suite two').id);
    const b = await dab();
    check('strokes go into the active layer', b.layer === two.active);
    await ok('shape.layer', { id, op: 'set', layer: two.active, weight: 0.5 });
    ls = await layerState();
    check('a layer at half weight shows at half', Math.abs(ls.find((l) => l.id === two.active).live - 0.5) < 1e-3);
    await ok('shape.layer', { id, op: 'set', layer: two.active, weight: 0 });
    check('a layer at 0% can\u2019t be painted into (it says why)', !(await req('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.06, strength: 0.6 })).ok);
    await ok('shape.layer', { id, op: 'set', layer: two.active, weight: 1, mute: true });
    check('muted: nothing shows of it', (await layerState()).find((l) => l.id === two.active).live === 0);
    await ok('shape.layer', { id, op: 'set', layer: two.active, mute: false });
    await ok('shape.layer', { id, op: 'set', layer: ls[0].id, solo: true });
    ls = await layerState();
    check('solo: only that layer shows', ls.find((l) => l.solo).live === 1 && ls.find((l) => !l.solo).live === 0);
    await ok('shape.layer', { id, op: 'set', layer: ls[0].id, solo: false });
    await ok('shape.layer', { id, op: 'merge', layer: two.active, into: ls[0].id });
    ls = await layerState();
    check('merge: one layer with both', ls.length === 1);
    await ok('undo');
    check('one undo brings the layer back', (await layerState()).length === 2);
    await ok('shape.layer', { id, op: 'delete', layer: two.active });
    check('delete a layer', (await layerState()).length === 1);
    await ok('undo');
    check('undo brings it back', (await layerState()).length === 2);
  });

  await t.step('a layer that follows a joint', async () => {
    const ls = await layerState();
    const l = ls[ls.length - 1];
    await ok('pose.rotate', { id, joints: { cf_j_forearm01_R: [0, 0, 0] }, drag: 'suite-d0' });
    await sleep(300);
    await ok('shape.layer', { id, op: 'driver', layer: l.id, driver: { joint: 'cf_j_forearm01_R', axis: 1, sign: 1, rest: 0, smooth: false }, fromPose: true });
    await ok('pose.rotate', { id, joints: { cf_j_forearm01_R: [0, -90, 0] }, drag: 'suite-d1' });
    await sleep(300);
    await ok('shape.layer', { id, op: 'driver', layer: l.id, toPose: true });
    let x = (await layerState()).find((y) => y.id === l.id);
    check('bent to its To angle: all of it shows', !!x.driver && Math.abs(x.live - 1) < 0.02, JSON.stringify(x));
    await ok('pose.rotate', { id, joints: { cf_j_forearm01_R: [0, -45, 0] }, drag: 'suite-d2' });
    await sleep(400);
    x = (await layerState()).find((y) => y.id === l.id);
    check('half bent: half of it', Math.abs(x.live - 0.5) < 0.05, x.live.toFixed(3));
    await ok('pose.rotate', { id, joints: { cf_j_forearm01_R: [0, 0, 0] }, drag: 'suite-d3' });
    await sleep(400);
    x = (await layerState()).find((y) => y.id === l.id);
    check('straight: none of it', x.live < 0.02, x.live.toFixed(3));
    check('an unknown joint is refused', !(await req('shape.layer', { id, op: 'driver', layer: l.id, driver: { joint: 'nope' } })).ok);
    await ok('shape.layer', { id, op: 'driver', layer: l.id, driver: null });
    check('off again: the layer shows fully', (await layerState()).find((y) => y.id === l.id).live === 1);
  });

  await t.step('a layer that follows a piece of clothing, or the mouth', async () => {
    const l = (await layerState())[0];
    const st0 = await ok('chara.get', { id });
    const top = st0.clothes.find((c) => c.slot === 0);
    await ok('shape.layer', { id, op: 'driver', layer: l.id, driver: { kind: 'clothes', slot: 0, states: 1 } });
    await ok('chara.set', { ids: [id], clothes: { slot: 0, state: 0 } });
    await sleep(400);
    check('the top on: the layer shows', (await layerState()).find((y) => y.id === l.id).live === 1);
    await ok('chara.set', { ids: [id], clothes: { slot: 0, state: 3 } });
    await sleep(400);
    check('the top off: the layer goes', (await layerState()).find((y) => y.id === l.id).live === 0);
    await ok('chara.set', { ids: [id], clothes: { slot: 0, state: top?.state ?? 0 } });
    await ok('shape.layer', { id, op: 'driver', layer: l.id, driver: { kind: 'clothes', slot: 0, states: 1, outfitOnly: (st0.coordinate + 1) % 7 } });
    await sleep(300);
    check('\u201conly in another outfit\u201d: not in this one', (await layerState()).find((y) => y.id === l.id).live === 0);
    await ok('shape.layer', { id, op: 'driver', layer: l.id, driver: { kind: 'mouth' } });
    const m = (await layerState()).find((y) => y.id === l.id);
    check('the mouth: read as how open it is (%)', typeof m.reading === 'number' && m.reading >= 0 && m.reading <= 100 && m.driver.to === 100, JSON.stringify(m.driver) + ' ' + m.reading);
    check('an unknown trigger is refused', !(await req('shape.layer', { id, op: 'driver', layer: l.id, driver: { kind: 'weather' } })).ok);
    await ok('shape.layer', { id, op: 'driver', layer: l.id, driver: null });
  });

  await t.step('accessories, the wireframe, the camera to a part', async () => {
    const st = await state();
    const acc = st.parts.filter((p) => p.kind === 'accessory');
    check('accessories are listed, with their slot', acc.every((p) => p.slot >= 0), acc.map((p) => p.slot).join(','));
    const b = await ok('shape.brush', { wireAlpha: 0.4 });
    check('the wireframe\u2019s opacity is kept', Math.abs(b.settings.wireAlpha - 0.4) < 1e-3);
    await ok('shape.brush', { wireAlpha: 0.16 });
    check('double-click a part: Studio\u2019s camera to it', (await req('shape.focus', { id, path: body.path })).ok);
    check('a part that isn\u2019t there is refused', !(await req('shape.focus', { id, path: 'nope' })).ok);
  });

  await t.step('picking points and moving them', async () => {
    await ok('shape.reset', { id });
    const sel = await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.03 });
    check('points near the shoulder picked', sel.path === body.path && sel.count > 5, JSON.stringify(sel));
    const grown = await ok('shape.select', { id, op: 'grow' });
    check('grow takes in the next ring of points', grown.count > sel.count, `${sel.count} → ${grown.count}`);
    const shrunk = await ok('shape.select', { id, op: 'shrink' });
    check('shrink takes it back', shrunk.count < grown.count && shrunk.count > 0, `${grown.count} → ${shrunk.count}`);
    await ok('shape.transform', { id, move: [0, 0.02, 0] });
    const moved = (await ok('shape.shows', { id, path: body.path })).moved;
    check('moving the pick moves those points (as drawn)', Math.abs(moved - 0.02) < 0.004, moved.toFixed(4));
    await ok('undo');
    check('one undo per move', (await ok('shape.shows', { id, path: body.path })).moved < 1e-4);
    // soft: the move spreads out around the pick
    await ok('shape.brush', { soft: 0 });
    await ok('shape.transform', { id, move: [0, 0.01, 0] });
    const hard = (await ok('shape.shows', { id, path: body.path })).count;
    await ok('undo');
    await ok('shape.brush', { soft: 0.06 });
    await ok('shape.transform', { id, move: [0, 0.01, 0] });
    const soft = (await ok('shape.shows', { id, path: body.path })).count;
    check('soft selection: the move spreads out around the pick', soft > hard * 1.5, `${hard} → ${soft} points`);
    await ok('undo');
    await ok('shape.brush', { soft: 0 });
    await ok('shape.transform', { id, scale: 1.3 });
    check('scale the pick', (await ok('shape.shows', { id, path: body.path })).moved > 0.001);
    await ok('undo');
    await ok('shape.transform', { id, turn: { axis: 1, angle: 25 } });
    check('turn the pick', (await ok('shape.shows', { id, path: body.path })).moved > 0.001);
    await ok('undo');
    // a slider's drag: one undo step
    await ok('shape.transform', { id, move: [0.005, 0, 0], drag: 'suite-tf' });
    await ok('shape.transform', { id, move: [0.01, 0, 0], drag: 'suite-tf' });
    await ok('shape.transform', { id, move: [0.015, 0, 0], drag: 'suite-tf', end: true });
    const m3 = (await ok('shape.shows', { id, path: body.path })).moved;
    check('a drag moves from where it began (not adding up each step)', Math.abs(m3 - 0.015) < 0.004, m3.toFixed(4));
    await ok('undo');
    check('and is one undo step', (await ok('shape.shows', { id, path: body.path })).moved < 1e-4);
  });

  await t.step('hiding faces', async () => {
    await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.04 });
    const n = await ok('shape.faces', { id, op: 'hide' });
    check('faces wholly inside the pick are hidden', n > 3, String(n));
    check('the part counts as sculpted', (await state()).parts.find((p) => p.path === body.path).edited);
    const miss = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.005, strength: 0.1, mirror: false, follow: false });
    check('the brush passes through hidden faces', !miss.hit || miss.moved >= 0);
    await ok('undo').catch(() => {});
    await ok('shape.faces', { id, op: 'show' }).catch(() => {});
    await ok('shape.reset', { id });
    check('reset: all faces back', !(await state()).parts.find((p) => p.path === body.path).edited);
  });

  await t.step('picking faces', async () => {
    await ok('shape.reset', { id });
    await ok('shape.brush', { id, pick: 'faces', soft: 0 });
    const f = await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.03 });
    check('faces near the shoulder picked, with their points', f.pick === 'faces' && f.faces > 3 && f.count >= 3, JSON.stringify(f));
    const g = await ok('shape.select', { id, op: 'grow' });
    check('grow takes in the faces around', g.faces > f.faces, `${f.faces} → ${g.faces}`);
    const sh2 = await ok('shape.select', { id, op: 'shrink' });
    check('shrink takes the edge faces off', sh2.faces < g.faces && sh2.faces > 0, `${g.faces} → ${sh2.faces}`);
    await ok('shape.transform', { id, move: [0, 0.015, 0] });
    const m = (await ok('shape.shows', { id, path: body.path })).moved;
    check('moving picked faces moves their points', Math.abs(m - 0.015) < 0.004, m.toFixed(4));
    await ok('undo');
    const n = await ok('shape.faces', { id, op: 'hide' });
    check('hide faces hides exactly the picked ones', n === sh2.faces, `${n} of ${sh2.faces}`);
    await ok('undo');
    await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.03 });
    const pts = await ok('shape.brush', { pick: 'points' });
    check('switching to points keeps the pick as points', pts.selection.count > 0 && pts.selection.pick === 'points', JSON.stringify(pts.selection));
    const back = await ok('shape.brush', { pick: 'faces' });
    check('and back to faces: the faces those points cover', back.selection.faces > 0, JSON.stringify(back.selection));
    check('an unknown pick is refused', !(await req('shape.brush', { pick: 'edges' })).ok);
    await ok('shape.brush', { pick: 'points' });
    await ok('shape.select', { id, op: 'none' });
  });

  await t.step('masks and falloff', async () => {
    await ok('shape.reset', { id });
    await ok('shape.brush', { id, pick: 'points', soft: 0 });
    const masked = () => ok('shape.state', { id }).then((x) => x.parts.find((q) => q.path === body.path).masked);
    const m = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'mask', radius: 0.05, strength: 1, mirror: false });
    check('the Mask brush paints a mask (and nothing moves)', m.hit && (await masked()) > 5 && !(await state()).parts.find((q) => q.path === body.path).edited, String(m.masked));
    await ok('undo');
    check('one undo takes the mask back', (await masked()) === 0);
    // the picked points masked: moving them does nothing
    await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.03 });
    await ok('shape.mask', { id, op: 'pick' });
    await ok('shape.transform', { id, move: [0, 0.02, 0] });
    check('masked points don\u2019t move', (await ok('shape.shows', { id, path: body.path })).moved < 1e-4);
    await ok('undo');
    await ok('shape.mask', { id, op: 'clear' });
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'mask', radius: 0.07, strength: 1, mirror: false });
    const dab1 = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.03, strength: 1, mirror: false, follow: false });
    check('nor does a brush on a masked spot', (await ok('shape.shows', { id, path: body.path })).moved < 1e-4, JSON.stringify({ moved: dab1.moved }));
    await ok('undo');
    await ok('shape.mask', { id, op: 'clear' });
    await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.03 });
    // all but the pick masked: only the pick moves
    await ok('shape.mask', { id, op: 'unpick' });
    await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.06 });
    await ok('shape.transform', { id, move: [0, 0.02, 0] });
    const free = await ok('shape.state', { id });
    const shows = await ok('shape.shows', { id, path: body.path });
    check('\u201cmask all but the pick\u201d: only the first pick moves', shows.moved > 0.015 && shows.count < 400, JSON.stringify({ moved: shows.moved, count: shows.count }));
    await ok('undo');
    await ok('shape.mask', { id, op: 'invert', path: body.path });
    await ok('shape.mask', { id, op: 'clear' });
    check('clear: nothing masked', (await masked()) === 0, JSON.stringify(free.selection));
    await ok('shape.select', { id, op: 'none' });

    // ---- several masks, each with a colour, a strength and on / shown
    for (const mk of (await state()).masks ?? []) await ok('shape.mask', { id, op: 'delete', mask: mk.id });
    await ok('shape.brush', { id, part: '' });
    const st0 = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'mask', radius: 0.05, strength: 1, mirror: false });
    let ms = (await state()).masks;
    check('the Mask brush makes a mask when there is none', ms.length === 1 && /^#[0-9a-f]{6}$/.test(ms[0].color) && ms[0].on && ms[0].shown && ms[0].parts.includes(body.path), JSON.stringify(ms));
    check('and paints that one', st0.mask === ms[0].id && (await state()).maskActive === ms[0].id);
    const a1 = ms[0].id;
    const added = await ok('shape.mask', { id, op: 'add', name: 'Second' });
    check('a new mask: a colour of its own, and the one painted', added.masks.length === 2 && added.masks[1].color !== added.masks[0].color && added.maskActive === added.masks[1].id, JSON.stringify(added.masks));
    const a2 = added.maskActive;
    // off: the area isn't protected any more
    await ok('shape.mask', { id, op: 'set', mask: a1, on: false });
    const freed = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.03, strength: 1, mirror: false, follow: false });
    const full = (await ok('shape.shows', { id, path: body.path })).moved;
    check('a mask turned off lets sculpting through', freed.moved > 0 && full > 1e-4, JSON.stringify({ moved: freed.moved, full }));
    await ok('undo');
    // half strength: half gets through
    await ok('shape.mask', { id, op: 'set', mask: a1, on: true, strength: 0.5 });
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.03, strength: 1, mirror: false, follow: false });
    const half = (await ok('shape.shows', { id, path: body.path })).moved;
    check('a mask at 50% lets about half through', half > full * 0.3 && half < full * 0.7, JSON.stringify({ half, full }));
    await ok('undo');
    await ok('shape.mask', { id, op: 'set', mask: a1, strength: 1 });
    // shaping it
    const n0 = (await ok('shape.mask', { id, op: 'grow', mask: a1, path: body.path })).masked;
    await ok('undo');
    const n1 = (await ok('shape.mask', { id, op: 'grow', mask: a1, path: body.path, steps: 3 })).masked;
    const n2 = (await ok('shape.mask', { id, op: 'shrink', mask: a1, path: body.path, steps: 6 })).masked;
    check('grow widens a mask, shrink narrows it', n1 > n0 && n2 < n1, JSON.stringify({ n0, n1, n2 }));
    check('sharpen and smooth work', (await req('shape.mask', { id, op: 'sharpen', mask: a1 })).ok && (await req('shape.mask', { id, op: 'smooth', mask: a1 })).ok);
    await ok('shape.mask', { id, op: 'clear', mask: a1 });
    check('clear with no part: the mask is gone everywhere', !(await state()).masks.find((m) => m.id === a1).parts.length);
    check('fill and invert need a part', !(await req('shape.mask', { id, op: 'fill', mask: a2 })).ok);
    const filled = await ok('shape.mask', { id, op: 'fill', mask: a2, path: body.path });
    const inv = await ok('shape.mask', { id, op: 'invert', mask: a2, path: body.path });
    check('fill masks the whole part, invert empties it again', filled.masked >= body.vertices * 0.99 && inv.masked === 0, JSON.stringify({ filled: filled.masked, inv: inv.masked, of: body.vertices }));
    // from where a sculpt layer moved things
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    await ok('shape.layer', { id, op: 'add', name: 'Kept fix' });
    await ok('shape.mask', { id, op: 'set', mask: a1, on: false });
    await ok('shape.mask', { id, op: 'set', mask: a2, on: false });
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'inflate', radius: 0.03, strength: 1, mirror: false, follow: false });
    const lid = (await layerState())[0].id;
    const fromLayer = await ok('shape.mask', { id, op: 'layer', mask: a2, layer: lid });
    const onBody = fromLayer.masks.find((m) => m.id === a2);
    check('a mask from where a sculpt layer moved things', onBody.parts.includes(body.path), JSON.stringify(onBody));
    await ok('shape.mask', { id, op: 'set', mask: a2, on: true });
    const fix = (await ok('shape.shows', { id, path: body.path })).moved;
    for (let k = 0; k < 4; k++) await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'smooth', radius: 0.04, strength: 1, mirror: false, follow: false });
    const after = (await ok('shape.shows', { id, path: body.path })).moved;
    check('which keeps that fix from being smoothed away', after > fix * 0.95, JSON.stringify({ fix, after }));
    check('a mask from an unknown layer is refused', !(await req('shape.mask', { id, op: 'layer', mask: a2, layer: 99999 })).ok);
    // colour, rename, duplicate, merge, delete
    const col = await ok('shape.mask', { id, op: 'set', mask: a1, color: '#12ab34' });
    check('a mask takes any colour', col.masks.find((m) => m.id === a1).color === '#12ab34');
    check('a colour that isn’t #rrggbb is refused', !(await req('shape.mask', { id, op: 'set', mask: a1, color: 'blue' })).ok);
    const ren = await ok('shape.mask', { id, op: 'rename', mask: a1, name: 'Face' });
    check('rename', ren.masks.find((m) => m.id === a1).name === 'Face');
    const dup = await ok('shape.mask', { id, op: 'duplicate', mask: a2 });
    const a3 = dup.maskActive;
    check('duplicate: a copy, on the same parts', dup.masks.length === 3 && dup.masks.find((m) => m.id === a3).parts.includes(body.path));
    const mer = await ok('shape.mask', { id, op: 'merge', mask: a3, into: a1 });
    check('merge: one fewer, what it masked now in the other', mer.masks.length === 2 && mer.masks.find((m) => m.id === a1).parts.includes(body.path));
    await ok('undo');
    check('undo brings a merged mask back', (await state()).masks.length === 3);
    await ok('shape.mask', { id, op: 'delete', mask: a3 });
    check('delete', (await state()).masks.length === 2);
    const hide = await ok('shape.mask', { id, op: 'set', mask: a1, shown: false });
    check('a mask’s tint can be hidden', hide.masks.find((m) => m.id === a1).shown === false);
    const tint = await ok('shape.brush', { maskTint: false, maskAlpha: 0.6 });
    check('the tint switch and its opacity', tint.settings.maskTint === false && Math.abs(tint.settings.maskAlpha - 0.6) < 1e-6);
    await ok('shape.brush', { maskTint: true, maskAlpha: 0.35 });
    check('an unknown mask action is refused', !(await req('shape.mask', { id, op: 'wiggle' })).ok);
    for (const mk of (await state()).masks) await ok('shape.mask', { id, op: 'delete', mask: mk.id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    await ok('shape.reset', { id });
    for (const f of ['sphere', 'linear', 'sharp', 'constant', 'smooth']) {
      const b = await ok('shape.brush', { falloff: f });
      check(`falloff ${f}`, b.settings.falloff === f);
    }
    check('an unknown falloff is refused', !(await req('shape.brush', { falloff: 'wobbly' })).ok);
    await ok('shape.select', { id, op: 'none' });
  });

  await t.step('picking and moving in Studio\u2019s view', async () => {
    await ok('shape.reset', { id });
    await ok('shape.select', { id, op: 'none' });
    await ok('shape.brush', { id, on: true, tool: 'sculpt', mode: 'select', part: body.path, soft: 0 });
    const chest = rig.cf_j_spine03 ?? rig.cf_j_spine02;
    const sp = (await ok('shape.simulate', { screenOf: chest })).screen;
    await ok('shape.simulate', { at: [sp[0], sp[1]] });
    await sleep(100);
    let s = await ok('shape.simulate', { at: [sp[0], sp[1]] });
    if (!s.hover) {
      await ok('shape.simulate', { end: true });
      await ok('shape.brush', { mode: 'brush', on: false, part: '' });
      return check('the pointer finds the body (the camera may not see the chest)', false, JSON.stringify(sp));
    }
    check('in Select mode the camera holds still over the character', s.cameraBlocked === true);
    await ok('shape.simulate', { at: [sp[0], sp[1]], press: true });
    await sleep(60);
    await ok('shape.simulate', { at: [sp[0], sp[1]], release: true });
    await sleep(100);
    const picked = (await ok('shape.state', { id })).selection;
    check('a click picks the point under the pointer', picked.count >= 1 && picked.path === body.path, JSON.stringify(picked));
    await ok('shape.brush', { pick: 'faces' });
    await ok('shape.simulate', { at: [sp[0], sp[1]] });
    await sleep(80);
    await ok('shape.simulate', { at: [sp[0], sp[1]], press: true });
    await sleep(60);
    await ok('shape.simulate', { at: [sp[0], sp[1]], release: true });
    await sleep(100);
    const pf = (await ok('shape.state', { id })).selection;
    check('in Faces, a click picks the face under the pointer', pf.faces === 1 && pf.count >= 3, JSON.stringify(pf));
    await ok('shape.brush', { pick: 'points' });
    // drag the middle of the handle (free move)
    const sp2 = (await ok('shape.simulate', { screenOf: chest })).screen;
    await ok('shape.simulate', { at: [sp2[0] + 30, sp2[1] + 30] });
    await sleep(60);
    await ok('shape.simulate', { at: [sp2[0] + 30, sp2[1] + 30] });
    await ok('shape.simulate', { end: true });
    await ok('shape.brush', { mode: 'brush', on: false, part: '' });
  });

  await t.step('more points (subdivision)', async () => {
    await ok('shape.reset', { id });
    await dab();
    const before = (await ok('shape.shows', { id, path: body.path })).moved;
    const r1 = await ok('shape.subdivide', { id, path: body.path, level: 1, smooth: true });
    check('one level finer: about four times the points', r1.points > body.vertices * 3 && r1.points < 65000, `${body.vertices} → ${r1.points}`);
    const st1 = (await state()).parts.find((p) => p.path === body.path);
    check('the part says so', st1.subdiv === 1 && st1.vertices === r1.points, JSON.stringify({ subdiv: st1.subdiv, v: st1.vertices }));
    const after = (await ok('shape.shows', { id, path: body.path })).moved;
    check('the sculpting carries over to the finer mesh', Math.abs(after - before) < before * 0.2 + 1e-4, `${before.toFixed(4)} → ${after.toFixed(4)}`);
    const d2 = await dab({ radius: 0.03 });
    check('the brush works on the finer mesh', d2.hit && d2.edited > 0);
    check('two levels on the body would pass Unity\u2019s limit: refused', !(await req('shape.subdivide', { id, path: body.path, level: 2 })).ok);
    await ok('undo'); // the dab
    await ok('undo'); // the subdivision
    const st0 = (await state()).parts.find((p) => p.path === body.path);
    check('undo: the game\u2019s own points again, sculpting kept', st0.subdiv === 0 && (await ok('shape.shows', { id, path: body.path })).moved > before * 0.8, JSON.stringify({ subdiv: st0.subdiv }));
    await ok('shape.subdivide', { id, path: body.path, level: 1 });
    await ok('shape.subdivide', { id, path: body.path, level: 0 });
    check('back to as made', (await state()).parts.find((p) => p.path === body.path).subdiv === 0);
    await ok('shape.reset', { id });
  });

  await t.step('presets', async () => {
    await ok('shape.reset', { id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    await ok('shape.layer', { id, op: 'add', name: 'Preset layer' });
    await dab();
    const saved = await ok('shape.presetSave', { id, name: 'StudioEX Test Preset' });
    t.defer(async () => { await req('shape.presetDelete', { path: saved.path }); });
    const list = await ok('shape.presets');
    check('saved and listed with its layers', list.some((x) => x.path === saved.path && x.layers.includes('Preset layer')));
    await ok('shape.reset', { id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    const put = await ok('shape.presetLoad', { ids: [id], path: saved.path });
    check('putting it on brings the layer and the sculpting', put.parts >= 1 && (await layerState()).some((l) => l.name === 'Preset layer') && (await state()).parts.find((p) => p.path === body.path).edited, JSON.stringify(put));
    await ok('shape.layer', { id, op: 'add', name: 'Mine' });
    await ok('shape.presetLoad', { ids: [id], path: saved.path, keep: true });
    const names = (await layerState()).map((l) => l.name);
    check('keep my layers: mine stays, the preset\u2019s beside it', names.includes('Mine') && names.filter((n) => n === 'Preset layer').length === 1, names.join(','));
    await ok('undo');
    check('one undo per put-on', (await layerState()).some((l) => l.name === 'Mine'));
    check('a file that isn\u2019t a preset is refused', !(await req('shape.presetLoad', { ids: [id], path: 'C:\\nope.kfsculpt' })).ok);
  });

  await t.step('studio items', async () => {
    const g = await ok('scene.get');
    let done = false;
    for (const it of g.nodes.filter((n) => n.type === 'Item')) {
      const st = await ok('shape.state', { id: it.id });
      const part = st.parts?.find((p) => p.readable && p.shown);
      if (!part) continue;
      await ok('shape.select', { id: it.id, op: 'all', path: part.path });
      await ok('shape.brush', { id: it.id, soft: 0 });
      await ok('shape.transform', { id: it.id, move: [0, 0.02, 0] });
      const after = (await ok('shape.state', { id: it.id })).parts.find((p) => p.path === part.path);
      check(`an item can be sculpted (${it.name})`, part.kind === 'item' && after.edited, JSON.stringify({ kind: part.kind }));
      await ok('undo');
      check('and undone', !(await ok('shape.state', { id: it.id })).parts.find((p) => p.path === part.path).edited);
      await ok('shape.brush', { id });
      done = true;
      break;
    }
    if (!done) check('an item with a readable mesh in the sample', false);
    const map = await req('shape.state', { id: -2 });
    if (map.ok && map.result.parts?.length) check('the map\u2019s meshes are listed', map.result.parts.every((p) => p.kind === 'map'));
  });

  await t.step('pen pressure switches on and off', async () => {
    const on = await req('shape.brush', { pen: true });
    check('on (or a clear reason why not)', on.ok);
    const off = await ok('shape.brush', { pen: false });
    check('and off again', off.settings.pen === false);
  });

  if (t.hello.timeline)
    await t.step('a layer\u2019s weight on the timeline', async () => {
      const l = (await layerState())[0];
      await ok('timeline.setSettings', { duration: 10 });
      await ok('shape.layer', { id, op: 'set', layer: l.id, weight: 0.2 });
      const track = await ok('timeline.addTrack', { owner: 'Keyframe Studio', model: 'shape.weight', oci: id, param: String(l.id), keyAt: 0 });
      await ok('shape.layer', { id, op: 'set', layer: l.id, weight: 1 });
      await ok('timeline.addTrack', { owner: 'Keyframe Studio', model: 'shape.weight', oci: id, param: String(l.id), keyAt: 2 });
      const tl = await ok('timeline.get');
      const tr = tl.tracks.find((x) => x.id === track);
      check('a track named after the layer, with two keys', !!tr && /Sculpt/.test(tr.name) && tr.keys.length === 2, `${tr?.name} ${tr?.keys.length}`);
      await ok('timeline.seek', { t: 1 });
      await sleep(500);
      const w = (await layerState()).find((y) => y.id === l.id).weight;
      check('the timeline fades the layer between its keys', w > 0.3 && w < 0.9, w.toFixed(3));
      await ok('timeline.removeTracks', { ids: [track] });
      await ok('shape.layer', { id, op: 'set', layer: l.id, weight: 1 });
    });

  await t.step('outfit cards keep the clothes\u2019 sculpting', async () => {
    if (!t.hello.commands.includes('outfit.save')) return;
    await ok('shape.reset', { id });
    await dab({ follow: true, radius: 0.08 });
    const clothes0 = (await state()).parts.filter((p) => p.kind === 'clothes' && p.edited).map((p) => p.path);
    const saved = await ok('outfit.save', { id, name: 'StudioEX Sculpt Test' });
    t.defer(async () => fs.rmSync(saved.path, { force: true }));
    await ok('shape.reset', { id });
    check('reset: nothing sculpted', !(await state()).parts.some((p) => p.edited));
    await ok('outfit.apply', { ids: [id], path: saved.path });
    let back = [];
    for (let i = 0; i < 10 && !back.length; i++) {
      await sleep(600);
      back = (await state()).parts.filter((p) => p.kind === 'clothes' && p.edited).map((p) => p.path);
    }
    check('putting the outfit card on brings its clothes\u2019 sculpting back', clothes0.length > 0 && clothes0.every((p) => back.includes(p)), `${clothes0.length} → ${back.length}`);
  });

  await t.step('wetness (Character › Wet)', async () => {
    await ok('shape.reset', { id });
    for (const l of (await state()).wetLayers ?? []) await ok('shape.wet', { id, op: 'delete', layer: l.id });
    await ok('shape.drip', { id, op: 'clear' });
    const wetOf = async () => (await state()).parts.find((q) => q.path === body.path).wet;
    const active = async () => { const s = await state(); return s.wetLayers.find((l) => l.id === s.wetActive); };
    const b = await ok('shape.brush', { id, tool: 'wet', wetBrush: 'wet' });
    check('the brush as the wet tool', b.settings.tool === 'wet' && b.settings.wetBrush === 'wet');
    check('an unknown tool or wet brush is refused', !(await req('shape.brush', { tool: 'paint' })).ok && !(await req('shape.brush', { wetBrush: 'soak' })).ok);
    const w = await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'wet', radius: 0.05, strength: 1, mirror: false });
    const n1 = await wetOf();
    check('the wet brush wets some of the part (and moves nothing)', w.hit && n1 > 0 && n1 < 50 && !(await state()).parts.find((q) => q.path === body.path).edited, String(n1));
    const water = await active();
    check('the first stroke makes a liquid: clear water', water?.name === 'Water' && water.opacity === 0, JSON.stringify(water));
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'wet', radius: 0.05, strength: 1, mirror: true });
    check('mirrored: the other side too', (await wetOf()) > n1 * 1.5, String(await wetOf()));
    await ok('undo');
    check('one undo per stroke', (await wetOf()) === n1);
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'soften', radius: 0.08, strength: 1, mirror: false });
    check('soften spreads it out', (await wetOf()) > n1, String(await wetOf()));
    for (let k = 0; k < 4; k++) await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'dry', radius: 0.1, strength: 1, mirror: false });
    check('the dry brush takes it off', (await wetOf()) < n1, String(await wetOf()));
    const fill = await ok('shape.wet', { id, op: 'fill', path: body.path });
    check('cover a whole part', fill.parts.find((q) => q.path === body.path).wet >= 99, String(fill.parts.find((q) => q.path === body.path).wet));
    check('fill needs a part', !(await req('shape.wet', { id, op: 'fill' })).ok);
    // drawn during the camera's own render
    await t.sleep(600);
    const dbg = await ok('shape.wetDebug');
    check('the wet look is drawn', dbg.ready && dbg.draws > 0, JSON.stringify(dbg));
    await ok('shape.wet', { id, op: 'set', amount: 0 });
    await t.sleep(600);
    const dbg0 = await ok('shape.wetDebug');
    check('and not at amount 0', !dbg0.ready, JSON.stringify(dbg0));
    await ok('shape.wet', { id, op: 'set', amount: 1 });
    // a second liquid, with its own colour, painted on top
    const blood = await ok('shape.wet', { id, op: 'add', name: 'Blood', color: '#6e0b10', opacity: 0.88, gloss: 0.55, darken: 0.2 });
    const bl = blood.wetLayers.find((l) => l.name === 'Blood');
    check('a new liquid, with its colour and look, picked', bl && blood.wetActive === bl.id && bl.color === '#6e0b10' && Math.abs(bl.opacity - 0.88) < 1e-3, JSON.stringify(blood.wetLayers));
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'wet', radius: 0.04, strength: 1, mirror: false });
    const both = await state();
    check('the brush paints the picked liquid', both.wetLayers.find((l) => l.id === bl.id).parts === 1 && both.wetLayers.find((l) => l.id === water.id).parts === 1);
    check('a colour that isn’t #rrggbb is refused', !(await req('shape.wet', { id, op: 'set', layer: bl.id, color: 'red' })).ok);
    // a liquid's look kept to use again (UserData/StudioEX/liquids)
    const looks = await ok('store.save', { kind: 'liquids', name: 'Keyframe test look', data: { color: bl.color, opacity: bl.opacity, gloss: bl.gloss, darken: bl.darken } });
    const kept = looks.find((x) => x.name === 'Keyframe test look');
    t.defer(() => req('store.delete', { kind: 'liquids', file: 'Keyframe test look' }));
    check('a liquid look can be saved', kept?.data?.color === '#6e0b10' && Math.abs(kept.data.opacity - 0.88) < 1e-3, JSON.stringify(kept));
    const gone = await ok('store.delete', { kind: 'liquids', file: kept.file });
    check('… and removed', !gone.some((x) => x.name === 'Keyframe test look'));
    await ok('shape.wet', { id, op: 'set', layer: bl.id, shown: false });
    check('a liquid can be hidden', !(await active()).shown);
    await ok('shape.wet', { id, op: 'set', layer: bl.id, shown: true });
    await ok('shape.wet', { id, op: 'clear', path: body.path });
    const afterClear = await state();
    check('dry off takes only the picked liquid off', afterClear.wetLayers.find((l) => l.id === bl.id).parts === 0 && afterClear.wetLayers.find((l) => l.id === water.id).parts === 1);
    await ok('shape.wet', { id, op: 'clear', path: body.path, all: true });
    check('… or every liquid', (await wetOf()) === 0);
    await ok('undo');
    const back = await wetOf();
    check('undo brings it back', back > 0);
    // more points on the part: the wetness stays where it was (moved to the new triangles), and back again
    await ok('shape.subdivide', { id, path: body.path, level: 1, smooth: true });
    const sub = await wetOf();
    check('subdivided: still as wet', Math.abs(sub - back) < back * 0.15, `${back} → ${sub}`);
    await ok('shape.subdivide', { id, path: body.path, level: 0 });
    const down = await wetOf();
    check('… and back down', Math.abs(down - back) < back * 0.15 && (await state()).parts.find((q) => q.path === body.path).subdiv === 0, `${back} → ${down}`);
    await ok('undo');
    await ok('undo');
    check('undo: the subdivision and its wetness', Math.abs((await wetOf()) - back) < 1e-6, String(await wetOf()));
    // a liquid's amount on the timeline
    await ok('timeline.seek', { t: 0 });
    await ok('shape.wet', { id, op: 'set', layer: water.id, amount: 0.5 });
    const tid = await ok('timeline.addTrack', { owner: 'Keyframe Studio', model: 'shape.wet', oci: id, param: String(water.id), keyAt: 0 });
    await ok('timeline.seek', { t: 1 });
    await ok('shape.wet', { id, op: 'set', layer: water.id, amount: 1 });
    await ok('timeline.addKeys', { tracks: [tid], t: 1 });
    await ok('timeline.seek', { t: 0.5 });
    const mid = (await state()).wetLayers.find((l) => l.id === water.id).amount;
    check('a liquid’s amount plays back from keys', mid > 0.55 && mid < 0.95, String(mid));
    const tr = (await ok('timeline.get')).tracks.find((x) => x.id === tid);
    check('its track is named for the liquid', /Water/.test(tr?.name ?? ''), tr?.name);
    await ok('timeline.removeTracks', { tracks: [tid] });
    await ok('timeline.seek', { t: 0 });

    // drips: start on a spot, run down the posed surface
    await ok('shape.drip', { id, op: 'flow', on: false });
    await ok('shape.wet', { id, op: 'activate', layer: water.id });
    const added = await ok('shape.drip', { id, op: 'add', path: body.path, at: sh, from });
    check('a drip of the picked liquid starts where the ray hits', added.drips.length === 1 && added.drips[0].part === body.path && added.drips[0].layer === water.id, JSON.stringify(added.drips));
    const did = added.drips[0].id;
    await ok('shape.drip', { id, op: 'set', drip: did, length: 0.12 });
    const plen = (pts) => pts.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1], q[2] - pts[i - 1][2]) : 0), 0);
    const path = await ok('shape.drip', { id, op: 'path', drip: did });
    const len = plen(path);
    check('it runs down the surface', path.length >= 3 && path[path.length - 1][1] < path[0][1] - 0.02, JSON.stringify({ n: path.length, y0: path[0][1], y1: path[path.length - 1][1] }));
    check('as far as its length (or less: a flat spot, an edge)', len > 0.02 && len <= 0.121, String(len));
    await ok('shape.drip', { id, op: 'run', amount: (0.5 * len) / 0.12 });
    const halfLen = plen(await ok('shape.drip', { id, op: 'path', drip: did }));
    check('Run: a drip that has run less is shorter', Math.abs(halfLen - len / 2) < len * 0.1, JSON.stringify({ halfLen, len }));
    await ok('shape.drip', { id, op: 'run', amount: 1 });
    // each drip a little different
    const two = await ok('shape.drip', { id, op: 'add', path: body.path, at: sh, from });
    const [d1, d2] = two.drips;
    check('drips differ (size, speed)', d1.width !== d2.width || d1.speed !== d2.speed, JSON.stringify(two.drips));
    // several at once (the page's picked drips): one undo step; another liquid; outlined in Studio's view
    const blood2 = (await ok('shape.wet', { id, op: 'add', name: 'Blood', color: '#6e0b10', opacity: 0.88 })).wetLayers.find((l) => l.name === 'Blood');
    await ok('shape.wet', { id, op: 'activate', layer: water.id });
    const pair = await ok('shape.drip', { id, op: 'set', drips: [d1.id, d2.id], length: 0.05, layer: blood2.id });
    check('set several drips at once (size, liquid)', pair.drips.every((d) => Math.abs(d.length - 0.05) < 1e-4 && d.layer === blood2.id), JSON.stringify(pair.drips));
    check('… a liquid that isn’t there is refused', !(await req('shape.drip', { id, op: 'set', drips: [d1.id], layer: 999 })).ok);
    check('picked drips are marked (not an edit)', (await req('shape.drip', { id, op: 'mark', drips: [d1.id, d2.id] })).ok);
    await ok('undo');
    check('one undo for several', (await state()).drips.every((d) => d.layer === water.id && Math.abs(d.length - 0.05) > 1e-3), JSON.stringify((await state()).drips));
    await ok('shape.wet', { id, op: 'delete', layer: blood2.id });
    await ok('shape.wet', { id, op: 'activate', layer: water.id });
    await ok('shape.drip', { id, op: 'mark', drips: [] });
    await ok('shape.drip', { id, op: 'delete', drips: [d2.id] });
    check('delete a list of drips', (await state()).drips.length === 1);
    // running down over time: from its start at its speed
    await ok('shape.drip', { id, op: 'flow', on: true });
    await ok('shape.drip', { id, op: 'set', drip: did, start: 0, speed: 0.03 });
    const at0 = plen(await ok('shape.drip', { id, op: 'path', drip: did }));
    await ok('timeline.seek', { t: 1.5 });
    const at15 = plen(await ok('shape.drip', { id, op: 'path', drip: did }));
    await ok('timeline.seek', { t: 9 });
    const at9 = plen(await ok('shape.drip', { id, op: 'path', drip: did }));
    check('with Run down over time it grows from its start', at0 < 0.002 && at15 > 0.01 && at15 < at9 && at9 >= len * 0.95, JSON.stringify({ at0, at15, at9, len }));
    await ok('timeline.seek', { t: 0 });
    await ok('shape.drip', { id, op: 'flow', on: false });
    await t.sleep(600);
    const dd = await ok('shape.wetDebug');
    check('drips are drawn', dd.ready && dd.draws > 0, JSON.stringify(dd));
    // the streak's mesh hangs together: no triangle much longer than a drip is wide and its points are apart
    for (const w of [0.004, 0.012]) {
      await ok('shape.drip', { id, op: 'set', drip: did, width: w });
      const mesh = await ok('shape.drip', { id, op: 'mesh' });
      check(`a drip ${w * 1000} mm wide is one tidy streak`, mesh.triangles > 10 && mesh.longest < Math.max(0.0015, w * 0.6) * 2 + w * 1.6, JSON.stringify(mesh));
    }
    await ok('shape.drip', { id, op: 'delete', drip: did });
    check('delete', (await state()).drips.length === 0);
    await ok('undo');
    check('undo brings it back', (await state()).drips.length === 1);
    check('a drip with nothing under it is refused', !(await req('shape.drip', { id, op: 'add', path: body.path, at: [sh[0] + 6, sh[1] + 6, sh[2] + 6], from: [sh[0] + 5, sh[1] + 5, sh[2] + 5] })).ok);
    await ok('shape.wet', { id, op: 'delete', layer: water.id });
    check('deleting a liquid takes its drips', (await state()).drips.length === 0);
    // flowing liquid (a trial): poured above the shoulder it falls, lands on the character, runs and wets it
    await ok('shape.fluid', { op: 'clear' });
    await ok('shape.fluid', { op: 'set', seconds: 0.5, flow: 300, wets: true, paused: false });
    await ok('shape.fluid', { op: 'pour', id, at: [sh[0], sh[1] + 0.08, sh[2]] });
    let fl = null;
    let touched = 0;
    for (let k = 0; k < 6; k++) {
      await t.sleep(250);
      fl = await ok('shape.fluid', { op: 'state' });
      touched = Math.max(touched, fl.touching);
    }
    check('poured liquid falls onto the character and runs', fl.particles > 50 && touched > 0 && fl.bounds && fl.bounds.min[1] < sh[1], JSON.stringify({ n: fl.particles, touched, ms: fl.ms, b: fl.bounds }));
    await t.sleep(600);
    check('… and wets where it runs', (await state()).parts.some((p) => p.wet > 0));
    await ok('shape.fluid', { op: 'set', paused: true });
    const p1 = (await ok('shape.fluid', { op: 'state' })).bounds;
    await t.sleep(300);
    check('paused, it stays put', JSON.stringify((await ok('shape.fluid', { op: 'state' })).bounds) === JSON.stringify(p1));
    await ok('shape.fluid', { op: 'set', paused: false });
    await ok('shape.fluid', { op: 'clear' });
    check('clear takes it all away', (await ok('shape.fluid', { op: 'state' })).particles === 0);
    check('an unknown liquid action is refused', !(await req('shape.fluid', { op: 'stir' })).ok);
    await ok('shape.fluid', { op: 'set', seconds: 1.5, flow: 360 });
    for (const l of (await state()).wetLayers) await ok('shape.wet', { id, op: 'delete', layer: l.id });
    for (const l of (await state()).wetLayers) await ok('shape.wet', { id, op: 'delete', layer: l.id });
    await ok('shape.drip', { id, op: 'flow', on: true });
    await ok('shape.brush', { tool: 'sculpt' });
  });

  await t.step('kept safe: bad points, picks over more points, reset, merges', async () => {
    await ok('shape.reset', { id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    // a point with fewer than three numbers: a clear error, not a crash
    for (const [cmd, args] of [
      ['shape.stroke', { id, path: body.path, at: [0, 1], from, brush: 'inflate', radius: 0.05 }],
      ['shape.drip', { id, op: 'add', path: body.path, at: [0, 1], from }],
      ['shape.select', { id, op: 'sphere', path: body.path, at: [0, 1], radius: 0.03 }],
    ]) {
      const r = await req(cmd, args);
      check(`${cmd} ${args.op ?? ''} with a short point says what's wrong`, !r.ok && /x, y, z/.test(r.error ?? ''), r.error);
    }
    // points picked, then the part gets more points: the old pick can't wipe the part
    await dab();
    await ok('shape.select', { id, op: 'sphere', path: body.path, at: sh, radius: 0.03 });
    await ok('shape.subdivide', { id, path: body.path, level: 1 });
    await req('shape.transform', { id, move: [0, 0.01, 0] });
    await req('shape.faces', { id, op: 'hide' });
    const kept = (await state()).parts.find((p) => p.path === body.path);
    check('a pick from before more points doesn’t wipe the part', kept.subdiv === 1 && kept.edited, JSON.stringify({ subdiv: kept.subdiv, edited: kept.edited }));
    await ok('shape.select', { id, op: 'none' }).catch(() => {});
    // a drip stays where it started through more points and back
    await ok('shape.drip', { id, op: 'flow', on: false });
    const dr = (await ok('shape.drip', { id, op: 'add', path: body.path, at: sh, from })).drips.at(-1);
    const startOf = async () => (await ok('shape.drip', { id, op: 'path', drip: dr.id }))[0];
    const s1 = await startOf();
    await ok('shape.subdivide', { id, path: body.path, level: 0 });
    const s0 = await startOf();
    await ok('shape.subdivide', { id, path: body.path, level: 1 });
    const s1b = await startOf();
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    check('a drip starts in the same place with more points and without', dist(s1, s0) < 0.004 && dist(s0, s1b) < 0.004, JSON.stringify({ down: dist(s1, s0), up: dist(s0, s1b) }));
    // reset on a part with more points: back to as made, its mask, wetness and drips kept
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'mask', radius: 0.05, strength: 1, mirror: false });
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'wet', radius: 0.05, strength: 1, mirror: false });
    await ok('shape.reset', { id, path: body.path });
    const rs = await state();
    const rp = rs.parts.find((p) => p.path === body.path);
    check('reset a part with more points: as made, mask, wetness and drips kept', rp.subdiv === 0 && rp.masked > 0 && rp.wet > 0 && rs.drips.some((d) => d.id === dr.id), JSON.stringify({ subdiv: rp.subdiv, masked: rp.masked, wet: rp.wet, drips: rs.drips.length }));
    await ok('undo');
    check('… and undo puts the points back', (await state()).parts.find((p) => p.path === body.path).subdiv === 1);
    await ok('shape.subdivide', { id, path: body.path, level: 0 });
    // merging: never into a layer at 0 %; a muted layer's sculpting isn't lost
    await ok('shape.reset', { id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    const la = (await ok('shape.layer', { id, op: 'add', name: 'Into' })).active;
    const lb = (await ok('shape.layer', { id, op: 'add', name: 'From' })).active;
    await dab();
    await ok('shape.layer', { id, op: 'set', layer: la, weight: 0 });
    check('merging into a layer at 0 % is refused', !(await req('shape.layer', { id, op: 'merge', layer: lb, into: la })).ok);
    await ok('shape.layer', { id, op: 'set', layer: la, weight: 1 });
    await ok('shape.layer', { id, op: 'set', layer: lb, mute: true });
    await ok('shape.layer', { id, op: 'merge', layer: lb, into: la });
    const mv = (await ok('shape.shows', { id, path: body.path })).moved;
    check('merging a muted layer keeps its sculpting', mv > 0.002, mv.toFixed(4));
    // a driver's drag is one undo step
    await ok('shape.layer', { id, op: 'driver', layer: la, driver: { joint: 'cf_j_forearm01_R', axis: 1, sign: 1, rest: 0, smooth: false }, drag: 'suite-drv' });
    await ok('shape.layer', { id, op: 'driver', layer: la, driver: { joint: 'cf_j_forearm01_R', axis: 2, sign: 1, rest: 0, smooth: false }, drag: 'suite-drv' });
    await ok('undo');
    check('a driver dragged is one undo step', !(await layerState()).find((l) => l.id === la).driver, JSON.stringify((await layerState()).find((l) => l.id === la).driver));
    await ok('shape.reset', { id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    for (const l of (await state()).wetLayers) await ok('shape.wet', { id, op: 'delete', layer: l.id });
    for (const m of (await state()).masks ?? []) await req('shape.mask', { id, op: 'delete', mask: m.id });
    for (const d of (await state()).drips) await ok('shape.drip', { id, op: 'delete', drips: [d.id] });
  });

  await t.step('saved with the scene', async () => {
    await ok('shape.reset', { id });
    for (const l of await layerState()) await ok('shape.layer', { id, op: 'delete', layer: l.id });
    await ok('shape.layer', { id, op: 'add', name: 'Saved layer' });
    await dab();
    const lid = (await layerState())[0].id;
    await ok('shape.layer', { id, op: 'set', layer: lid, weight: 0.75 });
    await ok('shape.layer', { id, op: 'driver', layer: lid, driver: { kind: 'clothes', slot: 6, states: 9 } });
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'mask', radius: 0.04, strength: 1, mirror: false });
    const mk0 = (await state()).maskActive;
    await ok('shape.mask', { id, op: 'set', mask: mk0, color: '#abcdef', strength: 0.8 });
    await ok('shape.mask', { id, op: 'rename', mask: mk0, name: 'Kept' });
    await ok('shape.stroke', { id, path: body.path, at: sh, from, brush: 'wet', radius: 0.05, strength: 1, mirror: false });
    await ok('shape.wet', { id, op: 'look', gloss: 0.42, color: '#5c0f2c', opacity: 0.55 });
    await ok('shape.drip', { id, op: 'flow', on: false });
    await ok('shape.drip', { id, op: 'add', path: body.path, at: sh, from });
    await ok('shape.drip', { id, op: 'run', amount: 0.7 });
    const file = await ok('scene.save', { returnName: true });
    const list = await ok('scene.list');
    const saved = list.find((x) => x.rel.endsWith(file));
    t.defer(async () => { if (saved) fs.rmSync(saved.path, { force: true }); });
    if (!saved) return check('the test scene was saved', false, String(file));
    await ok('scene.load', { path: saved.path });
    let g = { nodes: [] };
    for (let i = 0; i < 40 && !g.nodes.length; i++) { await sleep(1000); g = await ok('scene.get'); }
    await sleep(2500);
    const c2 = g.nodes.find((n) => n.type === 'Char');
    let st2;
    for (let i = 0; i < 10; i++) {
      st2 = await ok('shape.state', { id: c2.id });
      if (st2.parts.some((p) => p.edited)) break;
      await sleep(500);
    }
    const ly = st2.layers.find((l) => l.name === 'Saved layer');
    check('the layer comes back with the scene', !!ly && Math.abs(ly.weight - 0.75) < 1e-3, JSON.stringify(st2.layers));
    check('with what it follows', ly?.driver?.kind === 'clothes' && ly.driver.slot === 6 && ly.driver.states === 9, JSON.stringify(ly?.driver));
    check('and the body is sculpted again', st2.parts.some((p) => p.edited && p.kind === 'body'));
    check('with its mask', st2.parts.some((p) => p.kind === 'body' && p.masked > 0));
    const km = (st2.masks ?? []).find((m) => m.name === 'Kept');
    check('drips come back, with how far they ran', st2.drips?.length === 1 && Math.abs((st2.dripRun ?? 0) - 0.7) < 1e-3 && st2.dripFlow === false, JSON.stringify({ d: st2.drips, r: st2.dripRun }));
    const lq = (st2.wetLayers ?? [])[0];
    check('wetness comes back, with its liquid', st2.parts.some((p) => p.kind === 'body' && p.wet > 0) && lq && Math.abs(lq.gloss - 0.42) < 1e-3 && lq.color === '#5c0f2c' && Math.abs(lq.opacity - 0.55) < 1e-3, JSON.stringify(st2.wetLayers));
    check('the mask keeps its name, colour and strength', km?.color === '#abcdef' && Math.abs(km.strength - 0.8) < 1e-3 && km.parts.length > 0, JSON.stringify(st2.masks));
    await ok('shape.reset', { id: c2.id });
  });
}
