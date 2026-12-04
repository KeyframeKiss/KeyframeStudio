import { useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { encodeWav, Recorder } from '../lib/audioFile';
import { addAudio, call, displayName, liveTime, pickAudio, refreshAudio, toast, useStore } from '../state/store';
import { EditorHead, Group, SwitchCard } from './EditorBits';

const at = () => Math.round(liveTime() * 1000) / 1000;

// ================================================================== a file

export function AddFile({ onAdded }: { onAdded: (id: number) => void }) {
  const [files, setFiles] = useState<{ file: string; size: number }[]>([]);
  const load = () => call<{ file: string; size: number }[]>('audio.files').then((f) => f && setFiles(f));
  useEffect(() => void load(), []);
  const add = async (p: string) => {
    const id = await addAudio(p, at());
    if (id != null) onAdded(id);
  };
  return (
    <>
      <EditorHead title="Add an audio file" sub="WAV, MP3, OGG, FLAC, M4A… It starts at the playhead." help="Studio plays WAV: other kinds are turned into a WAV as they're added (up to an hour long). The file is copied into UserData/audio, so the scene finds it on any PC with the same file. You can also drop a file onto Animate › Timeline where it should start." />
      <div className="pic-editor-cards">
        <div className="look-card fx-card atm-card audio-card">
          <div className="look-card-body">
            {window.studioEx?.openAudio && (
              <Group title="From this PC">
              <div className="fx-row">
                <label>Any file</label>
                <span className="ed-pair">
                  <button
                    className="btn primary"
                    onClick={async () => {
                      const n = useStore.getState().audio.length;
                      if (await pickAudio(at())) {
                        load();
                        const added = useStore.getState().audio;
                        if (added.length > n) onAdded(added[added.length - 1].id);
                      }
                    }}
                  >
                    Choose a file…
                  </button>
                </span>
                <span className="fx-tools" />
              </div>
              </Group>
            )}
            <Group title="Added before" help="Files added before, by any scene: they're kept in UserData/audio. Click one to add it at the playhead.">
              {files.length === 0 && <div className="lt-empty">None yet</div>}
              <div className="audio-file-list">
                {files.map((f) => (
                  <button key={f.file} className="audio-file-row" onClick={() => add(f.file)} title="Add it at the playhead">
                    <span>{f.file.replace(/\.wav$/i, '')}</span>
                    <small>{(f.size / 1048576).toFixed(1)} MB</small>
                  </button>
                ))}
              </div>
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}

// ================================================================== a voice-over

/** Record from a microphone while the animation plays: the take lands on the timeline where it was spoken. */
export function RecordVoice({ onAdded }: { onAdded: (id: number) => void }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState(() => {
    try {
      return localStorage.getItem('kf.micDevice') ?? '';
    } catch {
      return '';
    }
  });
  const [playAlong, setPlayAlong] = useState(true);
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'saving'>('idle');
  const [level, setLevel] = useState(0);
  const [secs, setSecs] = useState(0);
  const rec = useRef<{ r: Recorder; startTl: number; playAt: number } | null>(null);
  const takes = useRef(1);
  const mounted = useRef(true);

  const pickDevice = (id: string) => {
    setDevice(id);
    try {
      localStorage.setItem('kf.micDevice', id);
    } catch {
      /* storage unavailable */
    }
  };
  const listDevices = () =>
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((d) => mounted.current && setDevices(d.filter((x) => x.kind === 'audioinput')))
      .catch(() => undefined);
  // a saved microphone that's no longer there (unplugged, or a new id): back to the default. Only once the list has
  // real ids (before the microphone is allowed it may list them blank).
  useEffect(() => {
    if (device && devices.some((d) => d.deviceId) && !devices.some((d) => d.deviceId === device)) pickDevice('');
  }, [devices]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    mounted.current = true;
    void listDevices();
    return () => {
      mounted.current = false;
      // leaving the page mid-take: nothing is kept
      if (rec.current) {
        rec.current.r.cancel();
        rec.current = null;
      }
    };
  }, []);

  // the meter and the clock while recording
  useEffect(() => {
    if (state !== 'recording') return;
    let raf = 0;
    const tick = () => {
      const c = rec.current;
      if (c) {
        setLevel(c.r.level);
        setSecs(c.r.now() - c.playAt);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state]);

  const start = async () => {
    setState('starting');
    const r = new Recorder();
    try {
      await r.start(device || undefined);
    } catch (e) {
      r.cancel(); // the microphone may have opened before something else failed: it goes off
      setState('idle');
      return toast(`The microphone couldn't start: ${(e as Error).message}`, 'error');
    }
    if (r.fellBack) {
      pickDevice('');
      toast('The chosen microphone isn’t there: recording from the PC’s default', 'info');
    }
    void listDevices(); // names show once the microphone has been allowed
    // wait until samples arrive, so the take has a clock to line up with
    for (let i = 0; i < 50 && r.startedAt < 0 && mounted.current; i++) await new Promise((res) => setTimeout(res, 20));
    if (!mounted.current) {
      r.cancel(); // the page closed while it was starting: the microphone goes off
      return;
    }
    const startTl = at();
    const before = r.now();
    if (playAlong) await call('timeline.play');
    if (!mounted.current) {
      r.cancel();
      return;
    }
    const after = r.now();
    rec.current = { r, startTl, playAt: (before + after) / 2 };
    setState('recording');
  };

  const stop = async () => {
    const c = rec.current;
    if (!c) return;
    rec.current = null;
    setState('saving');
    if (playAlong) await call('timeline.pause');
    // what was said as the timeline started: the take starts there (and the input's own delay is taken off)
    const skip = c.playAt - Math.max(0, c.r.startedAt) + c.r.latency;
    const samples = await c.r.stop(skip);
    if (samples.length < c.r.rate * 0.25) {
      setState('idle');
      return toast('That take was too short to keep', 'error');
    }
    try {
      const name = `Voice-over ${takes.current++}`;
      const path = await window.studioEx!.saveWav!(name, new Uint8Array(encodeWav([samples], c.r.rate)));
      const id = await addAudio(path, c.startTl, { group: 'voice', name });
      if (id != null) onAdded(id);
    } catch (e) {
      toast(`The take couldn't be saved: ${(e as Error).message}`, 'error');
    } finally {
      setState('idle');
    }
  };

  const can = !!window.studioEx?.saveWav && !!navigator.mediaDevices;
  return (
    <>
      <EditorHead title="Record a voice-over" sub="Speak while the animation plays" help="Recording starts at the playhead and plays the timeline (with its other audio) so you can speak in time. Stop when done: the take is a new Voice clip, ready for lip-sync. Use headphones so the mic doesn't hear the other audio. If you use Bluetooth headphones, set the Headphone delay first (Audio page) so what you hear is in time." />
      <div className="pic-editor-cards">
        <div className="look-card fx-card atm-card audio-card">
          <div className="look-card-body">
            {!can && <div className="fx-warn">Recording needs the Keyframe Studio app (not a browser tab).</div>}
            <Group title="Set up">
            <div className="fx-row">
              <label>Microphone</label>
              <select
                className="input"
                value={device}
                disabled={state !== 'idle'}
                onChange={(e) => pickDevice(e.target.value)}
              >
                <option value="">The PC's default</option>
                {devices
                  .filter((d) => d.deviceId && d.deviceId !== 'default')
                  .map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
              </select>
              <span className="fx-tools" />
            </div>
            <SwitchCard on={playAlong} disabled={state !== 'idle'} label="Play the animation while recording" help="Off: just record (the take still starts at the playhead)." onChange={setPlayAlong} />
            </Group>
            <Group title="Record" help="The take lands on the timeline where it was said. The level should move with your voice and stay out of the red. Each take is its own clip; Ctrl+Z removes the last.">
            <div className="audio-rec">
              {state === 'recording' ? (
                <button className="btn danger-solid audio-rec-btn" onClick={stop}>
                  ■ Stop · {secs.toFixed(1)} s
                </button>
              ) : (
                <button className="btn primary audio-rec-btn" disabled={!can || state !== 'idle'} onClick={start}>
                  {state === 'starting' ? 'Starting…' : state === 'saving' ? 'Saving the take…' : '● Record from the playhead'}
                </button>
              )}
              <div className="audio-meter" aria-label="Input level">
                <span style={{ width: `${Math.min(100, Math.round(Math.sqrt(state === 'recording' ? level : 0) * 100))}%` }} className={level > 0.95 ? 'hot' : ''} />
              </div>
            </div>
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}

// ================================================================== Studio's own sounds

interface Item {
  key: string;
  no: number;
  name: string;
}
interface VoiceGroup {
  group: number;
  name: string;
  categories: { category: number; name: string; count: number }[];
}

/** Studio's music and character voices as timeline clips, and what Studio's own players hold, moved onto the timeline. */
export function StudioSounds({ onAdded }: { onAdded: (id: number) => void }) {
  const nodes = useStore((s) => s.nodes);
  const sel = useStore((s) => s.studioSelection);
  const charas = Object.values(nodes).filter((n) => n.type === 'Char');
  const [music, setMusic] = useState<Item[]>([]);
  const [groups, setGroups] = useState<VoiceGroup[]>([]);
  const [group, setGroup] = useState<number | null>(null);
  const [category, setCategory] = useState<number | null>(null);
  const [voices, setVoices] = useState<Item[]>([]);
  /** Who voices come from: null until first set to the selected character (-1, No one, is a choice and stays). */
  const [chara, setChara] = useState<number | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => {
    call<Item[]>('audio.studioList', { kind: 'bgm' }).then((l) => l && setMusic(l));
    call<VoiceGroup[]>('audio.studioList', { kind: 'voice' }).then((l) => {
      if (!l) return;
      setGroups(l);
      if (l.length) setGroup(l[0].group);
    });
    return () => void bridge.request('audio.studioPreview', {}).catch(() => undefined);
  }, []);
  useEffect(() => {
    const first = sel.find((id) => nodes[id]?.type === 'Char') ?? charas[0]?.id ?? -1;
    // first time (once there's a character), or the chosen one is gone
    if ((chara == null && first >= 0) || (chara != null && chara >= 0 && !nodes[chara])) setChara(first);
  }, [sel, nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = groups.find((x) => x.group === group);
  useEffect(() => {
    if (g && !g.categories.some((c) => c.category === category)) setCategory(g.categories[0]?.category ?? null);
  }, [g]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (group == null || category == null) return setVoices([]);
    call<Item[]>('audio.studioList', { kind: 'voice', group, category }).then((l) => l && setVoices(l));
  }, [group, category]);

  const preview = (key: string | null) => {
    setPlaying(key);
    bridge.request('audio.studioPreview', key ? { key } : {}).catch((e) => (toast((e as Error).message, 'error'), setPlaying(null)));
  };
  const add = async (key: string, voice: boolean) => {
    preview(null);
    const r = await call<{ added?: number }>('audio.addStudio', { key, offset: at(), follow: voice ? chara ?? -1 : -1 });
    if (r?.added == null) return;
    await refreshAudio();
    toast('Added to the timeline at the playhead. Ctrl+Z to undo');
    onAdded(r.added);
  };
  const bringIn = async () => {
    const r = await call<{ count: number; notes: string[] }>('audio.fromStudio', { offset: 0 });
    if (!r) return;
    await refreshAudio();
    if (r.count) toast(`${r.count} of Studio's sound${r.count === 1 ? '' : 's'} moved onto the timeline (Studio's own players stopped). Ctrl+Z to undo`, 'done');
    else toast(r.notes.length ? r.notes.join('; ') : 'Studio isn’t playing anything: no music, ambient sound or voices set', 'info');
  };

  const row = (it: Item, voice: boolean) => (
    <div key={it.key} className={`audio-file-row ${playing === it.key ? 'on' : ''}`}>
      <button className="btn icon" onClick={() => preview(playing === it.key ? null : it.key)} title={playing === it.key ? 'Stop' : 'Listen'}>
        {playing === it.key ? '■' : '▶'}
      </button>
      <span>{it.name}</span>
      <button className="btn small solid" onClick={() => add(it.key, voice)} title={voice ? 'Add at the playhead, from the character’s mouth' : 'Add at the playhead'}>
        Add
      </button>
    </div>
  );

  return (
    <>
      <EditorHead
        title="Studio's sounds"
        sub="Its music and character voices, as clips"
        help="Studio's own players can't follow the timeline or go into a video. As clips they do: they keep time when you scrub, start where you put them, can be trimmed, faded and mixed like any other, are in renders, and a voice can come from a character's mouth. Koikatsu's Studio has no ambient-sound list of its own; mods that add one show up in Bring in. Ambient sounds from the atmosphere (rain, wind, fire, steam) are made by Air sounds instead."
      >
        <button className="btn small solid" onClick={bringIn} title="What Studio's own players hold now (its music, ambient sound and outside sound, and each character's voices) becomes timeline clips from 0 s, and Studio's players stop so nothing plays twice">
          Bring in what Studio plays
        </button>
      </EditorHead>
      <div className="pic-editor-cards">
        <div className="look-card fx-card atm-card audio-card">
          <div className="look-card-body">
            <Group title="Music">
              <div className="audio-file-list">{music.map((m) => row(m, false))}</div>
            </Group>
            <Group title="Voices" help="Studio's voice lines, grouped as in Studio. Added at the playhead, from the chosen character's mouth (louder near the camera) at their voice's pitch.">
              <div className="fx-row">
                <label>From</label>
                <select className="input" value={chara ?? -1} onChange={(e) => setChara(Number(e.target.value))}>
                  <option value={-1}>No one (heard everywhere)</option>
                  {charas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {displayName(c)}
                    </option>
                  ))}
                </select>
                <span className="fx-tools" />
              </div>
              <div className="fx-row">
                <label>Group</label>
                <span className="atm-follow">
                  <select className="input" value={group ?? ''} onChange={(e) => setGroup(Number(e.target.value))}>
                    {groups.map((x) => (
                      <option key={x.group} value={x.group}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                  <select className="input" value={category ?? ''} onChange={(e) => setCategory(Number(e.target.value))}>
                    {g?.categories.map((c) => (
                      <option key={c.category} value={c.category}>
                        {c.name} ({c.count})
                      </option>
                    ))}
                  </select>
                </span>
                <span className="fx-tools" />
              </div>
              <div className="audio-file-list">{voices.map((v) => row(v, true))}</div>
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}
