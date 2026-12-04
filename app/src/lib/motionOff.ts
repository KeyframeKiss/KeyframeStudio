// Characters whose Motion builder motion is switched off (a Studio clip picked on Character › Animations plays
// instead): read from the timeline the app already has, and switched back on from anywhere.
import { useMemo } from 'react';
import { call, useStore } from '../state/store';

/** The characters with a Motion folder whose keyed tracks are all muted. */
export function useMotionOff(): number[] {
  const tracks = useStore((s) => s.tracks);
  const groups = useStore((s) => s.groups);
  return useMemo(() => {
    const folders = new Set(groups.filter((g) => g.name.startsWith('Motion: ')).map((g) => g.id));
    if (!folders.size) return [];
    const byChar = new Map<number, { on: number; off: number }>();
    for (const t of tracks) {
      if (!folders.has(t.group) || !t.keys.length) continue;
      const c = byChar.get(t.oci) ?? { on: 0, off: 0 };
      if (t.enabled) c.on++;
      else c.off++;
      byChar.set(t.oci, c);
    }
    return [...byChar].filter(([, c]) => c.off > 0 && c.on === 0).map(([id]) => id);
  }, [tracks, groups]);
}

/** Switch these characters' Motion builder motion back on (each one undo step). */
export async function motionBackOn(ids: number[]) {
  for (const id of ids) await call('motion.on', { id, on: true });
}
