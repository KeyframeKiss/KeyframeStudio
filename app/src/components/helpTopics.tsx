import type { ReactNode } from 'react';
import { FLUID_TRIAL } from '../features';
import { openLibrary, setWorkspace, showTab, type LibraryPage, type Workspace } from '../state/store';

export const ISSUES = 'https://github.com/KeyframeKiss/KeyframeStudio/issues/new/choose';
const SECURITY = 'https://github.com/KeyframeKiss/KeyframeStudio/security/advisories/new';

export const K = ({ children }: { children: ReactNode }) => <span className="kbd">{children}</span>;

export interface Topic {
  id: string;
  group: string;
  title: string;
  /** one line under the title, and in search results */
  summary: string;
  /** the page it's about: a workspace tab or a Library / Settings page */
  where?: { label: string; ws?: Workspace; tab?: string; library?: LibraryPage };
  body: ReactNode;
}

export const GROUPS = ['Start here', 'Animate', 'Character', 'Look', 'Shoot', 'Scene & library', 'Help'];

/** Opens the page a topic is about. */
export function goTo(w: NonNullable<Topic['where']>) {
  if (w.library) openLibrary(w.library);
  else if (w.ws && w.tab) showTab(w.ws, w.tab);
  else if (w.ws) setWorkspace(w.ws);
}

