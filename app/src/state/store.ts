import { swapLost } from '../lib/swapReport';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { bridge, type ConnectionStatus } from '../bridge/client';
import type { Hello, KeyRef, SceneData, SceneNode, TimelineData, TimelineState, TrackModel, WireGroup, WireTrack } from '../bridge/types';
import { wavPathFor } from '../lib/audioFile';
import { tick } from '../lib/feel';
import { log } from '../lib/log';
import { perfRecord } from '../lib/perf';
import { snapToFrame } from '../lib/time';

export type KeyId = string;
export const keyId = (track: number, t: number): KeyId => `${track}|${t}`;
export const parseKeyId = (id: KeyId): KeyRef => {
  const i = id.indexOf('|');
  return { track: Number(id.slice(0, i)), t: Number(id.slice(i + 1)) };
};

export type ShotStatus = 'idea' | 'blocked' | 'framed' | 'final';
export type ShotCamMode = 'still' | 'keys' | 'pov' | 'follow';
export type TransType = 'cut' | 'glide' | 'dipBlack' | 'dipWhite' | 'dissolve';
/** How a shot starts: centred on its cut, never longer than it or the shot before. */
export interface ShotTrans {
  type: TransType;
  dur: number;
  ease: 'smooth' | 'linear';
}
/** A named camera setup to reuse across shots (kept with the scene; mirrored in one of Studio's saved views). */
export interface Angle {
  id: string;
  name: string;
  cam: { pos: number[]; rot: number[]; dist: number[]; fov: number };
  thumb?: string;
  slot?: number;
}
export interface Shot {
  id: string;
  name: string;
  start: number;
  end: number;
  notes: string;
  /** how far along it is (a planning tag) */
  status?: ShotStatus;
  /** still: its own camera (Play the edit switches to it; camera keys in it win) · keys: its Timeline camera keys · pov: through a character's eyes · follow: keeps a body part in view */
  camMode?: ShotCamMode;
  /** the character a first-person / follow shot is about (scene object id) */
  who?: number;
  /** the body part a follow shot keeps in view */
  bone?: string;
  /** the angle its still camera came from */
  angle?: string;
  /** how it starts (missing = a hard cut) */
  trans?: ShotTrans;
  /** its frame guide (picture shape), 0 / missing = leave the guides alone */
  aspect?: number;
  cam?: { pos: number[]; rot: number[]; dist: number[]; fov: number };
  thumb?: string;
}

/** One audio clip on the timeline (the scene can have several). */
export interface AudioClipInfo {
  id: number;
  file: string;
  /** The name shown for it; empty = the file's name. */
  name?: string;
  offset: number;
  volume: number;
  muted: boolean;
  /** Length of the file (seconds). */
  duration: number;
  /** -1 left … 1 right */
  pan: number;
  /** Playback speed; the pitch follows. */
  speed: number;
  fadeIn: number;
  fadeOut: number;
  /** Seconds of the file skipped at its start / end. */
  trimIn: number;
  trimOut: number;
  /** Seconds it plays on the timeline. */
  span: number;
  /** Voice, music or effects: each group has its own level in the mix. */
  group: AudioGroup;
  /** Timeline seconds it plays for, repeating the part between the trims (0: once). */
  loopFor: number;
  /** Where in that part a loop starts (a split loop carries on). */
  phase: number;
  /** Extra gain from evening out loudness. */
  boost: number;
  /** Volume over time: [seconds into the clip, 0..2 × the volume]. */
  keys: [number, number][];
  /** Quieter while a voice plays. */
  duck: boolean;
  /** Sounds from this object (-1: everywhere): quieter further from the camera, panned to its side. */
  follow: number;
  bone: string;
  /** Metres within which it's at full volume. */
  reach: number;
  /** One of Studio's own sounds (its music or a character voice), not a WAV. */
  studio: boolean;
  studioName?: string;
  followName?: string;
  /** Its samples can be read: drawn, analysed, rendered. */
  readable: boolean;
  playing?: boolean;
  /** Its own sound effect ('' none): underwater, phone, behind a wall… with how much, its size and tone. */
  fx: string;
  fxAmount: number;
  /** 0..1, 0.5 = as the effect is. */
  fxSize: number;
  /** -1 darker … 1 brighter. */
  fxTone: number;
}
export type AudioGroup = 'voice' | 'music' | 'effects';
export type AudioPatch = Partial<
  Pick<AudioClipInfo, 'name' | 'offset' | 'volume' | 'muted' | 'pan' | 'speed' | 'fadeIn' | 'fadeOut' | 'trimIn' | 'trimOut' | 'group' | 'loopFor' | 'phase' | 'boost' | 'keys' | 'duck' | 'follow' | 'bone' | 'reach' | 'fx' | 'fxAmount' | 'fxSize' | 'fxTone'>
>;
/** The scene's mix: master and group levels, ducking, the render's limiter, the air's sounds. */
export interface AudioMix {
  master: number;
  voice: number;
  music: number;
  effects: number;
  ambience: number;
  duck: number;
  limit: boolean;
  air: boolean;
  rain: number;
  wind: number;
  fire: number;
  steam: number;
  /** Where everything is heard ('' nowhere special): underwater, a tunnel, a cave… Its amount can be keyed. */
  space: string;
  spaceAmount: number;
  spaceSize: number;
  spaceTone: number;
  /** The groups it's heard on (music off by default: it's usually not in the scene). */
  spaceVoice: boolean;
  spaceMusic: boolean;
  spaceEffects: boolean;
  spaceAir: boolean;
}
export const DEFAULT_MIX: AudioMix = {
  master: 1,
  voice: 1,
  music: 1,
  effects: 1,
  ambience: 0.8,
  duck: 0.55,
  limit: true,
  air: true,
  rain: 1,
  wind: 1,
  fire: 1,
  steam: 1,
  space: '',
  spaceAmount: 1,
  spaceSize: 0.5,
  spaceTone: 0,
  spaceVoice: true,
  spaceMusic: false,
  spaceEffects: true,
  spaceAir: true,
};
/** Where a clip's beats and hits land on the timeline, and its tempo. */
export interface AudioBeats {
  bpm: number;
  confidence: number;
  beats: number[];
  onsets: number[];
}
export interface AudioPeaks {
  perSecond: number;
  peaks: number[];
}

export interface Toast {
  id: number;
  /** done: a piece of work finished (render, pictures, lip-sync, saved) — shown with a check */
  kind: 'error' | 'info' | 'done';
  text: string;
  /** how long it stays up (paused while the mouse is on it) */
  ms: number;
}
/** a toast kept for the Messages list after it goes away */
export interface Message {
  id: number;
  kind: Toast['kind'];
  text: string;
  at: number;
}

export interface AppState {
  status: ConnectionStatus;
  hello: Hello | null;

  nodes: Record<number, SceneNode>;
  roots: number[];
  studioSelection: number[];

  tl: TimelineState | null;
  tickAt: number;
  tracks: WireTrack[];
  groups: WireGroup[];

  selKeys: Set<KeyId>;
  selTracks: Set<number>;
  filter: 'selected' | 'all';
  search: string;
  /** track kinds shown (empty = all) */
  trackKinds: TrackKind[];
  collapsed: Set<number>;
  snap: boolean;
  /** which keys snapping lands on: the tracks being worked on, every track, or none */
  snapKeys: 'track' | 'all' | 'none';
  showEnglish: boolean;
  clipboard: { refs: KeyRef[]; base: number } | null;

  toasts: Toast[];
  /** recent toasts, newest first (status bar › Messages) */
  messages: Message[];
  unreadMessages: number;

  centerView: 'dope' | 'graph';
  leftTab: 'scene' | 'tracks' | 'poses' | 'camera';
  rightTab: 'inspector' | 'object' | 'character' | 'look' | 'translate';
  sceneBrowser: boolean;
  translateQuery: string;
  /** Bumped on every timeline/scene refresh so panels can re-fetch derived data. */
  revision: number;

