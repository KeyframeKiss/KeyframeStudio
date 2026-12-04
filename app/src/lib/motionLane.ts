// The Motion builder's lane rules: one block at a time, in order (no stacking). Pure, so tests/unit can check it.

/** Just what the lane rules need of a block. */
export interface LaneBlock {
  id: string;
  start: number;
  len: number;
}
const end = (b: LaneBlock) => b.start + b.len;
const EPS = 1e-6;

/** A lane holds one block at a time: in start order, any block that would overlap the one before moves to its end. */
export function resolveOverlaps<B extends LaneBlock>(blocks: B[]): B[] {
  const sorted = [...blocks].sort((a, b) => a.start - b.start);
  let last = 0;
  return sorted.map((b) => {
    const start = b.start < last - EPS ? last : b.start;
    last = start + b.len;
    return start === b.start ? b : { ...b, start };
  });
}

/**
 * A block dragged to start at `want`: where it lands and how the lane looks with it. Past the middle of another block it
 * goes on that block's other side. Dropped in a gap that's long enough, it stays where it's dropped (kept inside the
 * gap); otherwise it goes right after the block before, and the blocks after it move along. With `ripple`, taking it
 * out of a joined-up run closes the gap it leaves.
 */
export function placeMoved<B extends LaneBlock>(all: B[], id: string, want: number, ripple: boolean) {
  const order = [...all].sort((a, b) => a.start - b.start);
  const own = order.findIndex((x) => x.id === id);
  const o = order[own];
  const others = order.filter((x) => x.id !== id);
  const mid = Math.max(0, want) + o.len / 2;
  const index = others.filter((x) => x.start + x.len / 2 < mid).length;
  const moved = index !== own;
  let lane = others;
  const after = others[own];
  if (moved && ripple && after && Math.abs(after.start - end(o)) < 1e-3) lane = others.map((x) => (x.start >= end(o) - 1e-3 ? { ...x, start: x.start - o.len } : x));
  const prev = lane[index - 1];
  const next = lane[index];
  const lo = prev ? end(prev) : 0;
  const w = Math.max(0, want);
  const start = !next ? Math.max(lo, w) : next.start - lo >= o.len - EPS ? Math.min(next.start - o.len, Math.max(lo, w)) : lo;
  const placed = { ...o, start };
  return { blocks: resolveOverlaps([...lane.slice(0, index), placed, ...lane.slice(index)]), start, index, moved, after: index > 0 ? others[index - 1] : null };
}
