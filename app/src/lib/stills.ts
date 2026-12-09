import { bridge } from '../bridge/client';
import { lastVersions, toWire, type RenderVersion } from './renderVersions';

/** Still pictures as set up on Shoot › Output › Pictures (kept on this PC): for that page and the floating camera tools. */
export const STILL_NOTE = 'stills.versions';
export const STILL_LAST = 'kf.stills.versions';
export const STILL_KEY = 'kf.stills';

export interface StillPrefs {
  size: string;
  supersample: number;
  transparent: boolean;
  format: string;
  quality: number;
  samples: number;
  lens: boolean;
  fstop: number;
  bits16: boolean;
  focus2: number;
  tilt: number;
  rtshade: boolean;
}
const DEFAULTS: StillPrefs = { size: '1080p', supersample: 2, transparent: false, format: 'png', quality: 95, samples: 1, lens: false, fstop: 2.8, bits16: false, focus2: 0, tilt: 0, rtshade: false };

export interface StillShot {
  path: string;
  folder: string;
  provider: string;
  width: number;
  height: number;
  thumb: string | null;
}

export const STILL_SIZES: { label: string; w?: number; h?: number; hint: string }[] = [
  { label: 'Window', hint: "Studio's window size" },
  { label: '1080p', w: 1920, h: 1080, hint: 'Full HD' },
  { label: '1440p', w: 2560, h: 1440, hint: 'QHD' },
  { label: '4K', w: 3840, h: 2160, hint: 'UHD' },
  { label: 'Square', w: 2048, h: 2048, hint: 'Social posts' },
  { label: 'Portrait', w: 1600, h: 2000, hint: '4:5 posts' },
  { label: 'Vertical', w: 1080, h: 1920, hint: 'Phones, stories' },
  { label: 'Wallpaper', w: 3440, h: 1440, hint: 'Ultrawide' },
];

export function stillPrefs(): StillPrefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STILL_KEY) ?? '{}') as Partial<StillPrefs>) };
  } catch {
    return DEFAULTS;
  }
}

/** What still.capture takes for these settings. `fine`: many renders, so it takes a while. */
export function stillSetup(p: StillPrefs, screen: [number, number]) {
  const def = STILL_SIZES.find((x) => x.label === p.size) ?? STILL_SIZES[0];
  const [width, height] = def.w ? [def.w, def.h!] : screen;
  const bits16 = p.bits16 && p.format === 'png';
  const fine = p.samples > 1 || p.lens || p.rtshade || bits16;
  const { supersample, format, quality, samples, lens, fstop, rtshade } = p;
  const opts = { width, height, supersample, transparent: p.transparent && format === 'png' && !fine, format, quality, samples, lens, fstop, bits16, focus2: lens ? p.focus2 : 0, tilt: lens ? p.tilt : 0, rtshade };
  // one picture per version; a scene without its own versions starts from the ones used last
  const current: RenderVersion = { label: def.label, w: def.w ?? 0, h: def.h ?? 0, framing: { mode: 'timeline' } };
  const versions = (scene: RenderVersion[] | null) => scene ?? lastVersions(STILL_LAST) ?? [current];
  return { opts, fine, versions };
}

export async function captureStill(setup: ReturnType<typeof stillSetup>, versions: RenderVersion[]) {
  // many renders take a while: wait longer than for a plain picture
  const got = await bridge.request<StillShot | StillShot[]>('still.capture', { ...setup.opts, versions: toWire(versions) }, setup.fine ? 300000 : 10000);
  const shots = Array.isArray(got) ? got : [got];
  const text = shots.length === 1 ? `Saved ${shots[0].path.replace(/^.*[\\/]/, '')} (${shots[0].width}×${shots[0].height})` : `Saved ${shots.length} pictures (${versions.map((v) => v.label).join(', ')})`;
  return { shots, text };
}

/** A picture of what Studio's camera sees now, with the Pictures page's settings; returns what to say about it. */
export async function takeStill() {
  const [status, note] = await Promise.all([bridge.request<{ screen: [number, number] }>('still.status'), bridge.request<{ value: RenderVersion[] | null }>('notes.get', { key: STILL_NOTE })]);
  const setup = stillSetup(stillPrefs(), status.screen);
  return (await captureStill(setup, setup.versions(Array.isArray(note.value) && note.value.length ? note.value : null))).text;
}
