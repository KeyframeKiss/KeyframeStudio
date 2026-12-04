import { displayName, useStore } from '../../state/store';
import { motionBackOn, useMotionOff } from '../../lib/motionOff';
import { Icon } from '../Icon';

const WHY =
  "The Motion builder's motion is switched off: a Studio clip picked on Character › Animations plays in its place, or its tracks were muted on the timeline. The motion is kept; it plays again once it's switched back on.";

/**
 * Wherever you are: a character's Motion builder motion is switched off because a Studio clip plays instead, with the
 * way back. `only` narrows it to some characters (the Motion builder's lane); `compact` for a toolbar.
 */
export function MotionOffChip({ only, compact }: { only?: number[]; compact?: boolean }) {
  const status = useStore((s) => s.status);
  const nodes = useStore((s) => s.nodes);
  useStore((s) => s.showEnglish);
  const all = useMotionOff();
  const ids = all.filter((id) => nodes[id] && (!only || only.includes(id)));
  if (status !== 'open' || !ids.length) return null;
  const text =
    ids.length === 1
      ? compact
        ? 'This motion is switched off'
        : `${displayName(nodes[ids[0]])}'s motion is off`
      : `${ids.length} characters' motion is off`;
  return (
    <span className="cam-takeover motion-off" title={WHY}>
      <Icon name="animate" size={12} />
      {text}
      <button className="btn small solid" onClick={() => void motionBackOn(ids)} title="Switch the Motion builder's motion back on (Ctrl+Z switches it off again)">
        {ids.length === 1 ? 'Use the motion' : 'Use their motion'}
      </button>
    </span>
  );
}
