// Unit tests for the Motion builder's lane rules (no Studio needed): node --test tests/unit/motionLane.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeMoved, resolveOverlaps } from '../../app/src/lib/motionLane.ts';

const B = (id, start, len) => ({ id, start, len });
const layout = (blocks) => blocks.map((b) => `${b.id}@${+b.start.toFixed(3)}`).join(' ');
const noOverlap = (blocks) => {
  const s = [...blocks].sort((a, b) => a.start - b.start);
  for (let i = 1; i < s.length; i++) assert.ok(s[i].start >= s[i - 1].start + s[i - 1].len - 1e-6, `${s[i - 1].id} and ${s[i].id} overlap: ${layout(s)}`);
};

test('overlapping blocks move along to the end of the one before', () => {
  const r = resolveOverlaps([B('a', 0, 3), B('b', 2, 3), B('c', 4, 1), B('d', 10, 1)]);
  assert.equal(layout(r), 'a@0 b@3 c@6 d@10');
  noOverlap(r);
});

test('stacked on top of each other: they end up one after another', () => {
  const r = resolveOverlaps([B('a', 2, 3), B('b', 2, 3)]);
  noOverlap(r);
  assert.equal(r[0].start, 2);
  assert.equal(r[1].start, 5);
});

// a joined-up run: a 0–3, b 3–6, c 6–9, d 9–12
const run = () => [B('a', 0, 3), B('b', 3, 3), B('c', 6, 3), B('d', 9, 3)];

test('dragged onto another block, it never stacks', () => {
  for (const ripple of [true, false])
    for (let want = 0; want <= 12; want += 0.25) {
      const r = placeMoved(run(), 'b', want, ripple);
      noOverlap(r.blocks);
      assert.equal(r.blocks.length, 4);
    }
});

test('past the middle of the next block, it goes after it (ripple: no gap left)', () => {
  const r = placeMoved(run(), 'b', 4.8, true); // b's middle (6.3) is short of c's middle (7.5): it stays
  assert.equal(r.moved, false);
  const r2 = placeMoved(run(), 'b', 6.5, true); // b's middle 8 > c's middle 7.5: after c
  assert.equal(r2.moved, true);
  assert.equal(r2.after.id, 'c');
  assert.equal(layout(r2.blocks), 'a@0 c@3 b@6 d@9');
});

test('without ripple, swapping leaves the gap and pushes only what it has to', () => {
  const r = placeMoved(run(), 'b', 6.5, false);
  assert.equal(r.after.id, 'c');
  assert.equal(layout(r.blocks), 'a@0 c@6 b@9 d@12');
  noOverlap(r.blocks);
});

test('to the front: it goes first and the rest move along', () => {
  const r = placeMoved(run(), 'c', 0, true);
  assert.equal(r.after, null);
  assert.equal(layout(r.blocks), 'c@0 a@3 b@6 d@9');
});

test('dropped in a gap long enough, it stays where it was dropped', () => {
  const blocks = [B('a', 0, 2), B('b', 2, 1), B('c', 8, 2)];
  const r = placeMoved(blocks, 'b', 4, true);
  assert.equal(r.start, 4);
  assert.equal(layout(r.blocks), 'a@0 b@4 c@8');
  // pushed against the next block, it stops at it
  const r2 = placeMoved(blocks, 'b', 7.6, true);
  assert.equal(r2.start, 7);
  assert.equal(layout(r2.blocks), 'a@0 b@7 c@8');
});

test('past the end: it goes last, where it was dropped', () => {
  const r = placeMoved(run(), 'a', 14, true);
  assert.equal(r.after.id, 'd');
  assert.equal(layout(r.blocks), 'b@0 c@3 d@6 a@14');
  noOverlap(r.blocks);
});
