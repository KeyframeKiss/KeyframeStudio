import { bridge } from '../bridge/client';
import type { SceneMod } from './translate';

// The mods the open scene uses (Sideloader's zipmods), and the ones it needed that aren't installed: shown in
// Library › Scene check and packed into scene packages as "Mods needed.txt".

export interface ModUse {
  /** the object (-1: the scene itself: map, filter, music) */
  id: number;
  name: string;
  /** what of it: "Item", "Hair", "Top (outfit 2)"… */
  parts: string[];
}
export interface UsedMod {
  guid: string;
  name: string | null;
  version: string | null;
  author: string | null;
  website: string | null;
  file: string | null;
  uses: ModUse[];
}
export interface HeardMod {
  guid: string | null;
  name: string | null;
  website: string | null;
}
export interface ModsUsed {
  sideloader: boolean;
  mods: UsedMod[];
  missing: HeardMod[];
  outdated: HeardMod[];
}

export function fetchMods(): Promise<ModsUsed> {
  return bridge.request<ModsUsed>('mods.used', {}, 30000);
}

/** For a scene package: what's used, then what was already missing here. */
export function packMods(m: ModsUsed): SceneMod[] {
  const out: SceneMod[] = m.mods.map((x) => ({ guid: x.guid, name: x.name ?? x.guid, version: x.version ?? undefined, author: x.author ?? undefined, website: x.website ?? undefined, file: x.file ?? undefined }));
  const seen = new Set(out.map((x) => x.guid.toLowerCase()));
  for (const h of [...m.missing, ...m.outdated])
    if (!h.guid || !seen.has(h.guid.toLowerCase())) out.push({ guid: h.guid ?? '', name: h.name ?? h.guid ?? '', website: h.website ?? undefined, missing: true });
  return out;
}

/** A web address worth offering as a link (http or https). */
export function webLink(u: string | null | undefined): string | null {
  if (!u) return null;
  const s = u.trim();
  if (/^www\./i.test(s)) return `https://${s}`;
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : null;
}

export function openWeb(u: string) {
  const link = webLink(u);
  if (!link) return;
  if (window.studioEx?.openUrl) void window.studioEx.openUrl(link);
  else window.open(link, '_blank', 'noopener');
}

/** One mod per line for the clipboard: name, version, GUID and website. */
export function modsAsText(list: { guid?: string | null; name?: string | null; version?: string | null; website?: string | null }[]): string {
  return list
    .map((m) => [m.name || m.guid, m.version && `v${m.version.replace(/^v/i, '')}`, m.guid && m.guid !== m.name && `(${m.guid})`, m.website].filter(Boolean).join(' '))
    .join('\n');
}
