import fs from 'node:fs';

export const name = 'Core: scene, objects, rename, character';

export default async function (t) {
  const { ok, req, check, near, sleep } = t;

  check('hello lists core commands', ['scene.get', 'object.set', 'chara.get', 'undo', 'diag.info'].every((c) => t.hello.commands.includes(c)));

  const scenes = await ok('scene.list');
  check('scene.list', scenes.length > 0, `${scenes.length} scenes`);
  const heard = t.studio.events.length;
  const { scene, chara, items, light } = await t.loadSample();
  check('sample scene loaded', scene.nodes.length > 0, `${scene.nodes.length} nodes`);
  // the app holds its input while a scene opens: the bridge says when it starts and when it's in
  const busy = t.studio.events.slice(heard).filter((e) => e.event === 'scene.busy').map((e) => e.data);
  check('a load says it started, with the scene name', busy[0]?.busy === true && busy[0]?.name === 'sample_00', JSON.stringify(busy));
  check('and that it finished', busy.length >= 2 && busy[busy.length - 1].busy === false && (await ok('scene.busy')).busy === false, JSON.stringify(busy));
  check('character type normalized to Char', !!chara);
  const sel = await ok('scene.get');
  check('scene.select', sel.selected.includes(chara.id), JSON.stringify(sel.selected));

  await t.step('object transform + undo', async () => {
    const o = await ok('object.get', { id: chara.id });
    check('object.get transform', o.transform?.pos.length === 3);
    const r = await ok('object.set', { ids: [chara.id], pos: [null, 0.5, null] });
    check('per-axis set (Y only)', near(r.transform.pos[1], 0.5) && near(r.transform.pos[0], o.transform.pos[0]), JSON.stringify(r.transform.pos));
    await ok('undo');
    const back = await ok('object.get', { id: chara.id });
    check('transform undo', near(back.transform.pos[1], o.transform.pos[1]), JSON.stringify(back.transform.pos));
  });

  if (light)
    await t.step('light properties + undo', async () => {
      const l = await ok('object.get', { id: light.id });
      check('light props', typeof l.light?.intensity === 'number');
      const l2 = await ok('object.set', { ids: [light.id], light: { intensity: 0.33 } });
      check('light intensity set', near(l2.light.intensity, 0.33));
      await ok('undo');
      check('light undo', near((await ok('object.get', { id: light.id })).light.intensity, l.light.intensity));
    });

  if (items.length >= 2)
    await t.step('rename + undo', async () => {
      const it = items[0];
      await ok('scene.rename', { ids: [it.id], name: 'Renamed by Keyframe Studio' });
      let s = await ok('scene.get');
      check('rename applied', s.nodes.find((n) => n.id === it.id).name === 'Renamed by Keyframe Studio');
      await ok('undo');
      s = await ok('scene.get');
      check('rename undone', s.nodes.find((n) => n.id === it.id).name === it.name);
      const two = items.slice(0, 2).map((n) => n.id);
      await ok('scene.rename', { ids: two, name: 'Prop' });
      s = await ok('scene.get');
      check('multi rename numbered', two.map((id) => s.nodes.find((n) => n.id === id).name).join('|') === 'Prop 1|Prop 2');
      await ok('undo');
      const bad = await req('scene.rename', { ids: [chara.id], name: '   ' });
      check('empty name rejected', !bad.ok);
    });

  await t.step('character panel', async () => {
    const c = await ok('chara.get', { id: chara.id });
    check('chara.get', c.face && c.clothes.length === 9 && c.hands.length === 2);
    const before = c.face.blush;
    const c2 = await ok('chara.set', { ids: [chara.id], blush: 0.77, eyesPtn: 2, mouthPtn: 3, tears: 2, clothes: { slot: 0, state: 3 } });
    check('chara.set face/clothes', near(c2.face.blush, 0.77) && c2.face.eyesPtn === 2 && c2.face.mouthPtn === 3 && c2.clothes[0].state === 3);
    for (const v of [0.2, 0.4, 0.6]) await ok('chara.set', { ids: [chara.id], blush: v }); // one slider drag
    await ok('undo');
    check('slider drag undone in one step', near((await ok('chara.get', { id: chara.id })).face.blush, 0.77));
    if (c.accessories.length) {
      const a0 = c.accessories[0];
      const c3 = await ok('chara.set', { ids: [chara.id], accessory: { slot: a0.slot, visible: !a0.visible } });
      check('accessory toggle', c3.accessories.find((x) => x.slot === a0.slot).visible === !a0.visible);
    }
    const c4 = await ok('chara.set', { ids: [chara.id], fk: true });
    check('FK on', c4.kinematics.fk === true);
    await ok('chara.set', { ids: [chara.id], blush: before, clothes: { slot: 0, state: 0 }, fk: c.kinematics.fk });
  });

  await t.step('animation catalog', async () => {
    // right after Studio starts its lists may still be loading (the plugin doesn't keep an empty answer)
    let cat = await ok('chara.animations');
    for (let i = 0; i < 20 && !cat.length; i++) {
      await sleep(1000);
      cat = await ok('chara.animations');
    }
    const clips = cat.reduce((n, g) => n + g.categories.reduce((m, c) => m + c.clips.length, 0), 0);
    check('animation catalog', clips > 50, `${clips} clips`);
    const g = cat[0],
      c = g.categories[0],
      clip = c.clips[Math.min(1, c.clips.length - 1)];
    await ok('chara.loadAnime', { ids: [chara.id], group: g.id, category: c.id, no: clip.no });
    await sleep(300);
    const st = await ok('chara.get', { id: chara.id });
    check('loadAnime applied', st.anime.group === g.id && st.anime.category === c.id && st.anime.no === clip.no);

    // posed with FK (it holds the body still): picking a clip switches it off so the clip plays; one undo for all
    const other = c.clips[Math.min(2, c.clips.length - 1)];
    await ok('chara.set', { ids: [chara.id], fk: true });
    await sleep(200);
    const r = await ok('chara.loadAnime', { ids: [chara.id], group: g.id, category: c.id, no: other.no });
    await sleep(300);
    const after = await ok('chara.get', { id: chara.id });
    check('a clip on an FK-posed character: FK goes off so it plays', !after.kinematics.fk && !after.kinematics.ik && r.freed?.length === 1, JSON.stringify({ r, k: after.kinematics.fk }));
    await ok('undo');
    await sleep(300);
    const back = await ok('chara.get', { id: chara.id });
    check('one undo: the old clip and FK back', back.kinematics.fk && back.anime.no === clip.no, JSON.stringify({ fk: back.kinematics.fk, no: back.anime.no }));

    // an audition (clips tried one after another, slowly): one undo step; cancelling it puts back what was there
    const tries = c.clips.slice(0, 4).filter((x) => x.no !== clip.no);
    const aud = `suite-aud-${Date.now()}`;
    for (const x of tries) {
      await ok('chara.loadAnime', { ids: [chara.id], group: g.id, category: c.id, no: x.no, audition: aud });
      await sleep(1100); // longer than the usual merge window
    }
    const mid = await ok('chara.get', { id: chara.id });
    check('auditioning: the last clip tried plays, FK went off', mid.anime.no === tries[tries.length - 1].no && !mid.kinematics.fk, JSON.stringify({ no: mid.anime.no, fk: mid.kinematics.fk }));
    check('cancelling the audition', (await ok('chara.auditionCancel', { audition: aud })) === true);
    await sleep(300);
    const undone = await ok('chara.get', { id: chara.id });
    check('…puts the clip and FK from before back', undone.kinematics.fk && undone.anime.no === clip.no, JSON.stringify({ fk: undone.kinematics.fk, no: undone.anime.no }));
    check('…and only once (a second cancel does nothing)', (await ok('chara.auditionCancel', { audition: aud })) === false);
    // kept: one undo step for the whole audition
    const aud2 = `suite-aud2-${Date.now()}`;
    for (const x of tries) {
      await ok('chara.loadAnime', { ids: [chara.id], group: g.id, category: c.id, no: x.no, audition: aud2 });
      await sleep(1100);
    }
    await ok('undo');
    await sleep(300);
    const kept = await ok('chara.get', { id: chara.id });
    check('a kept audition is one undo step', kept.kinematics.fk && kept.anime.no === clip.no, JSON.stringify({ fk: kept.kinematics.fk, no: kept.anime.no }));
    await ok('chara.set', { ids: [chara.id], fk: false });
  });

  await t.step('scene list: several at once, reorder, move inside', async () => {
    let s = await ok('scene.get');
    // plain objects at the top level with nothing inside
    const leaves = s.roots.map((id) => s.nodes.find((n) => n.id === id)).filter((n) => n && n.id >= 0 && n.type === 'Item' && n.children.length === 0);
    const holder = s.roots.map((id) => s.nodes.find((n) => n.id === id)).find((n) => n && n.type === 'Item' && !leaves.includes(n));
    if (leaves.length < 3) return check('the sample has loose items to move', false, String(leaves.length));
    const [a, b, c] = leaves;
    const sel = await ok('scene.select', { ids: [a.id, a.id, b.id] });
    check('selecting the same one twice keeps it selected', sel.includes(a.id) && sel.includes(b.id), JSON.stringify(sel));
    await ok('scene.setVisible', { ids: [a.id, b.id], visible: false });
    s = await ok('scene.get');
    check('hiding several at once', [a.id, b.id].every((id) => s.nodes.find((n) => n.id === id).visible === false));
    await ok('scene.setVisible', { ids: [a.id, b.id], visible: true });
    const roots0 = (await ok('scene.get')).roots;
    // a and b to just before c
    const m = await ok('scene.move', { ids: [b.id, a.id], target: c.id, place: 'before' });
    let roots = (await ok('scene.get')).roots;
    const at = roots.indexOf(c.id);
    check('moved before another, keeping their own order', m.moved === 2 && roots[at - 2] === a.id && roots[at - 1] === b.id, JSON.stringify({ roots, a: a.id, b: b.id, c: c.id }));
    await ok('undo');
    check('undo puts the order back', JSON.stringify((await ok('scene.get')).roots) === JSON.stringify(roots0));
    check('not into itself', !(await req('scene.move', { ids: [a.id], target: a.id, place: 'inside' })).ok);
    if (holder) {
      await ok('scene.move', { ids: [a.id], target: holder.id, place: 'inside' });
      s = await ok('scene.get');
      check('dropped onto an item: now inside it', s.nodes.find((n) => n.id === holder.id).children.includes(a.id) && !s.roots.includes(a.id));
      await ok('undo');
      s = await ok('scene.get');
      check('undo takes it back out', s.roots.includes(a.id) && !s.nodes.find((n) => n.id === holder.id).children.includes(a.id));
    }
    // the order is saved with the scene
    await ok('scene.move', { ids: [c.id], target: roots0[0], place: 'before' });
    const file = await ok('scene.save', { returnName: true });
    const saved = (await ok('scene.list')).find((x) => x.rel.endsWith(file));
    t.defer(async () => { if (saved) fs.rmSync(saved.path, { force: true }); });
    if (!saved) return check('the test scene was saved', false, String(file));
    await ok('scene.load', { path: saved.path });
    let g = { nodes: [] };
    for (let i = 0; i < 40 && !g.nodes.length; i++) { await sleep(1000); g = await ok('scene.get'); }
    const first = g.nodes.find((n) => n.id === g.roots[0]);
    check('the new order comes back with the scene', first?.name === c.name, `${first?.name} vs ${c.name}`);
    await t.loadSample();
  });
}
