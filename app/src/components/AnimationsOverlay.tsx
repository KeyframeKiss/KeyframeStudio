import { useEffect, useState } from 'react';
import { bridge } from '../bridge/client';
import { displayName, useStore } from '../state/store';
import { applyAnimation, cancelAudition } from '../lib/animation';
import { AnimationBrowser } from './AnimationBrowser';

/** The animation browser as a window over everything (opened from Ctrl+K, the scene list, the dope sheet). */
export function AnimationsOverlay() {
  const ids = useStore((s) => s.animBrowserFor);
  const nodes = useStore((s) => s.nodes);
  const [current, setCurrent] = useState({ group: -1, category: -1, no: -1 });
  const load = () => {
    if (!ids?.length) return;
    bridge
      .request<{ anime: { group: number; category: number; no: number } }>('chara.get', { id: ids[0] })
      .then((c) => setCurrent(c.anime))
      .catch(() => {});
  };
  useEffect(load, [ids?.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ids?.length) return null;
  const who = ids.map((id) => displayName(nodes[id])).join(', ');
  return (
    <AnimationBrowser
      current={current}
      title={`Animation for ${who}`}
      who={who}
      onClose={() => useStore.setState({ animBrowserFor: null })}
      onPick={async (g, c, n) => {
        if (await applyAnimation(ids, g, c, n)) setCurrent({ group: g, category: c, no: n });
      }}
      audition={{
        play: async (g, c, n, id, first) => {
          if (await applyAnimation(ids, g, c, n, { audition: id, quiet: !first })) setCurrent({ group: g, category: c, no: n });
        },
        cancel: async (id) => {
          await cancelAudition(id);
          load();
        },
      }}
    />
  );
}
