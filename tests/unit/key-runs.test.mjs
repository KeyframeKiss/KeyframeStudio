// The dope sheet's zoom levels: dense keys become bars, keys on their own stay keys (no Studio needed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { denseRuns, dragSpan, keyRadius, lanes, nearestAt, runOf, sameSel } from '../../app/src/lib/keyRuns.ts';

test('dense stretches are runs, keys on their own are not', () => {
  const ts = [0, 1, 1.01, 1.02, 1.03, 1.04, 1.05, 2, 3, 3.01, 3.02];
  assert.deepEqual(denseRuns(ts, 0.02), [1, 6]);
  assert.deepEqual(denseRuns(ts, 5), [0, 10], 'zoomed out: all one bar');
  assert.deepEqual(denseRuns(ts, 0.001), []);
  assert.deepEqual(denseRuns([], 1), []);
});

test('which run a key is in', () => {
  const runs = [1, 6, 9, 20, 30, 40];
  assert.deepEqual([0, 1, 6, 7, 9, 35, 41].map((i) => runOf(runs, i)), [-1, 0, 0, -1, 2, 4, -1]);
});

test('a bar splits where the selection does', () => {
  const f = [0, 0, 1, 1, 1, 0, 0];
  assert.deepEqual(sameSel(f, 0, 6, 3), [2, 4]);
  assert.deepEqual(sameSel(f, 0, 6, 0), [0, 1]);
  assert.deepEqual(sameSel(null, 0, 6, 3), [0, 6]);
});

test('nearest key, key size', () => {
  assert.deepEqual([-1, 0.4, 0.6, 9].map((t) => nearestAt([0, 1, 2], t)), [0, 0, 1, 2]);
  assert.deepEqual([2, 8, 100].map((px) => keyRadius(px, 5.5)), [3, 4, 5.5]);
});

test('overlapping edits get their own rows', () => {
  const e = (start, end) => ({ start, end });
  assert.deepEqual(lanes([e(2, 3), e(0, 1), e(0.5, 2.5), e(1, 2)]).map((l) => l.map((x) => x.start)), [[0, 1, 2], [0.5]]);
});

test('dragging an edit', () => {
  const e = { start: 1, end: 2, in: 0.25, out: 0.25 };
  assert.deepEqual(dragSpan(e, 'move', -5, 10), { start: 0, end: 1, in: 0.25, out: 0.25 });
  assert.deepEqual(dragSpan(e, 'end', 99, 10).end, 10);
  assert.deepEqual(dragSpan(e, 'in', 9, 10).in, 0.75);
  const short = dragSpan(e, 'end', -0.75, 10);
  assert.ok(Math.abs(short.in - 0.125) < 1e-9 && Math.abs(short.out - 0.125) < 1e-9);
});
