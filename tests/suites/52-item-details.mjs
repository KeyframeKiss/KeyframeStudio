export const name = "Item details: patterns and their placement, glass and shadow colours, outline, ignoring lights, picture panels, undo, several at once";

export default async function (t) {
  const { ok, req, check, near, sleep } = t;
  await t.loadSample();
  const added = [];
  t.defer(async () => {
    if (added.length) await req('object.delete', { ids: added });
  });
  const add = async (group, category, no) => {
    const r = await req('items.add', { group, category, no });
    if (!r.ok) return null;
    added.push(r.result);
    await sleep(400);
    return r.result;
  };
  const get = async (id) => (await ok('object.get', { id })).item;
  const set = (ids, item) => ok('object.set', { ids, item });

  // Studio's own sphere (character shading): colours with patterns, a shadow tint and an outline
  const a = await add(0, 1, 7);
  if (a == null) t.skip("Studio's sphere (0/1/7) isn't there");
  let it = await get(a);

  await t.step('what the item offers', async () => {
    check('colour 1 with a pattern on it', it.patterns?.some((p) => p.index === 0) && it.colors.find((c) => c.index === 0)?.used, JSON.stringify(it.patterns));
    check('the glass colour is its own slot (7), not pattern colour 1', it.colors.some((c) => c.index === 7) && !it.colors.some((c) => c.index === 3), JSON.stringify(it.colors.map((c) => c.index)));
    check('a shadow tint and an outline', !!it.shadow && !!it.outline && it.outline.width >= 0, JSON.stringify([it.shadow, it.outline]));
    check('defaults to go back to', !!it.colors[0].def && !!it.patterns[0].defPlace, JSON.stringify(it.patterns[0]));
  });

  let pat;
  await t.step("Studio's pattern list, with pictures", async () => {
    const list = (await ok('item.patterns')).patterns;
    pat = list.find((p) => p.key > 0 && !p.own);
    check('patterns to choose from', list.length > 5 && !!pat, String(list.length));
    const th = await ok('item.patternThumbs', { keys: [pat.key] });
    check('a small picture of one', /^data:image\/jpeg;base64,/.test(th.thumbs[String(pat.key)] ?? ''), Object.keys(th.thumbs).join(','));
  });

  await t.step('a pattern on colour 1, placed, then undone', async () => {
    await set([a], { pattern: { index: 0, pick: pat.key } });
    it = await get(a);
    const p0 = it.patterns.find((p) => p.index === 0);
    check('the pattern is on', p0.key === pat.key && p0.name.length > 0, JSON.stringify(p0));
    const y0 = p0.offset[1];
    await set([a], { pattern: { index: 0, repeat: true, offset: [0.25, null], size: [2, null], rot: 0.5 } });
    it = await get(a);
    const p1 = it.patterns.find((p) => p.index === 0);
    check('repeat, offset, size and turn', p1.repeat && near(p1.offset[0], 0.25) && near(p1.size[0], 2) && near(p1.rot, 0.5), JSON.stringify(p1));
    check('the axis left alone stays', near(p1.offset[1], y0), JSON.stringify(p1.offset));
    await set([a], { pattern: { index: 0, offset: [5, null], size: [0, null] } });
    const p2 = (await get(a)).patterns.find((p) => p.index === 0);
    check('kept in range', near(p2.offset[0], 1) && near(p2.size[0], 0.01), JSON.stringify(p2));
    await ok('undo');
    const p3 = (await get(a)).patterns.find((p) => p.index === 0);
    check('undo: the pattern and its placement go back', p3.key !== pat.key || !p3.name, JSON.stringify(p3));
    check('an unknown pattern is a clear message', !(await req('object.set', { ids: [a], item: { pattern: { index: 0, pick: 98765432 } } })).ok);
  });

  await t.step('colours: pattern colour, shadow tint, outline', async () => {
    await set([a], { color: { index: 3, rgba: [1, 0, 0, 0.5] } });
    await set([a], { color: { index: 6, rgba: [0, 0, 1, 1] } });
    await set([a], { lineColor: [0, 1, 0, 1], lineWidth: 1.5 });
    it = await get(a);
    check('pattern colour', near(it.patterns[0].rgba[0], 1) && near(it.patterns[0].rgba[3], 0.5), JSON.stringify(it.patterns[0].rgba));
    check('shadow tint', near(it.shadow.rgba[2], 1) && near(it.shadow.rgba[0], 0), JSON.stringify(it.shadow.rgba));
    check('outline', near(it.outline.rgba[1], 1) && near(it.outline.width, 1.5), JSON.stringify(it.outline));
    await set([a], { lineWidth: 9 });
    check('outline width kept in range', near((await get(a)).outline.width, 2));
  });

  await t.step('several items at once', async () => {
    const b = await add(0, 1, 7);
    await set([a, b], { pattern: { index: 0, pick: pat.key }, lineWidth: 0.5 });
    const [ia, ib] = [await get(a), await get(b)];
    check('both get the pattern and the outline', [ia, ib].every((x) => x.patterns[0].key === pat.key && near(x.outline.width, 0.5)), JSON.stringify([ia.patterns[0].key, ib.patterns[0].key]));
    await ok('undo');
    const [ua, ub] = [await get(a), await get(b)];
    check('one undo for both', [ua, ub].every((x) => x.patterns[0].key !== pat.key), JSON.stringify([ua.patterns[0].key, ub.patterns[0].key]));
  });

  await t.step('ignoring the lights', async () => {
    const m = await add(1, 6, 14);
    if (m == null) return check('a tatami mat to try it on', false);
    const before = (await get(m)).ignoreLights;
    check('offered', !!before, JSON.stringify(before));
    await set([m], { ignoreLights: 0.7 });
    check('set', near((await get(m)).ignoreLights.value, 0.7));
    await ok('undo');
    check('undone', near((await get(m)).ignoreLights.value, before.value));
  });

  await t.step('a picture panel', async () => {
    const p = await add(1, 38, 671);
    if (p == null) return check("Studio's picture panel to try", false);
    const pi = await get(p);
    check('a picture panel', !!pi.panel, JSON.stringify(pi.panel));
    const pics = await ok('item.pictures');
    check('the pictures it can show (UserData/bg)', Array.isArray(pics.files) && typeof pics.folder === 'string', pics.folder);
    check('a picture from elsewhere is refused', !(await req('object.set', { ids: [p], item: { panel: { file: '..\\..\\secret.png' } } })).ok);
    await set([p], { panel: { repeat: true, size: [3, 3] }, color: { index: 0, rgba: [1, 0.5, 0.5, 1] } });
    let now = (await get(p)).panel;
    check('placement and tint', now.repeat && near(now.size[1], 3) && near(now.rgba[1], 0.5), JSON.stringify(now));
    if (pics.files.length) {
      await set([p], { panel: { file: pics.files[0] } });
      now = (await get(p)).panel;
      check('a picture on it', now.file === pics.files[0], JSON.stringify(now));
      await ok('undo');
      check('undo takes it off', (await get(p)).panel.file === '', JSON.stringify((await get(p)).panel));
    }
  });
}
