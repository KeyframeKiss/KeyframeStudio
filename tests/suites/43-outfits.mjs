import fs from 'node:fs';

export const name = 'Outfits: save what a character wears as an outfit card, put a card on, undo';

export default async function (t) {
  const { ok, req, check, sleep } = t;
  if (!t.hello.commands.includes('outfit.save')) t.skip('bridge without outfit cards');
  const { chara } = await t.loadSample();
  const clothes = async () => (await ok('chara.get', { id: chara.id })).clothes.map((c) => `${c.slot}:${c.name}`).join('|');

  const before = await clothes();
  const saved = await ok('outfit.save', { id: chara.id, name: 'StudioEX Test Outfit' });
  t.defer(async () => fs.rmSync(saved.path, { force: true }));
  check('saved as an outfit card in UserData/coordinate', /[\\/]coordinate[\\/]StudioEX Test Outfit\.png$/.test(saved.path) && fs.existsSync(saved.path), saved.path);
  const head = fs.readFileSync(saved.path).subarray(0, 8);
  check('a PNG with a picture (it opens in the character maker too)', head[0] === 0x89 && head[1] === 0x50 && fs.statSync(saved.path).size > 2000, String(fs.statSync(saved.path).size));
  const list = await ok('outfit.list');
  check('listed, newest first', list[0]?.path === saved.path, list[0]?.name);

  // change what's worn (another of the character's outfits), then put the card on
  const st = await ok('chara.get', { id: chara.id });
  const other = (st.coordinate + 1) % Math.max(2, st.coordinates.length);
  await ok('chara.set', { ids: [chara.id], coordinate: other });
  await sleep(800);
  const changed = await clothes();
  const r = await ok('outfit.apply', { ids: [chara.id], path: saved.path });
  await sleep(1200);
  const after = await clothes();
  check('putting the card on dresses the character in its clothes', r.dressed === 1 && after === before, `${changed === before ? '(the other outfit looked the same) ' : ''}${after === before ? 'same as saved' : 'differs'}`);
  await ok('undo');
  await sleep(1200);
  check('one undo puts back what was worn', (await clothes()) === changed);
  check('a missing card is refused', !(await req('outfit.apply', { ids: [chara.id], path: 'C:\\nope\\none.png' })).ok);
  check('no name, no save', !(await req('outfit.save', { id: chara.id, name: '  ' })).ok);

  await t.step("what's on and off comes back with the card", async () => {
    const st0 = await ok('chara.get', { id: chara.id });
    const acc = st0.accessories.map((a) => a.slot);
    // half the accessories hidden, the top half off
    const vis = st0.accessories.map((a, i) => i % 2 === 0);
    if (acc.length) await ok('chara.set', { ids: [chara.id], accessoriesVisible: vis });
    await ok('chara.set', { ids: [chara.id], clothes: { slot: 0, state: 1 } });
    await sleep(500);
    const want = await ok('chara.get', { id: chara.id });
    const sig = (x) => `${x.clothes.map((c) => c.state).join('')}/${x.accessories.map((a) => (a.visible ? 1 : 0)).join('')}`;
    const saved2 = await ok('outfit.save', { id: chara.id, name: 'StudioEX Test Outfit 2' });
    t.defer(async () => fs.rmSync(saved2.path, { force: true }));
    // everything back on
    await ok('chara.set', { ids: [chara.id], clothesAll: 0, accessoriesAll: true });
    await sleep(500);
    const allOn = await ok('chara.get', { id: chara.id });
    const r2 = await ok('outfit.apply', { ids: [chara.id], path: saved2.path });
    await sleep(1200);
    const got = await ok('chara.get', { id: chara.id });
    check('the card brings back which accessories were hidden and what was half off', r2.states === true && sig(got) === sig(want), `${sig(want)} vs ${sig(got)}`);
    await ok('undo');
    await sleep(1200);
    check('undo puts back what was on before', sig(await ok('chara.get', { id: chara.id })) === sig(allOn));
  });
}

