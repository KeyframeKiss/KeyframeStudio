import { useEffect, useState } from 'react';
import { bridge } from '../bridge/client';
import { displayName, useStore } from '../state/store';
import { openAnimations } from '../lib/animation';
import { listenMotion, loadSeq, seqEnd, useMotion } from '../lib/motionSeq';
import { motionBackOn, useMotionOff } from '../lib/motionOff';

interface Anime {
  name: string;
  nameEn?: string;
  speed: number;
}

/** Animate › Character animation: the selected character's Studio clip, or its motion from the Motion builder. */
export function CharacterAnimationPanel({ id }: { id: number }) {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  useStore((s) => s.showEnglish);
  const seq = useMotion((s) => s.seqs[id]);
  const [anime, setAnime] = useState<Anime | null>(null);

  useEffect(() => {
    if (status !== 'open') return;
    listenMotion();
    void loadSeq(id);
    let live = true;
    bridge
      .request<{ anime: Anime }>('chara.get', { id })
      .then((c) => live && setAnime(c.anime))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, status, revision]);

  // its Motion builder motion switched off: a Studio clip plays instead (picked on Character › Animations)
  const off = useMotionOff().includes(id);
  const built = !!seq?.blocks.length && !off;

  return (
    <div className="char-anim">
      <div className="char-anim-clip">
        <div className="char-anim-name" title={anime?.name}>
          {built ? `Motion · ${seq!.blocks.length} block${seq!.blocks.length > 1 ? 's' : ''}` : anime ? displayName(anime) : '…'}
          <span className="char-anim-state">
            {built
              ? `Motion builder, ${seqEnd(seq!).toFixed(2)} s`
              : off
                ? 'Studio clip, playing · its Motion builder motion is off'
                : anime && anime.speed > 0.001
                  ? 'Studio clip, playing'
                  : 'Studio clip'}
          </span>
        </div>
        {off ? (
          <button className="btn small solid" disabled={status !== 'open'} onClick={() => void motionBackOn([id])} title="Switch the Motion builder's motion back on (Ctrl+Z switches it off again)">
            Use the motion
          </button>
        ) : (
          !built && (
            <button className="btn small solid" disabled={status !== 'open'} onClick={() => openAnimations([id])} title="Pick another Studio animation for this character">
              Change…
            </button>
          )
        )}
      </div>
    </div>
  );
}
