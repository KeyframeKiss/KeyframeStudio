import { useEffect, useState } from 'react';
import type { Feature } from '../bridge/types';
import { modNews, noticeText, type ModNotice, type SeenMods } from '../lib/modNotices';
import { lsSet, openLibrary, useStore } from '../state/store';
import { Icon } from './Icon';

const read = <T,>(key: string, none: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') as T;
  } catch {
    return none;
  }
};

/** Says it once when a mod was updated or removed and something here stopped working (or hasn't been tested). */
export function ModNotices() {
  const hello = useStore((s) => (s.status === 'open' ? s.hello : null));
  const [notices, setNotices] = useState<ModNotice[]>([]);
  useEffect(() => {
    if (!hello?.features?.length) return setNotices([]);
    // per game folder: another install has its own mods
    const key = `kf.mods.${hello.paths?.game ?? ''}`;
    const { notices, seen } = modNews(hello.features, read<SeenMods>(key, {}));
    lsSet(key, JSON.stringify(seen));
    const told = new Set(read<string[]>('kf.modsTold', []));
    setNotices(notices.filter((n) => !told.has(n.key)));
  }, [hello]);
  const n = notices[0];
  if (!n) return null;
  const { title, body } = noticeText(n);
  const done = () => {
    lsSet('kf.modsTold', JSON.stringify([...read<string[]>('kf.modsTold', []), n.key].slice(-200)));
    setNotices((l) => l.slice(1));
  };
  return (
    <div className="toast notice" role="status">
      <div>
        <b>{title}.</b> {body}
      </div>
      <div className="toast-actions">
        <button className="btn primary" onClick={done}>
          OK
        </button>
        <button
          className="btn solid"
          onClick={() => {
            done();
            openLibrary('about');
          }}
        >
          Details
        </button>
      </div>
    </div>
  );
}

/** In the header for as long as a mod update keeps something off. */
export function ModsOff() {
  const off = useStore((s) => (s.status === 'open' ? s.hello?.features : undefined))?.filter((f: Feature) => f.status === 'off' && !f.without) ?? [];
  if (!off.length) return null;
  const mods = [...new Set(off.map((f) => f.mod))];
  return (
    <button className="hdr-notice warn" onClick={() => openLibrary('about')} title={off.map((f) => `Off: ${f.label}`).join('\n')}>
      <Icon name="plug" size={13} />
      {mods.length === 1 ? `${mods[0]} changed` : `${mods.length} mods changed`}
    </button>
  );
}
