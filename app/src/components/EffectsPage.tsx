import { useCallback, useEffect, useRef, useState } from 'react';
import { EmptyState, useRepeatsHead } from './EditorBits';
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
    help: 'Fog that shifts from a near colour to a far one.',
    xukmi: ['TwoToneFog'],
    studio: 'fog',
    params: [
      { key: 'near', label: 'Near colour', kind: 'color', alpha: 'Near strength' },
      { key: 'far', label: 'Far colour', kind: 'color', alpha: 'Far strength' },
      { key: 'density', label: 'Density', kind: 'float', min: 0, max: 0.5, step: 0.001, help: 'How quickly it thickens with distance' },
      { key: 'start', label: 'Starts at', kind: 'float', min: 0, max: 20, step: 0.05, help: 'Clear space in front of the camera (metres)' },
      { key: 'split', label: 'Colour change', kind: 'float', min: 0, max: 1, step: 0.01, help: 'Where the near colour turns into the far one' },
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
    help: 'Exposure, white balance, contrast and saturation.',
    xukmi: ['ColorCorrection'],
    params: [
      { key: 'exposure', label: 'Exposure', kind: 'float', min: -3, max: 3, step: 0.01, help: 'In stops: +1 = twice as bright' },
      { key: 'contrast', label: 'Contrast', kind: 'float', min: 0, max: 2, step: 0.01 },
      { key: 'saturation', label: 'Saturation', kind: 'float', min: 0, max: 2, step: 0.01 },
      { key: 'vibrance', label: 'Vibrance', kind: 'float', min: -1, max: 1, step: 0.01, help: 'Boosts dull colours more than vivid ones' },
      { key: 'kelvin', label: 'White balance', kind: 'float', min: 2000, max: 12000, step: 50, help: 'Lower cools, higher warms; 6500 K is neutral' },
      { key: 'temperature', label: 'Warmth', kind: 'float', min: -1, max: 1, step: 0.01, advanced: true, help: 'Cool ← → warm' },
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
    help: 'Blur outside the focus distance.',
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
        help: 'What the focus follows',
      },
      { key: 'chara', label: 'Character', kind: 'chara' },
      { key: 'focus', label: 'Focus distance', kind: 'float', min: 0.1, max: 30, step: 0.01, help: 'Metres from the camera' },
      { key: 'blur', label: 'Blur', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How quickly things leave focus' },
      { key: 'maxBlur', label: 'Biggest blur', kind: 'float', min: 0.002, max: 0.05, step: 0.001, help: 'The size of the blur far from focus' },
      { key: 'near', label: 'Blur in front too', kind: 'bool' },
    ],
  },
  {
    id: 'sharpen',
    title: 'Sharpen',
    help: 'Crisper detail without halos.',
    xukmi: ['Sharpness', 'ContrastAdaptiveSharpness'],
    params: [{ key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 1, step: 0.01 }],
  },
  {
    id: 'vignette',
    title: 'Vignette',
    help: 'Darkens the corners.',
    xukmi: ['Vignette'],
    studio: 'vignette',
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'smoothness', label: 'Softness', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'roundness', label: 'Roundness', kind: 'float', min: 0, max: 1, step: 0.01, help: '1 = a circle; 0 = follows the frame’s shape' },
      { key: 'color', label: 'Colour', kind: 'color' },
      { key: 'natural', label: 'Lens falloff', kind: 'float', min: 0, max: 1, step: 0.01, help: 'A real lens’s darkening towards the edges' },
    ],
  },
  {
    id: 'bloom',
    title: 'Bloom',
    help: 'Bright areas glow.',
    xukmi: ['Bloom'],
    studio: 'bloom',
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01 },
      { key: 'threshold', label: 'Threshold', kind: 'float', min: 0, max: 2, step: 0.01, help: 'How bright something must be to glow (1 = white)' },
      { key: 'softness', label: 'Softness', kind: 'float', min: 0, max: 1, step: 0.01, help: 'A gentle start instead of a hard cut at the threshold' },
      { key: 'spread', label: 'Spread', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How far the glow reaches' },
      { key: 'wide', label: 'Wide glow', kind: 'float', min: 0, max: 1, step: 0.01, help: 'Tight halos ← → a wide haze' },
      { key: 'saturation', label: 'Saturation', kind: 'float', min: 0, max: 2, step: 0.01, advanced: true, help: '0 = a white glow, 1 = the colour of what glows' },
      { key: 'tint', label: 'Tint', kind: 'color', advanced: true },
      { key: 'streaks', label: 'Streaks', kind: 'float', min: 0, max: 2, step: 0.01, help: 'Horizontal lines from bright lights' },
      { key: 'streakLength', label: 'Streak length', kind: 'float', min: 0, max: 1, step: 0.01, advanced: true, help: 'How far across the frame the streaks reach' },
      { key: 'streakTint', label: 'Streak colour', kind: 'color', advanced: true, help: 'White keeps the light’s own colour' },
    ],
  },
  {
    id: 'flare',
    title: 'Lens flare',
    help: 'Ghosts and a halo from bright spots.',
    xukmi: [],
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01 },
      { key: 'threshold', label: 'Threshold', kind: 'float', min: 0, max: 3, step: 0.01, help: 'How bright something must be to flare (1 = white)' },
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
    help: 'A flare at each Studio light.',
    xukmi: [],
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01, help: 'On top of each light’s own colour and strength' },
      { key: 'size', label: 'Size', kind: 'float', min: 0.1, max: 4, step: 0.01 },
      { key: 'rays', label: 'Starburst', kind: 'float', min: 0, max: 2, step: 0.01, help: 'The spiky rays around the light' },
      { key: 'streak', label: 'Streak', kind: 'float', min: 0, max: 2, step: 0.01, help: 'A thin horizontal line through the light' },
      { key: 'ghosts', label: 'Ghosts', kind: 'float', min: 0, max: 2, step: 0.01, help: 'Small coloured discs across the frame' },
    ],
  },
  {
    id: 'dirt',
    title: 'Lens dirt',
    help: 'Dust on the lens that lights up under bloom or a flare.',
    xukmi: [],
    params: [
      { key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 2, step: 0.01 },
      { key: 'kind', label: 'Dirt', kind: 'choice', options: [{ v: 0, label: 'Dust' }, { v: 1, label: 'Smudges' }, { v: 2, label: 'Both' }, { v: 3, label: 'My picture' }] },
      { key: 'file', label: 'Picture', kind: 'dirtFile', help: 'A PNG or JPG in UserData/StudioEX/lensdirt' },
    ],
  },
  {
    id: 'motionBlur',
    title: 'Motion blur',
    help: 'Moving things smear like a real camera.',
    xukmi: [],
    params: [
      { key: 'shutter', label: 'Shutter', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How long each frame is exposed; 0.5 is the film look' },
      { key: 'quality', label: 'Quality', kind: 'choice', options: [{ v: 0, label: 'Fast' }, { v: 1, label: 'Normal' }, { v: 2, label: 'Best' }], help: 'Smoother long blurs, slower' },
    ],
  },
  {
    id: 'mist',
    title: 'Ground fog',
    help: 'A layer of fog from the floor up.',
    xukmi: [],
    params: [
      { key: 'density', label: 'Density', kind: 'float', min: 0, max: 4, step: 0.01, help: 'How thick it is' },
      { key: 'thickness', label: 'Depth', kind: 'float', min: 0.05, max: 10, step: 0.01, help: 'How high it reaches above the ground (metres)' },
      { key: 'height', label: 'Ground height', kind: 'float', min: -5, max: 10, step: 0.01, help: 'Where the ground is (metres): the fog starts here' },
      { key: 'falloff', label: 'Thins out', kind: 'float', min: 0.2, max: 6, step: 0.01, advanced: true, help: 'How quickly it thins towards the top' },
      { key: 'wisps', label: 'Wisps', kind: 'float', min: 0, max: 1, step: 0.01, help: '0 = an even fog; 1 = drifting tufts and gaps' },
      { key: 'wispSize', label: 'Wisp size', kind: 'float', min: 0.1, max: 8, step: 0.01, advanced: true, help: 'How big the tufts are (metres)' },
      { key: 'color', label: 'Colour', kind: 'color' },
      { key: 'react', label: 'Reacts to characters', kind: 'bool' },
      { key: 'parting', label: 'Parting', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true, help: 'How much a character clears around itself as it moves' },
      { key: 'wake', label: 'Fills back in', kind: 'float', min: 0.2, max: 20, step: 0.1, advanced: true, help: 'Seconds for a wake to settle and fill back in' },
      { key: 'quality', label: 'Quality', kind: 'choice', options: [{ v: 0, label: 'Fast' }, { v: 1, label: 'Normal' }, { v: 2, label: 'Best' }], help: 'While you work; renders use Best' },
      { key: 'renderBest', label: 'Best in renders', kind: 'bool', advanced: true },
      { key: 'shadows', label: 'Shadows in the fog', kind: 'bool', advanced: true, help: 'Lights cast shadows into the fog (slower)' },
      { key: 'lights', label: 'Lights in it', kind: 'float', min: 0, max: 4, step: 0.01, advanced: true, help: 'How strongly the lights shine in the fog' },
      { key: 'ambient', label: 'Own colour', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true, help: 'How brightly its own colour shows' },
      { key: 'forward', label: 'Glow towards lights', kind: 'float', min: 0, max: 0.9, step: 0.01, advanced: true, help: 'Fog glows more looking towards a light' },
      { key: 'brightness', label: 'Brightness', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true },
      { key: 'detail', label: 'Detail', kind: 'float', min: 0, max: 1, step: 0.01, advanced: true, help: 'Finer, sharper edges on the wisps' },
      { key: 'distance', label: 'Reaches', kind: 'float', min: 5, max: 200, step: 1, advanced: true, help: 'How far away fog is drawn (metres)' },
      { key: 'reactArea', label: 'Reacting area', kind: 'float', min: 4, max: 40, step: 0.5, advanced: true, help: 'Area where characters stir the fog (metres)' },
    ],
  },
  {
    id: 'wind',
    title: 'Wind',
    help: 'Moves the fog, clouds and smoke.',
    xukmi: [],
    params: [
      { key: 'direction', label: 'From', kind: 'float', min: 0, max: 360, step: 1, help: 'Direction in degrees' },
      { key: 'speed', label: 'Speed', kind: 'float', min: 0, max: 10, step: 0.01, help: 'Metres a second' },
      { key: 'gusts', label: 'Gusts', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'turbulence', label: 'Turbulence', kind: 'float', min: 0, max: 1, step: 0.01, help: 'A slow churn in the fog' },
    ],
  },
  {
    id: 'clouds',
    title: 'Sky clouds',
    help: 'A cloud layer wherever the sky shows.',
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
    help: 'Rain, snow, dust or petals around the view.',
    xukmi: [],
    params: [
      { key: 'kind', label: 'Kind', kind: 'choice', options: [{ v: 0, label: 'Rain' }, { v: 1, label: 'Snow' }, { v: 2, label: 'Dust' }, { v: 3, label: 'Petals' }] },
      { key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 3, step: 0.01, help: 'How heavy' },
      { key: 'size', label: 'Size', kind: 'float', min: 0.2, max: 4, step: 0.01, help: 'How big each drop, flake or petal is' },
      { key: 'speed', label: 'Fall speed', kind: 'float', min: 0.1, max: 3, step: 0.01 },
      { key: 'wind', label: 'Wind', kind: 'float', min: 0, max: 4, step: 0.01, help: 'How much the wind blows it sideways' },
      { key: 'color', label: 'Colour', kind: 'color', advanced: true },
      { key: 'area', label: 'Around the view', kind: 'float', min: 4, max: 60, step: 1, advanced: true, help: 'How far around the camera it falls (metres)' },
      { key: 'wets', label: 'Rain soaks', kind: 'bool', advanced: true, help: 'Characters with the Rain liquid get wetter' },
      { key: 'wetTime', label: 'Soaked after', kind: 'float', min: 1, max: 120, step: 1, advanced: true, help: 'Seconds of rain until fully wet' },
    ],
  },
  {
    id: 'underwater',
    title: 'Underwater',
    help: 'The look of being under water.',
    xukmi: [],
    params: [
      { key: 'color', label: 'Water colour', kind: 'color', help: 'The colour things fade into' },
      { key: 'clearness', label: 'Clearness', kind: 'float', min: 0.5, max: 40, step: 0.1, help: 'Metres until things fade out' },
      { key: 'cast', label: 'Colour cast', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How much everything takes on the water’s colour' },
      { key: 'shafts', label: 'Light shafts', kind: 'float', min: 0, max: 3, step: 0.01, help: 'Rays of light coming down from the surface' },
      { key: 'wobble', label: 'Wobble', kind: 'float', min: 0, max: 2, step: 0.01, help: 'The picture moving a little with the water' },
      { key: 'surface', label: 'Surface height', kind: 'float', min: -20, max: 50, step: 0.05, help: 'Where the water’s surface is (metres)' },
      { key: 'deeper', label: 'Darker deeper', kind: 'float', min: 0, max: 0.5, step: 0.005, advanced: true, help: 'How much darker each metre below the surface is' },
      { key: 'brightness', label: 'Water brightness', kind: 'float', min: 0, max: 3, step: 0.01, advanced: true, help: 'How bright the water itself looks' },
      { key: 'shaftSize', label: 'Shaft size', kind: 'float', min: 0.2, max: 5, step: 0.01, advanced: true, help: 'How wide the light shafts are' },
    ],
  },
  {
    id: 'beams',
    title: 'Light beams',
    help: 'Haze that lights up where lights shine.',
    xukmi: [],
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 4, step: 0.01 },
      { key: 'haze', label: 'Haze', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How thick the air is' },
      { key: 'dust', label: 'Dust', kind: 'float', min: 0, max: 1, step: 0.01, help: 'Uneven, drifting haze instead of an even glow' },
      { key: 'reach', label: 'Reach', kind: 'float', min: 0.1, max: 3, step: 0.01, advanced: true, help: 'How far along the light the beam goes' },
      { key: 'points', label: 'Point lights', kind: 'float', min: 0, max: 1, step: 0.01, advanced: true, help: 'Glow around point lights' },
      { key: 'quality', label: 'Quality', kind: 'choice', options: [{ v: 0, label: 'Fast' }, { v: 1, label: 'Normal' }, { v: 2, label: 'Best' }], advanced: true },
    ],
  },
  {
    id: 'ao',
    title: 'Ambient occlusion',
    help: 'Soft shade where things meet.',
    xukmi: [],
    studio: 'ssao',
    params: [
      { key: 'intensity', label: 'Intensity', kind: 'float', min: 0, max: 3, step: 0.01 },
      { key: 'radius', label: 'Radius', kind: 'float', min: 0.02, max: 2, step: 0.01, help: 'How far around each point it looks (metres)' },
      { key: 'color', label: 'Shade colour', kind: 'color', help: 'Black = plain darkening' },
      { key: 'contrast', label: 'Contrast', kind: 'float', min: 0.3, max: 3, step: 0.01, advanced: true },
      { key: 'fade', label: 'Fades by', kind: 'float', min: 0, max: 50, step: 0.5, advanced: true, help: 'Distance where it has faded out (0 = never)' },
    ],
  },
  {
    id: 'lut',
    title: 'LUT files',
    help: 'Colour looks from .cube or PNG files in UserData/StudioEX/luts.',
    xukmi: [],
    params: [
      { key: 'a', label: 'First LUT', kind: 'lut' },
      { key: 'aAmount', label: 'Strength', kind: 'float', min: 0, max: 1, step: 0.01 },
      { key: 'aMode', label: 'Changes', kind: 'choice', options: [{ v: 0, label: 'Everything' }, { v: 1, label: 'Light only' }, { v: 2, label: 'Colour only' }], help: 'What the LUT is allowed to change' },
      { key: 'b', label: 'Second LUT', kind: 'lut' },
      { key: 'bAmount', label: 'Strength', kind: 'float', min: 0, max: 1, step: 0.01, help: 'How much of the second LUT' },
      { key: 'bMode', label: 'Changes', kind: 'choice', options: [{ v: 0, label: 'Everything' }, { v: 1, label: 'Light only' }, { v: 2, label: 'Colour only' }] },
      { key: 'combine', label: 'Together', kind: 'choice', options: [{ v: 0, label: 'One after the other' }, { v: 1, label: 'Mixed' }] },
    ],
  },
  {
    id: 'distortion',
    title: 'Lens distortion',
    help: 'Barrel or pincushion lens bend.',
    xukmi: [],
    params: [
      { key: 'amount', label: 'Amount', kind: 'float', min: -0.5, max: 0.5, step: 0.005, help: 'Above 0: barrel. Below 0: pincushion' },
      { key: 'fit', label: 'Fill the frame', kind: 'bool', help: 'Zooms so no edge is empty' },
    ],
  },
  {
    id: 'aberration',
    title: 'Chromatic aberration',
    help: 'Coloured fringes towards the edges.',
    xukmi: ['ChromaticAberration'],
    params: [{ key: 'amount', label: 'Amount', kind: 'float', min: 0, max: 2, step: 0.01 }],
  },
  {
    id: 'grain',
    title: 'Film grain',
    help: 'Fine moving noise, like film.',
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
      help="Effects from xukmi FX Shaders."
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
        <div className="fx-none">None in this scene</div>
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
              <button className="btn solid" onClick={() => edit(i.id)} title="Edit in Materials">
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
  const repeats = useRepeatsHead(def.title);
  return (
    <div className={`look-card fx-card ${on ? '' : 'off'}`}>
      <div className="look-card-head">
        <div>
          {!repeats && (
            <b>
              {def.title}
              <Help text={def.help} />
            </b>
          )}
          {tag && <small className="src-tag">{tag}</small>}
        </div>
        <button className="btn icon" title="Reset" onClick={onReset}>
          <Icon name="undo" size={13} />
        </button>
        <Switch on={on} onChange={(v) => onSet({ on: v })} />
      </div>
      <div className="look-card-body">
        {on && doubles.length > 0 && (
          <div className="fx-warn">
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
      toast(`Track added: ${p.label}`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const tools = (
    <span className="fx-tools">
      {hasTimeline && p.kind !== 'bool' ? (
        <button className="btn icon" title="Animate this value" onClick={animate}>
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
          <button className="btn icon" title={source === 'fx.dirts' ? `Open the lens dirt folder\n${folder}` : `Open the LUT folder\n${folder}`} onClick={() => window.studioEx?.openFolder?.(folder)}>
            <Icon name="folder" size={13} />
          </button>
        )}
      </span>
      <span />
    </div>
  );
}
