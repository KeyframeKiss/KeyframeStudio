import { liveTime, refreshTimeline, toast, useStore } from '../state/store';
import { bridge } from '../bridge/client';
import type { PosingTrack } from '../lib/posingTracks';
import { Icon } from './Icon';

/** ◆ beside a value on Character › Posing: adds its Timeline track the first time, and keys the value at the playhead. */
export function KeyBtn({ id, ids, track, label }: { id: number; ids?: number[]; track: PosingTrack | null; label: string }) {
  const hasTimeline = useStore((s) => !!s.tl);
  if (!track || !hasTimeline) return null;
  const key = async () => {
    try {
      for (const oci of ids ?? [id]) await bridge.request('timeline.addTrack', { ...track, oci, keyAt: liveTime() });
      await refreshTimeline();
      toast(`Keyed ${label}`, 'done');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <button className="btn icon posing-key" title={`Key ${label}`} onClick={key}>
      <Icon name="key" size={12} />
    </button>
  );
}
