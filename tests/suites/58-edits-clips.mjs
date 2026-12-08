export const name = 'Edits on top of a motion, and clips moved, stretched, trimmed and repeated as one';

export default async function (t) {
  const { ok, check, sleep, near, studio } = t;
  t.needs('timeline');
  const { chara } = await t.loadSample();
  if (!chara) t.skip('the sample scene has no character');
  const id = chara.id;
  const fs = await import('node:fs');
  t.defer(async () => {
    await t.req('timeline.editMode', { on: false });
    await t.req('motion.seq.clear', { id });
  });

  await ok('timeline.setSettings', { duration: 4 });
  await ok('chara.set', { ids: [id], fk: true });
  await ok('timeline.seek', { t: 0 });
  await sleep(400);
  const arm = (await ok('timeline.bones', { oci: id })).find((b) => b.kind === 'bone' && b.name === 'cf_j_forearm01_R') ?? (await ok('timeline.bones', { oci: id })).find((b) => b.group === 'Body');
  const track = await ok('timeline.addTrack', { owner: 'Timeline', oci: id, model: 'guideObjectRot', bone: arm.index, keyAt: 0 });
  await ok('timeline.addKeys', { tracks: [track], t: 4 });
  const keys = async (k = track) => (await ok('timeline.get')).tracks.find((x) => x.id === k)?.keys.map((x) => x[0]) ?? [];
  const value = async (k = track) => (await ok('timeline.keyValues', { tracks: [k] }))[k];
  const snap = async () => JSON.stringify([await keys(), await value()]);
  const edits = () => ok('timeline.edits');
  /** The forearm's turn at a moment, as a string to compare. */
  const turned = async (at) => {
    await ok('timeline.seek', { t: at });
    await sleep(150);
    const j = (await ok('pose.rig', { id })).joints.find((x) => x.name === 'cf_j_forearm01_R');
    return JSON.stringify(j.set.map((x) => Math.round(x)));
  };
  const before = await snap();

  await t.step('an edit on top', async () => {
    await ok('timeline.editMode', { on: true });
    const rest = await turned(0.5);
    await ok('timeline.seek', { t: 2 });
    await sleep(1200); // the pose after a seek becomes the baseline
    await ok('pose.rotate', { id, joints: { cf_j_forearm01_R: [null, -60, null] } });
    await sleep(200);
    const n = await ok('timeline.keyChanged', { includeNew: false });
    const [e] = await edits();
    check('keyed as an edit', n === 1 && !!e && e.tracks.includes(track), JSON.stringify([n, e]));
    check('around the moment, eased', near(e.start, 1.5) && near(e.end, 2.5) && near(e.in, 0.25) && near(e.out, 0.25), JSON.stringify(e));
    const ks = await keys();
    check('keys only where it eases', ks.length > 10 && ks.length < 30 && ks.every((k) => k === 0 || k === 4 || (k > 1.49 && k < 2.51)), `${ks.length}`);
    check('outside it nothing changed', (await turned(0.5)) === rest);
    check('and inside it did', (await turned(2)) !== rest);
  });

  await t.step('changing it', async () => {
    const full = await turned(2);
    let [e] = await edits();
    const was = await snap();
    await ok('timeline.editSet', { id: e.id, on: false });
    check('off: the keys underneath, exactly', (await snap()) === before);
    await ok('undo');
    check('undo: back', (await snap()) === was && (await edits())[0].on);
    await ok('timeline.editSet', { id: e.id, start: 2.2, end: 3.2 });
    check('moved', (await turned(1.8)) !== full && (await turned(2.7)) === full);
    await ok('timeline.editSet', { id: e.id, start: 1.5, end: 2.5 });
    // keying inside its full part changes it, no second edit
    await ok('timeline.seek', { t: 2 });
    await sleep(1200); // the pose after a seek becomes the baseline
    await ok('pose.rotate', { id, joints: { cf_j_forearm01_R: [null, -20, null] } });
    await sleep(200);
    await ok('timeline.keyChanged', { includeNew: false });
    check('keyed again: the same edit', (await edits()).length === 1 && (await turned(2)) !== full);
    // a key set by hand outside it goes underneath
    await ok('timeline.copyKeys', { keys: [{ track, t: 4 }], dt: -0.5 });
    [e] = await edits();
    await ok('timeline.editDelete', { ids: [e.id] });
    check('deleted: your own key stays, ours go', (await keys()).join() === '0,3.5,4', (await keys()).join());
    await ok('undo');
    check('undo: the edit is back', (await edits()).length === 1);
  });

  await t.step('saved with the scene', async () => {
    const was = await snap();
    const file = await ok('scene.save', { returnName: true });
    const saved = (await ok('scene.list')).find((x) => x.rel.endsWith(file));
    t.defer(async () => { if (saved) fs.rmSync(saved.path, { force: true }); });
    if (!saved) return check('the test scene was saved', false, String(file));
    await ok('scene.load', { path: saved.path });
    for (let i = 0; i < 40; i++) { await sleep(1000); if ((await ok('scene.get')).nodes.length) break; }
    // Timeline brings its tracks back a few seconds after the objects
    for (let i = 0; i < 40 && !(await ok('timeline.get')).tracks.length; i++) await sleep(500);
    await sleep(500);
    const [e] = await edits();
    check('the edit is there again', !!e && e.tracks.length === 1, JSON.stringify(e));
    const tr = (await ok('timeline.get')).tracks.find((x) => x.id === e.tracks[0]);
    check('the keys too', tr.keys.length === JSON.parse(was)[0].length);
    await ok('timeline.editMerge', { ids: [e.id] });
    const after = (await ok('timeline.get')).tracks.find((x) => x.id === e.tracks[0]);
    check('merged: no edit, the result stays', (await edits()).length === 0 && after.keys.length === tr.keys.length);
    await ok('undo');
    await ok('timeline.editDelete', { ids: [e.id] });
    const left = (await ok('timeline.get')).tracks.find((x) => x.id === e.tracks[0]);
    check('deleted after loading: the keys underneath', left.keys.map((k) => k[0]).join() === '0,3.5,4', left.keys.map((k) => k[0]).join());
    await ok('timeline.removeTracks', { tracks: [left.id] });
  });

  await t.step('clips', async () => {
    const a = await ok('timeline.addTrack', { owner: 'Timeline', oci: id, model: 'guideObjectPos', keyAt: 1 });
    await ok('timeline.addKeys', { tracks: [a], t: 1.5 });
    await ok('timeline.addKeys', { tracks: [a], t: 2 });
    const is = async (label, want) => check(label, (await keys(a)).map((k) => +k.toFixed(3)).join() === want, (await keys(a)).join());
    await ok('timeline.clipMap', { tracks: [a], dt: 0.5 });
    await is('moved', '1.5,2,2.5');
    await ok('timeline.clipMap', { tracks: [a], pivot: 1.5, scale: 2 });
    await is('stretched', '1.5,2.5,3.5');
    await ok('undo');
    await is('undo', '1.5,2,2.5');
    await ok('timeline.clipMap', { tracks: [a], dt: -9 });
    await is('stops at the start', '0,0.5,1');
    await ok('timeline.clipRepeat', { tracks: [a], times: 4 });
    await is('repeated', '0,0.5,1,1.5,2,2.5,3,3.5,4,4.5,5');
    check('the timeline grew', (await ok('timeline.state')).duration >= 5);
    await ok('timeline.clipCut', { tracks: [a], from: 0.75, to: 2.25 });
    await is('trimmed', '0.75,1,1.5,2,2.25');
    const act = await ok('timeline.activity', { tracks: [a] });
    check('movement per key', act[a]?.length === 5, JSON.stringify(act));
    await ok('timeline.removeTracks', { tracks: [a] });
  });

  await t.step('on top of a built motion', async () => {
    const pick = { group: 0, category: 3, no: 0, name: 'Walking 1' };
    const build = async (start, along) => {
      const done = studio.waitFor('motion.build', (d) => d.done && d.id === id, 60000);
      await ok('motion.seq.set', { id, along, seq: { blocks: [{ id: 'w', kind: 'clip', start, len: 2, blend: 0, ease: 'smooth', speed: 1, offset: 0, clip: pick }] } });
      const r = await done;
      if (r.error) throw new Error(r.error);
      await sleep(300);
      return r;
    };
    await build(0);
    await ok('timeline.seek', { t: 1 });
    await sleep(1200); // the pose after a seek becomes the baseline
    await ok('pose.rotate', { id, joints: { cf_j_forearm01_R: [null, -70, null] } });
    await sleep(200);
    await ok('timeline.keyChanged', { includeNew: false });
    const [e] = await edits();
    check('an edit on the walk', !!e, JSON.stringify(await edits()));
    const r = await build(0);
    check('a rebuild keeps it on top, not in the blocks', r.tweaked === 0 && (await edits()).length === 1, JSON.stringify(r.tweaked));
    const on = await keys(e.tracks[0]);
    await ok('undo');
    check('undo of the rebuild', (await edits()).length === 1 && (await keys(e.tracks[0])).length === on.length);
    await build(1, { from: 0, start: 1, scale: 1 });
    check('the motion moved: its edit went along', near((await edits())[0]?.start, e.start + 1), JSON.stringify(await edits()));
    await ok('undo');
    check('undo: both back where they were', near((await edits())[0]?.start, e.start) && (await keys(e.tracks[0])).length === on.length);
    await ok('motion.seq.clear', { id });
    check('cleared with the motion', (await edits()).length === 0);
    await ok('undo');
    check('undo: both back', (await edits()).length === 1 && (await keys(e.tracks[0])).length === on.length);
  });
}
