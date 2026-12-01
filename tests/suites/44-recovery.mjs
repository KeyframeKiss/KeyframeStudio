import fs from 'node:fs';
import path from 'node:path';

export const name = 'Crash recovery: the open scene backed up while it has changes, the backup opens as a scene';

export default async function (t) {
  const { ok, check, sleep } = t;
  if (!t.hello.commands.includes('recovery.state')) t.skip('bridge without crash recovery');
  const { scene } = await t.loadSample();

  const st0 = await ok('recovery.state');
  check('backs up every few minutes (10 unless set otherwise)', typeof st0.minutes === 'number' && st0.minutes >= 0, String(st0.minutes));
  check('a freshly loaded scene has nothing to back up yet', st0.last == null, String(st0.last));

  // a backup now (as if the minutes had passed)
  const made = await ok('recovery.backupNow');
  t.defer(async () => fs.rmSync(made, { force: true }));
  check('written to UserData/StudioEX/recovery', typeof made === 'string' && /[\\/]StudioEX[\\/]recovery[\\/][^\\/]+\.png$/.test(made) && fs.existsSync(made), made);
  check('a whole scene file (Studio picture + scene data)', fs.statSync(made).size > 20000, String(fs.statSync(made).size));
  const st1 = await ok('recovery.state');
  check('kept as the backup to offer if Studio closes now', st1.last === made, JSON.stringify(st1));
  const file = (await ok('scene.get')).fileName ?? null;
  check("the open scene's own file name is unchanged", !file || !/recovery/i.test(file), String(file));
  const backups = fs.readdirSync(path.dirname(made)).filter((f) => f.endsWith('.png'));
  check('only the newest few are kept', backups.length <= 5, String(backups.length));

  await t.step('the backup opens as the same scene', async () => {
    await ok('scene.load', { path: made });
    let s;
    for (let i = 0; i < 30; i++) {
      await sleep(1000);
      s = await ok('scene.get');
      if (s.nodes.length) break;
    }
    await sleep(1000);
    check('same objects as the scene it came from', s.nodes.length === scene.nodes.length, `${scene.nodes.length} → ${s.nodes.length}`);
    check('loading another scene clears the backup on record', (await ok('recovery.state')).last == null);
  });
}
