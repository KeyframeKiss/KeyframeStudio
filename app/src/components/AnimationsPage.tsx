import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { applyAnimation, cancelAudition } from '../lib/animation';
import { parseTags, useLibMeta } from '../lib/libmeta';
import { appended, loadSeq, setSeq, useMotion } from '../lib/motionSeq';
import { call, displayName, selectedCharacters, toast, useStore } from '../state/store';
import { AnimationBrowser, animPlace, clipKey, type Audition } from './AnimationBrowser';
import { EmptyState, IconTile, NumRow } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { PromptDialog, type PromptState } from './PromptDialog';
import { StarIcon } from './StarIcon';

interface Anime {
  name: string;
  nameEn?: string;
  group: number;
  category: number;
  no: number;
  speed: number;
  option1: number;
  option2: number;
  /** the Motion builder's result for this character: 0 none, 1 switched off (a Studio clip plays), 2 playing */
  motion?: number;
}
const NONE = { group: -1, category: -1, no: -1 };

/** Character › Animations: browse every Studio clip, try them with the arrow keys, and what's playing beside the list. */
export function AnimationsPage() {
  const selection = useStore((s) => s.studioSelection);
  const nodes = useStore((s) => s.nodes);
  const revision = useStore((s) => s.revision);
  const chars = selectedCharacters();
  const primary = chars[0];
  const [anime, setAnime] = useState<Anime | null>(null);
  const [inUse, setInUse] = useState<Record<string, string[]>>({});
  const who = chars.map((id) => displayName(nodes[id])).join(', ');
  const sceneChars = Object.values(nodes)
    .filter((n) => n.type === 'Char')
    .map((n) => n.id);

  // what the picked character plays
  const load = useCallback(() => {
    if (primary == null) return setAnime(null);
    bridge
      .request<{ anime: Anime }>('chara.get', { id: primary })
      .then((c) => setAnime(c.anime))
      .catch(() => {});
  }, [primary]);
  // what every character in the scene plays (for "In this scene" and the dots)
  const loadScene = useCallback(() => {
    Promise.all(sceneChars.map((id) => bridge.request<{ anime: Anime }>('chara.get', { id }).then((c) => [id, c.anime] as const).catch(() => null))).then((all) => {
      const m: Record<string, string[]> = {};
      for (const x of all) {
        if (!x || x[1].group < 0) continue;
        const k = clipKey(x[1].group, x[1].category, x[1].no);
        (m[k] ??= []).push(displayName(nodes[x[0]]));
      }
      setInUse(m);
    });
  }, [sceneChars.join(','), nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load, selection.join(','), revision]);
  useEffect(loadScene, [loadScene, revision]);
  const after = () => {
    load();
    loadScene();
  };

  const audition: Audition = {
    play: async (g, c, no, id, first) => {
      if (await applyAnimation(chars, g, c, no, { audition: id, quiet: !first })) after();
    },
    cancel: async (id) => {
      await cancelAudition(id);
      after();
    },
  };

  return (
    <AnimationBrowser
      embedded
      current={anime ?? NONE}
      who={who}
      inUse={inUse}
      audition={chars.length ? audition : undefined}
      onClose={() => {}}
      onPick={async (g, c, n) => {
        if (await applyAnimation(chars, g, c, n)) after();
      }}
      side={<NowPlaying chars={chars} anime={anime} onChanged={after} />}
    />
  );
}

