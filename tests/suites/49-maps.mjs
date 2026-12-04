import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

export const name = 'Library: maps (load, sun, place, pictures, undo), backgrounds and frames';

/** A small solid-colour PNG. */
function makePng(file, w = 16, h = 9) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([40, 120, 220], y * (w * 3 + 1) + 1 + x * 3);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

export default async function (t) {
  const { ok, req, check, sleep } = t;
  await t.loadSample();
  const cur = async () => ok('maps.current');
  const waitMap = async (no) => {
    let c;
    for (let i = 0; i < 80; i++) {
      await sleep(250);
      c = await cur();
      if (c.no === no && !c.loading) break;
    }
    return c;
  };

  const cat = await ok('maps.catalog');
  const start = cat.current.no;
  t.defer(async () => {
    if ((await cur()).no !== start) {
      await req('maps.set', { no: start });
      await waitMap(start);
    }
  });

  await t.step('maps: listed, loaded, pictured, undone', async () => {
    check('Studio’s maps are listed', cat.items.length > 10 && cat.items.every((m) => typeof m.no === 'number' && m.name), String(cat.items.length));
    check('with the one in the scene', cat.current.no === start && cat.current.suns.length === 3);
    const target = cat.items.find((m) => m.no !== start);
    await ok('maps.set', { no: target.no });
    let c = await waitMap(target.no);
    check('another map loads', c.no === target.no && c.name === target.name, JSON.stringify(c));
    await sleep(500);
    check('and gets a picture', fs.existsSync(path.join(cat.folder, `${target.no}.jpg`)));
    check('an unknown map is refused', !(await req('maps.set', { no: 987654 })).ok);
    await ok('undo');
    c = await waitMap(start);
    check('undo: the scene’s own map again', c.no === start, String(c.no));
  });

  await t.step('the map’s own settings', async () => {
    let c = await cur();
    if (c.hasSun) {
      c = await ok('maps.options', { sun: 1 });
      check('evening', c.sun === 1);
      await ok('undo');
      check('undo the sun', (await cur()).sun === 0 || (await cur()).sun === cat.current.sun);
    }
    c = await ok('maps.options', { pos: [0.5, 0, -1], rot: [0, 45, 0] });
    check('moved and turned', c.pos[0] === 0.5 && c.pos[2] === -1 && c.rot[1] === 45, JSON.stringify(c));
    await ok('undo');
    c = await cur();
    check('undo puts it back', c.pos.every((v) => v === 0) && c.rot[1] === 0, JSON.stringify(c));
  });

  await t.step('pictures of several maps, the scene’s map back after', async () => {
    const nos = cat.items.filter((m) => m.no !== start).slice(1, 3).map((m) => m.no);
    await ok('maps.picturesAll', { nos });
    let st;
    for (let i = 0; i < 120; i++) {
      await sleep(250);
      st = await ok('maps.picturesStatus');
      if (!st.running) break;
    }
    check('done', !st.running && st.done === nos.length, JSON.stringify(st));
    check('pictures made', nos.every((n) => fs.existsSync(path.join(cat.folder, `${n}.jpg`))));
    check('the scene’s map is back', (await cur()).no === start);
  });

  await t.step('backgrounds and frames', async () => {
    const b = await ok('bg.list', { kind: 'bg' });
    const before = b.current;
    t.defer(() => req('bg.set', { kind: 'bg', file: before }));
    check('backgrounds listed', Array.isArray(b.files));
    const tmp = path.join(os.tmpdir(), 'StudioEX test background.png');
    makePng(tmp);
    const added = await ok('bg.add', { kind: 'bg', path: tmp });
    const copied = path.join(added.folder, added.added);
    t.defer(() => {
      for (const f of [tmp, copied]) if (fs.existsSync(f)) fs.unlinkSync(f);
    });
    check('a picture added to UserData/bg', fs.existsSync(copied) && added.files.some((f) => f.file === added.added));
    let l = await ok('bg.set', { kind: 'bg', file: added.added });
    check('used as the background (and shown)', l.current === added.added && l.visible === true, JSON.stringify({ c: l.current, v: l.visible }));
    l = await ok('bg.set', { kind: 'bg', file: '' });
    check('none', l.current === '');
    await ok('undo');
    check('undo: back', (await ok('bg.list', { kind: 'bg' })).current === added.added);
    check('a path that isn’t in the folder is refused', !(await req('bg.set', { kind: 'bg', file: '..\\..\\abdata\\x.png' })).ok);
    check('a non-picture is refused', !(await req('bg.add', { kind: 'bg', path: path.join(os.tmpdir(), 'x.exe') })).ok);
    const fr = await ok('bg.list', { kind: 'frame' });
    if (fr.files.length) {
      const frBefore = fr.current;
      t.defer(() => req('bg.set', { kind: 'frame', file: frBefore }));
      l = await ok('bg.set', { kind: 'frame', file: fr.files[0].file });
      check('a frame', l.current === fr.files[0].file);
      await ok('undo');
      check('undo the frame', (await ok('bg.list', { kind: 'frame' })).current === frBefore);
    }
  });
}
