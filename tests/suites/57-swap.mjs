export const name = 'Character swap: keys, face edits, hair joints and attachments stay; what has no place is named; undo, redo';

export default async function (t) {
  const { ok, check, sleep, studio } = t;
  t.needs('timeline');
  t.needs('attachments');
  t.needs('faceParts');
  const { chara, items } = await t.loadSample();
  const cards = (await ok('cards.list')).filter((c) => c.sex === 1);
  if (!chara || !items.length || cards.length < 2) t.skip('needs a character, an item and two female cards');
  const id = chara.id;
  const near = (a, b, e = 0.002) => Math.abs(a - b) <= e;

  /** Runs a swap (or an undo / redo of one) and returns its report. */
  const settled = async (cmd, args) => {
    const from = studio.events.length;
    const r = await ok(cmd, args);
    for (let i = 0; i < 100; i++) {
      const e = studio.events.slice(from).find((x) => x.event === 'cards.swapped');
      if (e) return { r, ...e.data };
      await sleep(100);
    }
    throw new Error('no cards.swapped event');
  };
  const tracks = async () => (await ok('timeline.get')).tracks.filter((k) => k.oci === id);
  const named = async (part) => (await tracks()).find((k) => k.name.includes(part));
  const nodeName = async () => (await ok('scene.get')).nodes.find((n) => n.id === id).name;
  const eye = async () => (await ok('face.get', { id, bones: ['cf_J_Eye_tx_L'] })).bones[0];

  // start from a card whose hair has joints
  let first, hair, bones;
  for (first of cards.slice(0, 8)) {
    await settled('cards.swap', { id, path: first.path });
    bones = await ok('timeline.bones', { oci: id });
    hair = bones.find((b) => b.group === 'Hair');
    if (hair) break;
  }
  const start = await nodeName();
  const body = bones.find((b) => b.group === 'Body');
  const joints = bones.filter((b) => b.kind === 'bone').length;
  const add = async (args) => {
    const track = await ok('timeline.addTrack', { owner: 'Timeline', oci: id, keyAt: 0, ...args });
    await ok('timeline.addKeys', { tracks: [track], t: 1 });
    return track;
  };
  const bodyTrack = await add({ model: 'guideObjectRot', bone: body.index });
  const hairTrack = hair ? await add({ model: 'guideObjectRot', bone: hair.index }) : null;
  const hairName = hair ? (await tracks()).find((k) => k.id === hairTrack).name : '';
  await ok('face.set', { id, bone: 'cf_J_Eye_tx_L', scale: [1.3, 1.3, 1.3], mirror: false });
  await sleep(300);
  const { instance } = await ok('attachment.get', { id: items[0].id });
  await ok('attachment.create', { id: items[0].id, instance, parent: id, bone: 'Head' });
  const count = (await tracks()).length;

  await t.step('the same card again', async () => {
    const s = await settled('cards.swap', { id, path: first.path });
    check('nothing lost', s.lost.length === 0, JSON.stringify(s.lost));
    check('every track there', (await tracks()).length === count);
    if (hair) check('hair joint track on the new hair, with its keys', (await named(hairName))?.keys.length === 2);
    check('face edit kept', near((await eye()).scale[0], 1.3, 0.01), JSON.stringify(await eye()));
    check('every joint there', (await ok('timeline.bones', { oci: id })).filter((b) => b.kind === 'bone').length === joints);
    check('attachment kept', (await ok('attachment.get', { id: items[0].id })).links.length === 1);
  });

  await t.step('another card, undo, redo', async () => {
    const other = cards.find((c) => c.name && c.name !== first.name) ?? cards[1];
    const s = await settled('cards.swap', { id, path: other.path });
    t.metric('had no place', JSON.stringify(s.lost), '');
    check('another character', (await nodeName()) !== start || other.name === first.name);
    await sleep(2000); // a translation of the old name, started late, must not land here
    check('and its own name', (await nodeName()) !== start || other.name === first.name, await nodeName());
    check('body track kept', (await tracks()).find((k) => k.id === bodyTrack)?.keys.length === 2);
    check('tracks there or named', (await tracks()).length + s.lost.filter((l) => l.kind === 'track').length === count);
    check('face edit kept, from this face', near((await eye()).scale[0], 1.3, 0.01), JSON.stringify(await eye()));
    check('attachment kept', (await ok('attachment.get', { id: items[0].id })).links.length === 1);

    const u = await settled('undo');
    check('undo: one step, the first character', u.r === 'Swap character' && (await nodeName()) === start, `${u.r}: ${await nodeName()} / ${start}`);
    check('undo: every track back', u.lost.length === 0 && (await tracks()).length === count, JSON.stringify(u.lost));
    if (hair) check('undo: hair joint keys back', (await named(hairName))?.keys.length === 2);
    const r = await settled('redo');
    check('redo', r.undo && (await nodeName()) === s.name);
    await settled('undo');
  });

  await t.step('older steps still undo', async () => {
    await settled('undo'); // the same-card swap
    check('attachment still there', (await ok('attachment.get', { id: items[0].id })).links.length === 1);
    await ok('undo');
    await sleep(300);
    check('face edit undone on the rebuilt head', near((await eye()).scale[0], 1, 0.01), JSON.stringify(await eye()));
    if (hair) {
      await ok('undo');
      await sleep(300);
      check('the hair key undone on the rebuilt track', (await named(hairName))?.keys.length === 1);
      check('no track doubled', (await tracks()).length === count);
    }
  });

  await t.step('keep the height', async () => {
    const a = await settled('cards.swap', { id, path: cards[1].path, keepHeight: true });
    check('swapped', a.id === id);
  });
}