/** Beside the list: the clip playing on the picked character, its speed and options, and what to do with it next. */
function NowPlaying({ chars, anime, onChanged }: { chars: number[]; anime: Anime | null; onChanged: () => void }) {
  const nodes = useStore((s) => s.nodes);
  const lib = useLibMeta('animations');
  const [local, setLocal] = useState<Anime | null>(anime);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [others, setOthers] = useState<number>(0);
  useEffect(() => setLocal(anime), [anime]);

  // how many of the other selected characters play something else
  useEffect(() => {
    if (!anime || chars.length < 2) return setOthers(0);
    Promise.all(chars.slice(1).map((id) => bridge.request<{ anime: Anime }>('chara.get', { id }).then((c) => c.anime).catch(() => null))).then((all) =>
      setOthers(all.filter((a) => a && (a.group !== anime.group || a.category !== anime.category || a.no !== anime.no)).length),
    );
  }, [chars.join(','), anime?.group, anime?.category, anime?.no]); // eslint-disable-line react-hooks/exhaustive-deps

  // sliders: at most one change per frame to Studio
  const pending = useRef<Record<string, unknown>>({});
  const raf = useRef(0);
  const set = (patch: Partial<Anime>, send: Record<string, unknown>) => {
    setLocal((s) => (s ? { ...s, ...patch } : s));
    Object.assign(pending.current, send);
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const p = pending.current;
      pending.current = {};
      bridge.request('chara.set', { ids: chars, ...p, undoLabel: 'Animation speed / options' }).catch((e) => toast((e as Error).message, 'error'));
    });
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  if (!chars.length)
    return (
      <div className="ab-now">
        <EmptyState title="No character picked">Select one or more characters in the Scene list or in Studio: clips go on all of them.</EmptyState>
      </div>
    );
  if (!local) return <div className="ab-now" />;

  const playing = local.group >= 0;
  const key = clipKey(local.group, local.category, local.no);
  const m = lib.get(key);
  const names = chars.map((id) => displayName(nodes[id]));

  const holdPose = async () => {
    for (const id of chars) await call('posing.mode', { id, mode: 'fk' });
    toast(chars.length === 1 ? 'Holding this frame as a pose — fine-tune it in Posing › Pose' : `${chars.length} characters holding this frame as a pose`, 'done');
    onChanged();
  };
  const toMotion = async () => {
    for (const id of chars) {
      await loadSeq(id);
      const seq = useMotion.getState().seqs[id];
      const b = appended(seq, { kind: 'clip', len: 3, speed: 1, offset: 0, clip: { group: local.group, category: local.category, no: local.no, name: displayName(local) } });
      await setSeq(id, { ...(seq ?? { blocks: [] }), blocks: [...(seq?.blocks ?? []), b] }, 'Add clip');
    }
    toast(`${displayName(local)} added to the end of ${names.join(', ')}'s motion (Animate › Motion builder)`, 'done');
  };
  const motionBack = async () => {
    for (const id of chars) await call('motion.on', { id, on: true });
    onChanged();
  };
  const onAll = async () => {
    if (await applyAnimation(chars, local.group, local.category, local.no)) onChanged();
  };

  return (
    <div className="ab-now">
      <div className="ab-now-label">Now playing</div>
      <div className="ed-head">
        <IconTile name="animate" kind="clip" />
        <div className="ed-title">
          <b title={local.name}>{playing ? displayName(local) || 'Clip' : 'No clip'}</b>
          <span className="sub">{playing ? animPlace(local.group, local.category) : 'Pick one in the list'}</span>
        </div>
        <span className="spacer" />
        {playing && (
          <button className={`row-star on-panel ${m.favorite ? 'on' : ''}`} title={m.favorite ? 'Favourite (click to remove)' : 'Add to favourites'} aria-pressed={!!m.favorite} onClick={() => lib.toggleFavorite(key)}>
            <StarIcon filled={!!m.favorite} size={14} />
          </button>
        )}
      </div>
      <div className="ab-now-who">
        on <b>{names[0]}</b>
        {names.length > 1 && <span> and {names.length - 1} more</span>}
      </div>
      {local.motion === 2 && (
        <div className="ed-note ab-now-note">
          Moved by the Motion builder
          <Help text={`${names[0]}'s motion comes from the Motion builder. Picking a clip here switches that off so the clip plays; the motion is kept and comes back with Use the motion.`} />
        </div>
      )}
      {local.motion === 1 && (
        <div className="ed-note ab-now-note">
          <span>
            Motion builder off
            <Help text={`${names[0]}'s Motion builder motion is switched off while a Studio clip plays. Use the motion switches it back on (the clip stops).`} />
          </span>
          <button className="btn small solid" onClick={motionBack}>
            Use the motion
          </button>
        </div>
      )}

      {playing && (
        <div className="ab-now-tags">
          {(m.tags ?? []).map((t) => (
            <span key={t} className="ab-tag">
              {t}
            </span>
          ))}
          <button
            className="btn small solid"
            onClick={() =>
              setPrompt({
                title: `Tags for “${displayName(local)}”`,
                hint: 'Separate tags with commas, e.g. idle, dance, sitting',
                value: (m.tags ?? []).join(', '),
                placeholder: 'idle, dance, …',
                ok: (v) => lib.setTags(key, parseTags(v)),
              })
            }
          >
            <Icon name="plus" size={11} /> {m.tags?.length ? 'Edit tags' : 'Tags'}
          </button>
        </div>
      )}

      <div className={`ab-now-group ${local.motion === 2 ? 'off' : ''}`}>
        <NumRow label="Speed" value={local.speed} min={0} max={3} step={0.01} digits={2} unit="×" onChange={(v) => set({ speed: v }, { animeSpeed: v })} />
        <NumRow label="Option 1" help="What it changes depends on the clip (often how far a motion goes, or a second motion mixed in); many clips don't use it." value={local.option1} min={0} max={1} step={0.01} digits={2} onChange={(v) => set({ option1: v }, { option1: v })} />
        <NumRow label="Option 2" help="A second setting some clips have; many don't use it." value={local.option2} min={0} max={1} step={0.01} digits={2} onChange={(v) => set({ option2: v }, { option2: v })} />
        <button className="btn solid ab-now-wide" onClick={() => bridge.request('chara.set', { ids: chars, restartAnime: true }).catch(() => {})}>
          <Icon name="toStart" size={12} /> Restart the clip
        </button>
      </div>

      <div className="ab-now-group">
        <div className="ab-now-label">
          Next
          <Help text="Hold this frame as a pose: the character keeps the pose on screen, every limb by its joints, ready to fine-tune in Posing › Pose. Add to the Motion builder: the clip goes at the end of the character's motion, blended in, built into keys (Animate › Motion builder)." />
        </div>
        <button className="btn solid ab-now-wide" onClick={holdPose}>
          <Icon name="pose" size={12} /> Hold this frame as a pose
        </button>
        <button className="btn solid ab-now-wide" disabled={!playing} onClick={toMotion}>
          <Icon name="tracks" size={12} /> Add to the Motion builder
        </button>
        {others > 0 && (
          <button className="btn solid ab-now-wide" onClick={onAll} title={`The other selected characters play something else: put ${displayName(local)} on them too`}>
            Put it on all {chars.length} selected
          </button>
        )}
      </div>
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </div>
  );
}
