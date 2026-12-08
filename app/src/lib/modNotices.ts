// Telling people when a mod update (or removal) changed what works here: what's off, and the version that worked.
import type { Feature } from '../bridge/types';

/** Per mod: the version seen last, and the last one everything worked with. */
export type SeenMods = Record<string, { version: string | null; worked?: string }>;

export interface ModNotice {
  /** one per mod, version and kind: dismissed once, not shown again */
  key: string;
  /** off: changed so features stopped · gone: no longer installed · new: updated, works, not tested yet */
  kind: 'off' | 'gone' | 'new';
  mod: string;
  version: string | null;
  features: string[];
  worked?: string;
  /** it goes on without the mod, except this */
  lost?: string;
}

const short = (label: string) => label.replace(/ \(.*\)$/, '');

/** What changed since last time, and what to remember for the next. */
export function modNews(features: Feature[], seen: SeenMods): { notices: ModNotice[]; seen: SeenMods } {
  const notices: ModNotice[] = [];
  const next: SeenMods = { ...seen };
  const mods = new Map<string, Feature[]>();
  for (const f of features) mods.set(f.guid, [...(mods.get(f.guid) ?? []), f]);
  for (const [guid, list] of mods) {
    const { mod, version, tested } = list[0];
    const was = seen[guid];
    const add = (kind: ModNotice['kind'], which: Feature[], worked?: string) => notices.push({ key: `${guid}@${version}:${kind}`, kind, mod, version, features: which.map((f) => short(f.label)), worked, ...(which[0].without ? { lost: which[0].without } : {}) });
    const off = list.filter((f) => f.status === 'off');
    if (off.length) add('off', off, was?.worked && was.worked !== version ? was.worked : tested.filter((v) => v !== version).pop());
    else if (list[0].status === 'missing') {
      if (was?.worked) add('gone', list, was.worked);
    } else if (list.some((f) => f.status === 'untested') && was?.version && was.version !== version) add('new', list);
    const works = !off.length && version;
    // a mod that's new and untested keeps its notice until dismissed: the version seen stays the old one till then
    next[guid] = { version: notices.some((n) => n.key === `${guid}@${version}:new`) ? was!.version : version, worked: works ? version! : was?.worked };
  }
  return { notices, seen: next };
}

/** The notice in words: what happened, and what it means. */
export function noticeText(n: ModNotice): { title: string; body: string } {
  const what = n.features.join(', ');
  const without = `Videos still work, without ${n.lost}.`;
  if (n.lost) return { title: n.kind === 'off' ? `${n.mod} ${n.version} changed` : `${n.mod} isn't installed any more`, body: `${without}${n.worked ? ` Last working version: ${n.worked}` : ''}` };
  if (n.kind === 'off') return { title: `${n.mod} ${n.version} changed`, body: `Off: ${what}. Everything else works.${n.worked ? ` Last working version: ${n.worked}` : ''}` };
  if (n.kind === 'gone') return { title: `${n.mod} isn't installed any more`, body: `Off: ${what}. Last installed: ${n.worked}` };
  return { title: `${n.mod} updated to ${n.version}`, body: `Not tested with Keyframe Studio yet. Works so far: ${what}` };
}
