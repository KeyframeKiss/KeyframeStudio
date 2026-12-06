export const name = 'Scene check: finds hidden characters, point-light shadows, dark lights and duplicates, and the fixes clear them';

export default async function (t) {
  const { ok, check, sleep } = t;
  const { scene, chara } = await t.loadSample();
  const n0 = scene.nodes.length;
  const find = (r, id) => r.checks.find((c) => c.id === id);
  const has = (r, id, objectId) => !!find(r, id)?.objects?.some((o) => o.id === objectId);

  await t.step('a clean sample scene', async () => {
    const r = await ok('health.scan');
    check('numbers for the scene', r.stats.characters >= 1 && r.stats.items > 0 && r.stats.vertices > 1000, JSON.stringify(r.stats));
    for (const id of ['hiddenChars', 'pointShadows', 'darkLights', 'duplicates']) check(`${id}: nothing`, find(r, id)?.level === 'ok', JSON.stringify(find(r, id)));
  });

  await t.step('problems are found, and the fixes clear them', async () => {
    const item = scene.nodes.find((n) => n.type === 'Item' && !scene.nodes.some((m) => m.parent === n.id));
    const { ids: [copy] } = await ok('object.duplicate', { ids: [item.id] });
    await ok('scene.setVisible', { ids: [chara.id], visible: false });
    const { id: point } = await ok('object.addLight', { kind: 'point' });
    await ok('object.set', { id: point, light: { shadow: true, intensity: 1 } });
    const { id: spot } = await ok('object.addLight', { kind: 'spot' });
    await ok('object.set', { id: spot, light: { intensity: 0 } });
    await sleep(500);
    const r = await ok('health.scan');
    const dupe = find(r, 'duplicates')?.objects?.find((o) => o.id === copy || o.id === item.id);
    check('the duplicate', !!dupe, JSON.stringify(find(r, 'duplicates')));
    check('the hidden character', has(r, 'hiddenChars', chara.id));
    check('the point light with shadows', has(r, 'pointShadows', point));
    check('the light at zero', has(r, 'darkLights', spot));

    // the page's fixes
    await ok('object.set', { id: point, light: { shadow: false } });
    await ok('object.set', { id: spot, light: { enable: false } });
    await ok('scene.setVisible', { ids: [chara.id], visible: true });
    if (dupe) await ok('object.delete', { ids: [dupe.id] });
    await sleep(500);
    const r2 = await ok('health.scan');
    for (const id of ['duplicates', 'hiddenChars', 'pointShadows', 'darkLights']) check(`${id} fixed`, find(r2, id)?.level === 'ok', JSON.stringify(find(r2, id)));
    await ok('object.delete', { ids: [point, spot] });
    check('the scene is back as it was', (await ok('scene.get')).nodes.length === n0);
  });
}
