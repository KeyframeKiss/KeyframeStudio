import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const name = 'Video without VideoExport (runs only when it is missing or changed)';

export default async function (t) {
  t.needs('timeline');
  const { ok, req, check, sleep } = t;
  const hello = await ok('hello');
  const f = hello.features.find((x) => x.id === 'render');
  if (f.status === 'ok' || f.status === 'untested') {
    const s = await ok('render.status');
    check('VideoExport works: it is used', s.standalone === false && !f.without);
    return;
  }
  await t.loadSample();
  check('the report says what is lost', f.without === 'GIF and AVI', JSON.stringify(f));
  let s = await ok('render.status');
  check('MP4 and WEBM, no image files', s.standalone && s.formats.join() === 'MP4,WEBM' && s.settings.autoEncode && s.settings.deleteFrames === null, JSON.stringify(s));
  const gif = await req('render.set', { format: 'GIF' });
  check('GIF says what it needs', !gif.ok && /needs VideoExport/.test(gif.error), JSON.stringify(gif));
  check('the capture info still answers', (await ok('render.capture')).screencap === -1);

  const made = [];
  t.defer(() => made.forEach((x) => fs.rmSync(x, { force: true })));
  const finish = async () => {
    let q;
    for (let i = 0; i < 300; i++) {
      q = await ok('render.queueStatus');
      if (!q.running) break;
      await sleep(100);
    }
    made.push(...(q.files ?? []));
    return q;
  };
  const ffmpeg = ['ffmpeg-64.exe', 'ffmpeg.exe'].map((x) => path.join(path.dirname(t.paths.userData), 'BepInEx', 'plugins', 'VideoExport', 'ffmpeg', x)).find((x) => fs.existsSync(x)) ?? 'ffmpeg';
  const look = (file) => {
    const text = spawnSync(ffmpeg, ['-hide_banner', '-i', file, '-map', '0:v', '-f', 'null', '-'], { encoding: 'utf8' }).stderr ?? '';
    return { frames: Number([...text.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1] ?? 0), text };
  };

  for (const [format, codec] of [['MP4', /h264/], ['WEBM', /vp9/]])
    await t.step(format, async () => {
      // "image files" picked earlier doesn't matter: there is only straight to video
      await ok('render.set', { frames: 'files', format, fps: 20, limit: 'Seconds', limitNumber: 1, autoEncode: false, resize: true, width: 320, height: 180, warm: 'off' });
      await ok('timeline.seek', { t: 0 });
      await ok('render.start', {});
      const q = await finish();
      const v = q.files?.length ? look(q.files[0]) : { frames: 0, text: '' };
      check('one video: 20 frames at 320×180', !q.error && q.files?.length === 1 && v.frames === 20 && /320x180/.test(v.text) && codec.test(v.text), `${JSON.stringify(q)} ${v.frames}`);
    });

  await t.step('sizes in one go, and the settings come back', async () => {
    await ok('render.set', { format: 'MP4', limitNumber: 0.5 });
    await ok('render.start', { versions: [{ label: 'Wide', width: 320, height: 180 }, { label: 'Tall', width: 180, height: 320 }] });
    const q = await finish();
    const sizes = (q.files ?? []).map((x) => /(\d{3})x(\d{3})/.exec(look(x).text)?.[0]);
    check('both made, each in its shape', !q.error && sizes.join() === '320x180,180x320', JSON.stringify({ q, sizes }));
    s = await ok('render.status');
    check('size and length as before', s.settings.width === 320 && s.settings.height === 180 && s.settings.limit === 'Seconds' && s.settings.limitNumber === 0.5 && !s.recording && !s.encoding, JSON.stringify(s.settings));
  });

  await t.step('stop partway', async () => {
    await ok('render.set', { limitNumber: 6 });
    await ok('render.start', {});
    await sleep(400);
    await ok('render.queueCancel');
    await ok('render.stop');
    const q = await finish();
    check('stopped, no video', !q.running && !(q.files ?? []).length, JSON.stringify(q));
    await ok('render.set', { frames: 'direct', limit: 'Timeline', limitNumber: 1 });
  });
}
