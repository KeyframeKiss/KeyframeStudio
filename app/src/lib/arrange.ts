import { create } from 'zustand';
import { bridge } from '../bridge/client';
import { toast } from '../state/store';

type V3 = [number, number, number];
export type Part = 'pos' | 'rot' | 'scale';

interface Copied {
  name: string;
  pos: V3 | null;
  rot: V3 | null;
  scale: V3 | null;
}

/** The copied place, turn (both in the world) and size: kept until the next copy, across scenes. */
export const useCopied = create<{ copied: Copied | null }>(() => ({ copied: null }));

async function run<T>(method: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    return await bridge.request<T>(method, args);
  } catch (e) {
    toast((e as Error).message, 'error');
    return null;
  }
}

export async function copyTransform(id: number | undefined) {
  if (id == null) return toast('Select an object first', 'info');
  const copied = await run<Copied>('arrange.copy', { id });
  if (!copied) return;
  useCopied.setState({ copied });
  toast(`Copied from ${copied.name}`, 'info');
}

export async function pasteTransform(ids: number[], parts: Part[]) {
  const { copied } = useCopied.getState();
  if (!ids.length) return toast('Select an object first', 'info');
  if (!copied) return toast('Copy an object first', 'info');
  const args: Record<string, unknown> = { ids };
  for (const p of parts) if (copied[p]) args[p] = copied[p];
  await run('arrange.paste', args);
}

/** Line objects up with the first one, along a world axis. */
export const alignTo = (ids: number[], axis: number, to: 'min' | 'mid' | 'max') => run('arrange.align', { ids, axis, to });

/** Evenly between the outer two, or `gap` metres apart. */
export function spaceOut(ids: number[], gap?: number) {
  const least = gap == null ? 3 : 2;
  if (ids.length < least) return toast(`Select ${least} or more objects`, 'info');
  return run('arrange.space', gap == null ? { ids } : { ids, gap });
}