  autoKey: boolean;
  autoKeyNew: boolean;
  /** Changes in Studio since the last seek/key that aren't keyed yet. */
  pending: number;
  /** The scene's audio track (dialogue/music synced to Timeline) and its waveform, if any. */
  /** The scene's audio clips, in the order they were added. */
  audio: AudioClipInfo[];
  /** Shot sequencer: the scene's shots (time ranges with their own camera). */
  shots: Shot[];
  /** the shot picked in Shoot › Shots (the track, the storyboard and the timeline ruler share it) */
  selShotId: string | null;
  /** Studio's camera switches to each shot's camera while the timeline plays */
  liveCuts: boolean;
  /** Studio's own view follows the edit too (else only the monitor and renders do). */
  studioEdit: boolean;
  /** the scene's angles (camera setups to reuse) */
  angles: Angle[];
  /** still shots that have camera keys in them: they play those keys */
  keyedShots: string[];
  workingShotId: string | null;
  frameFullTimeline: boolean;
  loopShot: boolean;
  renderShotIds: string[] | null;
  sceneName: string | null;
  /** A scene is being opened (from here, Studio's Load screen or a recovery backup): the app holds its input until it's in. */
  sceneBusy: { name: string | null; since: number } | null;
  sceneFilter: 'all' | 'fav' | 'recent';
  /** Waveform per clip id. */
  audioPeaks: Record<number, AudioPeaks>;
  /** While Studio plays one clip by itself (Listen): which, and seconds into it; null otherwise. */
  audioListen: { id: number; at: number } | null;
  /** This PC's audio output delay (ms) and Unity's own mixer delay (ms). */
  audioDelay: { output: number; mixer: number };
  audioMix: AudioMix;
  /** Listening to the air's sounds while the timeline is stopped. */
  airListen: boolean;
  /** Beat markers on the audio lanes (and snapping to them). */
  showBeats: boolean;
  /** Each clip's beats, while beats are shown. */
  audioBeats: Record<number, AudioBeats>;
  /** Mini mode: the window is a small always-on-top strip with just the timeline. */
  miniMode: boolean;
  /** Key edits were made but Studio held them back to protect the unkeyed changes (the pose doesn't show them yet). */
  poseStale: boolean;
  groupMode: 'objects' | 'folders';
  settingsOpen: boolean;

  workspace: Workspace;
  /** the workspace before Settings was opened (the gear button goes back to it) */
  lastWorkspace: Workspace;
  libraryPage: LibraryPage;
  settingsPage: LibraryPage;
  /** Shoot › Output: a video or pictures. */
  outputMode: 'video' | 'pictures';
  /** Animate › Motion builder: the motion clip shelf beside the lanes is open. */
  clipShelf: boolean;
  paletteOpen: boolean;
  helpOpen: boolean;
  /** the characters the animation browser window is open for (null = closed) */
  animBrowserFor: number[] | null;
  /** Experimental live preview window (a trial). */
  previewOpen: boolean;
  /** Material tweaks queued to be saved with the next look preset. */
  lookRules: { shader: string; prop: string; type: 'float' | 'color'; value: number | number[]; parts?: string[] }[];
  /** Running batch translation (Settings › Translations), shown as progress in the status bar. */
  translateJob: { done: number; total: number; engine: string } | null;
}

export type Workspace = 'animate' | 'pose' | 'look' | 'shoot' | 'library' | 'settings';
/** Library pages (content) and Settings pages (the app): both open through openLibrary(). */
export type LibraryPage = 'scenes' | 'health' | 'characters' | 'items' | 'maps' | 'backgrounds' | 'templates' | 'macros' | 'translate' | 'settings' | 'studio' | 'shortcuts' | 'about' | 'help' | 'appearance';
const SETTINGS_PAGES: LibraryPage[] = ['help', 'settings', 'studio', 'translate', 'shortcuts', 'about', 'appearance'];
export const isSettingsPage = (p: LibraryPage) => SETTINGS_PAGES.includes(p);
const WORKSPACES: Workspace[] = ['animate', 'pose', 'look', 'shoot', 'library', 'settings'];

export function setWorkspace(w: Workspace) {
  const cur = get().workspace;
  set({ workspace: w, ...(w === 'animate' ? {} : { loopShot: false }), ...(w === 'settings' && cur !== 'settings' ? { lastWorkspace: cur } : {}) });
  if (w !== 'settings') lsSet('studioex.workspace', w);
}

/** Open a Library page (scenes, characters, quick actions) or a Settings page (mod settings, translations…). */
export function openLibrary(page: LibraryPage) {
  if (isSettingsPage(page)) {
    setWorkspace('settings');
    set({ settingsPage: page });
  } else {
    setWorkspace('library');
    set({ libraryPage: page });
  }
}

export const useStore = create<AppState>(() => ({
  status: 'closed',
  hello: null,
  nodes: {},
  roots: [],
  studioSelection: [],
  tl: null,
  tickAt: 0,
  tracks: [],
  groups: [],
  selKeys: new Set(),
  selTracks: new Set(),
  filter: (lsGet('studioex.filter') as 'selected' | 'all') || 'selected',
  search: '',
  trackKinds: ((): TrackKind[] => {
    try {
      const v = JSON.parse(lsGet('studioex.trackKinds') ?? '[]');
      return Array.isArray(v) ? v.filter((x) => (TRACK_KINDS as readonly string[]).includes(x)) : [];
    } catch {
      return [];
    }
  })(),
  collapsed: new Set(),
  snap: true,
  snapKeys: ((v) => (v === 'all' || v === 'none' ? v : 'track'))(lsGet('studioex.snapKeys')),
  showEnglish: lsGet('studioex.english') !== '0',
  clipboard: null,
  toasts: [],
  messages: [],
  unreadMessages: 0,
  centerView: (lsGet('studioex.view') as 'dope' | 'graph') || 'dope',
  leftTab: 'scene',
  rightTab: 'inspector',
  sceneBrowser: false,
  translateQuery: '',
  translateJob: null,
  revision: 0,
  autoKey: false,
  autoKeyNew: lsGet('studioex.autoKeyNew') !== '0',
  pending: 0,
  poseStale: false,
  audio: [],
  audioPeaks: {},
  audioListen: null,
  audioDelay: { output: 0, mixer: 0 },
  audioMix: DEFAULT_MIX,
  airListen: false,
  showBeats: (() => {
    try {
      return localStorage.getItem('kf.showBeats') === '1';
    } catch {
      return false;
    }
  })(),
  audioBeats: {},
  miniMode: false,
  shots: [], selShotId: null, liveCuts: false, studioEdit: false, angles: [], keyedShots: [], workingShotId: null, frameFullTimeline: false, loopShot: false, renderShotIds: null, sceneName: null, sceneBusy: null, sceneFilter: 'all',
  groupMode: (lsGet('studioex.groupMode') as 'objects' | 'folders') || 'objects',
  settingsOpen: false,
  workspace: WORKSPACES.includes(lsGet('studioex.workspace') as Workspace) && lsGet('studioex.workspace') !== 'settings' ? (lsGet('studioex.workspace') as Workspace) : 'animate',
  lastWorkspace: 'animate',
  libraryPage: 'scenes',
  settingsPage: 'settings',
  clipShelf: (() => {
    try {
      return localStorage.getItem('kf.clipShelf') === '1';
    } catch {
      return false;
    }
  })(),
  outputMode: (() => {
    try {
      return localStorage.getItem('kf.output.mode') === 'pictures' ? 'pictures' : 'video';
    } catch {
      return 'video';
    }
  })(),
  paletteOpen: false,
  helpOpen: false,
  animBrowserFor: null,
  previewOpen: false,
  lookRules: [],
}));

// ---------------------------------------------------------------------------
// Key what changed / auto-key
// ---------------------------------------------------------------------------
export function workingShot(s: AppState) {
  return s.shots.find((shot) => shot.id === s.workingShotId);
}

export function renderShots(ids: string[]) {
  set({ renderShotIds: ids, loopShot: false });
  showTab('shoot', 'render');
}

/** Whether Ctrl+S saves over the open scene (a backup of the old version kept) rather than as a new file. */
export function saveOverOn(): boolean {
  try {
    return localStorage.getItem('kf.save.over') !== '0';
  } catch {
    return true;
  }
}
export function setSaveOver(on: boolean) {
  lsSet('kf.save.over', on ? '1' : '0');
  window.dispatchEvent(new CustomEvent('kf:save-mode'));
}

/**
 * Saves the scene in CharaStudio through Studio's own Save, so every mod's save hooks run. 'over' replaces the open
 * scene's file (its old version goes to UserData/StudioEX/scene-backups, newest 10 kept); without an open file, or
 * with 'new', it's a new file like Studio's Save. Default: what the Ctrl+S setting says.
 */
