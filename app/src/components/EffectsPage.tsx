import { useCallback, useEffect, useRef, useState } from 'react';
import { EmptyState } from './EditorBits';
import { RangeNumber } from './DragNumber';
import { bridge } from '../bridge/client';
import { call, displayName, liveTime, refreshTimeline, setNodeVisible, showTab, toast, useStore } from '../state/store';
import { Help } from './Help';
import { Icon } from './Icon';
import { ColorInput, Switch } from './LookPanel';
import { Popover } from './Shell';
import { Section } from './Page';

// ---------------------------------------------------------------------------
// Look › Effects: xukmi FX items when that mod is installed (it's what many scenes use), then Keyframe Studio's
// own effects on Studio's camera — the same kinds of effect without needing any mod. Ours are saved with the
// scene, undoable, and every value can be animated.
// ---------------------------------------------------------------------------

export type Value = number | boolean | number[] | string;
type Fx = Record<string, Record<string, Value>>;
interface FxState {
  effects: Fx;
  focusNow: number;
  ready: boolean;
  error: string | null;
  camera: boolean;
}
interface XukmiItem {
  id: number;
  name: string;
  effect: string;
  visible: boolean;
}
interface XukmiCatalog {
  group: number;
  category: number;
  no: number;
  name: string;
  categoryName: string;
}
interface Xukmi {
  installed: boolean;
  items: XukmiItem[];
  catalog: XukmiCatalog[];
}

