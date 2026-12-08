// Gliding timeline views (no Studio needed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Glide, viewBetween } from '../../app/src/lib/feel.ts';

const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what ?? ''} ${a} ≠ ${b}`);

test('zooming around a point keeps that point still the whole way', () => {
  const a = { t0: 2, pps: 80 };
  const at = 5; // the time under the pointer
  const x = (at - a.t0) * a.pps;
  const b = { pps: 200, t0: at - x / 200 };
  for (const p of [0, 0.2, 0.5, 0.9, 1]) {
    const v = viewBetween(a, b, p);
    near((at - v.t0) * v.pps, x, `p ${p}`);
  }
});

test('a pan without zooming goes straight there, and values move along', () => {
  const v = viewBetween({ t0: 0, pps: 50, yMin: 0, yMax: 1 }, { t0: 4, pps: 50, yMin: -1, yMax: 3 }, 0.5);
  assert.deepEqual(v, { t0: 2, pps: 50, yMin: -0.5, yMax: 2 });
});

test('a glide ends exactly where it was sent; the next step starts from there', () => {
  const g = new Glide();
  const view = { t0: 0, pps: 50 };
  g.to(view, { t0: 1, pps: 100 });
  assert.equal(view.pps, 50, 'not yet');
  assert.deepEqual(g.target(view), { t0: 1, pps: 100 });
  g.step(view, performance.now() + 1000);
  assert.deepEqual(view, { t0: 1, pps: 100 });
  assert.equal(g.on, false);
});

test('moving the view by hand stops it', () => {
  const g = new Glide();
  const view = { t0: 0, pps: 50 };
  g.to(view, { t0: 1, pps: 100 });
  g.stop();
  g.step(view, performance.now() + 1000);
  assert.deepEqual(view, { t0: 0, pps: 50 });
});