export const TOPICS: Topic[] = [
  // ------------------------------------------------------------------ Start here
  {
    id: 'start',
    group: 'Start here',
    title: 'Getting started',
    summary: 'Install the bridge, connect to CharaStudio, open a scene.',
    where: { label: 'About & diagnostics', library: 'about' },
    body: (
      <>
        <ol>
          <li>Open <b>About &amp; diagnostics</b> and press <b>Install the bridge</b>.</li>
          <li>Start <b>CharaStudio</b>. The dot in the top bar turns green when it's connected.</li>
          <li>Load a scene from <b>Library › Scenes</b> (<K>Ctrl O</K>).</li>
          <li>
            Pick a workspace along the top (<K>Ctrl 1</K>–<K>5</K>):
            <ul>
              <li><b>Animate</b>: timeline, Motion builder, face, cleanup</li>
              <li><b>Character</b>: poses, outfit, body, sculpting</li>
              <li><b>Look</b>: looks, picture, lighting, materials</li>
              <li><b>Shoot</b>: shots, audio, rendering</li>
              <li><b>Library</b>: scenes, characters, objects, templates</li>
            </ul>
          </li>
        </ol>
        <p><K>Ctrl K</K> finds any action. <K>F1</K> opens this guide and <K>?</K> lists every shortcut.</p>
      </>
    ),
  },
  {
    id: 'first',
    group: 'Start here',
    title: 'Your first animation',
    summary: 'Pose, key, move the playhead, key again, play.',
    where: { label: 'Animate › Timeline', ws: 'animate', tab: 'timeline' },
    body: (
      <>
        <ol>
          <li>Select a character and open <b>Animate</b>.</li>
          <li>Press <b>Key the whole pose</b>.</li>
          <li>Pose it in Studio's view: turn a joint, or drag a hand or foot.</li>
          <li>Move the playhead, change the pose and press <b>Key changes</b> (<K>Shift Enter</K>).</li>
          <li>Press <K>Space</K> to play.</li>
        </ol>
        <p><K>Tab</K> switches to the graph editor.</p>
      </>
    ),
  },
  {
    id: 'habits',
    group: 'Start here',
    title: 'Good habits',
    summary: 'Save often, block first, IK for planted limbs, test renders small.',
    body: (
      <ul className="help-habits">
        <li><b>Save often</b> with <K>Ctrl S</K>.</li>
        <li><b>Block first</b> with Step easing (<K>5</K>), then smooth with In-out (<K>2</K>).</li>
        <li><b>IK for planted hands and feet</b>, FK for swings.</li>
        <li><b>Feet sliding?</b> Use Cleanup › <b>Lock a foot or hand</b>.</li>
        <li><b>Auto-key</b> (<K>R</K>) keys every change.</li>
        <li><b>Keep big scenes tidy</b> with folders (<K>Ctrl G</K>) and search (<K>Ctrl F</K>).</li>
        <li><b>Undo is safe.</b> <K>Ctrl Z</K> covers almost everything.</li>
        <li><b>Test a render small first</b> with <b>Draft</b>.</li>
      </ul>
    ),
  },
  {
    id: 'around',
    group: 'Start here',
    title: 'Finding your way around',
    summary: 'The top bar, the bottom bar, the inspector, messages, mini mode and layouts.',
    body: (
      <>
        <h4>Top bar</h4>
        <ul>
          <li><b>The scene menu</b>: open, save and backups</li>
          <li><b>Search actions…</b> (<K>Ctrl K</K>)</li>
          <li><b>The eye</b>: hide Studio's menus</li>
          <li><b>The status dot</b>: Studio, Connecting or Offline</li>
          <li><b>The gear menu</b>: settings, theme, size, saved layouts</li>
        </ul>
        <h4>Bottom bar (Animate and Shoot)</h4>
        <ul>
          <li>Play, step and the time field</li>
          <li><b>Length</b>: length, frame rate and speed</li>
          <li>The <b>view</b> group: paths, ghosts, overlays, handles</li>
          <li>The magnet: key snapping (<K>Alt</K> places freely)</li>
          <li><b>Key changes</b>, <b>Auto</b> and <b>Key</b></li>
        </ul>
        <h4>Everything else</h4>
        <ul>
          <li><b>The inspector</b> (right): what's selected</li>
          <li><b>Messages</b> (bell): every popup message</li>
          <li><b>Mini mode</b> (<K>Ctrl Shift M</K>): just the timeline</li>
          <li>Drag a panel's edge to resize it, click its tab to hide it</li>
        </ul>
      </>
    ),
  },

  // ------------------------------------------------------------------ Animate
  {
    id: 'timeline',
    group: 'Animate',
    title: 'The timeline, keys and curves',
    summary: 'Tracks, keys, easing, folders, the graph editor and audio lanes.',
    where: { label: 'Animate › Timeline', ws: 'animate', tab: 'timeline' },
    body: (
      <>
        <h4>Adding animation</h4>
        <ul>
          <li><b>+ Track</b>: animate a property</li>
          <li><b>Key the whole pose</b>: key a character</li>
          <li><K>K</K> keys the selected tracks, <K>Shift K</K> the whole object</li>
          <li><K>R</K> turns auto-key on or off</li>
          <li>In CharaStudio, <K>Ctrl K</K> keys too (<K>Ctrl Shift K</K>: the whole object)</li>
        </ul>
        <h4>Editing keys</h4>
        <ul>
          <li>Drag keys to retime, drag a box to select, <K>Ctrl A</K> for all</li>
          <li><K>1</K> Linear, <K>2</K> In-out, <K>3</K> In, <K>4</K> Out, <K>5</K> Step</li>
          <li><K>Ctrl C</K> / <K>Ctrl V</K> copy and paste, <K>Ctrl D</K> duplicates, <K>Del</K> deletes</li>
          <li>Double-click a row to add a key</li>
        </ul>
        <h4>Keeping it readable</h4>
        <ul>
          <li>Keys too close to tell apart show as a bar: click to select them, drag to move, double-click to zoom in</li>
          <li><K>Ctrl G</K> puts tracks in a folder</li>
          <li><K>Ctrl F</K> searches tracks</li>
          <li><K>F</K> frames the keys, <K>Shift F</K> shows the whole length</li>
          <li><K>+</K> / <K>−</K> or <K>Ctrl</K> + wheel to zoom</li>
        </ul>
        <h4>Clips</h4>
        <ul>
          <li>A folder's keys are one clip: drag it to move, drag an end to stretch, right-click to repeat or cut</li>
          <li>Make one from your own keys: select them, right-click, <b>Make a clip</b></li>
          <li>A built motion shows its blocks; double-click one to open it in the Motion builder</li>
        </ul>
        <h4>Edits on top</h4>
        <ul>
          <li>Turn on <b>Key on top of the motion</b> (next to Key changes), pose, and key: the motion's own keys stay as they are</li>
          <li>Drag an edit to move it, its ends to trim it, its upper corners to ease it</li>
          <li>Pose and key inside it to change it; click it for strength, on / off and <b>Merge into the keys</b></li>
          <li>The scene plays the same without Keyframe Studio</li>
        </ul>
        <h4>The graph editor</h4>
        <p>
          <K>Tab</K> shows the curves. Drag a key up or down to change its value (<K>Shift</K>: steps of 0.1). <K>Alt</K>+click a channel to show it
          alone.
        </p>
        <p>Audio clips show as lanes at the top. Right-click one to split, duplicate or crossfade it.</p>
      </>
    ),
  },
  {
    id: 'face-anim',
    group: 'Animate',
    title: 'Face animation and lip-sync',
    summary: 'Expressions keyed at the playhead, lip-sync from a voice, blinks.',
    where: { label: 'Animate › Face', ws: 'animate', tab: 'face' },
    body: (
      <>
        <ol>
          <li>Select a character, move the playhead and set the expression.</li>
          <li>Press <b>Key face</b>, or turn on <b>Auto</b>. ◆ marks a key.</li>
          <li>The <b>Face keys</b> lanes show the keys. Right-click one to delete it.</li>
        </ol>
        <h4>Lip-sync</h4>
        <ol>
          <li>Pick the voice clip under <b>Voice</b>.</li>
          <li>Choose the <b>Part</b>, <b>Style</b> and <b>Shapes</b>.</li>
          <li>Press <b>Generate lip-sync</b>.</li>
        </ol>
        <p><b>All speakers</b> does several characters at once.</p>
        <h4>Blinks</h4>
        <p><b>Add blinks</b> adds blinks over the whole timeline.</p>
      </>
    ),
  },
  {
    id: 'motion',
    group: 'Animate',
    title: 'Longer motions: the Motion builder',
    summary: "Chain Studio's animations, poses and clips into one blended motion.",
    where: { label: 'Animate › Motion builder', ws: 'animate', tab: 'motion' },
    body: (
      <>
        <ol>
          <li>Pick a lane, then <b>Add an animation</b>, <b>Add a pose</b> or <b>Add a motion clip</b>.</li>
          <li>Drag a block to move it, its edges to change its length (<K>Shift</K>: no snapping).</li>
          <li>Click a block for its settings.</li>
          <li><K>Ctrl</K>+click or <K>Shift</K>+click to pick several, <K>Ctrl A</K> for all.</li>
          <li><b>Feet planted</b> keeps feet on the ground while walking.</li>
        </ol>
        <ul>
          <li>The motion is built into keys in a <b>Motion</b> folder</li>
          <li><b>Use the motion</b> turns it back on after picking a Studio clip</li>
          <li>Blocks with key edits show ✎</li>
          <li><b>Ripple</b> moves later blocks along, <K>←</K> <K>→</K> nudge a frame (<K>Shift</K>: ten)</li>
          <li><b>Place here</b> moves the motion to where the character is</li>
        </ul>
      </>
    ),
  },
  {
    id: 'routes',
    group: 'Animate',
    title: 'Paths (and Studio’s routes)',
    summary: 'Smooth paths that things follow or walk along on the timeline.',
    where: { label: 'Animate › Paths', ws: 'animate', tab: 'routes' },
    body: (
      <>
        <p>A path is a smooth curve that things follow on the timeline.</p>
        <ul>
          <li><b>A path</b> (Add) starts a new one</li>
          <li>On the map, drag a point, double-click to add one, <K>Delete</K> to remove it</li>
          <li><b>Loops round</b> closes the path</li>
          <li><b>Put the selected on it</b> makes it glide along</li>
          <li><b>Walks</b> makes a character walk it, with a walk from the Motion builder</li>
          <li><b>Make a path from it</b> turns a Studio route into a path</li>
        </ul>
      </>
    ),
  },
  {
    id: 'cleanup',
    group: 'Animate',
    title: 'Cleanup: locks, smoothing, retiming, loops',
    summary: 'Pin a foot or hand, smooth or retime keys, make loops, find problems.',
    where: { label: 'Animate › Cleanup', ws: 'animate', tab: 'cleanup' },
    body: (
      <>
        <p>Smooth, Retime and Loop work on the selected keys or tracks.</p>
        <ul>
          <li><b>Lock a foot or hand</b>: pin a limb over a time range</li>
          <li><b>Smooth</b>: soften the motion</li>
          <li><b>Retime</b>: stretch or squash the timing</li>
          <li><b>Loop</b>: end where it began</li>
          <li><b>Find problems</b>: sudden moves and foot sliding</li>
        </ul>
      </>
    ),
  },

  // ------------------------------------------------------------------ Character
  {
    id: 'poses',
    group: 'Character',
    title: 'Poses and animations',
    summary: "The pose library, mirroring, copying poses, and Studio's animations.",
    where: { label: 'Character › Poses', ws: 'pose', tab: 'poses' },
    body: (
      <>
        <p>With several characters selected, changes apply to all of them.</p>
        <h4>Poses</h4>
        <ul>
          <li>Click a pose to apply it, <K>Ctrl</K>+click two to compare</li>
          <li><b>⇋ Mirror pose</b> (<K>M</K>) and <b>Copy pose from…</b></li>
          <li>Type a name and press <b>Save pose</b></li>
          <li>Search, sort, star and filter</li>
        </ul>
        <h4>Animations</h4>
        <ul>
          <li>Click an animation to play it</li>
          <li><K>↑</K> <K>↓</K> try clips, <K>Enter</K> keeps one, <K>Esc</K> puts back the old one</li>
          <li><K>←</K> <K>→</K> change category</li>
          <li><b>Now playing</b>: speed, options, <b>Hold this frame as a pose</b>, <b>Add to the Motion builder</b></li>
        </ul>
      </>
    ),
  },
  {
    id: 'posing',
    group: 'Character',
    title: 'Posing and the pose editor',
    summary: 'Joints or targets per limb, the pose editor figure, fingers, physics, every bone.',
    where: { label: 'Character › Posing', ws: 'pose', tab: 'posing' },
    body: (
      <>
        <h4>Pose</h4>
        <ul>
          <li><b>Hold this pose</b> or <b>Let the animation play</b></li>
          <li>Pose each limb by its <b>Joints</b> or a <b>Target</b> (IK)</li>
        </ul>
        <h4>The pose editor</h4>
        <ol>
          <li>Pick a joint (<K>Ctrl</K>+click for more).</li>
          <li>Drag the rings to turn it (<K>Shift</K>: finer).</li>
          <li><b>Mirror</b>, <b>Limits</b> and <b>Straighten</b> help with the rest.</li>
          <li><b>Fingers</b>: grips, curl and spread, or a <b>Hand shape</b>.</li>
          <li><b>Mix in a saved pose</b> blends in a library pose.</li>
          <li><b>Save to the pose library</b> saves it.</li>
        </ol>
        <p>
          <K>↑</K> <K>↓</K> <K>←</K> <K>→</K> <K>Page Up</K> <K>Page Down</K> turn the joint, <K>Tab</K> moves to the next one. Drag to orbit,
          right-drag to pan, wheel to zoom.
        </p>
        <h4>Strength and joints, Physics, Every bone (need KKPE)</h4>
        <ul>
          <li><b>Target strength</b> and <b>Joint correction</b></li>
          <li><b>Physics</b>: sway and colliders</li>
          <li><b>Every bone</b>: move, turn or size any bone</li>
        </ul>
        <h4>Shoulders and spine, Breathing, Fit to body (need AdvIK)</h4>
        <ul>
          <li><b>Shoulders</b> follow a reaching arm</li>
          <li><b>Breathing</b>: key <b>Breaths a minute</b> and the breath follows the timeline</li>
          <li><b>Fit to body</b>: targets fitted after a swap or a size change</li>
        </ul>
      </>
    ),
  },
  {
    id: 'viewport',
    group: 'Character',
    title: "Posing in Studio's view",
    summary: 'Joints, rings, handles, motion paths and ghosts drawn over Studio.',
    body: (
      <>
        <ul>
          <li>Click a joint, then drag a ring to turn it</li>
          <li>Click a handle's middle to switch <b>Move</b>, <b>Rotate</b> and <b>Scale</b></li>
          <li><K>Ctrl</K> snaps, <K>Shift</K> for fine moves</li>
          <li>Hold <K>Alt</K> and drag an object's middle to rest it on what's under the pointer</li>
          <li><K>Ctrl</K> <K>B</K> drops the selected objects onto what's below</li>
          <li>Hover overlapping markers to fan them out</li>
          <li>With several objects selected, <b>Arrange</b> (in the Object panel) lines them up with the first one, or spaces them out</li>
          <li><b>Copy</b> and <b>Paste</b> under Transform put one object's position, rotation or scale on others</li>
        </ul>
        <h4>The view group in the bottom bar (Animate and Shoot)</h4>
        <ul>
          <li><b>Motion paths</b>: where things travel</li>
          <li><b>Ghosts</b>: the poses before and after</li>
          <li><b>Overlays</b>: skeleton, targets, lights, cameras, frame guides (<K>G</K>)</li>
          <li><b>Handles</b>: their axes, steps and <b>Snapping</b></li>
        </ul>
      </>
    ),
  },
  {
    id: 'face-shape',
    group: 'Character',
    title: 'Face shape and expressions',
    summary: 'Face parts, shapes, saved faces and saved expressions, in a close-up view.',
    where: { label: 'Character › Face shape', ws: 'pose', tab: 'face' },
    body: (
      <>
        <ul>
          <li>Close-up: drag to move, right-drag to turn, wheel to zoom, hold <b>Before</b> to compare</li>
          <li><b>Expression</b>: the current expression</li>
          <li><b>Face parts</b> (KKPE): eyes, nose, mouth, jaw and more</li>
          <li><b>Shapes</b> (KKPE): the face's blend shapes</li>
          <li><b>Saved faces</b> and <b>Saved expressions</b>: save one, apply it to anyone</li>
        </ul>
      </>
    ),
  },
  {
    id: 'outfit',
    group: 'Character',
    title: 'Outfits and accessories',
    summary: 'Clothes states, outfit cards, accessories, and clipping checks.',
    where: { label: 'Character › Outfit', ws: 'pose', tab: 'outfit' },
    body: (
      <ul>
        <li>Each piece: on, half off or off. <b>All on</b> and <b>All off</b> do the lot.</li>
        <li><b>Save this outfit as…</b> saves an outfit card</li>
        <li><b>Choose an outfit…</b> puts one on</li>
        <li>Show or hide accessories</li>
        <li>Hold <b>No accessories</b> or <b>No clothes</b> to check clipping</li>
        <li><b>Skin &amp; display</b>: gloss, eyebrows over hair, and more</li>
      </ul>
    ),
  },
  {
    id: 'body',
    group: 'Character',
    title: 'Body sliders',
    summary: "Every bone's size, shape and position (ABMX).",
    where: { label: 'Character › Body', ws: 'pose', tab: 'body' },
    body: (
      <>
        <p>Needs ABMX.</p>
        <ol>
          <li>Find a body part by name, or pick it on the figure.</li>
          <li>Set its size, shape and length, or move and turn it.</li>
          <li><b>Both sides together</b> keeps left and right the same.</li>
        </ol>
        <p><b>Reset</b> and <b>Reset region</b> put things back.</p>
      </>
    ),
  },
  {
    id: 'sculpt',
    group: 'Character',
    title: 'Sculpting',
    summary: 'Reshape the body, hair, clothes, items or the map with brushes, layers and masks.',
    where: { label: 'Character › Sculpt', ws: 'pose', tab: 'sculpt' },
    body: (
      <>
        <p>Turn on <b>Sculpting</b>, then brush in Studio's window. There, <K>Z</K> and <K>Y</K> undo and redo.</p>
        <p><b>Over Studio</b> keeps the tools in a small window on top of CharaStudio.</p>
        <h4>Brush</h4>
        <ul>
          <li>Inflate, Deflate, Grab, Smooth, Relax, Flatten, Pinch, Crease, Mask</li>
          <li><K>Shift</K> for the opposite, <K>Ctrl</K> to smooth</li>
          <li><K>[</K> <K>]</K> size, <K>Shift</K>+<K>[</K> <K>]</K> strength, <K>Esc</K> takes back the stroke</li>
          <li><b>Mirror</b> and <b>Clothes follow</b></li>
        </ul>
        <h4>Select</h4>
        <p>
          Pick points or faces, then move, turn or scale them. <K>Shift</K> adds, <K>Ctrl</K> takes away, <K>=</K> and <K>−</K> grow and shrink.
        </p>
        <h4>Layers</h4>
        <p>Each fix in its own layer, with a weight you can key.</p>
        <h4>Masks</h4>
        <p>Masked areas can't be sculpted.</p>
        <h4>Parts and sharing</h4>
        <ul>
          <li>Pick a part on the left to work on it alone</li>
          <li><b>More points</b> for finer detail</li>
          <li><b>Save as preset</b> to reuse it on others</li>
        </ul>
      </>
    ),
  },

  {
    id: 'wet',
    group: 'Character',
    title: 'Liquids, wetness and drips',
    summary: 'Paint liquids in any colour, drips that run down the surface, and the game’s own liquid.',
    where: { label: 'Character › Wet', ws: 'pose', tab: 'wet' },
    body: (
      <>
        <p>Turn on <b>Painting</b> and brush over the character in Studio's window.</p>
        <p><b>Over Studio</b> keeps the tools in a small window on top of CharaStudio.</p>
        <h4>Liquids</h4>
        <ul>
          <li>Each has its colour, opacity, gloss and darken</li>
          <li>Start from a preset like <b>Water</b> or <b>Sweat</b></li>
          <li><b>Amount</b> fades it in or out, ◆ keys it</li>
        </ul>
        <h4>Brushes</h4>
        <ul>
          <li><b>Wet</b>, <b>Dry</b> and <b>Soften</b></li>
          <li><K>Shift</K> for the opposite, <K>Ctrl</K> to soften, <K>[</K> <K>]</K> size</li>
          <li><K>Z</K> and <K>Y</K> undo and redo in Studio's window</li>
          <li><b>Cover</b> a part or <b>Dry off all</b></li>
        </ul>
        <h4>Drips</h4>
        <ul>
          <li><b>Drip</b> brush: click where a drip starts, <K>Shift</K>-click to remove</li>
          <li><b>New length</b> and <b>New width</b> set their size</li>
          <li>Click a drip's number to edit it</li>
          <li><b>Run down over time</b> animates them</li>
        </ul>
        {FLUID_TRIAL && <h4>Flowing liquid (a trial)</h4>}
        {FLUID_TRIAL && <ul>
          <li><b>Pour</b> brush: click on the character to pour</li>
          <li><b>Thickness</b>, <b>Drop size</b>, <b>Flow</b> and <b>Pour for</b></li>
          <li>Not saved with the scene yet</li>
        </ul>}
        <h4>Game liquid</h4>
        <p>Koikatsu's built-in liquid on the face, chest, stomach, back and buttocks. ◆ keys it.</p>
      </>
    ),
  },

  // ------------------------------------------------------------------ Look
  {
    id: 'looks',
    group: 'Look',
    title: 'Saved looks',
    summary: 'Apply a whole look or some parts of it, at any strength.',
    where: { label: 'Look › Presets', ws: 'look', tab: 'presets' },
    body: (
      <>
        <ol>
          <li>Pick the parts to include.</li>
          <li>Set <b>Strength</b>.</li>
          <li>Click a look to apply it.</li>
          <li>To save one, type a name in <b>Save current look as…</b> and press <b>Save</b>.</li>
        </ol>
        <p>Right-click a look to retake its picture, tag, overwrite or delete it.</p>
      </>
    ),
  },
  {
    id: 'picture',
    group: 'Look',
    title: 'The picture: colour, lens, depth',
    summary: 'Grading, bloom, depth of field, distance fog, toon shading, LUTs and scopes.',
    where: { label: 'Look › Picture', ws: 'look', tab: 'picture' },
    body: (
      <>
        <p>Every effect that shapes the final picture, in one list. Click one for its settings.</p>
        <ul>
          <li><b>Grading</b>: curves, colours, split toning, film</li>
          <li>LUTs: .cube or PNG files in <code>UserData\StudioEX\luts</code></li>
          <li><b>Lens dirt</b>: your own images in <code>UserData\StudioEX\lensdirt</code></li>
          <li><b>Scopes</b>: histogram, waveform, parade, vectorscope</li>
          <li><b>Studio effects off</b> turns Studio's own effects off</li>
          <li>◆ keys a value</li>
          <li><b>Save as a look…</b></li>
        </ul>
      </>
    ),
  },
  {
    id: 'atmosphere',
    group: 'Look',
    title: 'Atmosphere: fog, wind, clouds, smoke',
    summary: 'Ground fog, wind, clouds, weather, under water, fog banks, smoke and steam.',
    where: { label: 'Look › Atmosphere', ws: 'look', tab: 'atmosphere' },
    body: (
      <>
        <ul>
          <li><b>Ground fog</b>: fog characters wade through</li>
          <li><b>Wind</b>: moves the fog, clouds and smoke</li>
          <li><b>Light beams</b> and <b>Sky clouds</b></li>
          <li><b>Fog banks</b> and <b>Smoke and steam</b>: placed in the scene, from presets</li>
          <li><b>Follows</b> attaches smoke to a body part or item</li>
          <li><b>Weather</b>: rain, snow, dust or petals</li>
          <li><b>Underwater</b>: the whole scene under water</li>
          <li>◆ keys a fog bank's or smoke's values</li>
          <li><b>Quality</b>: Fast or Normal while you work</li>
        </ul>
      </>
    ),
  },
  {
    id: 'lighting',
    group: 'Look',
    title: 'Lighting',
    summary: "Studio's lights, light on characters, lighting rigs, projectors and aimed lights.",
    where: { label: 'Look › Lighting', ws: 'look', tab: 'lighting' },
    body: (
      <>
        <ul>
          <li>One list of everything that lights the scene</li>
          <li><b>Lights on characters</b>: strength and toon edge</li>
          <li><b>A light</b> (Add): placed from the view</li>
          <li><b>Lighting rigs</b>: apply one, or <b>Make your own</b></li>
          <li><b>Aim at</b> keeps a light on a character</li>
          <li><b>Projectors</b>: window light, blinds, leaves, caustics, shapes</li>
        </ul>
      </>
    ),
  },
  {
    id: 'materials',
    group: 'Look',
    title: 'Materials',
    summary: 'MaterialEditor: one material at a time, or one value across a shader.',
    where: { label: 'Look › Materials', ws: 'look', tab: 'materials' },
    body: (
      <>
        <p>Needs MaterialEditor.</p>
        <ul>
          <li><b>One material</b>: shader, colours, values and textures</li>
          <li>Replace or export textures</li>
          <li><b>By shader</b>: one value on every material of a shader</li>
          <li>Reset or animate any row</li>
        </ul>
      </>
    ),
  },

  // ------------------------------------------------------------------ Shoot
  {
    id: 'shots',
    group: 'Shoot',
    title: 'Shots and the camera',
    summary: 'Plan the edit with angles and shots, camera keys and moves, frame guides.',
    where: { label: 'Shoot › Shots & camera', ws: 'shoot', tab: 'shots' },
    body: (
      <>
        <ol>
          <li>Frame Studio's view and press <b>+ From Studio's view</b>.</li>
          <li>Drag an angle onto the track, or press <b>+ Shot at playhead</b>.</li>
          <li>Turn on <b>Play the edit</b> to cut between shots.</li>
        </ol>
        <ul>
          <li>Shot camera: <b>Still</b>, <b>Keys</b>, <b>First person</b> or <b>Follow</b></li>
          <li>Click a cut's marker for a transition</li>
          <li><b>Camera moves</b>: orbit, dolly, zoom, pan, crane, truck</li>
          <li><b>Scene cameras</b>: <b>+ Camera here</b>, click one to look through it</li>
          <li><b>Frame guides</b> (<K>G</K>)</li>
          <li><b>Over Studio</b>: the camera tools in a small window on top of CharaStudio</li>
          <li><b>Storyboard</b>: the shots as pictures</li>
          <li>Keys: <K>S</K> split, <K>D</K> duplicate, <K>Del</K> delete, <K>Alt ←</K> <K>Alt →</K> swap, <K>Enter</K> look through</li>
        </ul>
      </>
    ),
  },
  {
    id: 'audio',
    group: 'Shoot',
    title: 'Audio',
    summary: 'Voices, music and effects on the timeline, the mix, and the air’s sounds.',
    where: { label: 'Shoot › Audio', ws: 'shoot', tab: 'audio' },
    body: (
      <>
        <ol>
          <li><b>Add › Audio file</b>, or drop a file onto the timeline.</li>
          <li><b>Record a voice-over</b> while the animation plays.</li>
          <li><b>Studio’s sounds</b> adds Studio's music and voices.</li>
          <li>Pick a clip to set its timing, volume and fades.</li>
          <li><b>Where it comes from</b>: sound from a character or object.</li>
          <li><b>Sounds like</b>: underwater, a tunnel, a phone and more.</li>
          <li><b>Mix</b> sets the levels. <b>Save the mix</b> writes one WAV.</li>
          <li><b>Air sounds</b>: rain, wind, fire and steam.</li>
          <li><b>Beats</b> marks the beats. <b>Drive a value</b> keys a value from the sound.</li>
        </ol>
        <p><K>Space</K> plays it with the animation.</p>
      </>
    ),
  },
  {
    id: 'render',
    group: 'Shoot',
    title: 'Rendering a video',
    summary: 'The whole timeline or each shot, several sizes in one go.',
    where: { label: 'Shoot › Output', ws: 'shoot', tab: 'render' },
    body: (
      <>
        <p>Records the timeline to a video. GIF, AVI and image files need VideoExport.</p>
        <ul>
          <li><b>What to render</b>: the whole timeline or each shot</li>
          <li><b>Versions</b>: several sizes in one go</li>
          <li><b>Straight to video</b> or <b>Image files</b></li>
          <li><b>Warm-up</b> and <b>Play through</b></li>
          <li><b>Draft</b> for a quick test</li>
        </ul>
        <p><b>Open folder</b> shows the videos.</p>
      </>
    ),
  },
  {
    id: 'pictures',
    group: 'Shoot',
    title: 'Taking pictures',
    summary: 'High-quality stills: sizes, supersampling, real lens blur, transparency.',
    where: { label: 'Shoot › Output', ws: 'shoot', tab: 'stills' },
    body: (
      <>
        <p>Switch Output to <b>Pictures</b>.</p>
        <ul>
          <li><b>Take picture</b>, <b>Each saved view</b> or <b>Each shot</b></li>
          <li>Sizes up to 4K, <b>+</b> adds versions</li>
          <li><b>Quality</b>, <b>Smooth</b>, <b>Real lens blur</b>, <b>16 bits per colour</b></li>
          <li><b>Transparent background</b> (needs Screencap)</li>
        </ul>
        <p>Saved in <code>UserData\cap</code>.</p>
      </>
    ),
  },

  // ------------------------------------------------------------------ Scene & library
  {
    id: 'scene-list',
    group: 'Scene & library',
    title: 'The scene list',
    summary: 'Select, hide, rename, reorder, duplicate and group what’s in the scene.',
    body: (
      <>
        <ul>
          <li>Click to select, <K>Ctrl</K>+click to add, <K>Shift</K>+click for a range</li>
          <li>Right-click for the menu</li>
          <li><b>Duplicate</b> (<K>Ctrl D</K>) and <b>Put in a new folder</b> (<K>Ctrl G</K>)</li>
          <li><b>+</b> adds a light, camera, folder or route</li>
          <li>Drag a row's grip (⋮⋮) to reorder, or <K>Alt ↑</K> <K>Alt ↓</K></li>
          <li>
            Keys: <K>↑</K> <K>↓</K> select, <K>←</K> <K>→</K> fold and unfold, <K>H</K> hide, <K>F2</K> rename,{' '}
            <K>Ctrl D</K> duplicate, <K>Ctrl G</K> group, <K>Del</K> delete, <K>Esc</K> deselect
          </li>
          <li>The funnel filters the list</li>
        </ul>
      </>
    ),
  },
  {
    id: 'library',
    group: 'Scene & library',
    title: 'Scenes, characters, objects and templates',
    summary: 'Load and share scenes, add characters, add any item, reuse staging.',
    where: { label: 'Library › Scenes', library: 'scenes' },
    body: (
      <>
        <h4>Scenes</h4>
        <ul>
          <li>Double-click to load, <b>Import (merge)</b> to add to the open scene</li>
          <li><b>Blur pictures</b> blurs the thumbnails</li>
          <li><b>Move or share</b> packs a scene into one zip, with <b>Mods needed.txt</b> listing the mods it uses</li>
          <li><b>Back up my library</b> zips your presets</li>
        </ul>
        <h4>Scene check</h4>
        <p>Lists what the open scene is missing or what slows it down, each with its fix:</p>
        <ul>
          <li>Mods Sideloader couldn't find (<b>Copy list</b> to look them up)</li>
          <li>Hidden characters, which still run physics</li>
          <li>Point lights with shadows, and lights set to 0</li>
          <li>Items copied into the same place</li>
          <li>Texture files of 4096 pixels or more, and very heavy items</li>
        </ul>
        <p><b>Mods</b> lists every mod the scene and its characters use, what uses each one, and its website.</p>
        <h4>Characters</h4>
        <p><b>Add</b> puts a character card in the scene. <b>Swap</b> replaces the selected character and keeps its keys, bone edits and attachments; anything with no match on the new one is named. Undo brings the old one back. Right-click a card to keep the height.</p>
        <h4>Objects</h4>
        <p>Every item from Studio and mods. Double-click to add one.</p>
        <p>Select an item to edit it in the <b>Object</b> panel.</p>
        <ul>
          <li><b>Colours</b>: each colour, glass and shadow tint</li>
          <li><b>Patterns</b>: pattern, colour and placement</li>
          <li><b>Surface</b>: opacity, glow, outline</li>
          <li><b>Picture panels</b>: a picture from <code>UserData\bg</code></li>
          <li><b>Movement</b>: speed, FK bones, <b>Jiggle</b></li>
        </ul>
        <h4>Templates</h4>
        <p>A scene's staging without its characters, to reuse in other scenes.</p>
      </>
    ),
  },
  {
    id: 'maps',
    group: 'Scene & library',
    title: 'Maps and backgrounds',
    summary: 'Load a map, set its sun, and add backgrounds and frames.',
    where: { label: 'Library › Maps', library: 'maps' },
    body: (
      <>
        <h4>Maps</h4>
        <ul>
          <li>Click a map to load it, <b>No map</b> to clear it</li>
          <li><b>Make … pictures</b> fills in missing pictures</li>
          <li>★ marks favourites, <b>Recent</b> shows the last used</li>
          <li><b>In this scene</b>: sun, extras, <b>Position</b> and <b>Turn</b></li>
        </ul>
        <h4>Backgrounds</h4>
        <ul>
          <li><b>Backgrounds</b> go behind the scene, <b>Frames</b> over it</li>
          <li><b>Add a picture…</b> adds your own</li>
        </ul>
      </>
    ),
  },
  {
    id: 'quick',
    group: 'Scene & library',
    title: 'Quick actions',
    summary: 'Record a few steps once and replay them on any selection.',
    where: { label: 'Quick actions', library: 'macros' },
    body: (
      <ol>
        <li>Press <K>Ctrl K</K>, choose <b>Record a quick action</b> and make your changes.</li>
        <li>Press <b>Stop</b> and name it.</li>
        <li>Run it from <K>Ctrl K</K> or the quick actions page.</li>
      </ol>
    ),
  },
  {
    id: 'settings',
    group: 'Scene & library',
    title: 'Settings and translations',
    summary: 'Theme, mod settings, a clean Studio window, translating names.',
    where: { label: 'Settings', library: 'appearance' },
    body: (
      <ul>
        <li><b>Appearance</b>: theme and accent colour</li>
        <li><b>Mod settings</b>: every plugin's settings</li>
        <li><b>Studio window</b>: hide Studio's menus and panels</li>
        <li><b>Translations</b>: translate Japanese names</li>
        <li><b>Shortcuts</b>: every key (<K>?</K>)</li>
      </ul>
    ),
  },

  // ------------------------------------------------------------------ Help
  {
    id: 'saving',
    group: 'Help',
    title: 'Saving, backups and crash recovery',
    summary: 'How saving works, scene backups, and getting a scene back after a crash.',
    body: (
      <ul>
        <li><K>Ctrl S</K> saves, over the open scene or as a new file</li>
        <li><K>Ctrl Shift S</K> always saves a new file</li>
        <li>Old versions go to <code>UserData\StudioEX\scene-backups</code></li>
        <li>Unsaved changes are backed up every 10 minutes</li>
        <li>After a crash, <b>Open the backup</b> gets it back</li>
      </ul>
    ),
  },
  {
    id: 'trouble',
    group: 'Help',
    title: 'When something goes wrong',
    summary: 'Offline, version mismatches, greyed-out features, lost messages.',
    body: (
      <dl className="help-faq">
        <dt>The dot says Offline</dt>
        <dd>Start CharaStudio and check the bridge in <b>About &amp; diagnostics</b>.</dd>
        <dt>“Update the bridge” in the top bar</dt>
        <dd>Press <b>Update the bridge</b> in About &amp; diagnostics, then restart CharaStudio.</dd>
        <dt>A feature is greyed out or says it's off</dt>
        <dd>It needs a mod. <b>About &amp; diagnostics</b> says which.</dd>
        <dt>A mod "changed" after you updated it</dt>
        <dd>Only what it names is off. Go back to the version it mentions, or wait for a Keyframe Studio update.</dd>
        <dt>A message disappeared before you could read it</dt>
        <dd>Open <b>Messages</b> in the status bar.</dd>
        <dt>A character won't play the animation you picked</dt>
        <dd>Change it in the Motion builder, or mute its bone keys.</dd>
        <dt>The pose doesn't match the keys</dt>
        <dd>Press <b>Key changes</b> or <b>Reset pose to keys</b>.</dd>
        <dt>Something moved further than you meant</dt>
        <dd>Press <K>Ctrl Z</K>.</dd>
        <dt>Names are in Japanese</dt>
        <dd>Use Settings › <b>Translations</b>.</dd>
        <dt>Windows warns about an unknown publisher</dt>
        <dd>Choose <b>More info › Run anyway</b>.</dd>
      </dl>
    ),
  },
  {
    id: 'report',
    group: 'Help',
    title: 'Reporting a bug',
    summary: 'Copy diagnostics and open a report on GitHub.',
    where: { label: 'About & diagnostics', library: 'about' },
    body: (
      <>
        <ol>
          <li>In <b>About &amp; diagnostics</b>, press <b>Copy diagnostics</b>.</li>
          <li>
            Open a{' '}
            <a href={ISSUES} target="_blank" rel="noreferrer">
              bug report on GitHub
            </a>
            , paste them, and say what happened.
          </li>
          <li>Keep screenshots safe for work.</li>
        </ol>
        <p>
          For a security problem, use{' '}
          <a href={SECURITY} target="_blank" rel="noreferrer">
            private reporting
          </a>
          .
        </p>
      </>
    ),
  },
  {
    id: 'files',
    group: 'Help',
    title: 'Where your things are kept',
    summary: 'Scenes, presets, settings, and moving to another PC.',
    body: (
      <ul>
        <li><b>Scenes</b>: where Studio keeps them, with your animation inside</li>
        <li><b>Presets</b>: <code>Koikatsu\UserData\StudioEX</code></li>
        <li><b>Poses</b>: <code>UserData\studio\pose</code></li>
        <li><b>Outfits</b>: <code>UserData\coordinate</code></li>
        <li><b>App settings</b>: <code>%APPDATA%\studio-ex</code></li>
        <li><b>Another PC</b>: use <b>Move or share</b> and <b>Back up my library</b></li>
      </ul>
    ),
  },
];
