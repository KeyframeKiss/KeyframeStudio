import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { bridge } from '../bridge/client';
import { clipSpan, fileTimeAt, GROUPS, keyAt, laneRgb, loudest } from '../lib/audioLanes';
import {
  audioName,
  call,
  crossfadeAudio,
  displayName,
  duplicateAudio,
  editTimeline,
  evenOutAudio,
  listenAir,
  listenAudio,
  liveTime,
  refreshTimeline,
  loadBeats,
  pickAudio,
  removeAudio,
  setAudio,
  setAudioLive,
  setAudioMix,
  setAudioMixLive,
  setShowBeats,
  showTab,
  splitAudio,
  toast,
  useStore,
  type AudioBeats,
  type AudioClipInfo,
  type AudioMix,
  type AudioPatch,
} from '../state/store';
import { DragNumber } from './DragNumber';
import { Chips, EditorHead, Group, NumRow, SwitchCard } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { Switch } from './LookPanel';

/** A seconds box: drag to scrub (one change per drag), or click and type (commits on Enter or leaving the box). */
export function Secs({ value, onCommit, title, min = 0 }: { value: number; onCommit: (v: number) => void; title?: string; min?: number }) {
  return <DragNumber value={value} step={0.01} digits={2} unit=" s" min={min} width={84} title={title ? `${title} · drag sideways to change, click to type` : undefined} onCommit={(v) => Math.abs(v - value) > 1e-4 && onCommit(Math.max(min, v))} />;
}


const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * The sound effects, as the bridge has them: where a sound seems to be, or (`through`) what it comes through.
 * `flat`: no size (no reverb or echo to make bigger).
 */
export const SOUND_FX: { id: string; label: string; help: string; flat?: boolean; through?: boolean }[] = [
  { id: 'underwater', label: 'Underwater', help: 'Muffled and wobbling, as heard under water' },
  { id: 'tunnel', label: 'Tunnel', help: 'A ringing, fluttering echo off close hard walls' },
  { id: 'cave', label: 'Cave', help: 'A long, dark reverb with far-off echoes' },
  { id: 'room', label: 'Small room', help: 'A short, soft reverb' },
  { id: 'bathroom', label: 'Bathroom', help: 'A bright reverb off tiles' },
  { id: 'hall', label: 'Big hall', help: 'A long, open reverb' },
  { id: 'church', label: 'Church', help: 'A very long reverb, the sound far into it' },
  { id: 'wall', label: 'Behind a wall', help: 'Muffled, from the next room' },
  { id: 'far', label: 'Far away', help: 'Thin and distant, with a faint echo' },
  { id: 'canyon', label: 'Echo', help: 'Clear repeats, as across a valley' },
  { id: 'phone', label: 'Phone', help: 'Thin and a little crunchy, through a phone', flat: true, through: true },
  { id: 'radio', label: 'Radio', help: 'Through a small speaker', flat: true, through: true },
  { id: 'megaphone', label: 'Megaphone', help: 'Loud, harsh and thin', through: true },
  { id: 'dream', label: 'Dream', help: 'Washed out, floating and wobbling' },
];
export const fxName = (id: string) => SOUND_FX.find((x) => x.id === id)?.label ?? '';
const FX_PLACES = SOUND_FX.filter((x) => !x.through);
const FX_THROUGH = SOUND_FX.filter((x) => x.through);

/**
 * Pick an effect (somewhere it's heard, or something it comes through: one or the other), then how much of it, its
 * size and its tone (the same rows for a clip and for the scene's space).
 */
