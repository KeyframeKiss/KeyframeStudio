import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'Audio mix: groups, ducking, loops, volume keys, split, beats, placed sound, the air, Studio sounds, sound effects, the render mix';

/** 16-bit mono WAV from a sample function. */
function makeWav(file, secs, f, rate = 22050) {
  const n = Math.floor(secs * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(f(i / rate) * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

export default async function (t) {
  t.needs('timeline');
  const { ok, req, check, sleep, near } = t;
  const { chara } = await t.loadSample();
  const dir = path.join(os.tmpdir(), 'kf-audio-mix');
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    music: ['StudioEX test music.wav', 6, (x) => 0.3 * Math.sin(2 * Math.PI * 440 * x)],
    voice: ['StudioEX test voice.wav', 4, (x) => (x >= 1 && x < 3 ? 0.6 * Math.sin(2 * Math.PI * 220 * x) : 0)],
    // a click every half second: 120 BPM
    // a high tone for a second (muffled by underwater; rings on in a cave)
    high: ['StudioEX test high.wav', 1, (x) => 0.5 * Math.sin(2 * Math.PI * 3000 * x)],
    clicks: ['StudioEX test clicks.wav', 8, (x) => ((x % 0.5) < 0.012 ? 0.8 * Math.sin(2 * Math.PI * 1800 * x) * (1 - (x % 0.5) / 0.012) : 0)],
  };
  const src = {};
  for (const [k, [f, s, fn]] of Object.entries(files)) {
    src[k] = path.join(dir, f);
    makeWav(src[k], s, fn);
  }
  const mixDir = path.join(t.paths.userData, 'StudioEX', 'audio-mix');
  const mixesBefore = new Set(fs.existsSync(mixDir) ? fs.readdirSync(mixDir) : []);
  t.defer(async () => {
    await req('audio.clear');
    await req('audio.mix', { master: 1, voice: 1, music: 1, effects: 1, ambience: 0.8, duck: 0.55, limit: true, air: true, rain: 1, wind: 1, fire: 1, steam: 1, space: '', spaceAmount: 1, spaceSize: 0.5, spaceTone: 0, spaceVoice: true, spaceMusic: false, spaceEffects: true, spaceAir: true });
    await req('fx.reset');
    for (const f of Object.values(files)) {
      const p = path.join(t.paths.userData, 'audio', f[0]);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    if (fs.existsSync(mixDir)) for (const f of fs.readdirSync(mixDir)) if (!mixesBefore.has(f)) fs.unlinkSync(path.join(mixDir, f));
  });
  await ok('audio.clear');
  await ok('fx.reset');
  const clips = async () => (await ok('audio.get')).clips;
  const levels = async (start, end) => (await ok('audio.exportMix', { start, end, levels: true })).levels;
  const avg = (l, a, b) => {
    const s = l.slice(Math.round(a * 10), Math.round(b * 10));
    return s.reduce((x, y) => x + y, 0) / Math.max(1, s.length);
  };

  let music, voice;
  await t.step('groups and ducking (in the render mix)', async () => {
    music = (await ok('audio.add', { path: src.music, offset: 0, values: { group: 'music', duck: true } })).added;
    voice = (await ok('audio.add', { path: src.voice, offset: 0, values: { group: 'voice', volume: 0.01 } })).added;
    const cs = await clips();
    check('groups set', cs.find((c) => c.id === music).group === 'music' && cs.find((c) => c.id === voice).group === 'voice', JSON.stringify(cs.map((c) => c.group)));
    const l = await levels(0, 4);
    const alone = avg(l, 0.2, 0.9),
      ducked = avg(l, 1.5, 2.8),
      back = avg(l, 3.6, 3.95);
    check('music dips while the voice talks and comes back', ducked < alone * 0.6 && ducked > alone * 0.3 && back > alone * 0.85, `${alone} → ${ducked} → ${back}`);
    await ok('audio.mix', { duck: 0 });
    const l2 = await levels(0, 4);
    check('no ducking at 0', avg(l2, 1.5, 2.8) > avg(l2, 0.2, 0.9) * 0.9);
    await ok('audio.mix', { duck: 0.55 });
    await ok('audio.mix', { music: 0.5 });
    const l3 = await levels(0, 1);
    check('the music level halves it', near(avg(l3, 0.2, 0.9) / alone, 0.5, 0.06), String(avg(l3, 0.2, 0.9) / alone));
    await ok('undo');
    check('undo the level', near((await ok('audio.get')).mix.music, 1));
  });

  await t.step('ducking while it plays', async () => {
    await ok('timeline.seek', { t: 2 });
    await ok('timeline.play');
    await sleep(400);
    const p = await ok('audio.probe');
    await ok('timeline.pause');
    check('the music is turned down while the voice plays', p.gains[String(music)] < 0.6 && p.voice > 0.5, JSON.stringify(p));
  });

  await t.step('the limiter', async () => {
    await ok('audio.set', { id: music, boost: 8 });
    let e = await ok('audio.exportMix', { start: 0, end: 1 });
    check('renders never go over full scale', e.peak <= 0.97, String(e.peak));
    await ok('audio.mix', { limit: false });
    e = await ok('audio.exportMix', { start: 0, end: 1 });
    check('without it they would', e.peak > 1.5, String(e.peak));
    await ok('audio.mix', { limit: true });
    await ok('audio.set', { id: music, boost: 1 });
  });

  await t.step('repeat, volume keys', async () => {
    let c = (await ok('audio.set', { id: music, trimIn: 1, trimOut: 4, loopFor: 9 })).clips.find((x) => x.id === music);
    check('a 1 s part repeated for 9 s', near(c.span, 9) && near(c.duration, 6), JSON.stringify(c));
    let l = await levels(0, 9);
    check('it sounds all the way through', avg(l, 7.5, 8.8) > avg(l, 0.2, 0.9) * 0.4, `${avg(l, 0.2, 0.9)} / ${avg(l, 7.5, 8.8)}`);
    await ok('timeline.seek', { t: 7.5 });
    await ok('timeline.play');
    await sleep(300);
    const playing = (await ok('audio.probe')).playing;
    await ok('timeline.pause');
    check('and plays there in Studio', playing.includes(music), JSON.stringify(playing));
    c = (await ok('audio.set', { id: music, loopFor: 0, trimIn: 0, trimOut: 0, keys: [[0, 1], [2, 0]] })).clips.find((x) => x.id === music);
    check('keys kept', c.keys.length === 2 && near(c.keys[1][1], 0));
    await ok('audio.set', { id: voice, muted: true, volume: 0 });
    l = await levels(0, 2);
    check('the volume follows its keys', avg(l, 1.8, 1.95) < avg(l, 0.05, 0.2) * 0.2, `${avg(l, 0.05, 0.2)} → ${avg(l, 1.8, 1.95)}`);
    await ok('audio.set', { id: music, keys: [] });
  });

  await t.step('split, duplicate, crossfade (each undoable)', async () => {
    const n0 = (await clips()).length;
    const b = (await ok('audio.split', { id: music, at: 2 })).added;
    let cs = await clips();
    const a1 = cs.find((c) => c.id === music),
      b1 = cs.find((c) => c.id === b);
    check('two halves that meet', cs.length === n0 + 1 && near(a1.span, 2) && near(b1.offset, 2) && near(b1.trimIn, 2) && near(a1.offset + a1.span, b1.offset), JSON.stringify([a1, b1]));
    check('a cut outside the clip is refused', !(await req('audio.split', { id: music, at: 50 })).ok);
    await ok('undo');
    cs = await clips();
    check('undo: one clip again', cs.length === n0 && near(cs.find((c) => c.id === music).span, 6));
    const d = (await ok('audio.duplicate', { id: music })).added;
    cs = await clips();
    check('a copy right after it', near(cs.find((c) => c.id === d).offset, 6));
    await ok('audio.set', { id: d, offset: 5 });
    await ok('audio.crossfade', { id: music });
    cs = await clips();
    check('crossfaded over their 1 s overlap', near(cs.find((c) => c.id === music).fadeOut, 1) && near(cs.find((c) => c.id === d).fadeIn, 1), JSON.stringify(cs.map((c) => [c.fadeIn, c.fadeOut])));
    await ok('undo');
    await ok('undo');
    await ok('undo');
    cs = await clips();
    check('undone', cs.length === n0 && near(cs.find((c) => c.id === music).fadeOut, 0), JSON.stringify(cs.map((c) => c.id)));
  });

  await t.step('even out loudness', async () => {
    await ok('audio.set', { id: voice, volume: 1, muted: false });
    await ok('audio.normalize', {});
    const cs = await clips();
    const m = cs.find((c) => c.id === music),
      v = cs.find((c) => c.id === voice);
    // the voice (louder) is turned down more than the quieter music
    check('the quieter clip gets more', m.boost > v.boost * 1.5 && m.boost !== 1 && v.boost !== 1, `${m.boost} / ${v.boost}`);
    await ok('undo');
    check('undo', (await clips()).every((c) => near(c.boost, 1)));
  });

  await t.step('beats', async () => {
    const id = (await ok('audio.add', { path: src.clicks, offset: 1 })).added;
    const b = await ok('audio.beats', { id });
    const gaps = b.beats.slice(1).map((x, i) => x - b.beats[i]);
    const mid = gaps.sort((x, y) => x - y)[gaps.length >> 1];
    check('120 BPM found', near(b.bpm, 120, 4) && b.confidence > 0.4, `${b.bpm} (${b.confidence})`);
    check('on the timeline, half a second apart', near(mid, 0.5, 0.03) && b.beats[0] >= 1 && b.beats.every((x) => x <= 9.01), JSON.stringify(b.beats.slice(0, 5)));
    check('hits found too', b.onsets.length >= 14, String(b.onsets.length));
    await ok('audio.remove', { id });
  });

  await t.step('sound from a character', async () => {
    await ok('audio.set', { id: voice, follow: chara.id, bone: 'mouth', reach: 0.2 });
    await ok('timeline.seek', { t: 1.5 });
    await ok('timeline.play');
    await sleep(300);
    const near0 = (await ok('audio.probe')).gains[String(voice)];
    await ok('audio.set', { id: voice, reach: 50 });
    await sleep(300);
    const far = (await ok('audio.probe')).gains[String(voice)];
    await ok('timeline.pause');
    check('quieter when the camera is beyond its reach', near0 < far * 0.8 && far > 0.5, `${near0} / ${far}`);
    const c = (await clips()).find((x) => x.id === voice);
    check('it knows who', c.follow === chara.id && c.followName, JSON.stringify(c));
    await ok('audio.set', { id: voice, follow: -1 });
  });

  await t.step('the air makes sound', async () => {
    await ok('audio.clear');
    let e = await ok('audio.exportMix', { start: 0, end: 1, levels: true });
    check('silent air: a silent mix', e.peak < 1e-4, String(e.peak));
    await ok('fx.set', { effect: 'weather', values: { on: true, kind: 0, amount: 1 } });
    let p = await ok('audio.probe');
    check('rain heard', near(p.air.rain, 1), JSON.stringify(p.air));
    e = await ok('audio.exportMix', { start: 0, end: 1, levels: true });
    check('and in the mix', avg(e.levels, 0, 1) > 0.005, String(avg(e.levels, 0, 1)));
    await ok('audio.mix', { air: false });
    e = await ok('audio.exportMix', { start: 0, end: 1 });
    check('switched off: silent', e.peak < 1e-4, String(e.peak));
    await ok('audio.mix', { air: true });
    await ok('fx.set', { effect: 'weather', values: { on: false } });
    await ok('fx.set', { effect: 'wind', values: { on: true, speed: 3 } });
    p = await ok('audio.probe');
    check('wind heard', p.air.wind > 0.3 && p.air.rain === 0, JSON.stringify(p.air));
    await ok('fx.set', { effect: 'wind', values: { on: false } });
    const fire = await ok('atmos.add', { type: 'smoke', kind: 'campfire' });
    p = await ok('audio.probe');
    check('a campfire crackles', p.air.fire > 0, JSON.stringify(p.air));
    await ok('audio.airListen', { on: true });
    await sleep(200);
    check('listen while stopped', (await ok('audio.probe')).airLevel > 0);
    await ok('audio.airListen', { on: false });
    await ok('atmos.remove', { id: fire });
  });

  await t.step("Studio's own sounds", async () => {
    const bgm = await ok('audio.studioList', { kind: 'bgm' });
    check('its music is listed', bgm.length > 0 && bgm[0].key.startsWith('studio:bgm:'), JSON.stringify(bgm.slice(0, 2)));
    const groups = await ok('audio.studioList', { kind: 'voice' });
    check('its voices are listed', groups.length > 0 && groups[0].categories.length > 0);
    let g = await ok('audio.addStudio', { key: bgm[0].key, offset: 0 });
    let c = g.clips.find((x) => x.id === g.added);
    check('a clip from it: music, readable, named', c.studio && c.readable && c.group === 'music' && c.duck && c.studioName === bgm[0].name, JSON.stringify(c));
    await ok('audio.remove', { id: g.added });
    g = await ok('audio.addStudio', { key: bgm[0].key, offset: 0 });
    check('removing it leaves the game’s sound loadable', g.clips.some((x) => x.studio && x.readable));
    const v = (await ok('audio.studioList', { kind: 'voice', group: groups[0].group, category: groups[0].categories[0].category }))[0];
    g = await ok('audio.addStudio', { key: v.key, offset: 1, follow: chara.id });
    c = g.clips.find((x) => x.id === g.added);
    check('a voice from the character’s mouth', c.group === 'voice' && c.follow === chara.id && c.bone === 'mouth', JSON.stringify(c));
    const f = await ok('audio.fromStudio', {});
    check('nothing playing in Studio: nothing brought in', f.count === 0);
  });

  await t.step("sound effects: a clip's own, and the scene's space", async () => {
    await ok('audio.clear');
    await ok('audio.mix', { air: false });
    const list = await ok('audio.effects');
    check('the effects listed', list.length >= 14 && ['underwater', 'tunnel', 'cave', 'phone', 'wall'].every((k) => list.some((x) => x.id === k)), JSON.stringify(list.map((x) => x.id)));
    const hi = (await ok('audio.add', { path: src.high, offset: 0, values: { group: 'effects' } })).added;
    let l = await levels(0, 3);
    const dry = avg(l, 0.1, 0.9);
    check('dry: silent once it ends', avg(l, 1.3, 2) < 1e-4 && dry > 0.05, `${dry} / ${avg(l, 1.3, 2)}`);
    await ok('audio.set', { id: hi, fx: 'underwater' });
    const c = (await clips()).find((x) => x.id === hi);
    check('the effect kept', c.fx === 'underwater' && near(c.fxAmount, 1) && near(c.fxSize, 0.5), JSON.stringify(c));
    const muffled = avg(await levels(0, 1), 0.1, 0.9);
    check('underwater muffles a high tone', muffled < dry * 0.15, `${dry} → ${muffled}`);
    await ok('audio.set', { id: hi, fxAmount: 0.5 });
    const half = avg(await levels(0, 1), 0.1, 0.9);
    check('half the amount: in between', half > dry * 0.3 && half < dry * 0.7, `${dry} → ${half}`);
    check('an unknown effect is refused', !(await req('audio.set', { id: hi, fx: 'nowhere' })).ok);
    await ok('audio.set', { id: hi, fx: 'cave', fxAmount: 1 });
    l = await levels(0, 3);
    check('a cave rings on after the clip ends', avg(l, 1.3, 2) > dry * 0.02, `${dry} / ${avg(l, 1.3, 2)}`);
    await ok('audio.set', { id: hi, fxSize: 0 });
    const smaller = avg(await levels(0, 3), 1.6, 2.4);
    await ok('audio.set', { id: hi, fxSize: 1 });
    const bigger = avg(await levels(0, 3), 1.6, 2.4);
    check('a bigger cave rings longer', bigger > smaller * 1.3, `${smaller} → ${bigger}`);
    await ok('audio.set', { id: hi, fx: '', fxSize: 0.5 });
    // the scene's space: on the groups it's on for
    await ok('audio.mix', { space: 'tunnel' });
    const m = (await ok('audio.get')).mix;
    check('the space kept', m.space === 'tunnel' && m.spaceEffects && !m.spaceMusic, JSON.stringify(m));
    l = await levels(0, 3);
    check('the space rings on after it too', avg(l, 1.2, 1.8) > dry * 0.02, String(avg(l, 1.2, 1.8)));
    await ok('audio.mix', { spaceEffects: false });
    check('not on its group: dry', avg(await levels(0, 3), 1.2, 1.8) < 1e-4);
    await ok('audio.mix', { spaceEffects: true, spaceAmount: 0 });
    check('amount 0: dry', avg(await levels(0, 3), 1.2, 1.8) < 1e-4);
    // the amount is a track: keyed from 0 to 1, it plays in Studio
    const models = await ok('timeline.models', {});
    check('its amount can be animated', models.some((x) => x.owner === 'Keyframe Studio' && x.id === 'audio.spaceAmount'));
    await ok('timeline.setSettings', { duration: 10 });
    await ok('timeline.seek', { t: 0 });
    const tr = await ok('timeline.addTrack', { owner: 'Keyframe Studio', model: 'audio.spaceAmount', keyAt: 0 });
    t.defer(() => req('timeline.removeTracks', { tracks: [tr] }));
    await ok('audio.mix', { spaceAmount: 1 });
    await ok('timeline.addKeys', { tracks: [tr], t: 2 });
    await ok('timeline.seek', { t: 1 });
    await sleep(400);
    const mid = (await ok('audio.get')).mix.spaceAmount;
    check('keyed: halfway at 1 s', mid > 0.3 && mid < 0.7, String(mid));
    await ok('timeline.removeTracks', { tracks: [tr] });
    await ok('audio.mix', { space: '', spaceAmount: 1, air: true });
    await ok('audio.clear');
  });

  await t.step('saved with the scene', async () => {
    await ok('audio.clear');
    const id = (await ok('audio.add', { path: src.music, offset: 0.5, values: { group: 'music', duck: true, loopFor: 8, keys: [[0, 1], [4, 0.5]], follow: chara.id, bone: 'head', reach: 3, fx: 'phone', fxTone: -0.4 } })).added;
    await ok('audio.addStudio', { key: (await ok('audio.studioList', { kind: 'bgm' }))[0].key, offset: 2 });
    await ok('audio.mix', { master: 0.8, duck: 0.3, rain: 0.5, limit: false, space: 'cave', spaceAmount: 0.7, spaceMusic: true });
    const sceneDir = path.join(t.paths.userData, 'studio', 'scene');
    const before = new Set(fs.readdirSync(sceneDir));
    await ok('scene.save');
    let added = [];
    for (let i = 0; i < 20 && !added.length; i++) {
      await sleep(500);
      added = fs.readdirSync(sceneDir).filter((f) => !before.has(f));
    }
    t.defer(() => {
      for (const f of added) if (/^\d{4}_\d{4}_\d{4}_\d{2}_\d{3}\.png$/.test(f) && fs.existsSync(path.join(sceneDir, f))) fs.unlinkSync(path.join(sceneDir, f));
    });
    check('scene saved', added.length === 1);
    await ok('scene.new');
    await sleep(1500);
    const empty = await ok('audio.get');
    check('a new scene: no audio, the mix as new', empty.clips.length === 0 && near(empty.mix.master, 1));
    await ok('scene.load', { path: path.join(sceneDir, added[0]) });
    let g;
    for (let i = 0; i < 20; i++) {
      await sleep(700);
      g = await ok('audio.get');
      if (g.clips.length === 2) break;
    }
    const c = g.clips[0];
    const ch = (await ok('scene.get')).nodes.find((n) => n.type === 'Char');
    check('its group, repeat, keys and ducking', c.group === 'music' && c.duck && near(c.loopFor, 8) && c.keys.length === 2 && near(c.keys[1][1], 0.5), JSON.stringify(c));
    check('where it comes from (the loaded character)', c.follow === ch.id && c.bone === 'head' && near(c.reach, 3), `${c.follow} vs ${ch.id}`);
    check('its effect', c.fx === 'phone' && near(c.fxTone, -0.4), JSON.stringify(c));
    check("Studio's sound too", g.clips[1].studio && near(g.clips[1].offset, 2));
    check('and the mix', near(g.mix.master, 0.8) && near(g.mix.duck, 0.3) && near(g.mix.rain, 0.5) && g.mix.limit === false && g.mix.space === 'cave' && near(g.mix.spaceAmount, 0.7) && g.mix.spaceMusic, JSON.stringify(g.mix));
    void id;
  });
}
