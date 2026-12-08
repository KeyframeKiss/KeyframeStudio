// What people are told when a mod update or removal changes what works (no Studio needed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modNews, noticeText } from '../../app/src/lib/modNotices.ts';

const video = (version, status) => ({ id: 'render', label: 'Render & export (video, frames)', mod: 'VideoExport', guid: 'v', version, tested: ['1.3.0', '2.1.1'], status, reason: null });
const face = (id, version, status) => ({ id, label: id, mod: 'KKPE', guid: 'k', version, tested: ['2.22'], status, reason: null });

test('the first start says nothing about what works or was never there', () => {
  assert.deepEqual(modNews([video('2.1.1', 'ok'), face('parts', null, 'missing')], {}).notices, []);
  assert.deepEqual(modNews([video('9.0', 'untested')], {}).notices, []);
});

test('an update that breaks something: what is off, and the version that worked', () => {
  const { seen } = modNews([video('2.0', 'untested')], {});
  const [n] = modNews([video('3.0', 'off')], seen).notices;
  assert.equal(n.kind, 'off');
  assert.deepEqual(noticeText(n), { title: 'VideoExport 3.0 changed', body: 'Off: Render & export. Everything else works. Last working version: 2.0' });
  assert.match(noticeText(modNews([video('3.0', 'off')], {}).notices[0]).body, /2\.1\.1$/, 'never seen working: the newest tested');
});

test('when our own version takes over, it says so', () => {
  const [n] = modNews([{ ...video('3.0', 'off'), without: 'GIF and AVI' }], {}).notices;
  assert.equal(noticeText(n).body, 'Videos still work, without GIF and AVI. Last working version: 2.1.1');
});

test('one notice per mod, naming only what stopped', () => {
  const { notices } = modNews([face('parts', '3', 'ok'), face('shapes', '3', 'off')], {});
  assert.deepEqual(notices.map((n) => n.features), [['shapes']]);
});

test('a removed mod, and the version that worked stays remembered', () => {
  const a = modNews([video('2.1.1', 'ok')], {}).seen;
  const b = modNews([video(null, 'missing')], a);
  assert.equal(b.notices[0].kind, 'gone');
  assert.equal(modNews([video('3.0', 'off')], b.seen).notices[0].worked, '2.1.1');
});

test('an update that works but is not tested is mentioned until it is dismissed', () => {
  const a = modNews([video('2.1.1', 'ok')], {}).seen;
  const b = modNews([video('2.2', 'untested')], a);
  assert.equal(b.notices[0].kind, 'new');
  assert.equal(modNews([video('2.2', 'untested')], b.seen).notices[0].key, b.notices[0].key);
  assert.deepEqual(modNews([video('2.2', 'ok')], b.seen).notices, []);
});