export interface Param {
  key: string;
  label: string;
  kind: 'float' | 'color' | 'bool' | 'choice' | 'chara' | 'lut' | 'dirtFile';
  options?: { v: number; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  help?: string;
  advanced?: boolean;
  /** colour whose alpha is a strength (shown as a slider) */
  alpha?: string;
}
interface EffectDef {
  id: string;
  title: string;
  help: string;
  /** xukmi effects (shader names) doing the same job — on together they double up */
  xukmi: string[];
  /** Studio's own effect of the same kind (look.get effects key) */
  studio?: string;
  params: Param[];
}

const EFFECTS: EffectDef[] = [
  {
    id: 'fog',
    title: 'Two-tone fog',
    help: 'Fog that fades from one colour close by to another far away — warm haze in front, cool depth behind. Works on depth, so it wraps around characters and props.',
    xukmi: ['TwoToneFog'],
    studio: 'fog',
    params: [
      { key: 'near', label: 'Near colour', kind: 'color', alpha: 'Near strength' },
      { key: 'far', label: 'Far colour', kind: 'color', alpha: 'Far strength' },
      { key: 'density', label: 'Density', kind: 'float', min: 0, max: 0.5, step: 0.001, help: 'How quickly it thickens with distance' },
      { key: 'start', label: 'Starts at', kind: 'float', min: 0, max: 20, step: 0.05, help: 'Clear space in front of the camera (metres)' },
      { key: 'split', label: 'Colour change', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How deep into the fog the near colour turns into the far one' },
      { key: 'softness', label: 'Change softness', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'height', label: 'Ground height', kind: 'float', min: -5, max: 10, step: 0.05, advanced: true, help: 'Fog thins out above this height' },
      { key: 'heightFalloff', label: 'Thins with height', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true, help: '0 = same everywhere; higher = settles low like mist' },
      { key: 'sky', label: 'Fog the sky', kind: 'bool', advanced: true },
      { key: 'skyDistance', label: 'Sky distance', kind: 'float', min: 5, max: 300, step: 1, advanced: true, help: 'How far away the sky counts as' },
    ],
  },
  {
    id: 'grade',
    title: 'Colour correction',
    help: 'Exposure, white balance, contrast and saturation on the final picture, after Studio’s own colour grade (LUT).',
    xukmi: ['ColorCorrection'],
    params: [
      { key: 'exposure', label: 'Exposure', kind: 'float', min: -3, max: 3, step: 0.01, help: 'In stops: +1 = twice as bright' },
      { key: 'contrast', label: 'Contrast', kind: 'float', min: 0, max: 2, step: 0.01 },
      { key: 'saturation', label: 'Saturation', kind: 'float', min: 0, max: 2, step: 0.01 },
      { key: 'vibrance', label: 'Vibrance', kind: 'float', min: -1, max: 1, step: 0.01, help: 'Saturates dull colours more than vivid ones (skin stays natural)' },
      { key: 'kelvin', label: 'White balance', kind: 'float', min: 2000, max: 12000, step: 50, help: 'In kelvin, like a camera: the light the picture was taken under is made neutral. Lower (3200 K, tungsten) cools the picture, higher warms it; 6500 K changes nothing' },
      { key: 'temperature', label: 'Warmth', kind: 'float', min: -1, max: 1, step: 0.01, advanced: true, help: 'A simple push: cool (blue) ← → warm (orange), on top of the white balance' },
      { key: 'tint', label: 'Tint', kind: 'float', min: -1, max: 1, step: 0.01, help: 'Green ← → magenta' },
      { key: 'brightness', label: 'Brightness', kind: 'float', min: -1, max: 1, step: 0.01 },
      { key: 'amount', label: 'Mix', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How much of the correction to use' },
      { key: 'filter', label: 'Colour filter', kind: 'color', advanced: true, help: 'Multiplies the picture (white = none)' },
      { key: 'lift', label: 'Shadows (lift)', kind: 'color', advanced: true, help: 'Tints the darks (black = none)' },
      { key: 'gamma', label: 'Midtones (gamma)', kind: 'color', advanced: true, help: 'Tints the middle tones (white = none)' },
      { key: 'gain', label: 'Highlights (gain)', kind: 'color', advanced: true, help: 'Tints the brights (white = none)' },
    ],
  },
  {
    id: 'dof',
    title: 'Depth of field',
    help: 'Bokeh blur: what is in focus stays sharp, the rest melts into round highlights — in front and behind. Focus can follow a character’s eyes as they move, or the centre of the view. Looks the same in stills at any size.',
    xukmi: ['DepthOfFieldHighBokeh', 'DepthOfFieldHigh', 'DepthOfFieldHighBox', 'DepthOfFieldMidBokeh', 'DepthOfFieldMid', 'DepthOfFieldMidBox', 'DepthOfFieldLowBokeh', 'DepthOfFieldLow', 'DepthOfFieldLowBox'],
    studio: 'dof',
    params: [
      {
        key: 'autoFocus',
        label: 'Focus on',
        kind: 'choice',
        options: [
          { v: 2, label: 'Eyes' },
          { v: 1, label: 'View centre' },
          { v: 0, label: 'Fixed' },
        ],
        help: 'Eyes: a character’s eyes, wherever they move. View centre: what Studio’s camera turns around. Fixed: the distance below (animate it for focus pulls).',
      },
      { key: 'chara', label: 'Character', kind: 'chara' },
      { key: 'focus', label: 'Focus distance', kind: 'float', min: 0.1, max: 30, step: 0.01, help: 'Metres from the camera. Follows the eyes / view centre unless focus is Fixed.' },
      { key: 'blur', label: 'Blur', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How quickly things leave focus — like opening the lens wider' },
      { key: 'maxBlur', label: 'Biggest blur', kind: 'float', min: 0.002, max: 0.05, step: 0.001, help: 'The size of the blur far from focus' },
      { key: 'near', label: 'Blur in front too', kind: 'bool' },
    ],
  },
  {
    id: 'sharpen',
    title: 'Sharpen',
    help: 'Contrast-adaptive sharpening: crisper detail without halos around edges that are already sharp.',
    xukmi: ['Sharpness', 'ContrastAdaptiveSharpness'],
    params: [{ key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 1, step: 0.01 }],
  },
  {
    id: 'vignette',
    title: 'Vignette',
    help: 'Darkens (or tints) the corners to draw the eye to the middle.',
    xukmi: ['Vignette'],
    studio: 'vignette',
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'smoothness', label: 'Softness', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'roundness', label: 'Roundness', kind: 'float', min: 0, max: 1, step: 0.01, help: '1 = a circle; 0 = follows the frame’s shape' },
      { key: 'color', label: 'Colour', kind: 'color' },
      { key: 'natural', label: 'Lens falloff', kind: 'float', min: 0, max: 1, step: 0.01, help: 'A real lens’s darkening towards the edges (cos⁴): stronger with wider lenses, follows the camera’s field of view. Works with or without the shaped vignette above (set its Intensity to 0 for only this)' },
    ],
  },
  {
    id: 'bloom',
    title: 'Bloom',
    help: 'Bright areas glow: a soft threshold, then a glow built from several sizes — tight around highlights and wide across the frame.',
    xukmi: ['Bloom'],
    studio: 'bloom',
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01 },
      { key: 'threshold', label: 'Threshold', kind: 'float', min: 0, max: 2, step: 0.01, help: 'How bright something must be to glow (1 = white)' },
      { key: 'softness', label: 'Softness', kind: 'float', min: 0, max: 1, step: 0.01, help: 'A gentle start instead of a hard cut at the threshold' },
      { key: 'spread', label: 'Spread', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How far the glow reaches' },
      { key: 'wide', label: 'Wide glow', kind: 'float', min: 0, max: 1, step: 0.01, help: 'Low: tight halos around highlights. High: a wide haze across the frame' },
      { key: 'saturation', label: 'Saturation', kind: 'float', min: 0, max: 2, step: 0.01, advanced: true, help: '0 = a white glow, 1 = the colour of what glows' },
      { key: 'tint', label: 'Tint', kind: 'color', advanced: true },
      { key: 'streaks', label: 'Streaks', kind: 'float', min: 0, max: 2, step: 0.01, help: 'Anamorphic streaks: long horizontal lines from bright lights, like a cinema lens. 0 = none' },
      { key: 'streakLength', label: 'Streak length', kind: 'float', min: 0, max: 1, step: 0.01, advanced: true, help: 'How far across the frame the streaks reach' },
      { key: 'streakTint', label: 'Streak colour', kind: 'color', advanced: true, help: 'Cinema lenses give a blue streak; white keeps the light’s own colour' },
    ],
  },
  {
    id: 'flare',
    title: 'Lens flare',
    help: 'Bright spots — lights, the sun, shiny highlights — throw ghosts and a halo across the frame, mirrored through the centre like light bouncing inside a lens. They move as the camera moves.',
    xukmi: [],
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01 },
      { key: 'threshold', label: 'Threshold', kind: 'float', min: 0, max: 3, step: 0.01, help: 'How bright something must be to flare (1 = white). Higher: only the brightest lights' },
      { key: 'ghosts', label: 'Ghosts', kind: 'float', min: 0, max: 8, step: 1, help: 'How many reflections line up across the frame' },
      { key: 'spacing', label: 'Spacing', kind: 'float', min: 0.05, max: 1, step: 0.01, help: 'How far apart the ghosts are' },
      { key: 'halo', label: 'Halo', kind: 'float', min: 0, max: 2, step: 0.01, help: 'A ring around the middle of the frame' },
      { key: 'haloSize', label: 'Halo size', kind: 'float', min: 0.1, max: 0.9, step: 0.01, advanced: true },
      { key: 'chroma', label: 'Colour fringes', kind: 'float', min: 0, max: 2, step: 0.01, advanced: true, help: 'Rainbow edges on the ghosts and halo' },
      { key: 'tint', label: 'Tint', kind: 'color', advanced: true },
    ],
  },
  {
    id: 'lightFlare',
    title: 'Flares on lights',
    help: 'A flare at each Studio light that’s on: a glow, a starburst, a streak and small ghosts. It fades when the light goes behind something or out of the frame, and a spotlight only flares when it faces the camera. Leave a light out on Look › Lighting.',
    xukmi: [],
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01, help: 'On top of each light’s own colour and strength' },
      { key: 'size', label: 'Size', kind: 'float', min: 0.1, max: 4, step: 0.01 },
      { key: 'rays', label: 'Starburst', kind: 'float', min: 0, max: 2, step: 0.01, help: 'The spiky rays around the light' },
      { key: 'streak', label: 'Streak', kind: 'float', min: 0, max: 2, step: 0.01, help: 'A thin horizontal line through the light' },
      { key: 'ghosts', label: 'Ghosts', kind: 'float', min: 0, max: 2, step: 0.01, help: 'Small coloured discs along the line through the middle of the frame' },
    ],
  },
  {
    id: 'dirt',
    title: 'Lens dirt',
    help: 'Smudges and dust on the lens that light up where bloom or a flare crosses them (with neither on, it doesn’t show). Built-in dust and smudges, or your own picture from UserData/StudioEX/lensdirt — its bright parts are the dirt.',
    xukmi: [],
    params: [
      { key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 2, step: 0.01 },
      { key: 'kind', label: 'Dirt', kind: 'choice', options: [{ v: 0, label: 'Dust' }, { v: 1, label: 'Smudges' }, { v: 2, label: 'Both' }, { v: 3, label: 'My picture' }] },
      { key: 'file', label: 'Picture', kind: 'dirtFile', help: 'A PNG or JPG in UserData/StudioEX/lensdirt: black is a clean lens, white the dirtiest' },
    ],
  },
  {
    id: 'motionBlur',
    title: 'Motion blur',
    help: 'Moving things smear like a real camera’s, while the timeline plays and in renders (scrubbing and moving the view stay sharp). Camera moves blur everything; a character’s or item’s own move blurs just it.',
    xukmi: [],
    params: [
      { key: 'shutter', label: 'Shutter', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How long each frame is exposed, as a share of one frame: 0.5 (a 180° shutter) is the film look; 1 smears the most' },
      { key: 'quality', label: 'Quality', kind: 'choice', options: [{ v: 0, label: 'Fast' }, { v: 1, label: 'Normal' }, { v: 2, label: 'Best' }], help: 'More samples along each smear: smoother long blurs, slower' },
    ],
  },
  {
    id: 'mist',
    title: 'Ground fog',
    help: 'Real fog in the air: a layer from the floor up, thick low and thinning above, wispy and drifting with the wind. Characters wade through it — their feet, legs and hands push it aside and stir it, and it slowly fills back in. Every light shines in it (spotlights make beams, lamps glow), and the scene’s light gives it its colour. Light beams’ haze, fog banks, clouds and steam are drawn with it.',
    xukmi: [],
    params: [
      { key: 'density', label: 'Density', kind: 'float', min: 0, max: 4, step: 0.01, help: 'How thick it is' },
      { key: 'thickness', label: 'Depth', kind: 'float', min: 0.05, max: 10, step: 0.01, help: 'How high it reaches above the ground (metres)' },
      { key: 'height', label: 'Ground height', kind: 'float', min: -5, max: 10, step: 0.01, help: 'Where the ground is (metres): the fog starts here' },
      { key: 'falloff', label: 'Thins out', kind: 'float', min: 0.2, max: 6, step: 0.01, advanced: true, help: 'How quickly it thins towards the top: low = a flat bank with a clean top, high = thick only right at the ground' },
      { key: 'wisps', label: 'Wisps', kind: 'float', min: 0, max: 1, step: 0.01, help: '0 = an even fog; 1 = drifting tufts and gaps' },
      { key: 'wispSize', label: 'Wisp size', kind: 'float', min: 0.1, max: 8, step: 0.01, advanced: true, help: 'How big the tufts are (metres)' },
      { key: 'color', label: 'Colour', kind: 'color' },
      { key: 'react', label: 'Reacts to characters', kind: 'bool', help: 'Characters moving through it push it aside and swirl it; it fills back in behind them' },
      { key: 'parting', label: 'Parting', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true, help: 'How much a character clears around itself as it moves' },
      { key: 'wake', label: 'Fills back in', kind: 'float', min: 0.2, max: 20, step: 0.1, advanced: true, help: 'Seconds for a wake to settle and fill back in' },
      { key: 'quality', label: 'Quality', kind: 'choice', options: [{ v: 0, label: 'Fast' }, { v: 1, label: 'Normal' }, { v: 2, label: 'Best' }], help: 'While you work. Renders and stills use Best by themselves (unless that’s switched off below)' },
      { key: 'renderBest', label: 'Best in renders', kind: 'bool', advanced: true, help: 'Stills and videos always at Best quality, whatever is set for working' },
      { key: 'shadows', label: 'Shadows in the fog', kind: 'bool', advanced: true, help: 'The sun and up to two spotlights cast shadows into the fog: rays through a window, a character’s silhouette cutting a beam. Slower: each draws the scene once more' },
      { key: 'lights', label: 'Lights in it', kind: 'float', min: 0, max: 4, step: 0.01, advanced: true, help: 'How strongly the lights shine in the fog' },
      { key: 'ambient', label: 'Own colour', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true, help: 'How brightly its own colour shows (1 = the colour as picked; the scene’s light only tints it). Lights shining into it come on top' },
      { key: 'forward', label: 'Glow towards lights', kind: 'float', min: 0, max: 0.9, step: 0.01, advanced: true, help: 'Fog glows more looking towards a light (0 = the same from every side)' },
      { key: 'brightness', label: 'Brightness', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true },
      { key: 'detail', label: 'Detail', kind: 'float', min: 0, max: 1, step: 0.01, advanced: true, help: 'Finer, sharper edges on the wisps' },
      { key: 'distance', label: 'Reaches', kind: 'float', min: 5, max: 200, step: 1, advanced: true, help: 'How far away fog is drawn (metres)' },
      { key: 'reactArea', label: 'Reacting area', kind: 'float', min: 4, max: 40, step: 0.5, advanced: true, help: 'The square around what the view looks at where characters stir the fog (metres): larger covers more, smaller is finer' },
    ],
  },
  {
    id: 'wind',
    title: 'Wind',
    help: 'Moves the fog, the clouds and the smoke together. Gusts come and go; turbulence churns the fog as it drifts. Off: still air.',
    xukmi: [],
    params: [
      { key: 'direction', label: 'From', kind: 'float', min: 0, max: 360, step: 1, help: 'Which way it blows, in degrees around the scene' },
      { key: 'speed', label: 'Speed', kind: 'float', min: 0, max: 10, step: 0.01, help: 'Metres a second' },
      { key: 'gusts', label: 'Gusts', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'turbulence', label: 'Turbulence', kind: 'float', min: 0, max: 1, step: 0.01, help: 'A slow churn in the fog' },
    ],
  },
  {
    id: 'clouds',
    title: 'Sky clouds',
    help: 'A layer of clouds over the map, wherever the sky shows, drifting with the wind and lit by the scene’s sun light (its colour and direction — sunset light colours them). Anything further than Sky distance counts as sky, for maps with a sky dome.',
    xukmi: [],
    params: [
      { key: 'coverage', label: 'Coverage', kind: 'float', min: 0, max: 1, step: 0.01, help: '0 = clear sky, 1 = overcast' },
      { key: 'softness', label: 'Softness', kind: 'float', min: 0.02, max: 1, step: 0.01, help: 'Crisp cumulus ← → soft haze' },
      { key: 'size', label: 'Cloud size', kind: 'float', min: 0.2, max: 20, step: 0.1, help: 'How big the shapes are (km)' },
      { key: 'density', label: 'Density', kind: 'float', min: 0, max: 4, step: 0.01 },
      { key: 'height', label: 'Height', kind: 'float', min: 50, max: 5000, step: 10, help: 'Their base above the ground (metres)' },
      { key: 'thickness', label: 'Thickness', kind: 'float', min: 20, max: 3000, step: 10, advanced: true },
      { key: 'color', label: 'Tint', kind: 'color', advanced: true },
      { key: 'sky', label: 'Sky light', kind: 'color', advanced: true, help: 'The light their shaded sides get from the sky' },
      { key: 'skyDistance', label: 'Sky distance', kind: 'float', min: 10, max: 2000, step: 5, advanced: true, help: 'Anything further than this counts as sky' },
      { key: 'quality', label: 'Quality', kind: 'choice', options: [{ v: 0, label: 'Fast' }, { v: 1, label: 'Normal' }, { v: 2, label: 'Best' }], advanced: true },
      { key: 'renderBest', label: 'Best in renders', kind: 'bool', advanced: true },
    ],
  },
  {
    id: 'weather',
    title: 'Weather',
    help: 'Rain, snow, dust drifting in the light or falling petals all around the view, blown by the wind (Look › Atmosphere › Wind). The timeline shows the same weather at any moment, so renders match. Rain can soak the characters: press Soak the characters (or add the Rain liquid on the Wet page) and they get wetter the longer it rains on the timeline.',
    xukmi: [],
    params: [
      { key: 'kind', label: 'Kind', kind: 'choice', options: [{ v: 0, label: 'Rain' }, { v: 1, label: 'Snow' }, { v: 2, label: 'Dust' }, { v: 3, label: 'Petals' }] },
      { key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 3, step: 0.01, help: 'How heavy: a drizzle to a downpour, a few flakes to a blizzard' },
      { key: 'size', label: 'Size', kind: 'float', min: 0.2, max: 4, step: 0.01, help: 'How big each drop, flake or petal is' },
      { key: 'speed', label: 'Fall speed', kind: 'float', min: 0.1, max: 3, step: 0.01 },
      { key: 'wind', label: 'Wind', kind: 'float', min: 0, max: 4, step: 0.01, help: 'How much the wind (Look › Atmosphere › Wind) blows it sideways' },
      { key: 'color', label: 'Colour', kind: 'color', advanced: true },
      { key: 'area', label: 'Around the view', kind: 'float', min: 4, max: 60, step: 1, advanced: true, help: 'How far around the camera it falls (metres). Wider costs more' },
      { key: 'wets', label: 'Rain soaks', kind: 'bool', advanced: true, help: 'Characters given the Rain liquid get wetter the longer it rains' },
      { key: 'wetTime', label: 'Soaked after', kind: 'float', min: 1, max: 120, step: 1, advanced: true, help: 'Seconds of rain on the timeline until they’re fully wet' },
    ],
  },
  {
    id: 'underwater',
    title: 'Underwater',
    help: 'Everything seen through water: things fade into the water’s colour with distance, reds first (deep water is blue-green), deeper below the surface is darker, the picture wobbles a little as the water moves, and shafts of light come down from the surface (from the brightest directional light, else straight down). For light rippling over everything, add a Caustics projector above the scene (Look › Lighting); for bubbles, add Smoke or steam › Bubbles. The built-in look Underwater sets all of it up.',
    xukmi: [],
    params: [
      { key: 'color', label: 'Water colour', kind: 'color', help: 'The colour things fade into. Bluer water takes reds away sooner' },
      { key: 'clearness', label: 'Clearness', kind: 'float', min: 0.5, max: 40, step: 0.1, help: 'Metres until things are mostly lost in the water: low is murky, high is clear' },
      { key: 'cast', label: 'Colour cast', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How much everything takes on the water’s colour, even close by (the light down here is already blue-green)' },
      { key: 'shafts', label: 'Light shafts', kind: 'float', min: 0, max: 3, step: 0.01, help: 'Rays of light coming down from the surface' },
      { key: 'wobble', label: 'Wobble', kind: 'float', min: 0, max: 2, step: 0.01, help: 'The picture moving a little with the water' },
      { key: 'surface', label: 'Surface height', kind: 'float', min: -20, max: 50, step: 0.05, help: 'Where the water’s surface is (metres): below it gets darker, and the light shafts start from it' },
      { key: 'deeper', label: 'Darker deeper', kind: 'float', min: 0, max: 0.5, step: 0.005, advanced: true, help: 'How much darker each metre below the surface is' },
      { key: 'brightness', label: 'Water brightness', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true, help: 'How bright the water itself looks' },
      { key: 'shaftSize', label: 'Shaft size', kind: 'float', min: 0.2, max: 5, step: 0.01, advanced: true, help: 'How wide the light shafts are' },
    ],
  },
  {
    id: 'beams',
    title: 'Light beams',
    help: 'A thin haze in the air that only shows where a light shines through it: each spotlight’s cone lights up like dust in a stage light (point lights too, with Point lights above 0). It stops at what’s behind it; with Shadows in the fog on (Ground fog), characters cut it too. Leave a light out on Look › Lighting.',
    xukmi: [],
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 4, step: 0.01 },
      { key: 'haze', label: 'Haze', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How thick the air is' },
      { key: 'dust', label: 'Dust', kind: 'float', min: 0, max: 1, step: 0.01, help: 'Uneven, drifting haze instead of an even glow' },
      { key: 'reach', label: 'Reach', kind: 'float', min: 0.1, max: 3, step: 0.01, advanced: true, help: 'How far along the light the beam goes, as a share of the light’s own reach' },
      { key: 'points', label: 'Point lights', kind: 'float', min: 0, max: 1, step: 0.01, advanced: true, help: 'A glow in the haze around point lights (0 = spotlights only)' },
      { key: 'quality', label: 'Quality', kind: 'choice', options: [{ v: 0, label: 'Fast' }, { v: 1, label: 'Normal' }, { v: 2, label: 'Best' }], advanced: true },
    ],
  },
  {
    id: 'ao',
    title: 'Ambient occlusion',
    help: 'Soft shade where things meet: under the chin, between fingers, where feet meet the floor. Measured in metres around each point, so it looks the same at any distance and in stills.',
    xukmi: [],
    studio: 'ssao',
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01 },
      { key: 'radius', label: 'Radius', kind: 'float', min: 0.02, max: 2, step: 0.01, help: 'How far around each point it looks, in metres: small = contact shadows, large = broad shade' },
      { key: 'color', label: 'Shade colour', kind: 'color', help: 'Black = plain darkening; a deep blue or brown can look more natural' },
      { key: 'contrast', label: 'Contrast', kind: 'float', min: 0.3, max: 3, step: 0.01, advanced: true },
      { key: 'fade', label: 'Fades by', kind: 'float', min: 0, max: 50, step: 0.5, advanced: true, help: 'Metres from the camera by which it has faded out (0 = never)' },
    ],
  },
  {
    id: 'lut',
    title: 'LUT files',
    help: 'Colour looks from LUT files: .cube (from Resolve, Photoshop or LUT packs) or PNG strips, put in UserData/StudioEX/luts. Two slots: one after the other, or mixed. Each can change everything, only the light, or only the colour.',
    xukmi: [],
    params: [
      { key: 'a', label: 'First LUT', kind: 'lut' },
      { key: 'aAmount', label: 'Strength', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'aMode', label: 'Changes', kind: 'choice', options: [{ v: 0, label: 'Everything' }, { v: 1, label: 'Light only' }, { v: 2, label: 'Colour only' }], help: 'Light only: its brightness and contrast, your colours. Colour only: its colours, your light' },
      { key: 'b', label: 'Second LUT', kind: 'lut' },
      { key: 'bAmount', label: 'Strength', kind: 'float', min: 0, max: 1, step: 0.01, help: 'After the first: how much of it. Mixed: 0 = only the first, 1 = only the second' },
      { key: 'bMode', label: 'Changes', kind: 'choice', options: [{ v: 0, label: 'Everything' }, { v: 1, label: 'Light only' }, { v: 2, label: 'Colour only' }] },
      { key: 'combine', label: 'Together', kind: 'choice', options: [{ v: 0, label: 'One after the other' }, { v: 1, label: 'Mixed' }] },
    ],
  },
  {
    id: 'distortion',
    title: 'Lens distortion',
    help: 'Barrel (wide lenses bulge out) or pincushion (long lenses pinch in). Refitted so the frame stays filled.',
    xukmi: [],
    params: [
      { key: 'amount', label: 'Amount', kind: 'float', min: -0.5, max: 0.5, step: 0.005, help: 'Above 0: barrel. Below 0: pincushion' },
      { key: 'fit', label: 'Fill the frame', kind: 'bool', help: 'Zooms just enough that no edge is left empty' },
    ],
  },
  {
    id: 'aberration',
    title: 'Chromatic aberration',
    help: 'Coloured fringes towards the edges, like a real lens.',
    xukmi: ['ChromaticAberration'],
    params: [{ key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 2, step: 0.01 }],
  },
  {
    id: 'grain',
    title: 'Film grain',
    help: 'Fine moving noise, strongest in the midtones, like film. Hides banding in gradients.',
    xukmi: [],
    params: [
      { key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'size', label: 'Size', kind: 'float', min: 1, max: 3, step: 0.05 },
    ],
  },
];

