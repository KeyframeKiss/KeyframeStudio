export const name = 'Mods a scene uses: items and characters matched to their zipmods, what uses each, installed or not';

export default async function (t) {
  const { ok, check } = t;
  const { scene, chara } = await t.loadSample();

  await t.step('the sample scene’s mods', async () => {
    const r = await ok('mods.used', {}, 30000);
    check('Sideloader is there', r.sideloader === true);
    check('every mod has a GUID and what uses it', r.mods.every((m) => m.guid && Array.isArray(m.uses) && m.uses.length > 0), JSON.stringify(r.mods.slice(0, 3)));
    check('installed mods carry their name and version', r.mods.every((m) => m.name), JSON.stringify(r.mods.filter((m) => !m.name).slice(0, 3)));
    const ids = new Set(scene.nodes.map((n) => n.id));
    check('uses point at objects in the scene (or the scene itself)', r.mods.every((m) => m.uses.every((u) => u.id === -1 || ids.has(u.id))));
    const charaMods = r.mods.filter((m) => m.uses.some((u) => u.id === chara.id));
    t.metric('mods used', r.mods.length, '');
    t.metric(`mods on ${chara.name}`, charaMods.length, '');
    check('nothing reported missing in a clean load of the sample', r.missing.length === 0, JSON.stringify(r.missing));

    // a mod item added: its mod shows up, used by it
    const cat = await ok('items.catalog', {}, 120000);
    const modItem = cat.items.find((e) => e.n >= 100000000);
    let addedGuid = null;
    if (modItem) {
      const id = await ok('items.add', { group: modItem.g, category: modItem.c, no: modItem.n });
      const r2 = await ok('mods.used', {}, 30000);
      const mod = r2.mods.find((m) => m.uses.some((u) => u.id === id));
      addedGuid = mod?.guid ?? null;
      check('an added mod item’s mod is listed, used by it', !!mod, JSON.stringify({ item: modItem.name, mods: r2.mods.length }));
      check('with its name and file', !!mod?.name && !!mod?.file, JSON.stringify(mod));
      check('and that it’s an item', !!mod?.uses.find((u) => u.id === id)?.parts.includes('Item'), JSON.stringify(mod?.uses));
      await ok('object.delete', { ids: [id] });
      const r3 = await ok('mods.used', {}, 30000);
      check('gone with the item', !r3.mods.some((m) => m.uses.some((u) => u.id === id)));
    } else t.skip('no mod items installed');

    const known = addedGuid ?? r.mods[0]?.guid;
    const have = await ok('mods.have', { guids: [known, 'com.keyframe.test.not-a-mod'].filter(Boolean) });
    if (known) check('an installed mod is found', typeof have[known] === 'string' || have[known] === '', JSON.stringify(have));
    check('a made-up mod isn’t', have['com.keyframe.test.not-a-mod'] == null, JSON.stringify(have));
  });
}
