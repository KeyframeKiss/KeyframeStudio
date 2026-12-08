export const name = 'Arranging: line objects up, space them out, copy and paste a place, turn or size, undo';

export default async function (t) {
  const { ok, req, check, near, sleep } = t;
  const { chara } = await t.loadSample();
  const added = [];
  t.defer(async () => {
    if (added.length) await req('object.delete', { ids: added });
  });

  // Studio's cube, high above the sample
  const cat = await ok('items.catalog', {}, 120000);
  const cube = cat.items.find((e) => e.g === 0 && e.c === 1 && /^cube/i.test(e.name)) ?? { g: 0, c: 1, n: 8 };
  const Y = 40;
  const add = async (pos, scale = [1, 1, 1], rot = [0, 0, 0]) => {
    const id = await ok('items.add', { group: cube.g, category: cube.c, no: cube.n });
    added.push(id);
    await ok('object.set', { ids: [id], pos, rot, scale });
    await sleep(150);
    return id;
  };
  const box = (id) => ok('snap.bounds', { id });
  const world = (id) => ok('arrange.copy', { id });
  const mid = (b, k) => (b.min[k] + b.max[k]) / 2;
  const boxes = (ids) => Promise.all(ids.map(box));
  const refused = async (method, args) => (await req(method, args)).ok === false;

  const probe = await add([0, Y, 0]);
  const pb = await box(probe);
  const u = pb.max[0] - pb.min[0];
  const m = (...v) => v.map((x) => x / u);
  await req('object.delete', { ids: [probe] });
  added.length = 0;

  const a = await add([0, Y, 0], m(0.4, 0.4, 0.4));
  const b = await add([0.7, Y + 0.3, 0.1], m(0.2, 0.6, 0.2));
  const c = await add([3, Y - 0.2, -0.1], m(0.6, 0.2, 0.3), [0, 30, 0]);
  const abc = [a, b, c];

  await t.step('line up with the first', async () => {
    const before = await boxes(abc);
    for (const [to, at] of [['min', (x) => x.min[1]], ['max', (x) => x.max[1]], ['mid', (x) => mid(x, 1)]]) {
      await ok('arrange.align', { ids: abc, axis: 1, to });
      const now = await boxes(abc);
      check(`${to}: all level`, now.every((x) => near(at(x), at(before[0]), 2e-3)), JSON.stringify(now.map(at)));
      check(`${to}: the first stays, nothing goes sideways`, near(now[0].min[1], before[0].min[1], 1e-4) && now.every((x, i) => near(x.min[0], before[i].min[0], 1e-3)));
    }
    // three quick presses are three steps
    await ok('undo');
    const one = await boxes(abc);
    check('undo takes back one press', one.every((x) => near(x.max[1], before[0].max[1], 2e-3)), JSON.stringify(one.map((x) => x.max[1])));
    await ok('undo');
    await ok('undo');
    const back = await boxes(abc);
    check('and the rest', back.every((x, i) => near(x.min[1], before[i].min[1], 1e-3)));
    await ok('arrange.align', { ids: abc, axis: 0, to: 'max' });
    const turned = await boxes(abc);
    check('a turned one by its real edge', near(turned[2].max[0], before[0].max[0], 2e-3), JSON.stringify(turned[2]));
    await ok('undo');
    check('one object: refused', await refused('arrange.align', { ids: [a], axis: 0, to: 'min' }));
    check('no such axis: refused', await refused('arrange.align', { ids: abc, axis: 5, to: 'min' }));
  });

  await t.step('space them out', async () => {
    for (const id of abc) await ok('object.set', { ids: [id], pos: [null, null, 0], rot: [0, 0, 0] });
    await ok('arrange.align', { ids: abc, axis: 2, to: 'mid' });
    const before = await boxes(abc);
    await ok('arrange.space', { ids: abc });
    const even = await boxes(abc);
    const g = [even[1].min[0] - even[0].max[0], even[2].min[0] - even[1].max[0]];
    check('the same gap on both sides', near(g[0], g[1], 3e-3) && g[0] > 0.5, g.join(' / '));
    check('the outer two stay, heights too', near(even[0].min[0], before[0].min[0], 1e-3) && near(even[2].min[0], before[2].min[0], 1e-3) && even.every((x, i) => near(x.min[1], before[i].min[1], 1e-3)));
    await ok('arrange.space', { ids: [b, a, c], gap: 0.1 });
    const set = await boxes(abc);
    check('a gap of 10 cm, the first selected staying', near(set[1].min[0] - set[0].max[0], 0.1, 3e-3) && near(set[2].min[0] - set[1].max[0], 0.1, 3e-3) && near(set[1].min[0], even[1].min[0], 1e-3), JSON.stringify(set));
    await ok('undo');
    check('undo', near((await box(c)).min[0], even[2].min[0], 1e-3));
    check('two can not be spaced evenly', await refused('arrange.space', { ids: [a, b] }));

    // a pile (fresh duplicates) is laid out in a row; a stack goes upwards
    const pile = [await add([0, Y + 5, 0], m(0.3, 0.3, 0.3)), await add([0, Y + 5, 0], m(0.3, 0.3, 0.3)), await add([0, Y + 5, 0], m(0.3, 0.3, 0.3))];
    check('a pile can not be spaced evenly', await refused('arrange.space', { ids: pile }));
    await ok('arrange.space', { ids: pile, gap: 0 });
    let p = await boxes(pile);
    check('a pile laid side by side, in order', near(p[1].min[0], p[0].max[0], 2e-3) && near(p[2].min[0], p[1].max[0], 2e-3), JSON.stringify(p));
    for (let k = 0; k < 3; k++) await ok('object.set', { ids: [pile[k]], pos: [0.02 * k, Y + 5 + k, 0] });
    await ok('arrange.space', { ids: pile, gap: 0 });
    p = await boxes(pile);
    check('a stack closes up upwards', near(p[1].min[1], p[0].max[1], 2e-3) && near(p[2].min[1], p[1].max[1], 2e-3), JSON.stringify(p));
  });

  await t.step('copy and paste, across folders', async () => {
    await ok('object.set', { ids: [a], pos: [1, Y + 2, 3], rot: [10, 70, 20] });
    const { id: folder } = await ok('object.group', { ids: [b], name: 'Arrange test' });
    added.push(folder);
    await ok('object.set', { ids: [folder], pos: [5, Y, -2], rot: [0, 45, 0], scale: [2, 2, 2] });
    const from = await world(a);
    const b0 = await world(b);
    await ok('arrange.paste', { ids: [b], pos: from.pos });
    let now = await world(b);
    check('the same place in the world', now.pos.every((v, k) => near(v, from.pos[k], 2e-3)), JSON.stringify([now.pos, from.pos]));
    check('only the place', now.rot.every((v, k) => near(v, b0.rot[k], 0.05)) && now.scale.every((v, k) => near(v, b0.scale[k], 1e-4)));
    await ok('arrange.paste', { ids: [b], rot: from.rot });
    now = await world(b);
    const turn = (x, y) => Math.abs(((x - y + 540) % 360) - 180);
    check('the same turn in the world', now.rot.every((v, k) => turn(v, from.rot[k]) < 0.1), JSON.stringify([now.rot, from.rot]));
    await ok('arrange.paste', { ids: [b, c], scale: from.scale });
    check('the size, on several', (await Promise.all([b, c].map(world))).every((x) => x.scale.every((v, k) => near(v, from.scale[k], 1e-4))));
    await ok('undo');
    await ok('undo');
    await ok('undo');
    now = await world(b);
    check('three undo steps back', now.pos.every((v, k) => near(v, b0.pos[k], 2e-3)), JSON.stringify([now.pos, b0.pos]));
    await ok('arrange.paste', { ids: [b, folder], pos: from.pos });
    const [x, y] = [await world(b), await world(folder)];
    check('a folder and what is in it both get there', [x, y].every((w) => w.pos.every((v, k) => near(v, from.pos[k], 2e-3))), JSON.stringify([x.pos, y.pos]));
    await ok('undo');
    const f0 = await world(folder);
    await ok('arrange.align', { ids: [a, folder, b], axis: 0, to: 'mid' });
    check('a folder and what is in it: moved once', near(mid(await box(b), 0), mid(await box(a), 0), 5e-3), JSON.stringify([f0.pos, await box(b)]));
    check('nothing copied: refused', await refused('arrange.paste', { ids: [a] }));
  });

  if (!chara) return;
  await t.step('a character lines up by where they stand', async () => {
    await ok('object.set', { ids: [chara.id], pos: [0.5, Y, 0.5] });
    await sleep(300);
    const at = mid(await box(a), 0);
    await ok('arrange.align', { ids: [a, chara.id], axis: 0, to: 'mid' });
    check('their place, not their arms', near((await world(chara.id)).pos[0], at, 2e-3));
    await ok('undo');
  });
}