const XUKMI_NAMES: Record<string, string> = {
  TwoToneFog: 'Two-tone fog',
  ColorCorrection: 'Colour correction',
  ContrastAdaptiveSharpness: 'Sharpening (CAS)',
  Sharpness: 'Sharpening',
  ChromaticAberration: 'Chromatic aberration',
};
const xukmiLabel = (e: string) => XUKMI_NAMES[e] ?? e.replace(/([a-z])([A-Z])/g, '$1 $2');

/** Keyframe Studio's effects (and xukmi FX). With `only`: just those cards, tagged, for Look › Picture; 'xukmi' = its items. */
export function EffectsPage({ only }: { only: string[] }) {
  const status = useStore((s) => s.status);
  const [fx, setFx] = useState<FxState | null>(null);
  const [xk, setXk] = useState<Xukmi | null>(null);
  const [studioFx, setStudioFx] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    bridge
      .request<FxState>('fx.get')
      .then((s) => {
        setFx(s);
        setErr('');
      })
      .catch((e) => setErr((e as Error).message));
    call<Xukmi>('fx.xukmi').then((x) => x && setXk(x));
    call<{ effects: Record<string, unknown> }>('look.get').then((l) => l && setStudioFx(l.effects));
  }, []);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, load]);
  // the effects being dragged here right now: Studio's word on them waits until the drag has settled (no tug-of-war)
  const editedAt = useRef(new Map<string, number>());
  useEffect(() => {
    const h = () => load();
    window.addEventListener('kf:history', h);
    window.addEventListener('kf:picture-changed', h);
    window.addEventListener('focus', h);
    // a change from anywhere (a switch in the list, a look, undo): shown at once
    const off = bridge.on('fx.changed', (d) => {
      const next = d as FxState;
      const now = performance.now();
      setFx((cur) => {
        if (!cur || !next?.effects) return next;
        const effects = { ...next.effects };
        for (const [e, t] of editedAt.current) if (now - t < 400 && cur.effects[e]) effects[e] = cur.effects[e];
        return { ...next, effects };
      });
    });
    return () => {
      window.removeEventListener('kf:history', h);
      window.removeEventListener('kf:picture-changed', h);
      window.removeEventListener('focus', h);
      off?.();
    };
  }, [load]);

  // live edits: one request per frame per effect, replies ignored while still dragging
  const pending = useRef(new Map<string, Record<string, Value>>());
  const frame = useRef(0);
  const set = (effect: string, values: Record<string, Value>) => {
    editedAt.current.set(effect, performance.now());
    setFx((s) => s && { ...s, effects: { ...s.effects, [effect]: { ...s.effects[effect], ...values } } });
    pending.current.set(effect, { ...(pending.current.get(effect) ?? {}), ...values });
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const batch = [...pending.current.entries()];
      pending.current.clear();
      for (const [effect, vals] of batch)
        bridge
          .request('fx.set', { effect, values: vals })
          .then(() => window.dispatchEvent(new Event('kf:picture-edited')))
          .catch((e) => toast((e as Error).message, 'error'));
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  if (status !== 'open') return <EmptyState title="Not connected">Start CharaStudio to use effects.</EmptyState>;
  if (err) return <EmptyState title="Effects couldn't load">{err}</EmptyState>;
  if (!fx) return <div className="empty">Loading…</div>;

  const xkVisible = (names: string[]) => (xk?.items ?? []).filter((i) => i.visible && names.includes(i.effect));
  const STUDIO_NAMES: Record<string, string> = { dof: 'depth of field', ssao: 'ambient occlusion', fog: 'fog', bloom: 'bloom', vignette: 'vignette' };
  const studioOn = (k?: string) => !!k && !!studioFx && studioFx[k] === true;

  const card = (id: string) => {
    const def = EFFECTS.find((d) => d.id === id)!;
    return (
      <EffectCard
        key={def.id}
        def={def}
        values={fx.effects[def.id]}
        onSet={(v) => set(def.id, v)}
        onReset={() => call('fx.reset', { effect: def.id }).then(load)}
        doubles={[...xkVisible(def.xukmi).map((i) => `xukmi's ${xukmiLabel(i.effect)} (${i.name})`), ...(studioOn(def.studio) ? [`Studio's own ${STUDIO_NAMES[def.studio!] ?? def.studio}`] : [])]}
        tag={only ? 'Keyframe Studio' : undefined}
      />
    );
  };

  // the Picture page shows one effect at a time
  return (
    <>
      {!fx.ready && only.some((id) => id !== 'xukmi') && <div className="fx-warn">Effects can't run: {fx.error ?? 'the shaders didn’t load'}</div>}
      {only.map((id) => (id === 'xukmi' ? (xk?.installed ? <XukmiSection key="xukmi" xk={xk} reload={load} /> : null) : card(id)))}
    </>
  );
}

function XukmiSection({ xk, reload }: { xk: Xukmi; reload: () => void }) {
  const fxCatalog = xk.catalog.filter((c) => /fx/i.test(c.categoryName) || !c.categoryName);
  const others = xk.catalog.filter((c) => !fxCatalog.includes(c));
  const add = async (c: XukmiCatalog) => {
    try {
      await bridge.request('fx.addXukmi', { group: c.group, category: c.category, no: c.no });
      toast(`Added xukmi ${c.name}`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const edit = async (id: number) => {
    await call('scene.select', { ids: [id] });
    showTab('look', 'materials');
  };
  return (
    <Section
      title="xukmi FX in this scene"
      help="xukmi FX Shaders is installed. Its effects are items in the scene; their values are material settings, so Edit opens them in Materials. Hiding one turns it off."
      actions={
        <Popover
          align="right"
          placement="down"
          width={280}
          trigger={(open, toggle) => (
            <button className={`btn solid ${open ? 'on' : ''}`} onClick={toggle}>
              <Icon name="plus" size={13} /> Add xukmi effect
            </button>
          )}
        >
          {(close) => (
            <div className="layout-menu fx-add-menu">
              {[
                ['Effects', fxCatalog],
                ['Projectors, blur', others],
              ].map(([title, list]) =>
                (list as XukmiCatalog[]).length ? (
                  <div key={title as string}>
                    <div className="layout-menu-h">{title as string}</div>
                    {(list as XukmiCatalog[]).map((c) => (
                      <button key={`${c.group}.${c.category}.${c.no}`} className="menu-item" onClick={() => (close(), add(c))}>
                        {c.name}
                        {c.categoryName && title !== 'Effects' && <small> · {c.categoryName}</small>}
                      </button>
                    ))}
                  </div>
                ) : null,
              )}
            </div>
          )}
        </Popover>
      }
    >
      {xk.items.length === 0 ? (
        <div className="fx-none">None in this scene. Add one, or use the built-in effects below.</div>
      ) : (
        <div className="fx-xk-list">
          {xk.items.map((i) => (
            <div key={i.id} className={`fx-xk ${i.visible ? '' : 'off'}`}>
              <Switch
                on={i.visible}
                onChange={(v) => {
                  setNodeVisible(i.id, v);
                  setTimeout(reload, 300);
                }}
              />
              <span className="fx-xk-name">
                <b>{xukmiLabel(i.effect)}</b>
                <small>{i.name}</small>
              </span>
              <button className="btn solid" onClick={() => edit(i.id)} title="Select it and open its values in Look › Materials">
                Edit
              </button>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function EffectCard({ def, values, onSet, onReset, doubles, tag }: { def: EffectDef; values: Record<string, Value>; onSet: (v: Record<string, Value>) => void; onReset: () => void; doubles: string[]; tag?: string }) {
  const [more, setMore] = useState(false);
  const on = values.on === true;
  const shown = (p: Param) => !(p.kind === 'chara' && Math.round(values.autoFocus as number) !== 2) && !(p.kind === 'dirtFile' && Math.round(values.kind as number) !== 3);
  const basic = def.params.filter((p) => !p.advanced && shown(p));
  const advanced = def.params.filter((p) => p.advanced);
  return (
    <div className={`look-card fx-card ${on ? '' : 'off'}`}>
      <div className="look-card-head">
        <div>
          <b>
            {def.title}
            <Help text={def.help} />
          </b>
          {tag && <small className="src-tag">{tag}</small>}
        </div>
        <button className="btn icon" title="Back to the starting values" onClick={onReset}>
          <Icon name="undo" size={13} />
        </button>
        <Switch on={on} onChange={(v) => onSet({ on: v })} />
      </div>
      <div className="look-card-body">
        {on && doubles.length > 0 && (
          <div className="fx-warn" title="Both apply on top of each other">
            Also on: {doubles.join(', ')}
          </div>
        )}
        {basic.map((p) => (
          <ParamRow key={p.key} effect={def.id} p={p} v={values[p.key]} onSet={onSet} />
        ))}
        {advanced.length > 0 && (
          <>
            <button className="fx-more" onClick={() => setMore((m) => !m)}>
              <Icon name={more ? 'chevronDown' : 'chevronRight'} size={12} /> More
            </button>
            {more && advanced.map((p) => <ParamRow key={p.key} effect={def.id} p={p} v={values[p.key]} onSet={onSet} />)}
          </>
        )}
      </div>
    </div>
  );
}

export function ParamRow({ effect, p, v, onSet }: { effect: string; p: Param; v: Value; onSet: (v: Record<string, Value>) => void }) {
  const hasTimeline = useStore((s) => !!s.tl);
  const nodes = useStore((s) => s.nodes);
  const animate = async () => {
    try {
      await bridge.request('timeline.addTrack', { owner: 'Keyframe Studio', model: `fx.${effect}.${p.key}`, keyAt: liveTime() });
      await refreshTimeline();
      toast(`Track added and keyed at the playhead: ${p.label}`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const tools = (
    <span className="fx-tools">
      {hasTimeline && p.kind !== 'bool' ? (
        <button className="btn icon" title="Animate: add a Timeline track for this value, keyed at the playhead" onClick={animate}>
          <Icon name="key" size={13} />
        </button>
      ) : (
        <span style={{ width: 24 }} />
      )}
    </span>
  );
  if (p.kind === 'choice')
    return (
      <div className="fx-row">
        <label>
          {p.label}
          {p.help && <Help text={p.help} />}
        </label>
        <div className="seg">
          {p.options!.map((o) => (
            <button key={o.v} className={Math.round(v as number) === o.v ? 'on' : ''} onClick={() => onSet({ [p.key]: o.v })}>
              {o.label}
            </button>
          ))}
        </div>
        <span />
      </div>
    );
  if (p.kind === 'lut') return <LutRow p={p} v={(v as string) ?? ''} onSet={onSet} />;
  if (p.kind === 'dirtFile') return <LutRow p={p} v={(v as string) ?? ''} onSet={onSet} source="fx.dirts" />;
  if (p.kind === 'chara') {
    const charas = Object.values(nodes).filter((n) => n.type === 'Char');
    // nothing picked (or that character is gone): the plugin focuses on the first character in the scene
    const cur = charas.some((c) => c.id === (v as number)) ? (v as number) : -1;
    return (
      <div className="fx-row">
        <label>{p.label}</label>
        <select className="input" value={cur} onChange={(e) => onSet({ [p.key]: Number(e.target.value) })}>
          {cur < 0 && <option value={-1}>{charas[0] ? `${displayName(charas[0])} (first)` : '—'}</option>}
          {charas.map((c) => (
            <option key={c.id} value={c.id}>
              {displayName(c)}
            </option>
          ))}
        </select>
        <span />
      </div>
    );
  }
  if (p.kind === 'bool')
    return (
      <div className="fx-row">
        <label>
          {p.label}
          {p.help && <Help text={p.help} />}
        </label>
        <span>
          <Switch on={v === true} onChange={(x) => onSet({ [p.key]: x })} />
        </span>
        {tools}
      </div>
    );
  if (p.kind === 'color') {
    const c = v as number[];
    return (
      <>
        <div className="fx-row">
          <label>
            {p.label}
            {p.help && <Help text={p.help} />}
          </label>
          <span>
            <ColorInput value={c} onChange={(x) => onSet({ [p.key]: [x[0], x[1], x[2], c[3] ?? 1] })} />
          </span>
          {tools}
        </div>
        {p.alpha && (
          <div className="fx-row">
            <label>{p.alpha}</label>
            <span className="fx-slider">
              <RangeNumber value={c[3] ?? 1} min={0} max={1} step={0.01} label={p.alpha} onChange={(a) => onSet({ [p.key]: [c[0], c[1], c[2], a] })} />
            </span>
            <span className="fx-tools" />
          </div>
        )}
      </>
    );
  }
  const n = v as number;
  return (
    <div className="fx-row">
      <label>
        {p.label}
        {p.help && <Help text={p.help} />}
      </label>
      <span className="fx-slider">
        <RangeNumber value={n} min={p.min ?? 0} max={p.max ?? 1} step={p.step ?? 0.01} limit={[-Infinity, Infinity]} label={p.label} onChange={(x) => onSet({ [p.key]: x })} />
      </span>
      {tools}
    </div>
  );
}

/** A file from UserData/StudioEX/luts (or /lensdirt), refreshed when opened, the folder a click away. */
function LutRow({ p, v, onSet, source = 'fx.luts' }: { p: Param; v: string; onSet: (v: Record<string, Value>) => void; source?: 'fx.luts' | 'fx.dirts' }) {
  const [files, setFiles] = useState<{ name: string; size?: number; error: string | null }[]>([]);
  const [folder, setFolder] = useState('');
  const load = useCallback(() => {
    call<{ folder: string; files: { name: string; size?: number; error: string | null }[] }>(source).then((r) => {
      if (!r) return;
      setFiles(r.files);
      setFolder(r.folder);
    });
  }, [source]);
  useEffect(load, [load]);
  const missing = !!v && !files.some((f) => f.name === v);
  return (
    <div className="fx-row">
      <label>
        {p.label}
        {p.help && <Help text={p.help} />}
      </label>
      <span className="fx-lut">
        <select className="input" value={v} onFocus={load} onChange={(e) => onSet({ [p.key]: e.target.value })}>
          <option value="">None</option>
          {missing && <option value={v}>{v} (not found)</option>}
          {files.map((f) => (
            <option key={f.name} value={f.name} disabled={!!f.error} title={f.error ?? (f.size ? `${f.size}³` : f.name)}>
              {f.name.replace(/\.(cube|png|jpe?g)$/i, '')}
              {f.error ? ' (can’t read)' : ''}
            </option>
          ))}
        </select>
        {window.studioEx?.openFolder && folder && (
          <button className="btn icon" title={source === 'fx.dirts' ? `Open the lens dirt folder: put PNG or JPG pictures here\n${folder}` : `Open the LUT folder: put .cube or PNG LUTs here\n${folder}`} onClick={() => window.studioEx?.openFolder?.(folder)}>
            <Icon name="folder" size={13} />
          </button>
        )}
      </span>
      <span />
    </div>
  );
}
