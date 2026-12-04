import fs from 'node:fs';
import path from 'node:path';

export const name = 'Atmosphere: ground fog that reacts, wind, sky clouds, fog banks, smoke on a fingertip, saved with the scene';

export default async function (t) {
  const { ok, req, check, near, sleep } = t;
  if (!t.hello.commands.includes('atmos.list')) t.skip('bridge without the atmosphere');
  const { chara } = await t.loadSample();
  t.defer(() => req('fx.reset'));
  const lum = async () => {
    const m = await ok('camera.mean', { width: 96 });
    return m[0] * 0.2126 + m[1] * 0.7152 + m[2] * 0.0722;
  };
  const settle = () => sleep(400);
  await ok('fx.reset');
  await settle();
  const base = await lum();

  await t.step('ground fog: drawn, and a character standing in it clears it', async () => {
    const o = await ok('object.get', { id: chara.id });
    // the sample's floor is a raised stage: the fog's ground at the character's feet
    const ground = await ok('atmos.feet', { id: chara.id });
    check('a character’s feet are found', typeof ground === 'number' && ground > -5 && ground < 5, String(ground));
    await ok('fx.set', { effect: 'mist', values: { on: true, density: 3, height: ground, thickness: 1.2, react: true } });
    await sleep(800);
    const fogged = await lum();
    check('the fog shows', Math.abs(fogged - base) > 0.01, `${base.toFixed(4)} → ${fogged.toFixed(4)}`);
    const p1 = (await ok('atmos.probe')).field;
    check('standing in it clears the air around the feet', p1 && p1.cleared > 0.05, JSON.stringify(p1));
    // walking through it: moved a little each frame
    for (let i = 1; i <= 8; i++) {
      await ok('object.set', { ids: [chara.id], pos: [o.transform.pos[0] + i * 0.06, null, null] });
      await sleep(60);
    }
    const p2 = (await ok('atmos.probe')).field;
    check('moving through it pushes it aside', p2 && p2.pushed > 0.01, JSON.stringify(p2));
    await ok('object.set', { ids: [chara.id], pos: o.transform.pos });
    await ok('fx.set', { effect: 'mist', values: { shadows: true } });
    await settle();
    check('shadows in the fog: still draws', Number.isFinite(await lum()));
    await ok('fx.reset');
  });

  await t.step('wind and sky clouds', async () => {
    const w = await ok('fx.set', { effect: 'wind', values: { on: true, speed: 3, direction: 90 } });
    check('wind set', w.effects.wind.on === true && near(w.effects.wind.speed, 3));
    // everything past 2 m counts as sky here, and the layer is below the view (as from a mountain), so the clouds show
    // over the sample's set whichever way its camera looks
    const cam = await ok('camera.get');
    await ok('fx.set', { effect: 'clouds', values: { on: true, coverage: 1, skyDistance: 2, height: cam.position[1] - 80, thickness: 60, size: 0.3, density: 3 } });
    await settle();
    const cloudy = await lum();
    check('clouds draw where the sky is', Math.abs(cloudy - base) > 0.005, `${base.toFixed(4)} → ${cloudy.toFixed(4)}`);
    await ok('fx.reset');
  });

  let bank;
  await t.step('fog banks: added where the view looks, changed, undone, removed', async () => {
    const n0 = (await ok('atmos.list')).items.length;
    bank = await ok('atmos.add', { type: 'volume', kind: 'fog', values: { density: 4, size: [6, 3, 6] } });
    let list = (await ok('atmos.list')).items;
    const it = list.find((x) => x.id === bank);
    check('added as a folder in the scene', list.length === n0 + 1 && it?.name === 'Fog bank' && near(it.values.density, 4), JSON.stringify(it));
    await settle();
    const banked = await lum();
    check('it shows', Math.abs(banked - base) > 0.01, `${base.toFixed(4)} → ${banked.toFixed(4)}`);
    const v = await ok('atmos.set', { id: bank, values: { kind: 'cloud', density: 2 } });
    check('changed into a cloud', v.kind === 'cloud' && near(v.density, 2));
    check('its name follows', (await ok('atmos.list')).items.find((x) => x.id === bank).name === 'Cloud');
    check('unknown kinds refused', !(await req('atmos.set', { id: bank, values: { kind: 'nope' } })).ok);
    await ok('undo');
    check('undo a change', (await ok('atmos.list')).items.find((x) => x.id === bank).values.kind === 'fog');
    await ok('atmos.remove', { id: bank });
    check('removed', !(await ok('atmos.list')).items.some((x) => x.values.type === 'volume'));
    await ok('undo');
    list = (await ok('atmos.list')).items;
    bank = list.find((x) => x.values.type === 'volume')?.id;
    check('undo brings it back with its values', bank != null && near(list.find((x) => x.id === bank).values.density, 4));
  });

  let smoke;
  await t.step('smoke: on a fingertip, the same plume after a jump on the timeline, off', async () => {
    smoke = await ok('atmos.add', { type: 'smoke', kind: 'cigarette', values: { attachTo: chara.id, bone: 'fingerR' } });
    await sleep(800);
    const n1 = (await ok('atmos.probe')).particles[String(smoke)];
    check('it smokes', n1 > 5, String(n1));
    const it = (await ok('atmos.list')).items.find((x) => x.id === smoke);
    check('it follows the fingertip', it.values.attachTo === chara.id && it.values.bone === 'fingerR', JSON.stringify(it.values));
    await ok('timeline.seek', { t: 2 });
    await sleep(300);
    const n2 = (await ok('atmos.probe')).particles[String(smoke)];
    check('after a jump on the timeline the plume is there at once', n2 > 5, String(n2));
    check('unknown parts refused', !(await req('atmos.set', { id: smoke, values: { bone: 'elbow' } })).ok);
    await ok('atmos.set', { id: smoke, values: { on: false } });
    await sleep(300);
    check('off: no smoke', (await ok('atmos.probe')).particles[String(smoke)] === 0);
    await ok('atmos.set', { id: smoke, values: { on: true } });
    // hidden in the scene list: no smoke either; shown again, it's back at once
    await ok('scene.setVisible', { ids: [smoke], visible: false });
    await sleep(300);
    check('hidden: no smoke', (await ok('atmos.probe')).particles[String(smoke)] === 0);
    await ok('scene.setVisible', { ids: [smoke], visible: true });
    await sleep(500);
    check('shown again: smoking', (await ok('atmos.probe')).particles[String(smoke)] > 5);
    for (const kind of ['incense', 'steam', 'chimney', 'campfire', 'breath', 'fogMachine']) await ok('atmos.set', { id: smoke, values: { kind } });
    check('every preset accepted', true);
    await ok('atmos.set', { id: smoke, values: { kind: 'cigarette' } });
  });

  await t.step('follows anything: smoke on a fog bank, moving with it', async () => {
    await ok('atmos.set', { id: smoke, values: { attachTo: bank, bone: '', offset: [0, 0, 0] } });
    await sleep(200);
    let w = (await ok('atmos.probe')).where;
    const d0 = Math.hypot(...w[smoke].map((x, i) => x - w[bank][i]));
    check('it comes from the fog bank', d0 < 0.01, `${d0}`);
    const b = await ok('object.get', { id: bank });
    await ok('object.set', { ids: [bank], pos: [b.transform.pos[0] + 1, null, null] });
    await sleep(200);
    w = (await ok('atmos.probe')).where;
    check('and moves with it', Math.abs(w[smoke][0] - (b.transform.pos[0] + 1)) < 0.05, JSON.stringify(w));
    await ok('atmos.set', { id: smoke, values: { attachTo: smoke } });
    w = (await ok('atmos.probe')).where;
    check('following itself stays put (no loop)', Number.isFinite(w[smoke][0]));
    await ok('object.set', { ids: [bank], pos: b.transform.pos });
    await ok('atmos.set', { id: smoke, values: { attachTo: chara.id, bone: 'fingerR' } });
    await ok('atmos.set', { id: bank, values: { attachTo: chara.id, bone: 'hips' } });
    w = (await ok('atmos.probe')).where;
    const c = await ok('object.get', { id: chara.id });
    const dh = Math.hypot(w[bank][0] - c.transform.pos[0], w[bank][2] - c.transform.pos[2]);
    check('a fog bank can follow a character’s hips', dh < 0.6, `${dh}`);
    await ok('atmos.set', { id: bank, values: { attachTo: -1, bone: '' } });
  });

  await t.step('keyframes: a fog bank’s density and a plume’s amount on the timeline', async () => {
    if (!t.hello.commands.includes('timeline.addTrack')) return;
    const r1 = await req('timeline.addTrack', { owner: 'Keyframe Studio', model: 'atmos.density', oci: bank, keyAt: 0 });
    check('a density track on the fog bank', r1.ok, r1.error);
    const r2 = await req('timeline.addTrack', { owner: 'Keyframe Studio', model: 'atmos.amount', oci: smoke, keyAt: 0 });
    check('an amount track on the smoke', r2.ok, r2.error);
    const r3 = await req('timeline.addTrack', { owner: 'Keyframe Studio', model: 'atmos.amount', oci: bank, keyAt: 0 });
    check('smoke values don’t go on a fog bank', !r3.ok);
    await ok('timeline.seek', { t: 1 });
    await sleep(200);
    check('playing the keys keeps the values', near((await ok('atmos.list')).items.find((x) => x.id === bank).values.density, 4));
    if (r2.ok) await ok('undo');
    if (r1.ok) await ok('undo');
  });

  await t.step('campfire: a flickering warm light', async () => {
    const fire = await ok('atmos.add', { type: 'smoke', kind: 'campfire' });
    await sleep(300);
    const a1 = (await ok('atmos.probe')).fireLights;
    await sleep(150);
    const a2 = (await ok('atmos.probe')).fireLights;
    check('it lights up', a1.length === 1 && a1[0] > 0, JSON.stringify(a1));
    check('and flickers', a2.length === 1 && Math.abs(a2[0] - a1[0]) > 1e-4, `${a1} → ${a2}`);
    await ok('atmos.set', { id: fire, values: { light: 0 } });
    await sleep(100);
    check('firelight 0: no light', (await ok('atmos.probe')).fireLights.length === 0);
    await ok('atmos.remove', { id: fire });
  });

  await t.step('weather: rain, snow, dust, petals; rain soaks the characters', async () => {
    await ok('fx.set', { effect: 'weather', values: { on: true, kind: 0, amount: 1, wets: true, wetTime: 10 } });
    await sleep(700);
    check('rain falls', (await ok('atmos.probe')).weather > 50, String((await ok('atmos.probe')).weather));
    for (const [kind, label] of [[1, 'snow'], [2, 'dust'], [3, 'petals']]) {
      await ok('fx.set', { effect: 'weather', values: { kind } });
      await sleep(500);
      const n = (await ok('atmos.probe')).weather;
      check(`${label} falls`, n > 10, String(n));
    }
    await ok('fx.set', { effect: 'weather', values: { kind: 0 } });
    const n = await ok('atmos.soak', {});
    check('soaked', n >= 1);
    await ok('timeline.seek', { t: 10 });
    await sleep(300);
    const wet = (await ok('atmos.probe')).rain;
    check('after ten seconds of rain they’re wet', wet > 0.9, String(wet));
    await ok('timeline.seek', { t: 0 });
    await sleep(300);
    const dry = (await ok('atmos.probe')).rain;
    check('at the start, dry', dry >= 0 && dry < 0.05, String(dry));
    await ok('undo');
    check('undo the soak', (await ok('atmos.probe')).rain === -1);
    await ok('fx.set', { effect: 'weather', values: { on: false } });
    await sleep(200);
    check('off: no weather', (await ok('atmos.probe')).weather <= 0);
  });

  await t.step('looks keep fog banks and smoke', async () => {
    for (const p of (await ok('look.presets')).filter((p) => p.name.startsWith('StudioEX Test'))) await ok('look.deletePreset', { file: p.file });
    const list = await ok('look.savePreset', { name: 'StudioEX Test Air', groups: ['atmos'] });
    const mine = list.find((p) => p.name === 'StudioEX Test Air');
    check('saved with them', mine && mine.groups.includes('atmos'), JSON.stringify(mine?.groups));
    const n0 = (await ok('atmos.list')).items.length;
    await ok('look.applyPreset', { file: mine.file, groups: ['atmos'], ids: [chara.id] });
    check('applied again: not doubled', (await ok('atmos.list')).items.length === n0);
    const steam = list.find((p) => p.name === 'Steam Room');
    check('a built-in look with steam', steam && steam.groups.includes('atmos'), JSON.stringify(steam?.groups));
    if (steam) {
      await ok('look.applyPreset', { file: steam.file, groups: ['atmos'], ids: [chara.id] });
      check('its haze and steam are placed', (await ok('atmos.list')).items.length === n0 + 3);
      await ok('undo');
      check('undone in one step', (await ok('atmos.list')).items.length === n0);
      await ok('look.applyPreset', { file: steam.file, groups: ['atmos'], ids: [chara.id] });
      await ok('look.applyPreset', { file: steam.file, groups: ['atmos'], ids: [chara.id] });
      check('applied twice: still three', (await ok('atmos.list')).items.length === n0 + 3);
      // another look replaces them (the user's own stay)
      const misty = list.find((p) => p.name === 'Misty Morning');
      await ok('look.applyPreset', { file: misty.file, groups: ['atmos', 'fx'], ids: [chara.id] });
      check('the next look takes the last one’s away', (await ok('atmos.list')).items.length === n0, String((await ok('atmos.list')).items.length));
      await ok('undo');
      check('undo brings them back', (await ok('atmos.list')).items.length === n0 + 3);
      // changed by hand: kept
      const placed = (await ok('atmos.list')).items.filter((i) => i.values.look);
      check('they know which look placed them', placed.length === 3, JSON.stringify(placed.map((i) => i.values.look)));
      await ok('atmos.set', { id: placed[0].id, values: { density: 0.9 } });
      await ok('look.applyPreset', { file: misty.file, groups: ['atmos'], ids: [chara.id] });
      check('one changed by hand stays', (await ok('atmos.list')).items.length === n0 + 1);
      await ok('atmos.remove', { id: placed[0].id });
      check('tidied', (await ok('atmos.list')).items.length === n0);
      // effects a look didn't have (saved before they existed) go off
      await ok('fx.set', { effect: 'weather', values: { on: true } });
      const old = await ok('look.savePreset', { name: 'StudioEX Test Old', groups: ['fx'] });
      const oldLook = old.find((p) => p.name === 'StudioEX Test Old');
      const file = path.join(t.paths.userData, 'StudioEX', 'looks', oldLook.file + '.json');
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      delete j.fx.weather;
      fs.writeFileSync(file, JSON.stringify(j));
      await ok('look.applyPreset', { file: oldLook.file, groups: ['fx'], ids: [chara.id] });
      check('an effect the look didn’t have goes off', (await ok('fx.get')).effects.weather.on === false);
      await ok('undo');
      check('undo: back on', (await ok('fx.get')).effects.weather.on === true);
      await ok('fx.set', { effect: 'weather', values: { on: false } });
      await ok('look.deletePreset', { file: oldLook.file });
    }
    for (const nm of ['Misty Morning', 'Night Fog', 'Stage Haze', 'Storm Clouds', 'Sunset Clouds']) check(`built-in look: ${nm}`, list.some((p) => p.name === nm));
    await ok('look.deletePreset', { file: mine.file });
  });

  await t.step('under water: the effect, caustics, bubbles, the look', async () => {
    let e = (await ok('fx.set', { effect: 'underwater', values: { on: true, clearness: 3, cast: 0.7 } })).effects.underwater;
    check('the underwater effect', e.on === true && near(e.clearness, 3) && near(e.cast, 0.7), JSON.stringify(e));
    await sleep(300);
    const cam = await ok('fx.get');
    check('drawn (effects ready)', cam.ready !== false, JSON.stringify({ ready: cam.ready, error: cam.error }));
    await ok('fx.set', { effect: 'underwater', values: { on: false } });
    const pid = await ok('proj.add', { values: { shape: 'caustics', speed: 1.5, curve: 0.8 } });
    const p = (await ok('proj.list')).items.find((x) => x.id === pid);
    check('a caustics projector, its speed and curves kept', p && p.values.shape === 'caustics' && near(p.values.speed, 1.5) && near(p.values.curve, 0.8), JSON.stringify(p?.values));
    const f = await ok('proj.set', { id: pid, values: { fill: 'rainbow', fillStyle: 'around', hueSpeed: 0.25, color2: [0.1, 0.2, 0.9, 1] } });
    check('a rainbow fill, cycling, and a second colour', f.fill === 'rainbow' && f.fillStyle === 'around' && near(f.hueSpeed, 0.25) && near(f.color2[2], 0.9), JSON.stringify(f));
    check('an unknown fill is refused', !(await req('proj.set', { id: pid, values: { fill: 'plaid' } })).ok);
    const g = await ok('proj.set', { id: pid, values: { fill: 'gradient', stops: [[1, 0, 0, 0.9], [0, 1, 0, 0], [0, 0, 1, 0.5]], centerX: 0.4, centerY: -2 } });
    check('a gradient of three colours, kept in order, its centre moved (and kept inside)', g.stops.length === 3 && g.stops[0][1] === 1 && g.stops[2][0] === 1 && near(g.centerX, 0.4) && near(g.centerY, -1), JSON.stringify(g.stops));
    check('one colour isn’t a gradient', !(await req('proj.set', { id: pid, values: { stops: [[1, 0, 0, 0]] } })).ok);
    await ok('proj.remove', { id: pid });
    const bid = await ok('atmos.add', { type: 'smoke', kind: 'bubbles', values: { attachTo: chara.id } });
    const b = (await ok('atmos.list')).items.find((x) => x.id === bid);
    check('bubbles from the mouth, no wind', b && b.values.kind === 'bubbles' && b.values.bone === 'mouth' && b.values.wind === 0 && b.values.attachTo === chara.id, JSON.stringify(b?.values));
    await sleep(1500);
    check('they rise', ((await ok('atmos.probe')).particles[String(bid)] ?? 0) > 0);
    await ok('atmos.remove', { id: bid });
    const uw = (await ok('look.presets')).find((x) => x.name === 'Underwater');
    check('the Underwater look brings it all', uw && ['fx', 'projectors', 'atmos'].every((g) => uw.groups.includes(g)), JSON.stringify(uw?.groups));
    const n0 = (await ok('atmos.list')).items.length;
    await ok('look.applyPreset', { file: uw.file, ids: [chara.id] });
    const fx = (await ok('fx.get')).effects;
    const projs = (await ok('proj.list')).items.filter((x) => x.values.shape === 'caustics');
    check('applied: under water, caustics above, bubbles', fx.underwater.on && projs.length === 1 && (await ok('atmos.list')).items.length === n0 + 1, JSON.stringify({ uw: fx.underwater.on, projs: projs.length }));
    await ok('undo');
    check('one undo step', !(await ok('fx.get')).effects.underwater.on && (await ok('proj.list')).items.every((x) => x.values.shape !== 'caustics') && (await ok('atmos.list')).items.length === n0);
  });

  await t.step('saved with the scene', async () => {
    await ok('fx.set', { effect: 'mist', values: { on: true, density: 1.234 } });
    const sceneDir = path.join(t.paths.userData, 'studio', 'scene');
    const before = new Set(fs.readdirSync(sceneDir));
    await ok('scene.save');
    let file;
    for (let i = 0; i < 20 && !file; i++) {
      await sleep(500);
      file = fs.readdirSync(sceneDir).find((f) => !before.has(f) && f.endsWith('.png'));
    }
    check('saved', !!file);
    if (!file) return;
    t.defer(async () => fs.rmSync(path.join(sceneDir, file), { force: true }));
    await ok('scene.new');
    await sleep(1500);
    check('a new scene starts without them', (await ok('atmos.list')).items.length === 0);
    await ok('scene.load', { path: path.join(sceneDir, file) });
    let items = [];
    for (let i = 0; i < 30 && items.length < 2; i++) {
      await sleep(500);
      items = (await ok('atmos.list')).items;
    }
    const vol = items.find((x) => x.values.type === 'volume');
    const sm = items.find((x) => x.values.type === 'smoke');
    const charaNow = (await ok('scene.get')).nodes.find((n) => n.type === 'Char');
    check('the fog bank is back', vol && near(vol.values.density, 4), JSON.stringify(vol?.values));
    check('the smoke is back, on the same character’s fingertip', sm && sm.values.kind === 'cigarette' && sm.values.attachTo === charaNow?.id && sm.values.bone === 'fingerR', JSON.stringify(sm?.values));
    check('the ground fog is back', near((await ok('fx.get')).effects.mist.density, 1.234));
    // Timeline reads the scene's own data a moment after us: let the load finish before the next suite
    let last = -1;
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      const d = (await ok('timeline.get').catch(() => null))?.duration ?? -1;
      if (d === last && d > 0) break;
      last = d;
    }
    await ok('fx.reset');
  });
}
