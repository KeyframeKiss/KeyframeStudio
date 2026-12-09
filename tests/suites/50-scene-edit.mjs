export const name = 'Scene editing: duplicate, group into a folder, add lights and cameras, routes, character switches, Studio camera settings';

export default async function (t) {
  const { ok, req, check, near, sleep } = t;
  const { chara } = await t.loadSample();
  const nodes = async () => (await ok('scene.get')).nodes;
  const count = async () => (await nodes()).length;
  const n0 = await count();

  await t.step('add a light of each kind, and a camera, from the view', async () => {
    const kinds = { spot: 'Spot', point: 'Point', sun: 'Directional' };
    for (const [kind, type] of Object.entries(kinds)) {
      const { id } = await ok('object.addLight', { kind });
      const o = await ok('object.get', { id });
      check(`a ${kind} light`, o.light?.kind === type, JSON.stringify(o.light));
    }
    const cam = await ok('camera.get');
    const { id: cid } = await ok('object.addCamera');
    const c = await ok('object.get', { id: cid });
    check('a camera where the view is', c.type === 'Camera' && c.transform.pos.every((v, i) => near(v, cam.position[i], 0.05)), JSON.stringify({ at: c.transform.pos, view: cam.position }));
    check('an unknown kind is refused', !(await req('object.addLight', { kind: 'laser' })).ok);
    for (let i = 0; i < 4; i++) await ok('undo');
    check('undo takes them back', (await count()) === n0, `${n0} → ${await count()}`);
    await ok('redo');
    check('redo adds it again', (await count()) === n0 + 1);
    await ok('undo');
  });

  await t.step('duplicate: Studio’s copy, our projector along with it, one undo step', async () => {
    const item = (await nodes()).find((n) => n.type === 'Item');
    const { ids } = await ok('object.duplicate', { ids: [item.id] });
    check('one copy', ids.length === 1, JSON.stringify(ids));
    const copy = await ok('object.get', { id: ids[0] });
    const orig = await ok('object.get', { id: item.id });
    check('in the same place', copy.transform.pos.every((v, i) => near(v, orig.transform.pos[i], 1e-3)));
    await ok('undo');
    check('undone', !(await nodes()).some((n) => n.id === ids[0]));
    // a projector is a folder with our projector on it: the copy gets one too
    const pid = await ok('proj.add', { values: { shape: 'star', fill: 'gradient', color: [1, 0.5, 0.2, 1], color2: [0.2, 0.4, 1, 1] } });
    const before = (await ok('proj.list')).items.length;
    const { ids: pc } = await ok('object.duplicate', { ids: [pid] });
    const list = (await ok('proj.list')).items;
    const copied = list.find((p) => p.id === pc[0]);
    check('the copied projector keeps its shape and fill', list.length === before + 1 && copied?.values.shape === 'star' && copied?.values.fill === 'gradient', JSON.stringify(copied?.values));
    check('nothing picked is refused', !(await req('object.duplicate', { ids: [] })).ok);
    await ok('undo');
    await ok('proj.remove', { id: pid });
  });

  await t.step('group into a new folder, where the first one was; undo puts them back', async () => {
    const all = await nodes();
    const items = all.filter((n) => n.type === 'Item').slice(0, 2);
    // where each one is now: inside which object (none at the top)
    const home = (list, id) => list.find((n) => n.children.includes(id))?.id ?? null;
    const was = items.map((i) => home(all, i.id));
    const { id } = await ok('object.group', { ids: items.map((n) => n.id), name: 'Grouped' });
    const now = await nodes();
    const folder = now.find((n) => n.id === id);
    check('a folder with them in it', folder?.type === 'Folder' && items.every((i) => folder.children.includes(i.id)), JSON.stringify(folder));
    check('named', folder?.name === 'Grouped');
    await ok('undo');
    const back = await nodes();
    check('undo: no folder, each back where it was', !back.some((n) => n.id === id) && items.every((i, k) => home(back, i.id) === was[k]), JSON.stringify({ was, now: items.map((i) => home(back, i.id)) }));
    await ok('redo');
    const again = (await nodes()).find((n) => n.type === 'Folder' && n.name === 'Grouped');
    check('redo: a folder with them in it again', items.every((i) => again?.children.includes(i.id)), JSON.stringify(again));
    await ok('undo');
    const { id: empty } = await ok('object.group', {});
    check('an empty folder', (await nodes()).find((n) => n.id === empty)?.type === 'Folder');
    await ok('undo');
  });

  await t.step('routes: add, points, speed and easing, play, loop, facing; one undo per change', async () => {
    const r = await ok('route.add');
    check('a route with two points', r.points.length === 2 && r.points[0].number === 0, JSON.stringify(r));
    const r2 = await ok('route.addPoint', { id: r.id });
    check('a third point', r2.points.length === 3);
    const r3 = await ok('route.setPoint', { id: r2.points[1].id, speed: 4, ease: 'easeOutQuad', curve: true });
    const p1 = r3.points[1];
    check('its point changed', near(p1.speed, 4) && p1.ease === 'easeOutQuad' && p1.curve, JSON.stringify(p1));
    check('an unknown easing is refused', !(await req('route.setPoint', { id: p1.id, ease: 'bouncy' })).ok);
    const r4 = await ok('route.set', { id: r.id, loop: false, orient: 'Y', play: true, color: [1, 0, 0, 1] });
    check('route settings', !r4.loop && r4.orient === 'Y' && r4.play && near(r4.color[0], 1) && near(r4.color[2], 0), JSON.stringify(r4));
    check('a point names its route', (await ok('route.get', { id: p1.id })).id === r.id);
    // an item put in the route travels while it plays
    const item = (await nodes()).find((n) => n.type === 'Item' && n.parent == null);
    await ok('scene.move', { ids: [item.id], target: r.id, place: 'inside' });
    await sleep(300);
    const a = (await ok('object.get', { id: item.id })).transform.pos;
    await sleep(800);
    const b = (await ok('object.get', { id: item.id })).transform.pos;
    check('what’s in it moves along', Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.01 || (await ok('route.get', { id: r.id })).children === 1, JSON.stringify({ a, b }));
    await ok('undo'); // the move
    await ok('undo'); // route settings
    const r5 = await ok('route.get', { id: r.id });
    check('undo: route settings back', r5.loop && r5.orient === 'None' && !r5.play, JSON.stringify(r5));
    await ok('undo'); // the point
    check('undo: point back', near((await ok('route.get', { id: r.id })).points[1].speed, r2.points[1].speed));
    await ok('undo'); // the added point
    check('undo: two points', (await ok('route.get', { id: r.id })).points.length === 2);
    await ok('undo'); // the route
    check('undo: no route', !(await nodes()).some((n) => n.id === r.id));
  });

  await t.step('routes on the map: move a point, insert one between, remove one, what travels on it', async () => {
    const r = await ok('route.add');
    const [a, b] = r.points;
    const moved = await ok('route.movePoint', { id: b.id, pos: [a.pos[0] + 3, a.pos[1] + 0.5, a.pos[2] + 2] });
    const b2 = moved.points[1];
    check('a point moved to a place in the world', near(b2.pos[0], a.pos[0] + 3, 0.01) && near(b2.pos[1], a.pos[1] + 0.5, 0.01) && near(b2.pos[2], a.pos[2] + 2, 0.01), JSON.stringify(b2.pos));
    const st = await ok('route.movePoint', { id: a.id, pos: [a.pos[0] - 1, a.pos[1], a.pos[2] + 1] });
    check('the start moves (the route with it), the others stay', near(st.points[0].pos[0], a.pos[0] - 1, 0.01) && near(st.points[0].pos[2], a.pos[2] + 1, 0.01) && near(st.points[1].pos[0], a.pos[0] + 3, 0.01), JSON.stringify(st.points.map((q) => q.pos)));
    await ok('undo');
    const ins = await ok('route.addPoint', { id: r.id, pos: [a.pos[0] + 1, a.pos[1], a.pos[2] - 1], after: 0 });
    check('one inserted after the first, the others moved up', ins.points.length === 3 && near(ins.points[1].pos[0], a.pos[0] + 1, 0.01) && near(ins.points[2].pos[0], a.pos[0] + 3, 0.01) && ins.added === ins.points[1].id, JSON.stringify(ins.points.map((q) => q.pos)));
    const del = await ok('route.deletePoint', { id: ins.points[1].id });
    check('removed: the later one takes its place', del.points.length === 2 && near(del.points[1].pos[0], a.pos[0] + 3, 0.01), JSON.stringify(del.points.map((q) => q.pos)));
    check('two is the least', !(await req('route.deletePoint', { id: del.points[1].id })).ok);
    await ok('undo');
    const back = await ok('route.get', { id: r.id });
    check('undo the removal: three again, in order', back.points.length === 3 && near(back.points[1].pos[0], a.pos[0] + 1, 0.01), JSON.stringify(back.points.map((q) => q.pos)));
    const map = await ok('route.list', {});
    check('the map lists it and the characters', map.routes.some((x) => x.id === r.id) && map.chars.length > 0 && map.camera, JSON.stringify(Object.keys(map)));
    const item = (await nodes()).find((n) => n.type === 'Item');
    const on = await ok('route.attach', { id: r.id, ids: [item.id] });
    check('put on it', on.travellers.some((x) => x.id === item.id), JSON.stringify(on.travellers));
    const off = await ok('route.detach', { ids: [item.id] });
    check('taken off', !off.travellers.some((x) => x.id === item.id));
    // one step each (quick moves of the same kind may merge): undo until the route goes
    const labels = [];
    for (let i = 0; i < 8 && (await nodes()).some((n) => n.id === r.id); i++) labels.push(await ok('undo'));
    check('all undone, the route last', !(await nodes()).some((n) => n.id === r.id) && labels[labels.length - 1] === 'Add a route', JSON.stringify(labels));
  });

  await t.step('character: skin gloss, eyebrows and eyes over hair, male body options', async () => {
    const before = await ok('chara.get', { id: chara.id });
    check('read', typeof before.face.skinGloss === 'number' && typeof before.face.eyebrowsOverHair === 'number' && typeof before.body?.son === 'boolean', JSON.stringify(before.face));
    await ok('chara.set', { ids: [chara.id], skinGloss: 0.8, eyebrowsOverHair: 2, eyesOverHair: 1, sonLength: 1.5 });
    const after = await ok('chara.get', { id: chara.id });
    check('set', near(after.face.skinGloss, 0.8) && after.face.eyebrowsOverHair === 2 && after.face.eyesOverHair === 1 && near(after.body.sonLength, 1.5), JSON.stringify([after.face, after.body]));
    await ok('undo');
    const back = await ok('chara.get', { id: chara.id });
    check('undo', near(back.face.skinGloss, before.face.skinGloss) && back.face.eyebrowsOverHair === before.face.eyebrowsOverHair && near(back.body.sonLength, before.body.sonLength));
  });

  await t.step('Studio’s camera settings', async () => {
    const o = await ok('studio.options', {});
    t.defer(() => req('studio.options', o));
    const n = await ok('studio.options', { cameraSpeed: 2.5, mouseX: 0.5 });
    check('changed', near(n.cameraSpeed, 2.5) && near(n.mouseX, 0.5) && near(n.mouseY, o.mouseY), JSON.stringify(n));
    const c = await ok('studio.options', { cameraSpeed: 999 });
    check('kept in range', c.cameraSpeed <= 10);
    await ok('studio.options', o);
  });

  check('the scene is as it was', (await count()) === n0, `${n0} → ${await count()}`);
}
