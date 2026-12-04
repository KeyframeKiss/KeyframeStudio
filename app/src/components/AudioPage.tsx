import { useEffect, useRef, useState } from 'react';
import { clipSpan, fadeAt, fileTimeAt, keyAt, laneRgb, loopStarts, loudest, timelineTimeAt } from '../lib/audioLanes';
import { audioName, call, listenAudio, refreshAudio, seekNow, setAudio, setAudioDelay, setAudioMix, setShowBeats, useStore, type AudioClipInfo } from '../state/store';
import { AddFile, RecordVoice, StudioSounds } from './AudioAdd';
import { AirEditor, ClipEditor, clipSummary, fxName, MixEditor, SpaceEditor, toggleSpace, useBeats } from './AudioEditors';
import { RangeNumber } from './DragNumber';
import { Help } from './Help';
import { Switch } from './LookPanel';
import { Page, Section } from './Page';

export { Secs } from './AudioEditors';

/**
 * Shoot › Audio: every clip's waveform over the timeline at the top; below, a short list (the mix, the air's sounds,
 * the clips, ways to add one) and one editor for the picked entry — the same layout as Look › Picture.
 */
export function AudioPage() {
  const status = useStore((s) => s.status);
  const clips = useStore((s) => s.audio);
  const mix = useStore((s) => s.audioMix);
  const showBeats = useStore((s) => s.showBeats);
  const [pick, setPick] = useState<string>(() => (useStore.getState().audio[0] ? `clip:${useStore.getState().audio[0].id}` : 'add:file'));
  useBeats();

  useEffect(() => {
    if (status === 'open') refreshAudio();
  }, [status]);

  const playWithAnimation = async () => {
    if (!clips.length) return;
    await listenAudio(null);
    seekNow(Math.max(0, Math.min(...clips.map((c) => c.offset))));
    call('timeline.play');
  };

  // the picked entry (a clip that's gone: the first clip, else Add)
  const [kind, rawId] = pick.split(':');
  const clipIndex = kind === 'clip' ? clips.findIndex((c) => c.id === Number(rawId)) : -1;
  const cur = kind === 'clip' && clipIndex < 0 ? (clips[0] ? `clip:${clips[0].id}` : 'add:file') : pick;
  const [ck, cid] = cur.split(':');
  const ci = ck === 'clip' ? clips.findIndex((c) => c.id === Number(cid)) : -1;
  const added = (id: number) => setPick(`clip:${id}`);

  const row = (p: { id: string; name: string; sum: string; on: boolean; lane?: number; toggle?: (v: boolean) => void; label?: string }) => (
    <div key={p.id} className={`pic-item ${cur === p.id ? 'on' : ''} ${p.on ? 'active' : ''}`}>
      <button className="pic-item-btn" aria-pressed={cur === p.id} onClick={() => setPick(p.id)}>
        {p.lane != null ? <span className="pic-dot on audio-lane-dot" style={{ background: `rgb(${laneRgb(p.lane)})`, borderColor: `rgb(${laneRgb(p.lane)})` }} /> : <span className={`pic-dot ${p.on ? 'on' : ''}`} />}
        <span className="pic-item-name">{p.name}</span>
        <small className="pic-item-sum">{p.sum}</small>
      </button>
      {p.toggle && <Switch on={p.on} onChange={p.toggle} label={p.label ?? p.name} />}
    </div>
  );
  const ducks = clips.filter((c) => c.duck && c.group !== 'voice').length;

  return (
    <Page max={1400}>
      <Section
        title="Audio"
        help="Voices, music and effects that play with the timeline (Space), are mixed into renders and are saved with the scene. They're also lanes at the top of Animate › Timeline, where you can drag them, and you can drop an audio file straight onto the timeline."
        actions={
          <>
            <label className="audio-beats-toggle" title="Beat marks on the audio lanes; keys and clips dragged on the Timeline snap to them">
              <Switch on={showBeats} onChange={setShowBeats} label="Show beats" />
              Beats
            </label>
            {clips.length > 0 && (
              <button className="btn solid" onClick={playWithAnimation} title="Move the playhead to where the first clip starts and play the timeline">
                ▶ Play with the animation
              </button>
            )}
          </>
        }
      >
        {clips.length ? <Overview /> : <div className="audio-empty">No audio yet: add a file, record a voice-over or use Studio's own sounds below, or drop a file onto Animate › Timeline where it should start.</div>}
        {clips.length > 0 && <DelayRow />}
      </Section>

      <div className="pic2">
        <nav className="pic-list" aria-label="Audio">
          <section>
            <h3 className="pic-list-group">The mix</h3>
            {row({ id: 'mix', name: 'Mix', sum: `Everything ${Math.round(mix.master * 100)}%${ducks ? ` · ${ducks} duck${ducks === 1 ? 's' : ''} under voices` : ''}`, on: true })}
            {row({ id: 'space', name: 'Sound space', sum: mix.space ? `${fxName(mix.space)} · ${Math.round(mix.spaceAmount * 100)}%` : 'Nowhere special', on: !!mix.space, toggle: toggleSpace })}
            {row({ id: 'air', name: 'Air sounds', sum: mix.air ? 'Rain, wind, fire, steam' : 'Off', on: mix.air, toggle: (air) => setAudioMix({ air }) })}
          </section>
          <section>
            <h3 className="pic-list-group">
              Clips <Help text="In the order they were added; each is a lane at the top of Animate › Timeline in the same colour. The switch: off mutes it while you work (renders still include it)." />
            </h3>
            {clips.length === 0 && <div className="lt-empty">None yet</div>}
            {clips.map((c, i) => row({ id: `clip:${c.id}`, name: audioName(c), sum: clipSummary(c), on: !c.muted, lane: i, toggle: (on) => setAudio(c.id, { muted: !on }), label: 'Plays while animating' }))}
          </section>
          <section>
            <h3 className="pic-list-group">Add</h3>
            {row({ id: 'add:file', name: 'Audio file', sum: 'WAV, MP3, OGG, FLAC, M4A…', on: false })}
            {row({ id: 'add:rec', name: 'Record a voice-over', sum: 'Speak while the animation plays', on: false })}
            {row({ id: 'add:studio', name: "Studio's sounds", sum: 'Its music and character voices', on: false })}
          </section>
        </nav>

        <section className="pic-editor" aria-label="Settings">
          {ck === 'mix' && <MixEditor />}
          {ck === 'space' && <SpaceEditor />}
          {ck === 'air' && <AirEditor />}
          {ck === 'clip' && ci >= 0 && <ClipEditor key={clips[ci].id} clip={clips[ci]} index={ci} onRemoved={() => setPick('add:file')} />}
          {cur === 'add:file' && <AddFile onAdded={added} />}
          {cur === 'add:rec' && <RecordVoice onAdded={added} />}
          {cur === 'add:studio' && <StudioSounds onAdded={added} />}
        </section>
      </div>
    </Page>
  );
}

/** This PC's output delay: Bluetooth headphones are heard late, so Studio plays the audio early to match the picture. */
function DelayRow() {
  const d = useStore((s) => s.audioDelay);
  const [ms, setMs] = useState(d.output);
  useEffect(() => setMs(d.output), [d.output]);
  const timer = useRef(0);
  const change = (v: number) => {
    setMs(v);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAudioDelay(v), 200);
  };
  return (
    <div className="audio-delay">
      <span className="audio-delay-label">
        Headphone delay
        <Help text={`If the sound comes late while the timeline plays (lips and audio out of step), set how late. Bluetooth headphones and speakers are typically 150–500 ms; wired ones need 0. Studio then plays the audio that much early, so what you hear matches the picture. Only for playing in Studio on this PC: renders always have the audio exactly in place.${d.mixer ? ` (Studio's own audio buffer adds about ${d.mixer} ms on any output.)` : ''}`} />
      </span>
      <RangeNumber value={ms} min={0} max={800} step={10} digits={0} unit=" ms" limit={[0, 2000]} label="Headphone delay" onChange={(v) => change(Math.round(v))} />
      <div className="seg">
        <button className={ms === 0 ? 'on' : ''} onClick={() => change(0)} title="Wired headphones or speakers">
          Wired
        </button>
        <button className={ms === 250 ? 'on' : ''} onClick={() => change(250)} title="A typical Bluetooth delay; fine-tune with the slider">
          Bluetooth
        </button>
      </div>
    </div>
  );
}

/** Every clip's waveform on its own row over the whole timeline, with the playhead; click or drag to move it. */
function Overview() {
  const clips = useStore((s) => s.audio);
  const peaks = useStore((s) => s.audioPeaks);
  const beats = useStore((s) => (s.showBeats ? s.audioBeats : null));
  const listen = useStore((s) => s.audioListen);
  const duration = useStore((s) => Math.max(0.1, s.tl?.duration ?? 10));
  const time = useStore((s) => s.tl?.time ?? 0);
  const ref = useRef<HTMLCanvasElement>(null);
  const rowH = clips.length > 3 ? 26 : clips.length > 1 ? 36 : 70;

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth,
      h = c.clientHeight;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    clips.forEach((clip: AudioClipInfo, li) => {
      const pk = peaks[clip.id];
      const y0 = li * rowH;
      const rgb = laneRgb(li);
      const span = clipSpan(clip);
      const x0 = (clip.offset / duration) * w,
        x1 = ((clip.offset + span) / duration) * w;
      g.fillStyle = `rgba(${rgb},${clip.muted ? 0.04 : 0.1})`;
      g.fillRect(x0, y0 + 2, Math.max(1, x1 - x0), rowH - 4);
      // where a loop starts over
      g.fillStyle = `rgba(${rgb},0.45)`;
      for (const t of loopStarts(clip)) g.fillRect(Math.round((t / duration) * w), y0 + 2, 1, rowH - 4);
      if (pk) {
        g.fillStyle = `rgba(${rgb},${clip.muted ? 0.3 : 0.9})`;
        const mid = y0 + rowH / 2,
          half = (rowH / 2 - 4) / loudest(pk);
        for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, x1); x++) {
          const tx = (x / w) * duration;
          const t0 = fileTimeAt(clip, tx) * pk.perSecond,
            t1 = fileTimeAt(clip, ((x + 1) / w) * duration) * pk.perSecond;
          let p = 0;
          for (let i = Math.max(0, Math.floor(t0)); i < Math.min(pk.peaks.length, Math.max(Math.floor(t0) + 1, Math.ceil(t1))); i++) p = Math.max(p, pk.peaks[i]);
          const a = Math.max(0.5, p * half * fadeAt(clip, tx) * Math.min(1.5, keyAt(clip.keys, tx - clip.offset)));
          g.fillRect(x, mid - a, 1, a * 2);
        }
      }
      const b = beats?.[clip.id];
      if (b) {
        g.fillStyle = `rgba(${rgb},0.7)`;
        for (const t of b.beats) g.fillRect(Math.round((t / duration) * w), y0 + rowH - 6, 1, 4);
      }
    });
  }, [clips, peaks, beats, duration, rowH]);

  const seekAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    seekNow(Math.max(0, Math.min(duration, ((e.clientX - r.left) / r.width) * duration)));
  };
  const listening = listen && clips.find((c) => c.id === listen.id);
  return (
    <div
      className="waveform"
      style={{ height: clips.length * rowH + 16 }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seekAt(e);
      }}
      onPointerMove={(e) => e.buttons & 1 && seekAt(e)}
      title="Click or drag to move the playhead"
    >
      <canvas ref={ref} />
      <span className="waveform-playhead" style={{ left: `${(time / duration) * 100}%` }} />
      {listen && listening && <span className="waveform-listen" style={{ left: `${(Math.min(duration, timelineTimeAt(listening, listen.at)) / duration) * 100}%` }} />}
      <span className="waveform-scale">
        <span>0 s</span>
        <span>{duration.toFixed(1)} s</span>
      </span>
    </div>
  );
}
