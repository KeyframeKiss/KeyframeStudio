import { bridge } from '../bridge/client';

interface DropResult {
  moved: { id: number; name: string; onto: string | null; dy: number }[];
  nothingBelow: string[];
}

/** Drop the selected items / characters onto what's below them; returns the line to show. */
export async function dropSelected(): Promise<string> {
  try {
    const r = await bridge.request<DropResult>('snap.drop', {});
    if (!r.moved.length) return r.nothingBelow.length ? `Nothing below ${r.nothingBelow[0]}` : 'Nothing to drop';
    if (r.moved.length === 1) return `Dropped ${r.moved[0].name}${r.moved[0].onto ? ` onto ${r.moved[0].onto}` : ''}`;
    return `Dropped ${r.moved.length} objects`;
  } catch (e) {
    return (e as Error).message;
  }
}