export async function saveSceneFile(mode: 'over' | 'new' = saveOverOn() ? 'over' : 'new') {
  const over = mode === 'over' && !!get().hello?.commands.includes('scene.backups');
  const result = await call<boolean | string | { file: string; overwritten: boolean }>('scene.save', over ? { returnName: true, overwrite: true } : { returnName: true });
  if (result && typeof result === 'object') toast(result.overwritten ? `Saved over ${result.file}` : `Saved as ${result.file}`, 'done');
  else if (typeof result === 'string') toast(`Saved ${result}`, 'done');
  else if (result === true) toast('Save requested in CharaStudio');
  return result;
}

/** Re-read the scene's shots (and whether Play the edit is on). */
export async function refreshShots() {
  if (get().hello?.commands.includes('shots.state')) {
    const r = await bridge.request<{ shots: Shot[]; liveCuts: boolean; studioEdit?: boolean; angles?: Angle[]; keyed?: string[] }>('shots.state').catch(() => null);
    set({ shots: r?.shots ?? [], liveCuts: !!r?.liveCuts, studioEdit: !!r?.studioEdit, angles: r?.angles ?? [], keyedShots: r?.keyed ?? [] });
  } else {
    const s = await bridge.request<Shot[]>('shots.get').catch(() => null);
    set({ shots: s ?? [] });
  }
  const sel = get().selShotId;
  if (sel && !get().shots.some((x) => x.id === sel)) set({ selShotId: null });
}

/** The bridge loops the shot being looped (frame-accurate); sent whenever it, its times or the loop switch change. */
let sentLoop = '';
function syncLoopRange() {
  const s = get();
  if (s.status !== 'open' || !s.hello?.commands.includes('timeline.loopRange')) return;
  const shot = s.loopShot ? workingShot(s) : undefined;
  const want = shot ? `${shot.start}|${shot.end}` : '';
  if (want === sentLoop) return;
  sentLoop = want;
  bridge.request('timeline.loopRange', shot ? { start: shot.start, end: shot.end } : {}).catch(() => (sentLoop = ''));
}
useStore.subscribe((s, p) => {
  if (s.loopShot !== p.loopShot || s.workingShotId !== p.workingShotId || s.shots !== p.shots || s.hello !== p.hello) syncLoopRange();
});

/** Save the whole shot list (shown at once; one undo step in Studio, named by `label`). */
export async function saveShots(next: Shot[], label = 'Edit shots') {
  const before = get().shots;
  set({ shots: next });
  const r = await call<Shot[]>('shots.set', { shots: next, label });
  set({ shots: r ?? before });
  return !!r;
}

/** Studio's own view follows the edit too (off: Studio's view stays your work camera; the monitor and renders show the edit). */
export async function setStudioEdit(on: boolean) {
  set({ studioEdit: on });
  const r = await call<{ studioEdit: boolean }>('shots.setStudioEdit', { on });
  if (r) set({ studioEdit: !!r.studioEdit });
}

export async function setLiveCuts(on: boolean) {
  set({ liveCuts: on });
  const r = await call<{ shots: Shot[]; liveCuts: boolean }>('shots.setLiveCuts', { on });
  if (r) set({ liveCuts: r.liveCuts });
}

type AudioGet = {
  clips: AudioClipInfo[];
  previewing: boolean;
  previewId: number;
  previewAt: number;
  outputDelay?: number;
  mixerDelay?: number;
  mix?: AudioMix;
  airListen?: boolean;
  added?: number;
};
let listenTimer = 0;
const stopListenTimer = () => {
  window.clearInterval(listenTimer);
  listenTimer = 0;
};
/** Listen: Studio plays one clip by itself (the animation doesn't move), from `from` seconds into it; null stops. */
export async function listenAudio(id: number | null, from = 0) {
  stopListenTimer();
  const r = await call<AudioGet>('audio.preview', id == null ? { on: false } : { on: true, id, from: Math.max(0, from) });
  const now = r?.previewing ? { id: r.previewId, at: r.previewAt } : null;
  set({ audioListen: now });
  if (!now) return;
  listenTimer = window.setInterval(async () => {
    const g = await bridge.request<AudioGet>('audio.get').catch(() => null);
    set({ audioListen: g?.previewing ? { id: g.previewId, at: g.previewAt } : null });
    if (!g?.previewing) stopListenTimer();
  }, 100);
}

/**
 * Add audio to the timeline: a WAV (in UserData/audio, or any path — Studio copies it there), or any other kind the
 * window can decode (MP3, OGG, FLAC, M4A…: turned into a WAV first). Returns the new clip's id.
 */
export async function addAudio(input: string | { path?: string; file?: File }, offset = 0, values?: AudioPatch & { name?: string }) {
  let file: string;
  try {
    file = typeof input === 'string' && /\.wav$/i.test(input) ? input : await wavPathFor(typeof input === 'string' ? { path: input } : input);
  } catch (e) {
    toast((e as Error).message, 'error');
    return undefined;
  }
  const r = await call<AudioGet>('audio.add', values ? { file, offset, values } : { file, offset });
  if (!r) return undefined;
  await refreshAudio();
  toast('Audio added');
  return r.added;
}
/** Swap one clip's file, keeping where it starts. */
export async function replaceAudio(id: number, input: string | { path?: string; file?: File }) {
  let file: string;
  try {
    file = typeof input === 'string' && /\.wav$/i.test(input) ? input : await wavPathFor(typeof input === 'string' ? { path: input } : input);
  } catch (e) {
    toast((e as Error).message, 'error');
    return false;
  }
  const r = await call('audio.load', { id, file });
  if (r) await refreshAudio();
  return !!r;
}
/** Pick an audio file with the file dialog: add it (at `offset`), or swap clip `replace`'s file. */
export async function pickAudio(offset = 0, replace?: number) {
  const p = await window.studioEx?.openAudio?.();
  if (!p) return false;
  return replace != null ? replaceAudio(replace, p) : (await addAudio(p, offset)) != null;
}
/** What a clip is called: its own name, else Studio's name for its sound, else its file without ".wav". */
export const audioName = (c: { file: string; name?: string; studioName?: string }) => c.name?.trim() || c.studioName || c.file.replace(/\.wav$/i, '');