function FxRows(p: { kind: string; amount: number; size: number; tone: number; none: string; onPick: (kind: string) => void; onLive: (v: { amount?: number; size?: number; tone?: number }) => void; onReset: (v: { size?: number; tone?: number }) => void; amountTools?: ReactNode }) {
  return (
    <>
      <div className="fx-row">
        <label>
          Somewhere
          <Help text="As if it were heard there: under water, in a tunnel or a cave, a room, a hall, behind a wall, far away." />
        </label>
        <Chips list={[{ id: '', label: p.none, help: 'No effect' }, ...FX_PLACES]} value={p.kind} onPick={p.onPick} />
        <span className="fx-tools" />
      </div>
      <div className="fx-row">
        <label>
          Through
          <Help text="As if it came through something: a phone, a radio, a megaphone. Picking one here replaces a place above." />
        </label>
        <Chips list={FX_THROUGH} value={p.kind} onPick={p.onPick} />
        <span className="fx-tools" />
      </div>
      {p.kind && (
        <>
          <NumRow label="Amount" help="How much of the effect: 100% is all of it, lower blends it with the sound as it is." value={Math.round(p.amount * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => p.onLive({ amount: v / 100 })} tools={p.amountTools} />
          {!SOUND_FX.find((x) => x.id === p.kind)?.flat && (
          <NumRow
            label="Size"
            help="Smaller or bigger: shorter or longer reverb and echoes. 50% is the effect as it comes."
            value={Math.round(p.size * 100)}
            min={0}
            max={100}
            step={1}
            digits={0}
            unit="%"
            onChange={(v) => p.onLive({ size: v / 100 })}
            tools={
              Math.abs(p.size - 0.5) > 0.005 ? (
                <button className="btn small solid" onClick={() => p.onReset({ size: 0.5 })} title="As the effect comes">
                  Reset
                </button>
              ) : undefined
            }
          />
          )}
          <NumRow
            label={`Tone · ${Math.abs(p.tone) < 0.02 ? 'as it is' : p.tone < 0 ? 'darker' : 'brighter'}`}
            help="Darker (duller, more muffled) or brighter (clearer, more top)."
            value={Math.round(p.tone * 100)}
            min={-100}
            max={100}
            step={1}
            digits={0}
            onChange={(v) => p.onLive({ tone: Math.abs(v) < 3 ? 0 : v / 100 })}
            tools={
              Math.abs(p.tone) > 0.005 ? (
                <button className="btn small solid" onClick={() => p.onReset({ tone: 0 })} title="As the effect comes">
                  Reset
                </button>
              ) : undefined
            }
          />
        </>
      )}
    </>
  );
}
const balanceLabel = (p: number) => (Math.abs(p) < 0.01 ? 'Centre' : `${p < 0 ? 'L' : 'R'} ${Math.round(Math.abs(p) * 100)}`);
const PARTS = [
  { v: 'mouth', label: 'Mouth' },
  { v: 'head', label: 'Head' },
  { v: 'hips', label: 'Hips' },
  { v: 'handR', label: 'Right hand' },
  { v: 'handL', label: 'Left hand' },
];

/** What a clip is doing, for the list: its group, where it plays, and what's special about it. */
export function clipSummary(c: AudioClipInfo) {
  const g = GROUPS.find((x) => x.id === c.group)?.label ?? 'Voice';
  const span = clipSpan(c);
  const bits = [g, `${c.offset.toFixed(1)}–${(c.offset + span).toFixed(1)} s`];
  if (c.loopFor > 0) bits.push('repeats');
  if (c.follow >= 0) bits.push(c.followName ? `from ${c.followName}` : 'placed');
  if (c.fx) bits.push(fxName(c.fx));
  if (c.muted) bits.push('muted');
  return bits.join(' · ');
}

// ================================================================== one clip

/** One clip: when it plays, how it sounds, its volume over time, where it comes from, and what it can drive. */
export function ClipEditor({ clip: c, index, onRemoved }: { clip: AudioClipInfo; index: number; onRemoved: () => void }) {
  const listen = useStore((s) => (s.audioListen?.id === c.id ? s.audioListen.at : null));
  const tlDuration = useStore((s) => s.tl?.duration ?? 10);
  const nodes = useStore((s) => s.nodes);
  const clips = useStore((s) => s.audio);
  const showBeats = useStore((s) => s.showBeats);
  const beats = useStore((s) => s.audioBeats[c.id]);
  const span = clipSpan(c);
  const end = c.offset + span;
  const set = (patch: AudioPatch) => setAudio(c.id, patch);
  const live = (patch: AudioPatch) => setAudioLive(c.id, patch);
  const now = () => Math.round(liveTime() * 1000) / 1000;
  const targets = Object.values(nodes).filter((n) => n.type === 'Char' || n.type === 'Item' || n.type === 'Folder');
  const followed = nodes[c.follow];
  const overlapsNext = clips.some((o) => o.id !== c.id && o.offset > c.offset + 0.01 && o.offset < end - 0.01);
  const remove = async () => {
    await removeAudio(c.id);
    onRemoved();
    toast(`Removed “${audioName(c)}”. Ctrl+Z brings it back`);
  };

  return (
    <>
      <EditorHead
        title={<ClipName clip={c} index={index} />}
        sub={`${GROUPS.find((g) => g.id === c.group)?.label ?? 'Voice'} · plays ${c.offset.toFixed(2)}–${end.toFixed(2)} s${c.studio ? ' · one of Studio’s own sounds' : ''}`}
        help="Plays with the timeline (Space) and in renders; saved with the scene. Everything here can be undone (Ctrl+Z). The same clip is a lane at the top of Animate › Timeline: drag it there, right-click it for these tools."
      >
        <button className={`btn small ${listen != null ? 'on' : 'solid'}`} onClick={() => listenAudio(listen != null ? null : c.id, c.trimIn)} title="Studio plays this clip by itself, as it will sound (the animation doesn't move)">
          {listen != null ? `■ ${Math.max(0, (listen - c.trimIn) / c.speed).toFixed(1)} s` : '▶ Listen'}
        </button>
        <button className="btn small solid" onClick={() => splitAudio(c.id)} title="Cut it in two at the playhead (each half keeps its side's fades and volume keys)">
          Split
        </button>
        <button className="btn small solid" onClick={() => duplicateAudio(c.id)} title="A copy right after this one">
          Duplicate
        </button>
        {overlapsNext && (
          <button className="btn small solid" onClick={() => crossfadeAudio(c.id)} title="Fade this one out while the clip that starts during it fades in, over their overlap">
            Crossfade
          </button>
        )}
        {!c.studio && window.studioEx?.openAudio && (
          <button className="btn small solid" onClick={() => pickAudio(0, c.id)} title="Swap this clip's file, keeping where it starts and its name">
            Replace…
          </button>
        )}
        <button className="btn icon danger" onClick={remove} title="Remove this clip from the scene (Ctrl+Z brings it back)" aria-label="Remove this clip">
          <Icon name="trash" size={13} />
        </button>
      </EditorHead>
      <div className="pic-editor-cards">
        <div className={`look-card fx-card atm-card audio-card ${c.muted ? 'off' : ''}`}>
          <div className="look-card-body">
            {!c.readable && <div className="fx-warn">This sound can't be read: it plays in Studio, but it has no waveform or beats and isn't in renders.</div>}
            <Group title="When">
              <div className="fx-row">
                <label>Starts at</label>
                <span className="ed-pair">
                  <Secs value={c.offset} min={-600} onCommit={(v) => set({ offset: v })} title="Where on the timeline it starts" />
                  <button className="btn small solid" onClick={() => set({ offset: now() })} title="Start this clip at the playhead">
                    Playhead
                  </button>
                  <button className="btn small solid" onClick={() => set({ offset: 0 })} title="Start this clip at 0 s">
                    0
                  </button>
                </span>
                <span className="fx-tools" />
              </div>
              <div className="fx-row">
                <label>
                  Trim
                  <Help text="Skip seconds of the file at its start or end: silence, a count-in, a tail." />
                </label>
                <span className="ed-pair">
                  <Secs value={c.trimIn} onCommit={(v) => set({ trimIn: v })} title="Seconds skipped at the start of the file" />
                  <Secs value={c.trimOut} onCommit={(v) => set({ trimOut: v })} title="Seconds skipped at the end of the file" />
                </span>
                <span className="fx-tools" />
              </div>
              <div className="fx-row">
                <label>Fade in, out</label>
                <span className="ed-pair">
                  <Secs value={c.fadeIn} onCommit={(v) => set({ fadeIn: v })} title="Seconds it takes to fade in" />
                  <Secs value={c.fadeOut} onCommit={(v) => set({ fadeOut: v })} title="Seconds it takes to fade out" />
                </span>
                <span className="fx-tools" />
              </div>
              <div className="fx-row">
                <label>
                  Repeat
                  <Help text="Play the part between the trims over and over, for as long as set: a music bed, rain, a hum. Off: it plays once." />
                </label>
                <span className="ed-pair">
                  <Switch on={c.loopFor > 0} onChange={(on) => set({ loopFor: on ? Math.max(0.1, tlDuration - c.offset) : 0, phase: 0 })} label="Repeat" />
                  {c.loopFor > 0 && (
                    <>
                      <Secs value={c.loopFor} onCommit={(v) => set({ loopFor: Math.max(0.1, v) })} title="How long it keeps repeating" />
                      <button className="btn small solid" onClick={() => set({ loopFor: Math.max(0.1, tlDuration - c.offset) })} title="Repeat until the end of the timeline">
                        To the end
                      </button>
                    </>
                  )}
                </span>
                <span className="fx-tools" />
              </div>
            </Group>
            <Group title="Sound">
              <NumRow label="Volume" value={Math.round(c.volume * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => live({ volume: v / 100 })} />
              {Math.abs(c.boost - 1) > 0.005 && (
                <div className="fx-row">
                  <label>
                    Boost
                    <Help text="Set by Even out loudness (Mix), on top of the volume, so clips sound about as loud as each other." />
                  </label>
                  <span className="hint" style={{ margin: 0 }}>
                    {c.boost > 1 ? '+' : ''}
                    {(20 * Math.log10(c.boost)).toFixed(1)} dB
                  </span>
                  <span className="fx-tools">
                    <button className="btn small solid" onClick={() => set({ boost: 1 })} title="No boost">
                      Reset
                    </button>
                  </span>
                </div>
              )}
              <NumRow label={`Balance · ${balanceLabel(c.pan)}`} value={c.pan} min={-1} max={1} step={0.05} digits={2} onChange={(v) => live({ pan: Math.abs(v) < 0.03 ? 0 : v })} />
              <NumRow
                label="Speed"
                help="Faster or slower: the pitch goes up or down with it, like a tape."
                value={c.speed}
                min={0.25}
                max={4}
                step={0.01}
                digits={2}
                unit="×"
                onChange={(speed) => live({ speed })}
                tools={
                  Math.abs(c.speed - 1) > 0.001 ? (
                    <button className="btn small solid" onClick={() => set({ speed: 1 })} title="Normal speed">
                      1×
                    </button>
                  ) : undefined
                }
              />
              <div className="fx-row">
                <label>
                  Group
                  <Help text="Each group has its own level in the Mix. Music and effects can duck while a voice plays." />
                </label>
                <div className="seg">
                  {GROUPS.map((g) => (
                    <button key={g.id} className={c.group === g.id ? 'on' : ''} title={g.hint} onClick={() => set({ group: g.id, duck: g.id === 'voice' ? false : c.duck })}>
                      {g.label}
                    </button>
                  ))}
                </div>
                <span className="fx-tools" />
              </div>
              {c.group !== 'voice' && <SwitchCard on={c.duck} label="Quieter while voices play" help="Ducking: it dips while a Voice clip is talking and comes back up after (how far: Mix › Ducking)." onChange={(duck) => set({ duck })} />}
              <SwitchCard on={c.muted} label="Mute while animating" help="Silent while you work in Studio; renders still include it." onChange={(muted) => set({ muted })} />
            </Group>
            <Group title="Sounds like" help="How this clip sounds: as if underwater, in a tunnel or a cave, behind a wall, or through a phone or a radio… Plays in Studio and in renders. For everything at once, use Sound space.">
              <FxRows
                kind={c.fx ?? ''}
                amount={c.fxAmount ?? 1}
                size={c.fxSize ?? 0.5}
                tone={c.fxTone ?? 0}
                none="None"
                onPick={(fx) => set({ fx })}
                onLive={(v) => live({ ...(v.amount != null && { fxAmount: v.amount }), ...(v.size != null && { fxSize: v.size }), ...(v.tone != null && { fxTone: v.tone }) })}
                onReset={(v) => set({ ...(v.size != null && { fxSize: v.size }), ...(v.tone != null && { fxTone: v.tone }) })}
              />
            </Group>
            <Group title="Volume over time" help="Click the line to add a point, drag points up or down (100% is the clip's volume, up to 200%), double-click or right-click a point to remove it. Renders follow it too.">
              <VolumeKeys clip={c} index={index} />
            </Group>
            <Group title="Where it comes from" help="Sound from a character or an object: full volume within Reach of the camera, quieter further away, and heard from its side. A voice from a character's mouth follows them as they move. Nothing: the same everywhere.">
              <div className="fx-row">
                <label>From</label>
                <span className="atm-follow">
                  <select className="input" value={c.follow} onChange={(e) => set({ follow: Number(e.target.value), bone: nodes[Number(e.target.value)]?.type === 'Char' ? c.bone || 'mouth' : c.bone })}>
                    <option value={-1}>No one (heard everywhere)</option>
                    {c.follow >= 0 && !followed && <option value={c.follow}>(gone)</option>}
                    {targets.map((n) => (
                      <option key={n.id} value={n.id}>
                        {displayName(n)}
                      </option>
                    ))}
                  </select>
                  {followed?.type === 'Char' && (
                    <select className="input" value={c.bone} onChange={(e) => set({ bone: e.target.value })}>
                      {PARTS.map((p) => (
                        <option key={p.v} value={p.v}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  )}
                </span>
                <span className="fx-tools" />
              </div>
              {c.follow >= 0 && <NumRow label="Reach" help="Within this many metres of the camera it's at full volume; further away it gets quieter." value={c.reach} min={0.2} max={10} step={0.1} digits={1} unit=" m" limit={[0.2, 50]} onChange={(reach) => live({ reach })} />}
            </Group>
            <Group title="Beats" help="Its beats and hits, found from the sound: shown as marks on the Timeline's audio lanes, where dragged keys and clips snap to them. Drive any keyed value with its loudness or beats.">
              <div className="fx-row">
                <label>On the timeline</label>
                <span className="ed-pair">
                  <Switch on={showBeats} onChange={setShowBeats} label="Show beats" />
                  <span className="hint" style={{ margin: 0 }}>
                    {!c.readable ? 'can’t be read' : beats ? (beats.beats.length && beats.confidence > 0.35 ? `${Math.round(beats.bpm)} BPM · ${beats.beats.length} beats` : `${beats.onsets.length} hits, no steady beat`) : showBeats ? 'finding…' : 'marks on the Timeline'}
                  </span>
                </span>
                <span className="fx-tools" />
              </div>
              {c.readable && <DriveValue clip={c} />}
              {c.group === 'voice' && (
                <div className="fx-row">
                  <label>Lip-sync</label>
                  <span className="ed-pair">
                    <button className="btn small solid" onClick={() => showTab('animate', 'face')} title="Mouth keys from this voice: Animate › Face">
                      Make mouth keys…
                    </button>
                  </span>
                  <span className="fx-tools" />
                </div>
              )}
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}

/** A clip's name: click it to rename (empty = the file's name); Enter keeps it, Esc leaves it as it was. */
function ClipName({ clip: c, index }: { clip: AudioClipInfo; index: number }) {
  const [text, setText] = useState<string | null>(null);
  const lane = { ['--lane' as string]: `rgb(${laneRgb(index)})` };
  const fileName = c.studioName || c.file.replace(/\.wav$/i, '');
  if (text != null)
    return (
      <input
        className="input audio-name-input"
        style={lane}
        autoFocus
        value={text}
        placeholder={fileName}
        maxLength={80}
        aria-label="Name of this audio"
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text.trim() !== (c.name ?? '').trim()) void setAudio(c.id, { name: text.trim() });
          setText(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setText(null);
        }}
      />
    );
  return (
    <button type="button" className="audio-clip-name" style={lane} title={`${c.name ? `File: ${c.file}\n` : ''}Click to rename`} onClick={() => setText(c.name || fileName)}>
      {audioName(c)}
    </button>
  );
}

// ================================================================== volume over time

const KH = 104;
const KPAD = 10;
/** The clip's waveform with its volume line: click to add a point, drag to move, double-click / right-click to remove. */
function VolumeKeys({ clip: c, index }: { clip: AudioClipInfo; index: number }) {
  const peaks = useStore((s) => s.audioPeaks[c.id]);
  const beats = useStore((s) => (s.showBeats ? s.audioBeats[c.id] : undefined));
  const ref = useRef<HTMLCanvasElement>(null);
  const span = clipSpan(c);
  const keys = c.keys ?? [];
  const drag = useRef<{ i: number; keys: [number, number][] } | null>(null);
  const [hot, setHot] = useState(-1);
  const yOf = (v: number) => KH - KPAD - (v / 2) * (KH - 2 * KPAD);
  const vOf = (y: number) => {
    const v = Math.min(2, Math.max(0, ((KH - KPAD - y) / (KH - 2 * KPAD)) * 2));
    return Math.abs(v - 1) < 0.04 ? 1 : Math.round(v * 100) / 100;
  };

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(KH * dpr);
    const g = cv.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, KH);
    const rgb = laneRgb(index);
    const css = getComputedStyle(cv);
    // 100%
    g.strokeStyle = css.getPropertyValue('--line') || '#444';
    g.setLineDash([3, 4]);
    g.beginPath();
    g.moveTo(0, yOf(1) + 0.5);
    g.lineTo(w, yOf(1) + 0.5);
    g.stroke();
    g.setLineDash([]);
    // the waveform, as the line shapes it
    if (peaks && peaks.peaks.length) {
      g.fillStyle = `rgba(${rgb},0.35)`;
      const mid = KH / 2,
        half = (KH / 2 - KPAD) / loudest(peaks) / 2;
      for (let x = 0; x < w; x++) {
        const t0 = c.offset + (x / w) * span,
          t1 = c.offset + ((x + 1) / w) * span;
        const i0 = Math.max(0, Math.floor(fileTimeAt(c, t0) * peaks.perSecond)),
          i1 = Math.min(peaks.peaks.length - 1, Math.floor(fileTimeAt(c, t1) * peaks.perSecond));
        let p = 0;
        for (let i = i0; i <= Math.max(i0, i1); i++) p = Math.max(p, peaks.peaks[i] ?? 0);
        const a = Math.max(0.5, p * half * keyAt(keys, (x / w) * span));
        g.fillRect(x, mid - a, 1, a * 2);
      }
    }
    // beats
    if (beats) {
      g.fillStyle = `rgba(${rgb},0.55)`;
      for (const b of beats.beats) {
        const x = ((b - c.offset) / span) * w;
        if (x >= 0 && x <= w) g.fillRect(Math.round(x), KH - 6, 1, 6);
      }
    }
    // the volume line and its points
    g.strokeStyle = `rgb(${rgb})`;
    g.lineWidth = 2;
    g.beginPath();
    if (!keys.length) {
      g.moveTo(0, yOf(1));
      g.lineTo(w, yOf(1));
    } else {
      g.moveTo(0, yOf(keys[0][1]));
      for (const k of keys) g.lineTo((k[0] / span) * w, yOf(k[1]));
      g.lineTo(w, yOf(keys[keys.length - 1][1]));
    }
    g.stroke();
    keys.forEach((k, i) => {
      g.fillStyle = i === hot ? css.getPropertyValue('--accent') || '#f80' : `rgb(${rgb})`;
      g.beginPath();
      g.arc((k[0] / span) * w, yOf(k[1]), i === hot ? 5 : 4, 0, Math.PI * 2);
      g.fill();
    });
  });

  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
  };
  const nearest = (x: number, y: number, w: number) => {
    let best = -1,
      bd = 9;
    keys.forEach((k, i) => {
      const d = Math.hypot((k[0] / span) * w - x, yOf(k[1]) - y);
      if (d < bd) (bd = d), (best = i);
    });
    return best;
  };
  const sorted = (k: [number, number][]) => [...k].sort((a, b) => a[0] - b[0]);

  return (
    <div className="audio-keys">
      <canvas
        ref={ref}
        style={{ height: KH }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const { x, y, w } = at(e);
          let i = nearest(x, y, w);
          let next = keys.map((k) => [...k] as [number, number]);
          if (i < 0) {
            // a new point; the first one also gets the line's two ends, so the rest stays at 100%
            const t = Math.round(Math.min(span, Math.max(0, (x / w) * span)) * 1000) / 1000;
            if (!next.length) next = [[0, 1], [Math.round(span * 1000) / 1000, 1]];
            const added: [number, number] = [t, vOf(y)];
            next.push(added);
            next = sorted(next);
            // by identity: at 0 or the end there's also the line's own end point at the same time
            i = next.indexOf(added);
            setAudioLive(c.id, { keys: next });
          }
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { i, keys: next };
          setHot(i);
        }}
        onPointerMove={(e) => {
          const { x, y, w } = at(e);
          const d = drag.current;
          if (!d) {
            setHot(nearest(x, y, w));
            return;
          }
          const k = d.keys;
          const lo = d.i > 0 ? k[d.i - 1][0] + 0.01 : 0,
            hi = d.i < k.length - 1 ? k[d.i + 1][0] - 0.01 : span;
          k[d.i] = [Math.round(Math.min(hi, Math.max(lo, (x / w) * span)) * 1000) / 1000, vOf(y)];
          setAudioLive(c.id, { keys: k.map((p) => [...p] as [number, number]) });
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerLeave={() => !drag.current && setHot(-1)}
        onDoubleClick={(e) => {
          const { x, y, w } = at(e);
          const i = nearest(x, y, w);
          if (i >= 0) setAudio(c.id, { keys: keys.filter((_, j) => j !== i) });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const { x, y, w } = at(e);
          const i = nearest(x, y, w);
          if (i >= 0) setAudio(c.id, { keys: keys.filter((_, j) => j !== i) });
        }}
        title="Click to add a point · drag to move · double-click or right-click a point to remove it"
      />
      <div className="audio-keys-bar">
        <span className="hint" style={{ margin: 0 }}>
          {hot >= 0 && keys[hot] ? `${keys[hot][0].toFixed(2)} s · ${pct(keys[hot][1])}` : keys.length ? `${keys.length} points` : 'Flat at 100%'}
        </span>
        <span className="spacer" style={{ flex: 1 }} />
        <button className="btn small solid" disabled={liveTime() < c.offset || liveTime() > c.offset + span} onClick={() => dip(c, liveTime() - c.offset)} title="A dip at the playhead: down to 30% over half a second, and back up two seconds later">
          Dip at playhead
        </button>
        {keys.length > 0 && (
          <button className="btn small solid" onClick={() => setAudio(c.id, { keys: [] })} title="Back to a flat 100%">
            Flat
          </button>
        )}
      </div>
    </div>
  );
}

/** A dip in the volume at `local` seconds into the clip: down to 30% and back up two seconds later. */
function dip(c: AudioClipInfo, local: number) {
  const span = clipSpan(c);
  const base = c.keys?.length ? c.keys : ([[0, 1], [span, 1]] as [number, number][]);
  const v = keyAt(base, local);
  const r3 = (n: number) => Math.round(Math.min(span, Math.max(0, n)) * 1000) / 1000;
  const add: [number, number][] = [
    [r3(local), v],
    [r3(local + 0.5), 0.3],
    [r3(local + 2.5), 0.3],
    [r3(local + 3), v],
  ];
  const keys = [...base.filter((k) => k[0] < local - 0.01 || k[0] > local + 3.01), ...add].sort((a, b) => a[0] - b[0]);
  void setAudio(c.id, { keys });
}

// ================================================================== drive a value

type KeyNums = [number, Record<string, number>][];

/** Friendly names for a key's numbers (as Timeline writes them: value, valueX/Y/Z/W, valueR/G/B/A…). */
const ATTR_NAMES: Record<string, string> = { '': 'The value', x: 'X', y: 'Y', z: 'Z', w: 'W (of a rotation)', r: 'Red', g: 'Green', b: 'Blue', a: 'Opacity' };
const attrLabel = (a: string) => {
  const k = a.replace(/^value/i, '');
  const named = ATTR_NAMES[k.toLowerCase()];
  if (named) return named;
  const words = k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : a;
};

/** Keys on any keyed value (a light's strength, a joint, a face slider…) from this clip's loudness, beats or hits. */
function DriveValue({ clip: c }: { clip: AudioClipInfo }) {
  const tracks = useStore((s) => s.tracks);
  const nodes = useStore((s) => s.nodes);
  const sel = useStore((s) => s.studioSelection);
  const tlDuration = useStore((s) => s.tl?.duration ?? 10);
  const [open, setOpen] = useState(false);
  const [track, setTrack] = useState<number | null>(null);
  const [attrs, setAttrs] = useState<string[]>([]);
  const [attr, setAttr] = useState('');
  const [src, setSrc] = useState<'loud' | 'beats' | 'hits'>('loud');
  const [lo, setLo] = useState(0);
  const [hi, setHi] = useState(1);
  const [smooth, setSmooth] = useState(0.35);
  const [busy, setBusy] = useState(false);

  // keyed tracks, the selected objects' first
  const options = useMemo(() => {
    const s = new Set(sel);
    return tracks
      .filter((t) => t.keys.length > 0)
      .map((t) => ({ t, label: `${nodes[t.oci] ? displayName(nodes[t.oci]) : 'Scene'} · ${t.nameEn || t.name}`, first: s.has(t.oci) }))
      .sort((a, b) => Number(b.first) - Number(a.first) || a.label.localeCompare(b.label));
  }, [tracks, nodes, sel]);

  useEffect(() => {
    if (track == null) return;
    let alive = true;
    call<Record<string, KeyNums>>('timeline.keyValues', { tracks: [track] }).then((r) => {
      if (!alive || !r) return;
      const keys = r[String(track)] ?? Object.values(r)[0] ?? [];
      const names = Object.keys(keys[0]?.[1] ?? {});
      setAttrs(names);
      const a = names.includes(attr) ? attr : names[0] ?? '';
      setAttr(a);
      const vals = keys.map((k) => k[1][a]).filter((v) => typeof v === 'number');
      if (vals.length) {
        const mn = Math.min(...vals),
          mx = Math.max(...vals);
        setLo(Math.round(mn * 1000) / 1000);
        setHi(Math.round((mx > mn ? mx : mn + 1) * 1000) / 1000);
      }
    });
    return () => {
      alive = false;
    };
  }, [track]); // eslint-disable-line react-hooks/exhaustive-deps

  const write = async () => {
    if (track == null || !attr) return;
    setBusy(true);
    try {
      const begin = Math.max(0, c.offset),
        end = Math.min(tlDuration, c.offset + clipSpan(c));
      if (end - begin < 0.05) return toast('This clip doesn’t play inside the timeline', 'error');
      const keys: { t: number; value: Record<string, number> }[] = [];
      const val = (u: number) => ({ [attr]: Math.round((lo + (hi - lo) * u) * 10000) / 10000 });
      if (src === 'loud') {
        const env = await call<{ rate: number; max: number; values: number[] }>('audio.envelope', { id: c.id, rate: 60 });
        if (!env) return;
        const kps = 15;
        let cur = 0;
        const fall = 1 - smooth * 0.92;
        for (let t = begin; t <= end + 1e-6; t += 1 / kps) {
          const i = Math.floor(fileTimeAt(c, t) * env.rate);
          // clamped after the volume keys (up to 200%), so it never passes "To"
          const v = Math.min(1, ((env.values[i] ?? 0) / Math.max(1e-6, env.max)) * keyAt(c.keys, t - c.offset));
          cur = v > cur ? cur + (v - cur) * Math.max(0.35, 1 - smooth) : cur + (v - cur) * fall;
          keys.push({ t: Math.round(t * 1000) / 1000, value: val(cur) });
        }
      } else {
        // read now: the clip may have moved or been trimmed since beats were last shown
        const b = await call<AudioBeats>('audio.beats', { id: c.id });
        if (!b) return;
        const times = (src === 'beats' ? b.beats : b.onsets).filter((t) => t >= begin && t <= end);
        if (!times.length) return toast(src === 'beats' ? 'No steady beat found in this clip; try Hits' : 'No hits found in this clip', 'error');
        let prevEnd = begin - 1;
        times.forEach((t, i) => {
          const gap = (times[i + 1] ?? t + 1) - t;
          const decay = Math.max(0.05, Math.min(gap * 0.8, 0.08 + 0.5 * smooth));
          if (t - 0.04 > prevEnd + 0.01) keys.push({ t: Math.round((t - 0.04) * 1000) / 1000, value: val(0) });
          keys.push({ t: Math.round(t * 1000) / 1000, value: val(1) });
          keys.push({ t: Math.round((t + decay) * 1000) / 1000, value: val(0) });
          prevEnd = t + decay;
        });
      }
      const n = await editTimeline<number>('timeline.writeKeys', { track, keys: keys.filter((k) => k.t >= 0 && k.t <= tlDuration), clear: [begin, end], curve: 'linear', label: 'Drive with audio' });
      if (n != null) toast(`${n} keys from “${audioName(c)}”. Ctrl+Z to undo`, 'done');
    } finally {
      setBusy(false);
    }
  };

  if (!open)
    return (
      <div className="fx-row">
        <label>Drive a value</label>
        <span className="ed-pair">
          <button className="btn small solid" onClick={() => setOpen(true)} title="Keys on any keyed value from this sound: a light pulsing with the music, a head nodding on the beat, a slider following a voice">
            Set up…
          </button>
        </span>
        <span className="fx-tools" />
      </div>
    );
  return (
    <div className="audio-drive">
      <div className="fx-row">
        <label>
          Value
          <Help text="Any track with a key on it (key the value once with ◆ on the Timeline to find it here). Keys are written over the clip's time; keys outside it stay." />
        </label>
        <select className="input" value={track ?? ''} onChange={(e) => setTrack(e.target.value ? Number(e.target.value) : null)}>
          <option value="">{options.length ? 'Pick a keyed value…' : 'Nothing keyed yet'}</option>
          {options.map((o) => (
            <option key={o.t.id} value={o.t.id}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="fx-tools" />
      </div>
      {attrs.length > 1 && (
        <div className="fx-row">
          <label>
            Which
            <Help text="Which part of the value to drive, when it has several (a position's X, Y or Z; a colour's red, green or blue…)." />
          </label>
          <select className="input" value={attr} onChange={(e) => setAttr(e.target.value)}>
            {attrs.map((a) => (
              <option key={a} value={a}>
                {attrLabel(a)}
              </option>
            ))}
          </select>
          <span className="fx-tools" />
        </div>
      )}
      <div className="fx-row">
        <label>Follows</label>
        <div className="seg">
          {(
            [
              ['loud', 'Loudness', 'Goes up with how loud it is'],
              ['beats', 'Beats', 'A pulse on each beat'],
              ['hits', 'Hits', 'A pulse on each hit (drums, plucks, syllables)'],
            ] as const
          ).map(([v, l, h]) => (
            <button key={v} className={src === v ? 'on' : ''} title={h} onClick={() => setSrc(v)}>
              {l}
            </button>
          ))}
        </div>
        <span className="fx-tools" />
      </div>
      <div className="fx-row">
        <label>
          From, to
          <Help text="The value when it's quiet (or between beats), and when it's loudest (or on the beat)." />
        </label>
        <span className="ed-pair">
          <DragNumber value={lo} step={0.01} digits={3} width={84} onCommit={setLo} title="Value when quiet" />
          <DragNumber value={hi} step={0.01} digits={3} width={84} onCommit={setHi} title="Value when loudest" />
        </span>
        <span className="fx-tools" />
      </div>
      <NumRow label="Smooth" help="How slowly it falls back: low is snappy, high is gentle." value={smooth} min={0} max={1} step={0.05} digits={2} onChange={setSmooth} />
      <div className="audio-drive-bar">
        <button className="btn small solid" onClick={() => setOpen(false)}>
          Close
        </button>
        <button className="btn small primary" disabled={track == null || !attr || busy} onClick={write}>
          {busy ? 'Writing…' : 'Write the keys'}
        </button>
      </div>
    </div>
  );
}

// ================================================================== the mix

export function MixEditor() {
  const mix = useStore((s) => s.audioMix);
  const clips = useStore((s) => s.audio);
  const live = (p: Partial<AudioMix>) => setAudioMixLive(p);
  const ducking = clips.filter((c) => c.duck && c.group !== 'voice').length;
  const level = (label: string, key: 'master' | 'voice' | 'music' | 'effects' | 'ambience', help?: string) => (
    <NumRow label={label} help={help} value={Math.round(mix[key] * 100)} min={0} max={200} step={1} digits={0} unit="%" onChange={(v) => live({ [key]: v / 100 })} />
  );
  return (
    <>
      <EditorHead title="Mix" sub="Group levels, ducking, loudness" help="Plays in Studio and in renders; saved with the scene; Ctrl+Z undoes. A clip's group is set in its own settings." />
      <div className="pic-editor-cards">
        <div className="look-card fx-card atm-card audio-card">
          <div className="look-card-body">
            <Group title="Levels">
              {level('Everything', 'master')}
              {level('Voices', 'voice')}
              {level('Music', 'music')}
              {level('Effects', 'effects')}
              {level('Air', 'ambience', 'Rain, wind, fire and steam from the atmosphere (Air sounds).')}
            </Group>
            <Group title="Ducking" help="While a Voice clip is talking, clips set to duck (music by default) go down this far, and come back up after.">
              <NumRow label="Down by" value={Math.round(mix.duck * 100)} min={0} max={100} step={1} digits={0} unit="%" onChange={(v) => live({ duck: v / 100 })} />
              <p className="hint">{ducking ? `${ducking} clip${ducking === 1 ? '' : 's'} duck${ducking === 1 ? 's' : ''} under voices.` : 'No clip ducks yet: switch it on in a music or effects clip.'}</p>
            </Group>
            <Group title="Loudness">
              <SwitchCard on={mix.limit} label="Keep loud moments from distorting" help="Holds the loudest moments just under the maximum so renders don't crackle, however many clips play at once. Renders only (Studio plays as it is)." onChange={(limit) => setAudioMix({ limit })} />
              <div className="fx-row">
                <label>
                  Even out
                  <Help text="Sets each clip's boost so they all sound about as loud as each other; then set the balance with the volumes and levels. Ctrl+Z undoes." />
                </label>
                <span className="ed-pair">
                  <button className="btn small solid" disabled={!clips.some((c) => c.readable)} onClick={() => evenOutAudio()}>
                    Even out loudness
                  </button>
                </span>
                <span className="fx-tools" />
              </div>
            </Group>
            <Group title="Save the mix" help="The whole timeline's sound as one WAV, mixed exactly as a render would be (levels, ducking, the air, the limiter): for an editor, a music video, a check by ear. Saved in UserData/StudioEX/audio-mix.">
              <div className="fx-row">
                <label>As a WAV</label>
                <span className="ed-pair">
                  <button
                    className="btn small solid"
                    onClick={async () => {
                      const r = await call<{ path: string; folder: string; notes: string[] }>('audio.exportMix', {});
                      if (!r) return;
                      toast(`Saved ${r.path.replace(/^.*[\\/]/, '')}${r.notes.length ? ` (${r.notes.join('; ')})` : ''}`, 'done');
                      void window.studioEx?.openFolder?.(r.folder);
                    }}
                  >
                    Save the mix
                  </button>
                </span>
                <span className="fx-tools" />
              </div>
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}

// ================================================================== the sound space

let lastSpace = 'underwater';

/** Turn the scene's space on (the last one picked) or off. */
export function toggleSpace(on: boolean) {
  const cur = useStore.getState().audioMix.space;
  if (cur) lastSpace = cur;
  void setAudioMix({ space: on ? lastSpace : '' });
}

export function SpaceEditor() {
  const mix = useStore((s) => s.audioMix);
  const hasTimeline = useStore((s) => !!s.tl);
  const live = (p: Partial<AudioMix>) => setAudioMixLive(p);
  const key = async () => {
    try {
      await bridge.request('timeline.addTrack', { owner: 'Keyframe Studio', model: 'audio.spaceAmount', keyAt: liveTime() });
      await refreshTimeline();
      toast('Track added and keyed: change Amount at another time and key it again');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const groups: { key: 'spaceVoice' | 'spaceMusic' | 'spaceEffects' | 'spaceAir'; label: string; help: string }[] = [
    { key: 'spaceVoice', label: 'Voices', help: 'Voice clips' },
    { key: 'spaceEffects', label: 'Effects', help: 'Effects clips' },
    { key: 'spaceAir', label: 'Air', help: 'Rain, wind, fire and steam' },
    { key: 'spaceMusic', label: 'Music', help: 'Music clips: usually off, as the soundtrack is not in the scene' },
  ];
  return (
    <>
      <EditorHead
        title="Sound space"
        sub="Where everything is heard: underwater, in a tunnel, a cave, a big hall…"
        help="One effect over the whole scene's sound, as if the camera were there. Plays in Studio and in renders and is saved with the scene. Key its amount on the Timeline to dive under water or walk into a tunnel. A clip can also have its own effect (in its settings), heard before this one."
      />
      <div className="pic-editor-cards">
        <div className={`look-card fx-card atm-card audio-card ${mix.space ? '' : 'off'}`}>
          <div className="look-card-body">
            <Group title="Where">
              <FxRows
                kind={mix.space}
                amount={mix.spaceAmount}
                size={mix.spaceSize}
                tone={mix.spaceTone}
                none="Nowhere special"
                onPick={(space) => {
                  if (space) lastSpace = space;
                  void setAudioMix({ space });
                }}
                onLive={(v) => live({ ...(v.amount != null && { spaceAmount: v.amount }), ...(v.size != null && { spaceSize: v.size }), ...(v.tone != null && { spaceTone: v.tone }) })}
                onReset={(v) => void setAudioMix({ ...(v.size != null && { spaceSize: v.size }), ...(v.tone != null && { spaceTone: v.tone }) })}
                amountTools={
                  hasTimeline ? (
                    <button className="btn icon pj-key" onClick={key} title="Animate the amount: add a Timeline track, keyed at the playhead">
                      <Icon name="key" size={13} />
                    </button>
                  ) : undefined
                }
              />
            </Group>
            {mix.space && (
              <Group title="Applies to" help="Which sounds are in the space. Music is off by default: a soundtrack usually isn't in the scene.">
                <div className="seg pj-seg audio-space-on">
                  {groups.map((g) => (
                    <button key={g.key} className={mix[g.key] ? 'on' : ''} aria-pressed={mix[g.key]} title={g.help} onClick={() => void setAudioMix({ [g.key]: !mix[g.key] })}>
                      {g.label}
                    </button>
                  ))}
                </div>
              </Group>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// ================================================================== the air's sounds

export function AirEditor() {
  const mix = useStore((s) => s.audioMix);
  const listening = useStore((s) => s.airListen);
  const [now, setNow] = useState<{ rain: number; wind: number; fire: number; steam: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const poll = () =>
      bridge
        .request<{ air: { rain: number; wind: number; fire: number; steam: number } }>('audio.probe')
        .then((r) => alive && setNow(r.air))
        .catch(() => undefined);
    void poll();
    const t = window.setInterval(poll, 1000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  useEffect(() => () => void (useStore.getState().airListen && listenAir(false)), []);
  const live = (p: Partial<AudioMix>) => setAudioMixLive(p);
  const row = (label: string, key: 'rain' | 'wind' | 'fire' | 'steam', help: string, heard?: number) => (
    <NumRow
      label={label}
      help={help}
      value={Math.round(mix[key] * 100)}
      min={0}
      max={200}
      step={1}
      digits={0}
      unit="%"
      onChange={(v) => live({ [key]: v / 100 })}
      tools={<span className={`hint audio-pct ${heard ? 'on' : ''}`}>{heard ? 'heard now' : 'silent now'}</span>}
    />
  );
  return (
    <>
      <EditorHead title="Air sounds" sub="Rain, wind, a campfire's crackle and steam's hiss, made from the atmosphere as it plays" help="Made as they play (no files), following Look › Atmosphere: rain when it rains, wind with the wind's speed and gusts, a campfire or steam louder near the camera and heard from its side. They play with the timeline and are in renders.">
        <button className={`btn small ${listening ? 'on' : 'solid'}`} onClick={() => listenAir(!listening)} title="Hear them now, with the timeline stopped">
          {listening ? '■ Stop' : '▶ Listen'}
        </button>
      </EditorHead>
      <div className="pic-editor-cards">
        <div className={`look-card fx-card atm-card audio-card ${mix.air ? '' : 'off'}`}>
          <div className="look-card-body">
            <Group title="All air sounds">
              <SwitchCard on={mix.air} label="Play air sounds" help="Off: the atmosphere is silent (clips still play)." onChange={(air) => setAudioMix({ air })} />
              <NumRow label="Level" value={Math.round(mix.ambience * 100)} min={0} max={200} step={1} digits={0} unit="%" onChange={(v) => live({ ambience: v / 100 })} />
            </Group>
            <Group title="Each sound">
              {row('Rain', 'rain', 'Look › Atmosphere › Weather set to rain: the hiss and drops, heavier with the amount.', now?.rain)}
              {row('Wind', 'wind', 'Look › Atmosphere › Wind: louder and higher with its speed, rising and falling with the gusts.', now?.wind)}
              {row('Fire', 'fire', 'A campfire placed in the scene: crackle and a low rumble, from its side of the picture.', now?.fire)}
              {row('Steam', 'steam', 'Steam or a fog machine placed in the scene: a soft hiss.', now?.steam)}
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}

/** Make sure each readable clip's beats are loaded while beats are shown. */
export function useBeats() {
  const show = useStore((s) => s.showBeats);
  const clips = useStore((s) => s.audio);
  useEffect(() => {
    if (show) void loadBeats();
  }, [show, clips]);
}
