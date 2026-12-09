import { useEffect, useMemo, useState } from 'react';
import { Help } from './Help';
import { blinkKeys } from '../lib/lipsync';
import { trackFor } from '../lib/lipsyncRun';
import { LipSyncCard, SpeakersCard } from './LipSync';
import { call, displayName, editTimeline, refreshAudio, selectedCharacters, toast, useStore } from '../state/store';
import { Slider } from './CharacterPanel';


/** Lip-sync from the audio, and blinks (Animate › Face). */
export function AudioPanel() {
  const status = useStore((s) => s.status);
  const tl = useStore((s) => s.tl);
  const selection = useStore((s) => s.studioSelection);
  const nodes = useStore((s) => s.nodes);
  useStore((s) => s.showEnglish);
  const chars = useMemo(() => selectedCharacters(), [selection, nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  const who = chars.length ? displayName(nodes[chars[0]]) : '';
  const [blinkEvery, setBlinkEvery] = useState(4);

  useEffect(() => {
    if (status === 'open') refreshAudio();
  }, [status]);

  // ---------------- face helpers ----------------
  const blink = async () => {
    if (!chars.length) return toast('Select a character');
    const face = await call<{ face: { eyesOpen: number } }>('chara.get', { id: chars[0] });
    const open = face?.face.eyesOpen ?? 1;
    const keys = blinkKeys(0, tl?.duration ?? 10, blinkEvery, open, chars[0] + 1);
    const track = await trackFor(chars[0], 'characterEyesOpen');
    if (track == null) return;
    const n = await editTimeline<number>('timeline.writeKeys', { track, keys: keys.map((k) => ({ t: k.t, value: { value: k.v } })), curve: 'smooth', label: 'Auto blink' });
    if (n) toast(`${n / 4} blinks added for ${who}`);
  };

  return (
    <div className="audio-panel">
      <LipSyncCard charId={chars[0]} />
      <SpeakersCard />
      <div className="face-card">
        <div className="face-card-head">
          <strong>Blinks</strong>
          <Help text="Turn off the character's own Blink before adding blinks." />
        </div>
        <div className="cleanup-row">
          <span>Blink every (s)</span>
          <Slider value={blinkEvery} min={2} max={8} step={0.5} onChange={setBlinkEvery} />
        </div>
        <button className="btn solid wide" disabled={!chars.length} onClick={blink} title="Blinks over the whole timeline">
          Add blinks
        </button>
      </div>
    </div>
  );
}