export async function setAudio(id: number, patch: AudioPatch) {
  // optimistic: no jump back while the bridge answers
  set({ audio: get().audio.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  await call('audio.set', { id, ...patch });
  await refreshAudio();
}
/** The mix: master, group levels, ducking, the limiter, the air's sounds. */
export async function setAudioMix(patch: Partial<AudioMix>) {
  set({ audioMix: { ...get().audioMix, ...patch } });
  await call('audio.mix', patch);
  await refreshAudio();
}
// sliders and drags: shown at once, sent at most once a frame (one undo step per drag: the bridge folds them)
const liveClips = new Map<number, AudioPatch>();
let liveMix: Partial<AudioMix> | null = null;
let liveFrame = 0;
let liveRefresh = 0;
function flushLive() {
  liveFrame = 0;
  for (const [id, p] of liveClips) bridge.request('audio.set', { id, ...p }).catch((e) => toast((e as Error).message, 'error'));
  liveClips.clear();
  if (liveMix) bridge.request('audio.mix', liveMix).catch((e) => toast((e as Error).message, 'error'));
  liveMix = null;
  window.clearTimeout(liveRefresh);
  liveRefresh = window.setTimeout(refreshAudio, 300);
}
/** A clip change while dragging a slider or a volume key. */
export function setAudioLive(id: number, patch: AudioPatch) {
  set({ audio: get().audio.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  liveClips.set(id, { ...(liveClips.get(id) ?? {}), ...patch });
  if (!liveFrame) liveFrame = requestAnimationFrame(flushLive);
}
/** A mix change while dragging a slider. */
export function setAudioMixLive(patch: Partial<AudioMix>) {
  set({ audioMix: { ...get().audioMix, ...patch } });
  liveMix = { ...(liveMix ?? {}), ...patch };
  if (!liveFrame) liveFrame = requestAnimationFrame(flushLive);
}
/** Two clips from one at the playhead (or `at`). */
export async function splitAudio(id: number, at = liveTime()) {
  const r = await call<AudioGet>('audio.split', { id, at: Math.round(at * 1000) / 1000 });
  if (r) await refreshAudio();
  return r?.added;
}
/** A copy, right after the clip (or at `offset`). */
export async function duplicateAudio(id: number, offset?: number) {
  const r = await call<AudioGet>('audio.duplicate', offset == null ? { id } : { id, offset });
  if (r) await refreshAudio();
  return r?.added;
}
/** This clip fades out while the next one that starts during it fades in. */
export async function crossfadeAudio(id: number) {
  const r = await call('audio.crossfade', { id });
  if (r) (await refreshAudio(), toast('Crossfaded', 'done'));
}
/** Each clip's boost set so they sound about as loud as each other. */
export async function evenOutAudio(ids?: number[]) {
  const r = await call('audio.normalize', ids ? { ids } : {});
  if (r) (await refreshAudio(), toast('Loudness evened out', 'done'));
}
/** Listen to the air's sounds while the timeline is stopped (on / off). */
export async function listenAir(on: boolean) {
  set({ airListen: on });
  await call('audio.airListen', { on });
}
/** Beat markers on the audio lanes (and snapping to them), remembered on this PC. */
export function setShowBeats(on: boolean) {
  set({ showBeats: on });
  try {
    localStorage.setItem('kf.showBeats', on ? '1' : '0');
  } catch {
    /* storage unavailable */
  }
  if (on) void loadBeats();
}
/** What each clip's beats were read for: read again when it moves, loops, changes speed or file. */
const beatsKey = new Map<number, string>();
const clipBeatsKey = (c: AudioClipInfo) => [c.file, c.offset, c.speed, c.trimIn, c.trimOut, c.loopFor, c.phase].join('|');
/** Each readable clip's beats (only those that changed since last time); one read at a time, the latest wins. */
let beatsRun: Promise<void> | null = null;
let beatsAgain = false;
export function loadBeats(): Promise<void> {
  if (beatsRun) {
    beatsAgain = true; // read again once this one is done, with the clips as they are then
    return beatsRun;
  }
  beatsRun = (async () => {
    do {
      beatsAgain = false;
      const clips = get().audio;
      for (const c of clips) {
        if (!c.readable || (get().audioBeats[c.id] && beatsKey.get(c.id) === clipBeatsKey(c))) continue;
        const b = await bridge.request<AudioBeats>('audio.beats', { id: c.id }).catch(() => null);
        if (!b) continue;
        beatsKey.set(c.id, clipBeatsKey(c));
        set({ audioBeats: { ...get().audioBeats, [c.id]: { bpm: b.bpm, confidence: b.confidence, beats: b.beats, onsets: b.onsets } } });
      }
      const live = new Set(get().audio.map((c) => c.id));
      const kept = Object.fromEntries(Object.entries(get().audioBeats).filter(([id]) => live.has(Number(id))));
      set({ audioBeats: kept });
    } while (beatsAgain);
  })().finally(() => (beatsRun = null));
  return beatsRun;
}
/** Mini mode on/off: the window becomes a small timeline strip kept on top of other windows, or goes back. */
export async function setMiniMode(on: boolean) {
  const r = await window.studioEx?.setMini?.(on).catch(() => on);
  set({ miniMode: r ?? on });
}

/** Play the audio this much early while the timeline plays (headphones heard late); this PC only, not in renders. */
export async function setAudioDelay(ms: number) {
  set({ audioDelay: { ...get().audioDelay, output: ms } });
  await call('audio.setDelay', { ms: Math.round(ms) });
}
export async function removeAudio(id: number) {
  if (get().audioListen?.id === id) stopListenTimer();
  await call('audio.remove', { id });
  await refreshAudio();
}

/** Which file each clip's waveform was read from, so a swapped file is read again. */
const peaksFile = new Map<number, string>();
/** Re-read the scene's audio clips (and the waveform of any clip that's new or changed file). */
export async function refreshAudio() {
  const a = await bridge.request<AudioGet>('audio.get').catch(() => null);
  // couldn't ask (a hiccup): keep what's shown rather than emptying the clips and the mix
  if (!a) return;
  const clips = a.clips ?? [];
  const listen = a.previewing ? { id: a.previewId, at: a.previewAt } : null;
  if (!listen) stopListenTimer();
  set({
    audio: clips,
    audioListen: listen,
    audioDelay: { output: a.outputDelay ?? 0, mixer: a.mixerDelay ?? 0 },
    audioMix: a.mix ?? DEFAULT_MIX,
    airListen: !!a.airListen,
  });
  const ids = new Set(clips.map((c) => c.id));
  const kept = get().audioPeaks;
  if (Object.keys(kept).some((id) => !ids.has(Number(id)))) {
    const peaks = { ...kept };
    for (const id of Object.keys(peaks).map(Number)) if (!ids.has(id)) delete peaks[id];
    set({ audioPeaks: peaks });
  }
  if (get().showBeats) void loadBeats();
  for (const c of clips) {
    if (get().audioPeaks[c.id] && peaksFile.get(c.id) === c.file) continue;
    const p = await bridge.request<AudioPeaks>('audio.peaks', { id: c.id, perSecond: 100 }).catch(() => null);
    if (!p) continue;
    // merged in as it arrives (another refresh may have run meanwhile): only if the clip is still there, same file
    if (get().audio.find((x) => x.id === c.id)?.file !== c.file) continue;
    peaksFile.set(c.id, c.file);
    set({ audioPeaks: { ...get().audioPeaks, [c.id]: { perSecond: p.perSecond, peaks: p.peaks } } });
  }
}

/** Throw away the unkeyed changes in Studio: the pose goes back to the keys (and shows held-back key edits). */
export async function resetPose() {
  const r = await call<boolean>('timeline.resetPose');
  if (r === undefined) return;
  set({ pending: 0, poseStale: false });
  toast('Pose reset to the keys');
}

export async function keyChanged() {
  const n = await call<number>('timeline.keyChanged', { includeNew: get().autoKeyNew });
  if (n === undefined) return;
  if (n === 0) toast('Nothing changed since the last key');
  else toast(`Keyed ${n} change${n > 1 ? 's' : ''}`);
  set({ pending: 0 });
  await refreshTimeline();
}

export async function setAutoKey(on: boolean, newTracks = get().autoKeyNew) {
  const r = await call<{ on: boolean; newTracks: boolean }>('timeline.setAutoKey', { on, newTracks });
  if (r) {
    set({ autoKey: r.on, autoKeyNew: r.newTracks });
    lsSet('studioex.autoKeyNew', r.newTracks ? '1' : '0');
    toast(r.on ? 'Auto-key on' : 'Auto-key off');
  }
}

// ---------------------------------------------------------------------------
// Timeline folders
// ---------------------------------------------------------------------------
export async function createFolder(name: string, trackIds: number[]): Promise<number | undefined> {
  if (!trackIds.length) {
    toast('Select some tracks first');
    return undefined;
  }
  const id = await call<number>('timeline.groupCreate', { name, tracks: trackIds });
  await refreshTimeline();
  return id;
}
export async function moveToFolder(trackIds: number[], group: number) {
  await call('timeline.groupMove', { tracks: trackIds, group });
  await refreshTimeline();
}
export async function renameFolder(group: number, name: string) {
  await call('timeline.groupRename', { group, name });
  await refreshTimeline();
}
export async function ungroupFolder(group: number) {
  await call('timeline.groupDelete', { group });
  await refreshTimeline();
}
export function setFolderExpanded(group: number, expanded: boolean) {
  set((s) => ({ groups: s.groups.map((g) => (g.id === group ? { ...g, expanded } : g)) }));
  call('timeline.groupExpand', { group, expanded });
}

/** Characters among the objects selected in Studio. */
/**
 * Timeline settings without the fast-changing playhead time. Subscribing to `s.tl` directly re-renders on
 * every tick (30 Hz while playing) — use this in components that only show settings / play state.
 */
export function useTlInfo() {
  return useStore(
    useShallow((s) => ({
      has: !!s.tl,
      duration: s.tl?.duration ?? 0,
      fps: s.tl?.fps ?? 60,
      speed: s.tl?.speed ?? 1,
      playing: !!s.tl?.playing,
      uiVisible: !!s.tl?.uiVisible,
    })),
  );
}

export function selectedCharacters(): number[] {
  const { studioSelection, nodes } = get();
  return studioSelection.filter((id) => nodes[id]?.type === 'Char');
}

/** Open the Translate tab focused on a specific string. */
export function editTranslation(text: string) {
  set({ translateQuery: text });
  openLibrary('translate');
}

/** Switch workspace and bring one of its center sub-tabs forward (e.g. Animate › Face). */
/** The Motion builder's motion clip shelf, open or shut (remembered). */
export function setClipShelf(open: boolean) {
  set({ clipShelf: open });
  lsSet('kf.clipShelf', open ? '1' : '0');
}

/** Shoot › Output in one mode (video or pictures). */
export function setOutputMode(mode: 'video' | 'pictures') {
  set({ outputMode: mode });
  lsSet('kf.output.mode', mode);
}

// tabs that moved in the reorganisation: old names still lead to the new places
const MOVED: Record<string, { ws: Workspace; tab?: string; library?: LibraryPage; output?: 'video' | 'pictures'; shelf?: boolean }> = {
  'animate:clips': { ws: 'animate', tab: 'motion', shelf: true },
  'shoot:render': { ws: 'shoot', tab: 'output', output: 'video' },
  'shoot:stills': { ws: 'shoot', tab: 'output', output: 'pictures' },
  'shoot:templates': { ws: 'library', library: 'templates' },
  'look:settings': { ws: 'look', tab: 'picture' },
  'look:effects': { ws: 'look', tab: 'picture' },
};

export function showTab(workspace: Workspace, tab: string) {
  const moved = MOVED[`${workspace}:${tab}`];
  if (moved) {
    if (moved.output) setOutputMode(moved.output);
    if (moved.shelf) setClipShelf(true);
    if (moved.library) return openLibrary(moved.library);
    workspace = moved.ws;
    tab = moved.tab ?? tab;
  }
  let stored = false;
  try {
    localStorage.setItem(`kf.center.${workspace}`, tab);
    stored = true;
  } catch {
    /* ignore */
  }
  const alreadyMounted = get().workspace === workspace;
  setWorkspace(workspace);
  const selectTab = () => window.dispatchEvent(new CustomEvent('kf:center-tab', { detail: { ws: workspace, tab } }));
  if (alreadyMounted) selectTab();
  else if (!stored) requestAnimationFrame(selectTab);
}

/** Switch workspace and open (and scroll to) one of its side-panel groups. */
export function showPanel(workspace: Workspace, group: string) {
  try {
    localStorage.setItem(`kf.group.${workspace}.${group}`, '1');
  } catch {
    /* ignore */
  }
  setWorkspace(workspace);
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('kf:reveal-group', { detail: { ws: workspace, id: group } })));
}

const set = useStore.setState;
const get = useStore.getState;

function lsGet(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
export function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
let toastId = 1;
/**
 * A short message that pops up above the transport bar. It stays long enough to read (longer text, longer
 * time), pauses while the mouse is on it, and is kept in the Messages list in the status bar afterwards.
 */
// a Studio hotkey just ran: for a few seconds, what the app says also shows in Studio's window (studio.flash)
let echoUntil = 0;
export function echoToastsToStudio(ms = 4000) {
  echoUntil = Date.now() + ms;
}

export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = toastId++;
  if (Date.now() < echoUntil) bridge.request('studio.flash', { text, seconds: kind === 'error' ? 3 : 1.8 }).catch(() => {});
  if (kind === 'error') log('error', text, 'ui');
  const base = kind === 'error' ? 4000 : kind === 'done' ? 2600 : 2200;
  const ms = Math.min(16000, base + text.length * 55); // ~ a comfortable reading pace
  set((s) => {
    // the same message again (a repeated click) refreshes the one on screen instead of stacking
    const toasts = s.toasts.filter((t) => t.text !== text || t.kind !== kind);
    return {
      toasts: [...toasts.slice(-3), { id, kind, text, ms }],
      messages: [{ id, kind, text, at: Date.now() }, ...s.messages].slice(0, 60),
      unreadMessages: s.unreadMessages + 1,
    };
  });
}

export function dismissToast(id: number) {
  set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T | undefined> {
  try {
    return await bridge.request<T>(cmd, args);
  } catch (e) {
    toast((e as Error).message, 'error');
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Live time (extrapolated between ticks so the playhead moves smoothly)
// ---------------------------------------------------------------------------
export function liveTime(): number {
  const { tl, tickAt } = get();
  if (!tl) return 0;
  if (!tl.playing || tl.duration <= 0) return tl.time;
  // Ticks come at ~30 Hz; never extrapolate more than a short gap (stalled/lagging connection).
  const dt = Math.min(0.5, (performance.now() - tickAt) / 1000);
  const t = tl.time + dt * tl.speed;
  return ((t % tl.duration) + tl.duration) % tl.duration;
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------
let tlInFlight = false;
let tlQueued = false;
let pendingReselect: KeyRef[] | null = null;
let lastTimelineError = '';

let tlRetries = 0;

/** Auto-key, unkeyed-change count and held-back edits as the plugin has them (they outlive app restarts). */
function syncTimelineFlags(attempt = 0) {
  Promise.all([bridge.request<{ on: boolean }>('timeline.setAutoKey', {}), bridge.request<{ pending?: number; poseStale?: boolean }>('timeline.state')])
    .then(([ak, st]) => set({ autoKey: ak.on, pending: st.pending ?? 0, poseStale: !!st.poseStale }))
    .catch(() => {
      if (attempt < 60 && get().status === 'open') window.setTimeout(() => syncTimelineFlags(attempt + 1), 1500);
    });
}
export async function refreshTimeline() {
  if (tlInFlight) {
    tlQueued = true;
    return;
  }
  tlInFlight = true;
  try {
    const t0 = performance.now();
    const data = await bridge.request<TimelineData>('timeline.get');
    const t1 = performance.now();
    const { groups, tracks, ...state } = data;
    set((s) => ({ tl: state, tickAt: performance.now(), tracks, groups, revision: s.revision + 1 }));
    reconcileSelection();
    perfRecord('timelineFetch', t1 - t0); // request + JSON parse
    perfRecord('timelineApply', performance.now() - t1); // store update + React render
    lastTimelineError = '';
    tlRetries = 0;
  } catch (e) {
    // Disconnects are covered by the status UI; anything else must be visible, not an empty sheet.
    const msg = (e as Error).message;
    // Studio is still starting (Timeline loads a few seconds after the bridge): try again quietly.
    if (/not loaded yet/i.test(msg) && get().status === 'open' && tlRetries++ < 60) {
      window.setTimeout(() => {
        if (get().status === 'open') refreshTimeline();
      }, 1500);
      return;
    }
    if (get().status === 'open' && msg !== lastTimelineError && !/not connected|disconnected/i.test(msg)) {
      lastTimelineError = msg;
      toast(`Couldn't read the timeline from Studio: ${msg}`, 'error');
    }
  } finally {
    tlInFlight = false;
    if (tlQueued) {
      tlQueued = false;
      refreshTimeline();
    }
  }
}

function reconcileSelection() {
  const { tracks, selKeys, selTracks } = get();
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const next = new Set<KeyId>();
  const findNear = (r: KeyRef) => {
    const tr = byId.get(r.track);
    if (!tr) return;
    let best: number | undefined;
    for (const k of tr.keys) if (Math.abs(k[0] - r.t) < 1e-3 && (best === undefined || Math.abs(k[0] - r.t) < Math.abs(best - r.t))) best = k[0];
    if (best !== undefined) next.add(keyId(r.track, best));
  };
  if (pendingReselect) {
    pendingReselect.forEach(findNear);
    pendingReselect = null;
  } else {
    selKeys.forEach((id) => findNear(parseKeyId(id)));
  }
  const nextTracks = new Set([...selTracks].filter((id) => byId.has(id)));
  set({ selKeys: next, selTracks: nextTracks });
}

export async function refreshScene() {
  try {
    const data = await bridge.request<SceneData>('scene.get');
    const nodes: Record<number, SceneNode> = {};
    for (const n of data.nodes) {
      if (n.type.startsWith('Char')) n.type = 'Char'; // older bridge builds sent CharFemale/CharMale
      nodes[n.id] = n;
    }
    set((s) => ({ nodes, sceneName: data.fileName ?? null, roots: data.roots, studioSelection: data.selected, revision: s.revision + 1 }));
  } catch {
    /* ignore */
  }
}

let refreshTimer: number | undefined;
function scheduleTimelineRefresh() {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(refreshTimeline, 40);
}
let sceneTimer: number | undefined;
function scheduleSceneRefresh() {
  window.clearTimeout(sceneTimer);
  sceneTimer = window.setTimeout(refreshScene, 80);
}

interface SceneBusyState {
  busy: boolean;
  name: string | null;
  seconds: number;
}
let busyFallback = 0;
let busyNews = 0; // "scene.busy" events heard so far
function applySceneBusy(d: SceneBusyState | undefined) {
  if (!d) return;
  busyNews++;
  window.clearTimeout(busyFallback);
  const was = get().sceneBusy; // a load started here keeps the name and start time it showed
  set({ sceneBusy: d.busy ? { name: was?.name ?? d.name ?? null, since: was?.since ?? Date.now() - (d.seconds ?? 0) * 1000 } : null });
}

/**
 * Open a scene file in Studio. The app holds its input at once; the bridge says when the load starts (usually
 * before this call even answers) and when the scene is in, which ends the hold. A bridge too old to say so, or a
 * load that never started, lets go after a few seconds.
 */
export async function loadSceneFile(path: string): Promise<boolean> {
  const name = path.split(/[\\/]/).pop()?.replace(/\.png$/i, '') ?? null;
  const heard = busyNews;
  window.clearTimeout(busyFallback);
  set({ sceneBusy: { name, since: Date.now() } });
  const ok = (await call('scene.load', { path })) !== undefined;
  if (!ok) set({ sceneBusy: null });
  else if (busyNews === heard) busyFallback = window.setTimeout(() => busyNews === heard && set({ sceneBusy: null }), 4000);
  return ok;
}

let bridgeStarted = false;
export function initBridge() {
  if (bridgeStarted) return;
  bridgeStarted = true;
  bridge.on('$status', async (s) => {
    // only the moments it connects and drops (not every reconnect attempt while Studio is closed)
    if (s !== get().status && (s === 'open' || get().status === 'open')) log('info', s === 'open' ? 'bridge connected' : 'bridge connection lost', 'bridge');
    set({ status: s as ConnectionStatus });
    // Offline: stop extrapolating the playhead (and the canvases redrawing every frame for it).
    if (s !== 'open') {
      import('./studioUi').then((m) => m.useStudioUi.setState({ ui: null }));
      set({ workingShotId: null, frameFullTimeline: false, loopShot: false, renderShotIds: null, sceneName: null, sceneBusy: null });
      sentLoop = ''; // the bridge drops its loop when the app goes away
      const tl = get().tl;
      if (tl?.playing) set({ tl: { ...tl, playing: false, time: liveTime() } });
    }
    if (s === 'open') {
      const hello = await call<Hello>('hello');
      set({ hello: hello ?? null });
      if (hello) {
        log('info', `connected to bridge ${hello.plugin} (Unity ${hello.unity})`, 'bridge');
        for (const f of hello.features ?? []) if (f.status === 'off' || f.status === 'untested') log(f.status === 'off' ? 'warn' : 'info', `${f.label}: ${f.reason}`, 'compat');
      }
      // Plugin state survives app restarts; read auto-key back instead of assuming off.
      // ...and unkeyed changes / held-back edits (only their changes are pushed as events). Quiet: while Studio
      // is still starting Timeline isn't loaded yet; the timeline refresh below retries and these follow it.
      if (hello?.commands.includes('scene.busy')) void call<SceneBusyState>('scene.busy').then(applySceneBusy);
      if (hello?.timeline) syncTimelineFlags();
      if (hello?.commands.includes('audio.get')) refreshAudio();
      if (hello?.commands.includes('shots.get')) refreshShots();
      if (hello?.commands.includes('ui.get')) import('./studioUi').then((m) => m.syncStudioUi());
      refreshScene();
      if (hello?.commands.includes('recovery.state')) import('../lib/recovery').then((m) => m.offerRecovery());
      if (hello?.timeline) refreshTimeline();
      else if (hello) toast(hello.features?.find((f) => f.id === 'timeline')?.reason ?? 'Timeline plugin not found in this Studio install', 'error');
    }
  });
  bridge.on('timeline.tick', (d) => {
    const tick = d as TimelineState;
    const state = get();
    const shot = workingShot(state);
    // older bridges: loop from here (newer ones loop the shot themselves, every frame — see syncLoopRange)
    if (state.loopShot && shot && tick.playing && !state.hello?.commands.includes('timeline.loopRange') &&
        (tick.time >= Math.min(shot.end, tick.duration) || tick.time < shot.start)) {
      if (shot.start < tick.duration) bridge.send('timeline.seek', { t: shot.start });
    }
    // While scrubbing, ticks echoing *earlier* seeks arrive after the newer optimistic position:
    // keep our time for a moment so the playhead doesn't jump backwards.
    if (!tick.playing && performance.now() - lastLocalSeek < 250) {
      const cur = get().tl;
      if (cur) {
        set({ tl: { ...cur, ...tick, time: cur.time }, tickAt: performance.now() });
        return;
      }
    }
    set({ tl: { ...(get().tl ?? {}), ...tick }, tickAt: performance.now() });
  });
  // a mod turned out to lack something while in use: its feature is off now
  bridge.on('compat.changed', () => void call<Hello>('hello').then((hello) => hello && set({ hello })));
  bridge.on('timeline.changed', () => {
    scheduleTimelineRefresh();
    if (get().shots.length) refreshShots(); // camera keys added or removed: which shots play their keys
  });
  bridge.on('scene.changed', scheduleSceneRefresh);
  // clips added, swapped or removed anywhere (a template, a scene load, another window)
  let audioTimer = 0;
  bridge.on('audio.changed', () => {
    window.clearTimeout(audioTimer);
    audioTimer = window.setTimeout(refreshAudio, 80);
  });
  // shots changed anywhere (undo, a scene load, another window): read them again, once per burst
  let shotsTimer = 0;
  bridge.on('shots.changed', () => {
    window.clearTimeout(shotsTimer);
    shotsTimer = window.setTimeout(refreshShots, 60);
  });
  bridge.on('cards.swapped', (d) => {
    const { name, undo, lost } = d as { name: string; undo: boolean; lost: { kind: string; name: string }[] };
    if (undo) return;
    toast(`Now ${name.trim()}${lost.length ? `. Didn't fit: ${swapLost(lost)}` : ''}`, 'done');
  });
  bridge.on('scene.busy', (d) => applySceneBusy(d as SceneBusyState));
  bridge.on('scene.file', (name) => set({ sceneName: typeof name === 'string' ? name : null }));
  bridge.on('scene.reset', () => {
    set({ workingShotId: null, frameFullTimeline: false, loopShot: false, renderShotIds: null, sceneName: null, shots: [], selShotId: null, liveCuts: false, studioEdit: false, angles: [] });
    set({ selKeys: new Set(), selTracks: new Set(), clipboard: null });
    window.setTimeout(() => {
      refreshAudio(); // a loaded scene may bring its own audio and shots
      refreshShots();
    }, 1500);
    window.dispatchEvent(new CustomEvent('studioex:scene-reset'));
    scheduleSceneRefresh();
    scheduleTimelineRefresh();
  });
  bridge.on('selection', (ids) => set({ studioSelection: ids as number[] }));
  bridge.on('timeline.pending', (n) => set({ pending: n as number }));
  bridge.on('timeline.poseStale', (v) => set({ poseStale: !!v }));
  bridge.on('autokey', (n) => {
    set({ pending: 0 });
    toast(`Auto-keyed ${n} change${(n as number) > 1 ? 's' : ''}`);
    scheduleTimelineRefresh();
  });
  bridge.connect();
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------
export function togglePlay() {
  const tl = get().tl;
  if (!tl) return;
  call(tl.playing ? 'timeline.pause' : 'timeline.play');
}

export function stop() {
  call('timeline.stop');
}

let seekRaf = 0;
let seekTarget = 0;
/** Optimistic, rAF-throttled seek — safe to call on every mouse move while scrubbing. */
let lastLocalSeek = 0;

export function seek(t: number) {
  const tl = get().tl;
  if (!tl) return;
  lastLocalSeek = performance.now();
  seekTarget = Math.max(0, Math.min(tl.duration, t));
  set({ tl: { ...tl, time: seekTarget }, tickAt: performance.now() });
  if (!seekRaf)
    seekRaf = requestAnimationFrame(() => {
      seekRaf = 0;
      bridge.send('timeline.seek', { t: seekTarget });
    });
}

/** Seek and wait until Studio has applied the pose (needed before capturing values). */
export async function seekNow(t: number) {
  const tl = get().tl;
  if (!tl) return;
  const target = Math.max(0, Math.min(tl.duration, t));
  set({ tl: { ...tl, time: target }, tickAt: performance.now() });
  await call('timeline.seek', { t: target });
}

export function stepFrames(n: number) {
  const tl = get().tl;
  if (!tl) return;
  seek(snapToFrame(liveTime(), tl.fps) + n / tl.fps);
}

export function jumpKey(dir: 1 | -1) {
  const now = liveTime();
  const times = new Set<number>();
  for (const tr of visibleTracks()) for (const k of tr.keys) times.add(k[0]);
  const sorted = [...times].sort((a, b) => a - b);
  const target = dir > 0 ? sorted.find((t) => t > now + 1e-4) : [...sorted].reverse().find((t) => t < now - 1e-4);
  if (target !== undefined) seek(target);
}

export function setSettings(s: Partial<Pick<TimelineState, 'duration' | 'fps' | 'speed'>>) {
  call<TimelineState>('timeline.setSettings', s).then((st) => st && set({ tl: { ...get().tl!, ...st } }));
}

// ---------------------------------------------------------------------------
// Filtering — which tracks are on screen
// ---------------------------------------------------------------------------
export function displayName(n: { name: string; nameEn?: string; alias?: string } | undefined): string {
  if (!n) return '';
  if (n.alias) return n.alias;
  return get().showEnglish && n.nameEn ? n.nameEn : n.name;
}

export function visibleTracks(): WireTrack[] {
  const { tracks, filter, studioSelection, search, nodes, trackKinds, groups } = get();
  const q = search.trim().toLowerCase();
  const sel = new Set(studioSelection);
  const kinds = new Set(trackKinds);
  // a track inside a folder whose name matches is found too (folders inside folders included)
  const byId = new Map(groups.map((g) => [g.id, g]));
  const folderNames = (gid: number) => {
    let out = '';
    for (let g = byId.get(gid), n = 0; g && n < 32; g = byId.get(g.parent), n++) out += ` ${g.name}`;
    return out;
  };
  return tracks.filter((t) => {
    if (filter === 'selected' && studioSelection.length > 0 && t.oci !== -1 && !sel.has(t.oci)) return false;
    if (kinds.size && !kinds.has(trackKind(t))) return false;
    if (q) {
      const hay = `${t.name} ${t.nameEn ?? ''} ${t.alias} ${t.owner} ${nodes[t.oci]?.name ?? ''} ${nodes[t.oci]?.nameEn ?? ''} ${trackKind(t)}${t.group !== -1 ? folderNames(t.group) : ''}`.toLowerCase();
      if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

/** What a track animates, for the track list's type filter. */
export const TRACK_KINDS = ['Bones', 'Transform', 'Face', 'Character', 'Camera', 'Lights', 'Items', 'Look & effects', 'Other'] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

const kindCache = new WeakMap<WireTrack, TrackKind>();
export function trackKind(t: WireTrack): TrackKind {
  const hit = kindCache.get(t);
  if (hit) return hit;
  const m = t.model ?? '';
  const n = t.name ?? '';
  const o = t.owner ?? '';
  let k: TrackKind = 'Other';
  if (/^guideObject/i.test(m)) k = /\((cf_|cm_|f_t_|k_f_|cf_J|J_|N_move)/i.test(n) ? 'Bones' : 'Transform';
  else if (/^camera/i.test(m)) k = 'Camera';
  else if (/^light/i.test(m)) k = 'Lights';
  else if (/^(item|object)/i.test(m)) k = 'Items';
  else if (/^(characterEye|characterMouth|characterNeck|blush|tears)/i.test(m)) k = 'Face';
  else if (/^(char|character|female|juice)/i.test(m)) k = 'Character';
  else if (/^fx\.|effect|bloom|dof|vignette|fog|lut|grade|toon|shadow|material/i.test(`${m} ${o}`)) k = 'Look & effects';
  else if (/kkpe|hspe|pose/i.test(o)) k = /blend|shape|face|eye|mouth|brow|lip|tongue/i.test(`${m} ${n}`) ? 'Face' : 'Bones';
  else if (/abmx/i.test(o)) k = 'Character';
  else if (/face|expression/i.test(`${m} ${o}`)) k = 'Face';
  kindCache.set(t, k);
  return k;
}

export function setTrackKinds(kinds: TrackKind[]) {
  set({ trackKinds: kinds });
  lsSet('studioex.trackKinds', JSON.stringify(kinds));
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------
export function selectKeys(ids: Iterable<KeyId>, mode: 'replace' | 'add' | 'toggle' = 'replace') {
  const cur = get().selKeys;
  const next = mode === 'replace' ? new Set<KeyId>() : new Set(cur);
  for (const id of ids) {
    if (mode === 'toggle' && next.has(id)) next.delete(id);
    else next.add(id);
  }
  set({ selKeys: next });
}

export function selectTracks(ids: Iterable<number>, mode: 'replace' | 'add' | 'toggle' = 'replace') {
  const cur = get().selTracks;
  const next = mode === 'replace' ? new Set<number>() : new Set(cur);
  for (const id of ids) {
    if (mode === 'toggle' && next.has(id)) next.delete(id);
    else next.add(id);
  }
  set({ selTracks: next });
}

export function selectAllKeys() {
  const ids: KeyId[] = [];
  for (const tr of visibleTracks()) for (const k of tr.keys) ids.push(keyId(tr.id, k[0]));
  selectKeys(ids);
}

export function selectedKeyRefs(): KeyRef[] {
  return [...get().selKeys].map(parseKeyId);
}

export function studioSelect(ids: number[], additive = false) {
  call<number[]>('scene.select', { ids, additive }).then((sel) => sel && set({ studioSelection: sel }));
}

// ---------------------------------------------------------------------------
// Edits (all undoable on the plugin side)
// ---------------------------------------------------------------------------
async function edit<T>(cmd: string, args: Record<string, unknown>, reselect?: KeyRef[]) {
  const r = await call<T>(cmd, args);
  if (r !== undefined && reselect) pendingReselect = reselect;
  await refreshTimeline();
  return r;
}
/** For panels: run an undoable timeline command, refresh, and re-select the given keys afterwards. */
export const editTimeline = edit;

export function moveSelectedKeys(dt: number) {
  const refs = selectedKeyRefs();
  if (!refs.length || dt === 0) return;
  // Keep the whole selection inside the timeline (not just the key under the mouse).
  let lo = Infinity, hi = -Infinity;
  for (const r of refs) {
    if (r.t < lo) lo = r.t;
    if (r.t > hi) hi = r.t;
  }
  dt = Math.max(dt, -lo);
  const dur = get().tl?.duration;
  if (dur && dur > 0) dt = Math.min(dt, dur - hi);
  if (Math.abs(dt) < 1e-6) return;
  // Optimistic: shift locally so the drag doesn't snap back while waiting.
  const moved = new Set(get().selKeys);
  set((s) => ({
    tracks: s.tracks.map((tr) => ({
      ...tr,
      // kept sorted by time: the dope sheet only scans the visible range with a binary search
      keys: tr.keys.map((k) => (moved.has(keyId(tr.id, k[0])) ? ([k[0] + dt, ...k.slice(1)] as typeof k) : k)).sort((a, b) => a[0] - b[0]),
    })),
    selKeys: new Set(refs.map((r) => keyId(r.track, r.t + dt))),
  }));
  edit('timeline.moveKeys', { keys: refs, dt }, refs.map((r) => ({ track: r.track, t: r.t + dt })));
}

export function deleteSelectedKeys() {
  const refs = selectedKeyRefs();
  if (!refs.length) return;
  edit('timeline.deleteKeys', { keys: refs });
  set({ selKeys: new Set() });
}

/** Tracks the user means: explicitly selected rows + rows owning selected keys. */
export function targetTracks(): number[] {
  const { selTracks, selKeys } = get();
  const ids = new Set(selTracks);
  selKeys.forEach((k) => ids.add(parseKeyId(k).track));
  return [...ids];
}

export async function keyTracks(trackIds: number[], t = liveTime()) {
  if (!trackIds.length) {
    toast('Select tracks to key');
    return;
  }
  const tl = get().tl;
  const at = tl && get().snap ? snapToFrame(t, tl.fps) : t;
  await edit('timeline.addKeys', { tracks: trackIds, t: at }, trackIds.map((track) => ({ track, t: at })));
}

export function keySelected() {
  return keyTracks(targetTracks());
}

/** Key every visible track of the objects selected in Studio. */
export function keyAllOfSelectedObjects() {
  const sel = new Set(get().studioSelection);
  const ids = get().tracks.filter((t) => sel.has(t.oci)).map((t) => t.id);
  if (!ids.length) {
    toast('No tracks on this object');
    return;
  }
  return keyTracks(ids);
}

export function applyCurveToSelected(flat: number[]) {
  const refs = selectedKeyRefs();
  if (!refs.length) return;
  return edit('timeline.setCurve', { keys: refs, curve: flat }, refs);
}

export function copySelected() {
  const refs = selectedKeyRefs();
  if (!refs.length) return;
  set({ clipboard: { refs, base: Math.min(...refs.map((r) => r.t)) } });
  toast(`Copied ${refs.length} key${refs.length > 1 ? 's' : ''}`);
}

export async function pasteAtPlayhead() {
  const clip = get().clipboard;
  const tl = get().tl;
  if (!clip || !tl) return;
  const at = get().snap ? snapToFrame(liveTime(), tl.fps) : liveTime();
  const dt = at - clip.base;
  await edit('timeline.copyKeys', { keys: clip.refs, dt }, clip.refs.map((r) => ({ track: r.track, t: r.t + dt })));
}

export async function duplicateSelectedToPlayhead() {
  copySelected();
  await pasteAtPlayhead();
}

// Undo covers timeline, character, ABMX and object edits (one shared history in the plugin).
export async function undo() {
  const r = await call<string | false>('undo');
  tick('undo', r === false ? 'no' : 'undo');
  if (r === false) toast('Nothing to undo');
  else if (r) toast(`Undid: ${r}`);
  window.dispatchEvent(new Event('kf:history'));
  await Promise.all([refreshTimeline(), refreshScene()]);
}
export async function redo() {
  const r = await call<string | false>('redo');
  tick('redo', r === false ? 'no' : 'redo');
  if (r === false) toast('Nothing to redo');
  else if (r) toast(`Redid: ${r}`);
  window.dispatchEvent(new Event('kf:history'));
  await Promise.all([refreshTimeline(), refreshScene()]);
}

export function setTrackProps(track: number, props: { enabled?: boolean; alias?: string; color?: number[] }) {
  if (props.enabled === false) clipMuteNote([track]);
  return edit('timeline.setTrack', { track, ...props });
}

/** Mute or unmute several tracks at once (a folder, an object): one undo step. */
export function setTracksEnabled(ids: number[], enabled: boolean) {
  if (!ids.length) return;
  if (!enabled) clipMuteNote(ids);
  return edit('timeline.setTracksEnabled', { tracks: ids, enabled });
}

/**
 * Muting a character's clip (Animation / Animation Time) while its bone keys stay on: the bones keep moving but the
 * hips stop where the clip did — say so, and what to mute to see the clip alone.
 */
function clipMuteNote(ids: number[]) {
  const { tracks } = get();
  const muting = new Set(ids);
  const clipOf = tracks.filter((t) => muting.has(t.id) && /^charAnimation(Time)?$/.test(t.model ?? '')).map((t) => t.oci);
  const held = clipOf.some((oci) => tracks.some((t) => t.oci === oci && !muting.has(t.id) && t.enabled && t.keys.length > 0 && t.model === 'guideObjectRot'));
  if (held)
    toast('Clip muted; its bone keys still play', 'info');
}

export function removeTracks(ids: number[]) {
  if (!ids.length) return;
  set({ selTracks: new Set() });
  return edit('timeline.removeTracks', { tracks: ids });
}

export async function listModels(oci: number | null): Promise<TrackModel[]> {
  return (await call<TrackModel[]>('timeline.models', oci == null ? {} : { oci })) ?? [];
}

export async function addTrack(model: TrackModel, oci: number | null, keyNow = true) {
  const tl = get().tl;
  const args: Record<string, unknown> = { owner: model.owner, model: model.id };
  if (oci != null) args.oci = oci;
  if (keyNow && tl) args.keyAt = get().snap ? snapToFrame(liveTime(), tl.fps) : liveTime();
  const id = await edit<number>('timeline.addTrack', args);
  if (id !== undefined) {
    selectTracks([id]);
    toast(`Added track “${displayName(model)}”`);
  }
  return id;
}

/** A character's bones and IK targets (for animating one directly). */
export interface BoneEntry {
  kind: 'bone' | 'ik';
  index: number;
  name: string;
  label: string;
  group: string;
  canRotate?: boolean;
  animated: ('rot' | 'pos' | 'scale')[];
}

export async function listBones(oci: number): Promise<BoneEntry[]> {
  return (await call<BoneEntry[]>('timeline.bones', { oci })) ?? [];
}

/** Add a bone's (or IK target's) own track — its part switches to FK (or its limb to IK) — keyed at the playhead. */
export async function addBoneTrack(oci: number, b: BoneEntry, what: 'rot' | 'pos') {
  const tl = get().tl;
  const args: Record<string, unknown> = { owner: 'Timeline', model: what === 'rot' ? 'guideObjectRot' : 'guideObjectPos', oci, [b.kind]: b.index };
  if (tl) args.keyAt = get().snap ? snapToFrame(liveTime(), tl.fps) : liveTime();
  const id = await edit<number>('timeline.addTrack', args);
  if (id !== undefined) {
    selectTracks([id]);
    toast(`Added track “${b.label} ${what === 'rot' ? 'rotation' : 'position'}”`);
  }
  return id;
}

export function getKeyInfo(ref: KeyRef) {
  return bridge.request<import('../bridge/types').KeyInfo>('timeline.keyInfo', { track: ref.track, t: ref.t });
}

export function setTimelineUiVisible(visible: boolean) {
  call<TimelineState>('timeline.setUiVisible', { visible }).then((st) => st && set({ tl: { ...get().tl!, ...st } }));
}

export function setNodeVisible(id: number, visible: boolean) {
  call('scene.setVisible', { id, visible }).then(scheduleSceneRefresh);
}

/** Shows or hides several objects at once (one refresh). */
export function setNodesVisible(ids: number[], visible: boolean) {
  if (!ids.length) return;
  call('scene.setVisible', { ids, visible }).then(scheduleSceneRefresh);
}

/** Outliner drag and drop: objects moved before / after another, or into it. Undoable. */
/** Studio's copy of these objects (with what's inside), in the same place, selected. One undo step. */
export async function duplicateObjects(ids: number[]) {
  const r = await call<{ ids: number[] }>('object.duplicate', { ids });
  if (r) toast(r.ids.length === 1 ? 'Duplicated' : `${r.ids.length} copies made`, 'done');
  scheduleSceneRefresh();
  return r?.ids;
}
/** A new folder where the first of these is, with them inside (an empty folder when none). One undo step. */
export async function groupObjects(ids: number[], name?: string) {
  const r = await call<{ id: number }>('object.group', name ? { ids, name } : { ids });
  if (r) toast(ids.length ? 'Grouped into a new folder' : 'New folder added', 'done');
  scheduleSceneRefresh();
  return r?.id;
}
/** One of Studio's lights: a spot or sun where the camera is, shining where it looks; a point light above what it looks at. */
export async function addSceneLight(kind: 'spot' | 'point' | 'sun') {
  const r = await call<{ id: number }>('object.addLight', { kind });
  if (r) toast(kind === 'point' ? 'Point light added' : `${kind === 'sun' ? 'Sun' : 'Spot'} light added`, 'done');
  scheduleSceneRefresh();
  return r?.id;
}
/** One of Studio's camera objects where the view is. */
export async function addSceneCamera() {
  const r = await call<{ id: number }>('object.addCamera', {});
  if (r) toast('Camera added', 'done');
  scheduleSceneRefresh();
  return r?.id;
}
/** A route (a path objects travel along) with two points. */
export async function addRoute() {
  const r = await call<{ id: number }>('route.add', {});
  if (r) toast('Route added', 'done');
  scheduleSceneRefresh();
  return r?.id;
}

export async function moveNodes(ids: number[], target: number, place: 'before' | 'after' | 'inside') {
  const r = await call<{ moved: number; failed: string[] }>('scene.move', { ids, target, place });
  if (r?.failed?.length) toast(`${r.failed.length === 1 ? `“${r.failed[0]}”` : `${r.failed.length} objects`} can’t go there`, 'info');
  scheduleSceneRefresh();
  return r;
}
