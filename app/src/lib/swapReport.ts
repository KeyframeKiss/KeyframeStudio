import { boneLabel } from './boneNames.ts';

export interface SwapLost {
  kind: string; // track | bone | attachment
  name: string;
}

const KINDS: [string, string, string][] = [
  ['track', 'track', 'tracks'],
  ['bone', 'bone edit', 'bone edits'],
  ['attachment', 'attachment', 'attachments'],
];

/** What a character swap couldn't place, e.g. "16 tracks (Toes (right), …)". */
export function swapLost(lost: SwapLost[]): string {
  return KINDS.flatMap(([kind, one, many]) => {
    const of = lost.filter((l) => l.kind === kind);
    if (!of.length) return [];
    // a track is named after its joint: "GO Rotation (cf_j_hand_L)"
    const names = [...new Set(of.map((l) => boneLabel(/\((c[fm]_[^)]+)\)/i.exec(l.name)?.[1] ?? l.name)))];
    return [`${of.length} ${of.length > 1 ? many : one} (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''})`];
  }).join(', ');
}
