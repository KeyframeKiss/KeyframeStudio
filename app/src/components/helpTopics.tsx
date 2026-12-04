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
          <li>
            Open <b>About &amp; diagnostics</b> and press <b>Install the bridge</b>. It finds your Koikatsu folder (or you choose it) and adds the
            small plugin that lets this app talk to CharaStudio.
          </li>
          <li>
            Start <b>CharaStudio</b>. The dot in the top bar turns green and says <b>Studio</b> when it's connected.
          </li>
          <li>Load a scene from <b>Library › Scenes</b> (<K>Ctrl O</K>) or from Studio itself.</li>
          <li>
            Pick a workspace along the top (<K>Ctrl 1</K>–<K>5</K>):
            <ul>
              <li><b>Animate</b>: the timeline, the Motion builder, face animation and cleanup.</li>
              <li><b>Character</b>: poses, posing, animations, face shape, outfit, body sliders and sculpting.</li>
              <li><b>Look</b>: saved looks, the picture (colour, lens, atmosphere), lighting and materials.</li>
              <li><b>Shoot</b>: shots and the camera, audio, and rendering videos and pictures.</li>
              <li><b>Library</b>: scenes, character cards, every object, and templates.</li>
            </ul>
          </li>
        </ol>
        <p>
          Can't find something? Press <K>Ctrl K</K> and type what you want to do. Every action is listed there. <K>F1</K> opens this guide
          and <K>?</K> lists every shortcut.
        </p>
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
          <li>Select a character, in Studio's view or the scene list, and open <b>Animate</b>.</li>
          <li>
            Press <b>Key the whole pose</b> in the bar above the tracks. That's the way to set a character's first key, in one undo step.
          </li>
          <li>Pose it: click a joint in Studio's view and turn it on its rings, or drag a hand or foot target.</li>
          <li>
            Move the playhead later (click the ruler, or type a time like <code>1.5</code>, <code>0:01.5</code> or <code>f90</code>), change
            the pose and press <b>Key changes</b> in the bottom bar (<K>Shift Enter</K>). Only what you changed gets a key.
          </li>
          <li>
            Press <K>Space</K> to play. Drag keys to change the timing, and press <K>1</K>–<K>5</K> to change how they ease.
          </li>
        </ol>
        <p>
          <K>Tab</K> swaps the dope sheet for the graph editor, where you see and drag the actual curves. Rotations are shown in degrees.
        </p>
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
        <li>
          <b>Save often.</b> Changes go into the open scene straight away, but they're only kept once you save it. <K>Ctrl S</K> saves (over
          the open scene or as a new file, as set in the scene menu at the top left).
        </li>
        <li>
          <b>Block first, smooth later.</b> Key the main poses with <b>Step</b> easing (<K>5</K>) so you can judge the timing. Then switch to{' '}
          <b>In-out</b> (<K>2</K>) and add the in-between keys.
        </li>
        <li>
          <b>Use IK for planted hands and feet</b>, like a hand on a table or feet on the floor, and <b>FK for swings and arcs</b>. Each limb
          can use either one.
        </li>
        <li>
          <b>Feet sliding?</b> Animate › Cleanup › <b>Lock a foot or hand</b> keeps it on its spot while the body moves. <b>Check foot sliding</b>{' '}
          finds the slides, each with a <b>Lock</b> button.
        </li>
        <li>
          <b>Auto-key</b> (<K>R</K>) keys whatever you change as soon as you let go of the mouse. Quick for roughing out poses; turn it off
          when you only want to look around.
        </li>
        <li>
          <b>Keep big scenes tidy.</b> Put tracks in <b>Folders</b> (<K>Ctrl G</K>), search them with <K>Ctrl F</K>, and use the type filter
          to see only bones, faces or cameras.
        </li>
        <li>
          <b>Undo is safe.</b> <K>Ctrl Z</K> covers the timeline, the viewport handles, characters, looks and sculpting. One drag is one undo
          step.
        </li>
        <li>
          <b>Test a render small first.</b> Tick <b>Draft</b> in Shoot › Output for a quick check of the timing, then render the full
          quality one.
        </li>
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
          <li>
            <b>The scene menu</b> (the scene's name, top left): <b>Open recent</b>, <b>Save over</b> the open scene (the old version is kept
            as a backup), <b>Save as new scene file</b>, the <b>Ctrl+S saves over the open scene</b> switch, and <b>Open scene backups</b>.
          </li>
          <li>
            <b>Search actions…</b> (<K>Ctrl K</K>) finds any action, look, quick action or scene object. With the box empty it shows your last
            actions.
          </li>
          <li>
            <b>The eye</b> hides Studio's menus so its window shows just the picture. Click it again to bring them back.
          </li>
          <li>
            <b>The status dot</b>: Studio, Connecting or Offline. Notices like <b>Update the bridge</b> appear beside it.
          </li>
          <li>
            <b>The gear menu</b>: Settings, this guide, Mini mode, <b>Keep on top of Studio</b>, <b>Compact</b> (smaller text and spacing),
            which side the panel goes on, and <b>Saved layouts</b> (panel sizes, compact mode and window position).
          </li>
        </ul>
        <h4>Bottom bar (Animate and Shoot)</h4>
        <ul>
          <li>Play and step buttons, and the time field.</li>
          <li><b>Length</b>: the timeline's length, frame rate and speed.</li>
          <li>The <b>view</b> group: motion paths, ghosts, overlays and handles (see Posing in Studio's view).</li>
          <li>
            The magnet: what keys snap to while you drag them (<K>Alt</K> places freely). <b>Key changes</b> shows how many changes aren't keyed
            yet, <b>Auto</b> is auto-key and <b>Key</b> keys the selected tracks.
          </li>
        </ul>
        <h4>Everything else</h4>
        <ul>
          <li>
            <b>The inspector</b> (right panel) shows what's selected: keys and their easing, tracks, the character's animation and the object's
            transform. Its groups fold and remember it.
          </li>
          <li>
            <b>Messages</b> (bell, bottom right) keeps every popup message. A popup stays up while the pointer is on it.
          </li>
          <li>
            <b>Mini mode</b> (<K>Ctrl Shift M</K>) shrinks the app to the timeline, kept on top of Studio. <b>Full window</b> brings it back.
          </li>
          <li>Drag a panel's edge to resize it. Click the small tab in the middle of the edge to hide the panel, and again to bring it back.</li>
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
        <p>Animation is saved inside the scene by the Timeline plugin, so anyone with Timeline can play it.</p>
        <h4>Adding animation</h4>
        <ul>
          <li>Select an object and press <b>+ Track</b> to pick a property to animate.</li>
          <li>
            For a character, <b>Key the whole pose</b> sets a key on every part. <b>Key object</b> (<K>Shift K</K>) keys every track of the
            selected object.
          </li>
          <li>
            <K>K</K> keys the selected tracks; with none selected it keys what you changed. <b>Auto</b> (<K>R</K>) keys every change for you.
          </li>
          <li>While CharaStudio is the active window, <K>Ctrl K</K> keys there too (<K>Ctrl Shift K</K>: the whole object).</li>
        </ul>
        <h4>Editing keys</h4>
        <ul>
          <li>Drag keys to retime them. Drag a box to select several; <K>Ctrl A</K> selects all.</li>
          <li><K>1</K> Linear, <K>2</K> In-out, <K>3</K> In, <K>4</K> Out, <K>5</K> Step. The inspector has a curve editor and <b>My easings</b>.</li>
          <li><K>Ctrl C</K> / <K>Ctrl V</K> copy and paste keys at the playhead, <K>Ctrl D</K> duplicates them there, <K>Del</K> deletes.</li>
          <li>Double-click a row to insert a key.</li>
        </ul>
        <h4>Keeping it readable</h4>
        <ul>
          <li><b>Folder</b> (<K>Ctrl G</K>) groups the selected tracks; folders are saved with Timeline.</li>
          <li><b>Search tracks…</b> (<K>Ctrl F</K>), the kind filter, and <b>View › Tracks of: Selected / All objects</b>.</li>
          <li><K>F</K> frames the keys, <K>Shift F</K> shows the whole length, <K>+</K> / <K>−</K> or <K>Ctrl</K> + wheel zoom.</li>
        </ul>
        <h4>The graph editor</h4>
        <p>
          <K>Tab</K> (pointer over the timeline) switches to the curves. Drag a key up or down to change its value (<K>Shift</K>: finer).
          Click a channel to show or hide it, <K>Alt</K>+click to show it alone. <b>Normalise</b> scales every channel to the same height.
        </p>
        <p>

          Audio clips show as lanes at the top. Drop an audio file onto the timeline to add one at that time (see Audio); right-click a lane to
          split, duplicate, crossfade or show its beats (keys and clips then snap to them). <b>♪</b> beside <b>+ Audio</b> folds them into one
          thin row (each clip a bar in its colour); click that row to open them again.
        </p>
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
          <li>Select a character, move the playhead and set the eyebrows, eyes, mouth, blush, tears and neck.</li>
          <li>
            With <b>Auto</b> on, each change is keyed. Otherwise press <b>Key face</b>. ◆ means there's a key at the playhead.
          </li>
          <li>The <b>Face keys</b> lanes show the keys per row: click to scrub, right-click a key to delete it.</li>
        </ol>
        <p>Look direction and the Blink and Lip sync switches can't be animated in Timeline.</p>
        <h4>Lip-sync</h4>
        <ol>
          <li>Add the voice as an audio clip (a file or a voice-over, Shoot › Audio) and pick it under <b>Voice</b>.</li>
          <li>
            Choose the <b>Part</b> (everywhere it plays, between two times, or one shot), a <b>Style</b> (Talking, Singing, Whisper,
            Shouting) and the <b>Shapes</b>: <b>Open / close</b> or <b>Vowels</b> (A, I, U, E, O).
          </li>
          <li>
            Press <b>Generate lip-sync</b>. It replaces the mouth keys in that part only. <b>Fine-tune</b> adjusts sensitivity and smoothing.
          </li>
        </ol>
        <p>
          <b>All speakers</b> does it for several characters at once. Each character's choices are saved with the scene. If the mouth looks late
          on Bluetooth headphones, set <b>Headphone delay</b> in Shoot › Audio.
        </p>
        <h4>Blinks</h4>
        <p>
          <b>Add blinks</b> writes blinks every few seconds over the whole timeline. Turn off the character's automatic Blink so it doesn't
          fight the keys.
        </p>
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
        <p>
          The Motion builder strings Studio's animations, poses and your saved motion clips into one motion, blended into each other, for each
          character in the scene.
        </p>
        <ol>
          <li>
            Pick the character's lane, then <b>Add a clip</b>, <b>Add a pose</b> or <b>Add a motion clip</b>. Each new block goes on after the
            last one and blends in from it.
          </li>
          <li>
            Drag a block to move it; drag it past the middle of another to put it on the other side (the blocks after it move along, and
            blocks never overlap). Drag its right edge to change its length and its left edge to trim its start. Drag the ramp at its start to
            blend in more slowly. Edges snap to the other blocks, the playhead and the ends: hold <K>Shift</K> to drag freely.
          </li>
          <li>
            Click a block for its settings: speed, where in the clip it starts, the blend, <b>Feet planted</b>, <b>Mirror</b>, <b>Replace</b>,{' '}
            <b>Duplicate</b> and <b>Remove</b>.
          </li>
          <li>
            Several at once: <K>Ctrl</K>+click adds a block, <K>Shift</K>+click picks a run of them, <b>Select all</b> (<K>Ctrl A</K>) the
            whole lane. Then Feet planted, Mirror, speed, the blend, clearing key edits and Remove go to all of them, as one undo step.
          </li>
          <li>
            <b>Feet planted</b> keeps a foot still while it's on the ground. Studio's walks and runs are on the spot, so with it on the
            character really walks across the floor. A walk or run blending in from another starts in step with it.
          </li>
        </ol>
        <ul>
          <li>Every change is built into ordinary keys in a <b>Motion</b> folder on the timeline, as one undo step. The blocks are saved with the scene.</li>
          <li>
            Picking a Studio clip for the character on <b>Character › Animations</b> switches its motion off so the clip plays (the Motion
            folder shows muted). The status bar, the Motion builder and Animate's side panel then say so; <b>Use the motion</b> in any of them
            switches it back on. Changing the motion here switches it on too.
          </li>
          <li>
            You can fine-tune those keys in the dope sheet. Your edits stay with their block when the motion is built again (blocks with edits
            show ✎; <b>Clear them</b> in the block's settings).
          </li>
          <li>
            <b>Ripple</b> moves the blocks after one along when it changes length. <K>←</K> <K>→</K> nudge the selected block a frame
            (<K>Shift</K>: ten).
          </li>
          <li>To have the motion happen somewhere else, move the character in Studio and press <b>Place here</b>.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'routes',
    group: 'Animate',
    title: 'Paths (and Studio’s routes)',
    summary: 'Smooth paths things follow on the timeline; a character walking one with the Motion builder; Studio’s own routes.',
    where: { label: 'Animate › Paths', ws: 'animate', tab: 'routes' },
    body: (
      <>
        <p>
          A path is a smooth curve through a few points. What you put on it follows it <b>on the timeline</b>, so scrubbing, playing and
          renders always match — a car down a street, a bird circling, a camera on a dolly, a character walking somewhere.
        </p>
        <ul>
          <li>
            <b>A path</b> (Add) starts one ahead of the selected character (or where the camera looks). <b>The map</b> shows it from above with
            the characters and the camera: drag a point, double-click empty ground to add one, <K>Delete</K> removes the picked one; the{' '}
            <b>Points</b> row picks one, <b>+ Add a point</b> and <b>Remove point</b>. The curve goes smoothly through every point, so a few
            are enough. <b>Loops round</b> closes it; its line shows in Studio's view (never in renders).
          </li>
          <li>
            <b>On this path</b>: select something and <b>Put the selected on it</b>. It <b>glides</b> along: from a time (<b>Playhead</b>
            sets it), taking as long as you set, with an easing; it <b>faces the way it goes</b>, turning gradually (<b>Turns over</b> sets
            how lazily), and <b>Its front</b> fixes an item modelled facing sideways. <b>Backwards along it</b> goes from the last point.
          </li>
          <li>
            A character can <b>walk</b> it instead: give them a walk in the <b>Motion builder</b> (with Feet planted), then pick{' '}
            <b>Walks</b>. Their walk carries them along the path at its own pace, turning gradually into the curves.
          </li>
          <li>
            What's on a path keeps its keys in a <b>Path:</b> folder (a walk in its Motion folder), and the path owns that object's position
            and heading tracks. Moving the path's points moves the keys. Every change is one <K>Ctrl Z</K>.
          </li>
          <li>
            <b>Studio's routes</b> (older scenes) are listed below the paths: they run on their own clock, not the timeline. <b>Make a path
            from it</b> turns one into a path.
          </li>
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
        <p>
          Smooth, Retime and Loop work on the keys selected in the timeline, or on every key of the selected tracks. Lock and Find problems work
          on the selected character. Each is one undo step.
        </p>
        <ul>
          <li>
            <b>Lock a foot or hand</b>: pick the limb and a time range (<b>Playhead</b> or <b>Selected keys</b> fill it in), how quickly it{' '}
            <b>lets go</b>, and press <b>Lock</b>. It keys the limb's IK target; a limb posed with joints switches to IK with its motion kept.
          </li>
          <li><b>Smooth</b>: strength and passes. The first and last keys stay put.</li>
          <li><b>Retime</b>: stretch or squash around the first key or the playhead (over 100% is slower). Keys snap to frames.</li>
          <li><b>Loop</b>: make the tracks end where they began, at the last key or the timeline's end.</li>
          <li>
            <b>Find problems</b>: <b>Sudden moves</b> (each with a fix) and <b>Foot sliding</b> (plays through the timeline; each slide has a{' '}
            <b>Lock</b> button).
          </li>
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
        <p>With several characters selected, changes on the Character pages apply to all of them.</p>
        <h4>Poses</h4>
        <ul>
          <li>Click a pose to apply it. <K>Ctrl</K>+click two poses to compare them side by side.</li>
          <li><b>⇋ Mirror pose</b> (<K>M</K>) swaps left and right. <b>Copy pose from…</b> takes another character's pose.</li>
          <li>Type a name and press <b>Save pose</b>. Poses are Studio's own files, in <code>UserData\studio\pose</code>.</li>
          <li>Search by name or tag, sort, star favourites, filter by body type and folder. Right-click a pose for tags and its picture.</li>
        </ul>
        <h4>Animations</h4>
        <ul>
          <li>
            Search every animation, mods included; results are grouped by where they live (click a heading to open it). Click one to apply
            it: it plays at once (joints or targets that would hold the body still are switched off). <K>Ctrl Z</K> undoes it.
          </li>
          <li>
            <b>Try clips with the keyboard</b>: with the list focused, <K>↑</K> <K>↓</K> play each clip as you land on it,{' '}
            <K>Enter</K> keeps it and <K>Esc</K> puts back what was there before. Trying any number of clips is one undo step.{' '}
            <K>←</K> <K>→</K> go to the category before or after.
          </li>
          <li>
            On the left: <b>Favourites</b>, <b>Recently used</b> (with who it went on), <b>In this scene</b> (what each character is playing,
            also marked with a green dot), then the game's groups and the ones <b>From mods</b>. Right-click a group to hide it.
          </li>
          <li>
            <b>Now playing</b> on the right: the clip, its speed and options, tags, <b>Hold this frame as a pose</b> (freezes the frame to
            fine-tune in Posing), <b>Add to the Motion builder</b> (the clip goes at the end of the character's motion), and{' '}
            <b>Put it on all selected</b> when the others play something else.
          </li>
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
          <li>
            <b>Hold this pose</b> poses every limb by its joints from where it is now (it also takes over from an animation).{' '}
            <b>Let the animation play</b> lets go again.
          </li>
          <li>
            Each limb is posed by its <b>Joints</b> or by a <b>Target</b> (IK). Pick one of its joints and switch it in the pose editor's title
            bar, beside the joint's name; the key button keys that limb.
          </li>
        </ul>
        <h4>The pose editor</h4>
        <ol>
          <li>Pick a joint on the figure, in the list or in Studio's view. <K>Ctrl</K>+click adds joints that turn together.</li>
          <li>
            Drag the rings to turn it (<K>Shift</K>: finer). Drag a hand or ankle to reach, the hips to move the body, an amber target to move
            it.
          </li>
          <li>
            <b>Mirror</b> poses both sides at once and <b>Limits</b> keeps joints in their natural range. <b>Straighten</b>,{' '}
            <b>Mirror to the other side</b> and <b>Copy the whole arm across</b> work on the picked part.
          </li>
          <li>
            <b>Fingers</b> (pick a hand or a finger): <b>Joints</b> poses them yourself, with grips (Open, Relaxed, Fist, Point, Holding,
            Pinch), then each finger's curl and spread; <b>Hand shape</b> uses one of Studio's ready-made hand shapes instead.
          </li>
          <li><b>Mix in a saved pose</b> blends a library pose into the whole body or the picked part.</li>
          <li><b>Save to the pose library</b> saves it as Studio's own pose file, with a picture, in the folder you choose.</li>
        </ol>
        <p>
          The lane under the figure shows the picked joint's keys: jump between them, key at the playhead, delete. Drag on it to move the
          playhead (it snaps to keys; <K>Shift</K> moves freely); the wheel zooms the lane in, <K>Shift</K>+wheel pans, and the thin strip
          above it is the whole timeline (press to jump, double-click to see all of it). Keys: <K>↑</K>
          <K>↓</K> <K>←</K> <K>→</K> <K>Page Up</K> <K>Page Down</K> turn the joint, <K>Tab</K> moves to the next joint. Drag to orbit,
          right-drag to pan, wheel to zoom.
        </p>
        <h4>Strength and joints, Physics, Every bone (need KKPE)</h4>
        <ul>
          <li><b>Target strength</b> per limb, and <b>Joint correction</b> for the crotch and ankles. Saved with the character.</li>
          <li><b>Physics</b>: bust, buttocks, hair, skirt and accessory sway, and colliders. The values can be keyed.</li>
          <li><b>Every bone</b>: move, turn or size any bone, fingers and hair included, on top of the pose.</li>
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
          <li>The skeleton, joints and handles are drawn over Studio's picture. They never show up in renders or stills.</li>
          <li>Click a joint, then drag one of its rings to turn it. The outer ring turns it around your view.</li>
          <li>
            Click the middle of a handle to switch between <b>Move</b>, <b>Rotate</b> and <b>Scale</b>. Hold <K>Ctrl</K> to snap and{' '}
            <K>Shift</K> for fine moves. Studio's camera holds still while you're over a handle.
          </li>
          <li>Where markers overlap, rest the pointer on them: they fan out into labelled chips. Click the same spot again for the next one.</li>
        </ul>
        <h4>The view group in the bottom bar</h4>
        <ul>
          <li><b>Motion paths</b>: where things travel over the timeline, with dots at keys.</li>
          <li><b>Ghosts</b>: the pose before (blue) and after (orange), at keys or every few seconds.</li>
          <li>
            <b>Overlays</b>: skeleton, IK targets, lights, cameras, accessories, the focus point (drag it to refocus) and frame guides (
            <K>G</K>).
          </li>
          <li><b>Handles</b>, and what a click in Studio's view selects (characters, accessories, items, lights, cameras).</li>
        </ul>
        <p>Body paths and ghosts are worked out by stepping through the timeline once, which makes Studio flicker briefly.</p>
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
          <li>
            The close-up: click a part to edit it, drag to move, right-drag to turn, wheel to zoom, double-click to reset. Hold <b>Before</b> to
            compare.
          </li>
          <li><b>Expression</b>: the face's expression now. <b>Animate expression</b> goes to Animate › Face.</li>
          <li>
            <b>Face parts</b> (KKPE): move, turn and resize the eyes, nose, mouth, jaw and more, mirrored or one side at a time.
          </li>
          <li><b>Shapes</b> (KKPE): the face's blend shapes. Search them, or show only the changed ones.</li>
          <li>
            <b>Saved faces</b> and <b>Saved expressions</b>: save the current one, then apply it to anyone, all of it or some parts, at any
            strength.
          </li>
        </ul>
        <p>Face edits are saved with the scene. Saved faces and expressions are in <code>UserData\StudioEX\faces</code> and <code>expressions</code>.</p>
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
        <li>Each piece of clothing can be on, half off (two states) or off. <b>All on</b> and <b>All off</b> do the lot.</li>
        <li>
          <b>Save this outfit as…</b> saves a Koikatsu outfit card in <code>UserData\coordinate</code>, with hidden accessories and half-off
          states, and the clothes' sculpting. It opens in the character maker too.
        </li>
        <li><b>Choose an outfit…</b> puts a saved outfit on.</li>
        <li>Accessories: show or hide each one or a whole area, or show one alone.</li>
        <li>Hold <b>No accessories</b> or <b>No clothes</b> to check for clipping.</li>
        <li>
          <b>Skin and display</b>: skin gloss; eyebrows and eyes drawn behind the bangs or over them (or as the game is set); the male
          part and its length; for male characters, the whole body in one colour.
        </li>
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
        <p>Needs ABMX. Changes are saved with the character in the scene, one undo step each.</p>
        <ol>
          <li>Find a body part by name, or pick a region on the figure. <b>Changed only</b> shows what you've touched.</li>
          <li>Set its size, shape and length, or move and turn it.</li>
          <li><b>Both sides together</b> keeps left and right the same. <b>Reset</b> and <b>Reset region</b> put things back.</li>
        </ol>
        <p>A joint picked in Studio's view picks its slider here, or offers to add one.</p>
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
        <p>
          Turn on <b>Sculpting</b> at the top of the page, then work in Studio's window: the brush follows the mouse there. Drag off the
          character to move the camera as usual. While it's on, <K>Z</K> and <K>Y</K> undo and redo in Studio's window (<K>Ctrl</K>+<K>Z</K>
          there is Studio's own); in Keyframe Studio it's <K>Ctrl</K>+<K>Z</K> and <K>Ctrl</K>+<K>Y</K>.
        </p>
        <h4>Brush</h4>
        <ul>
          <li>Inflate, Deflate, Grab, Smooth, Relax, Flatten, Pinch, Crease, and Mask.</li>
          <li>
            Drag to sculpt, <K>Shift</K> for the opposite, <K>Ctrl</K> to smooth. <K>[</K> <K>]</K> change the size, <K>Shift</K>+<K>[</K>{' '}
            <K>]</K> the strength, <K>Esc</K> takes back the stroke.
          </li>
          <li>
            <b>Mirror</b> does both sides. <b>Clothes follow</b> moves clothes with the body so it doesn't poke through. <b>Falloff</b> sets how
            the brush fades to its edge.
          </li>
        </ul>
        <h4>Select</h4>
        <p>
          Pick points or faces (<K>Shift</K> adds, <K>Ctrl</K> takes away, drag for a box; <K>=</K> and <K>−</K> grow and shrink), then move,
          turn or scale them with the handles or by numbers. <b>Soft</b> spreads the move around the pick. Picked faces can be hidden.
        </p>
        <h4>Layers</h4>
        <p>
          Each fix in its own layer, with a weight you can key. A layer can <b>come in with</b> a joint turning or moving, a piece of clothing,
          or the mouth or eyes opening: sculpt an elbow fix with the elbow bent and it shows only when it's needed.
        </p>
        <h4>Masks</h4>
        <p>
          Masked areas can't be sculpted. Keep several masks, each in its own colour: the lock turns one on or off, the eye hides its tint.
          Grow, shrink, smooth or sharpen a mask, fill or invert a part, or make one from the pick or from where a sculpt layer moved things.
        </p>
        <h4>Parts and sharing</h4>
        <ul>
          <li>
            Pick a part on the left to work on it alone; double-click to bring it into view. <b>More points</b> gives the picked part a finer
            surface for detail.
          </li>
          <li>
            <b>Save as preset</b> keeps the sculpting as a file to put on other characters; it can also be copied straight to another character.
          </li>
          <li>
            Saved with the character (in the scene and on a character card made from it); clothes also on outfit cards; items and the map with
            the scene.
          </li>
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
        <p>
          Turn on <b>Painting</b> at the top of the Wet page and brush over the character in Studio's window. Wet areas show tinted while you
          paint; the look itself is drawn into Studio's own picture (anything in front hides it), in the view, renders and stills.
        </p>
        <h4>Liquids</h4>
        <ul>
          <li>
            Each liquid has its own <b>colour</b>, how <b>opaque</b> it is (0% clear like water, which only darkens and shines; 100% thick like
            paint), <b>gloss</b> and <b>darken</b>. Start from <b>Water</b>, <b>Sweat</b>, <b>Tears</b>, <b>Blood</b>, <b>Wine</b>,{' '}
            <b>Milky</b>, <b>Oil</b>, <b>Honey</b> or <b>Mud</b>, then adjust.
          </li>
          <li>The brush paints the picked liquid. Where liquids overlap, the one lower in the list lies on top; the eye hides one.</li>
          <li>
            <b>Amount</b> fades a liquid in or out; ◆ keys it, so a character can get wet or dry off over time.
          </li>
        </ul>
        <h4>Brushes</h4>
        <ul>
          <li>
            <b>Wet</b> paints it on, <b>Dry</b> takes it off, <b>Soften</b> blends the edges (<K>Shift</K>: the opposite, <K>Ctrl</K>:
            soften). <K>[</K> <K>]</K> change the size. While it's on, <K>Z</K> and <K>Y</K> undo and redo in Studio's window; in Keyframe
            Studio it's <K>Ctrl</K>+<K>Z</K> and <K>Ctrl</K>+<K>Y</K>.
          </li>
          <li>Pick a part on the left to paint it alone, <b>Cover</b> one part, or <b>Dry off all</b>.</li>
        </ul>
        <h4>Drips</h4>
        <ul>
          <li>
            Pick the <b>Drip</b> brush and click where one should start: a drip of the picked liquid runs down the surface as the character is
            posed, around curves, until its length, a flat spot or an edge. <K>Shift</K>-click removes drips under the brush.
          </li>
          <li>
            Each drip is a little different: its size and speed, the way it wanders and swells, the bead at its end and whether it splits.
            <b>New length</b> and <b>New width</b> set roughly how big new ones are.
          </li>
          <li>
            The list groups drips by the part they're on. Click a drip's number to pick it (<K>Ctrl</K> adds, <K>Shift</K> picks a run),
            or a part's name to pick all of its drips: they're outlined in Studio, with a ring where each starts, and their length, width,
            speed and liquid can be changed together, or they can be removed.
          </li>
          <li>
            With <b>Run down over time</b>, a drip starts at the playhead where it was placed and runs down at its own pace, in fits and
            starts. <b>Start again here</b> restarts them all at the playhead. <b>Run</b> (◆ keys it) scales how far they've got.
          </li>
        </ul>
        {FLUID_TRIAL && <h4>Flowing liquid (a trial)</h4>}
        {FLUID_TRIAL && <ul>
          <li>
            Pick the <b>Pour</b> brush and click on the character: the picked liquid pours onto that spot and runs over the body and
            clothes as they're posed, clings, drips off and pools on the floor, in the liquid's own look.
          </li>
          <li>
            <b>Thickness</b> goes from runny like water to slow like honey; <b>Drop size</b> sets how fine it is (smaller is smoother but
            slower); <b>Flow</b> and <b>Pour for</b> set how much comes out. With <b>Leaves it wet</b>, where it runs gets wet with the
            liquid (Ctrl+Z takes that off with the pour).
          </li>
          <li>It runs live in Studio's view. It isn't on the timeline yet and isn't saved with the scene.</li>
        </ul>}
        <h4>The game's own liquid</h4>
        <p>
          Also on the Wet page (for characters): Koikatsu's built-in liquid on the face, chest, stomach, back and buttocks, at none, some or
          lots. It's a fixed picture per area, so it can look blocky up close; the ◆ beside each keys it (it switches at the key).
        </p>
        <p>Liquids and drips are saved with the character, in the scene and on a character card saved from it.</p>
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
          <li>Light up the parts to include: effects, toon, lights, materials, built-in effects, projectors. The same choice is used when saving.</li>
          <li>Set <b>Strength</b> to blend from the current look toward the saved one.</li>
          <li>Click a look to apply it. <K>Ctrl Z</K> undoes it.</li>
          <li>To save, type a name in <b>Save current look as…</b> and press <b>Save</b>. It takes a picture of the current view.</li>
        </ol>
        <p>Right-click a look to retake its picture, tag it, overwrite it or delete it. Looks are kept in <code>UserData\StudioEX\looks</code>.</p>
      </>
    ),
  },
  {
    id: 'picture',
    group: 'Look',
    title: 'The picture: colour, lens, atmosphere',
    summary: 'Grading, bloom, depth of field, fog, toon shading, LUTs and scopes.',
    where: { label: 'Look › Picture', ws: 'look', tab: 'picture' },
    body: (
      <>
        <p>
          One list of everything that shapes the final picture: colour grade and correction, bloom, depth of field, vignette, lens effects,
          sharpen, film grain, lens flare, lens dirt, motion blur, distance fog, ground fog, weather, underwater, sun shafts, light beams,
          sky clouds, ambient occlusion and toon shading. Click one for
          its settings. Changes show live, can be undone, and are saved with the scene.
        </p>
        <ul>
          <li>
            <b>Lens flare</b>: bright spots throw ghosts and a halo across the frame. <b>Flares on lights</b>: a flare at each light that's on
            (a spotlight only when it faces the camera), fading when the light is hidden. <b>Bloom</b> has anamorphic <b>Streaks</b>.
          </li>
          <li>
            <b>Lens dirt</b> shows where bloom or a flare crosses it: built-in dust and smudges, or your own PNG / JPG in{' '}
            <code>UserData\StudioEX\lensdirt</code> (white is dirt).
          </li>
          <li>
            <b>Light beams</b>: the haze in spotlights' cones (point lights too, if asked) lights up. <b>Motion blur</b> smears moving things
            while the timeline plays and in renders, by the shutter you set.
          </li>
          <li>Each light's own flare and beam can be switched off on Look › Lighting.</li>
        </ul>
        <ul>
          <li>
            Where Studio and Keyframe Studio both have an effect, both are listed (Studio's are tagged). When both are on they stack: use one.{' '}
            <b>Studio effects off</b> turns Studio's off in one step.
          </li>
          <li>
            <b>Grading</b>: curves (click the line to add a point, double-click one to remove it), colour by colour, split toning and film.
          </li>
          <li>LUTs: put .cube or PNG files in <code>UserData\StudioEX\luts</code>. Two can be used, one after the other or mixed.</li>
          <li><b>Scopes</b>: histogram, waveform, parade and vectorscope of Studio's view.</li>
          <li>◆ beside a value adds a timeline track for it.</li>
          <li><b>Save as a look…</b> keeps the whole thing as a saved look.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'atmosphere',
    group: 'Look',
    title: 'Atmosphere: fog, wind, clouds, smoke',
    summary: 'Ground fog characters wade through, wind, light beams, sky clouds, under water, fog banks, steam, smoke and bubbles.',
    where: { label: 'Look › Atmosphere', ws: 'look', tab: 'atmosphere' },
    body: (
      <>
        <ul>
          <li>
            <b>Ground fog</b>: real fog from the floor up — thick low, thinning above, wispy and drifting. With <b>Reacts to characters</b>{' '}
            on, feet, legs, hips and hands push it aside and swirl it as they move, and it fills back in behind them (<b>Fills back in</b>
            sets how slowly). Every light shines in it: spotlights make beams, lamps glow, more so looking towards them.
          </li>
          <li>
            <b>Shadows in the fog</b> (under More): the sun and up to two spotlights cast shadows into the fog and the light beams — rays
            through a window, a silhouette cutting a beam. It draws the scene again for each light, so it's slower.
          </li>
          <li>
            <b>Wind</b> moves the fog, the clouds and the smoke together, with gusts and turbulence. <b>Light beams</b> is a thin haze that
            only shows where a light shines through it. <b>Sky clouds</b> cover the sky over the map, lit by the scene's sun light.
          </li>
          <li>
            <b>Fog banks, clouds and steam</b> are placed in the scene as folders: move, turn and resize them with Studio's handles or their
            sizes. <b>Smoke and steam</b> come from presets (cigarette, incense, a cup of tea, breath, a chimney, a campfire, a fog
            machine). <b>Follows</b> attaches one to anything: a character's mouth, head, hand, fingertip or hips (breath from the mouth,
            a cigarette at the fingertip), or an item or folder (steam off a cup, smoke from a chimney). Characters moving through smoke
            swirl it. A <b>campfire</b> gives a warm flickering light and embers (<b>Firelight</b>). Selected in Studio, a fog bank or a
            plume's source is outlined in the view.
          </li>
          <li>
            <b>Weather</b>: rain, snow, dust drifting in the light or falling petals around the view, in the same wind. <b>Soak the
            characters</b> gives everyone the Rain liquid (Wet page): with Rain soaks on they get wetter the longer it rains on the
            timeline.
          </li>
          <li>
            <b>Underwater</b>: everything seen through water. Things fade into the water's colour with distance, reds first; deeper
            below the <b>Surface height</b> is darker; the picture wobbles a little; light shafts come down from the surface. <b>Caustics
            above</b> adds a <b>Caustics</b> projector pointing down (light rippling over everything under it, moving with the timeline;
            <b>Curves</b> sets how straight the ripples are); <b>Bubbles</b> (a smoke preset) rise in bursts from a mouth or anything. The
            built-in look <b>Underwater</b> sets all of it up in one click. For the sound, set Shoot › Audio › <b>Sound space</b> to
            Underwater.
          </li>
          <li>
            <b>Animate</b> (◆): the fog bank's or smoke's values — density, size, amount, colour, on / off — get Timeline tracks on that
            object, like the effects. <b>Looks</b> can keep fog banks and smoke too (Fog banks &amp; smoke when saving); the built-in
            Misty Morning, Night Fog, Stage Haze, Steam Room, Storm Clouds and Sunset Clouds show what the air can do.
          </li>
          <li>
            <b>Quality</b>: Fast or Normal while you work; stills and videos use Best by themselves. The fog drifts while you edit and
            follows the timeline when it plays, so renders match. Smoke and weather show the same at any moment. A stirred-up wake is
            rebuilt as the timeline plays and kept through small scrubs; videos play two seconds before their first frame so wakes,
            plumes and rain are already there.
          </li>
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
          <li>One list of everything that lights the scene. Selecting a light in Studio picks it here too.</li>
          <li>
            <b>Lights on characters</b>: drawn by Keyframe Studio (works with any shader) or by the shaders themselves, with strength and a
            toon edge.
          </li>
          <li>
            <b>A light</b> (Add): one of Studio's own spot, point or sun lights, placed from the view: frame the shot as you want it lit, then
            add. A spot or sun shines from where the camera is; a point light goes a little above what it looks at.
          </li>
          <li>
            <b>Lighting rigs</b>: select a character and apply a rig, or <b>Make your own</b>: add spot, point or sun lights, aim them at the head
            or chest, place them around the character (drag them in the diagrams, or set each light's <b>Around</b>, <b>Distance</b> and{' '}
            <b>Height</b> under <b>Where it is</b>), then <b>Save as a rig</b>. A saved rig fits any character.{' '}
            Hold <b>compare</b> to see the scene without rigs.
          </li>
          <li>
            <b>Aim at</b> keeps a light pointed at a character's body, head, chest or hips as it moves.
          </li>
          <li>
            <b>Projectors</b>: window light, blinds, leaf dapple, caustics (rippling light, as under water) and shapes (circle, heart, star…).
            They light, shade or paint what they fall on, with size, softness and reach. <b>Fill</b>: one colour, a <b>Gradient</b> of up to
            six colours (drag the markers on its bar, click the bar to add one; across, from the middle or around, with its centre where you
            want it) or a <b>Rainbow</b> that can cycle over time. Move them with Studio's handles; ◆ keys their values.
          </li>
        </ul>
        <p>All of it is saved with the scene. Rigs are kept in <code>UserData\StudioEX\light-rigs</code>.</p>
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
        <p>Needs MaterialEditor. Edits are saved with the scene, like MaterialEditor's own.</p>
        <ul>
          <li>
            <b>One material</b>: select a character or item, find the material (search by part, name or shader), then change its shader,
            colours, values and textures. <b>Changed only</b> narrows the list.
          </li>
          <li>Textures can be replaced with a PNG or JPG (stored in the scene) or exported.</li>
          <li><b>By shader</b>: set one value on every material of that shader on the selected objects.</li>
          <li>Each row can be reset or animated (a timeline track keyed at the playhead).</li>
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
          <li>Frame Studio's view and press <b>+ From Studio's view</b> under <b>Angles</b> to keep it.</li>
          <li>Drag an angle onto the track, or press <b>+ Shot at playhead</b>. Drag a shot to move it, its edge to trim it.</li>
          <li>
            Turn on <b>Play the edit</b>: the monitor and renders switch cameras at every cut, while Studio's view stays your work camera (the
            edit's camera shows as a small camera there). <b>In Studio's view too</b> makes Studio follow the edit.
          </li>
        </ol>
        <ul>
          <li>
            A shot's camera can be <b>Still</b>, follow camera <b>Keys</b>, look through a character's eyes (<b>First person</b>) or{' '}
            <b>Follow</b> a body part.
          </li>
          <li>Click the marker at a cut to glide, dip or dissolve into the next shot.</li>
          <li>
            <b>Camera moves</b> at the playhead: orbit, dolly, zoom, pan, crane or truck, with a direction, amount and length.
          </li>
          <li>
            <b>Scene cameras</b> (on the right): <b>+ Camera here</b> adds one of Studio's cameras where the view is; click one to look through
            it.
          </li>
          <li><b>Frame guides</b> (<K>G</K>): thirds, centre, safe areas and more. Never in renders.</li>
          <li>
            <b>Storyboard</b> shows the shots as pictures. The <b>⋯</b> menu can render every shot or save the storyboard as a picture.
          </li>
          <li>Keys: <K>S</K> split, <K>D</K> duplicate, <K>Del</K> delete, <K>Alt ←</K> <K>Alt →</K> swap, <K>Enter</K> look through.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'audio',
    group: 'Shoot',
    title: 'Audio',
    summary: 'Voices, music and effects that play with the timeline and go into renders; the mix; the air’s sounds.',
    where: { label: 'Shoot › Audio', ws: 'shoot', tab: 'audio' },
    body: (
      <>
        <ol>
          <li>
            <b>Add › Audio file</b> takes WAV, MP3, OGG, FLAC, M4A… (others are turned into a WAV), copies it into <code>UserData\audio</code> and
            places it at the playhead. You can also drop a file onto the timeline where it should start.
          </li>
          <li>
            <b>Record a voice-over</b> records your mic while the animation plays: each take becomes a Voice clip at the time it was spoken,
            ready for lip-sync. Wear headphones.
          </li>
          <li>
            <b>Studio’s sounds</b> adds its music and character voices as clips; a voice can come from a character’s mouth. <b>Bring in what
            Studio plays</b> turns what Studio’s own players hold into clips and stops them.
          </li>
          <li>
            Pick a clip to set when it plays (start, trims, fades, <b>Repeat</b>), how it sounds (volume, balance, speed, its group) and its
            <b> Volume over time</b>: click the line to add points, drag them.
          </li>
          <li>
            <b>Where it comes from</b>: a clip on a character’s mouth (or any object) gets quieter away from the camera and is heard from its
            side.
          </li>
          <li>
            <b>Sounds like</b>: makes a clip sound underwater, in a tunnel or a cave, behind a wall, or through a phone or a radio, with how
            much, size and tone. <b>Sound space</b> puts the whole scene there at once (music left out unless you add it); ◆ keys its amount
            to dive in or walk into a tunnel.
          </li>
          <li>
            <b>Mix</b> sets the levels of voices, music, effects and the air; music clips duck under voices (switch it per clip);{' '}
            <b>Even out loudness</b> evens the clips; a limiter keeps renders from distorting (Mix › Loudness). <b>Save the mix</b> writes the
            whole soundtrack as one WAV, mixed as a render would be.
          </li>
          <li>
            <b>Air sounds</b>: rain, wind, a campfire and steam from Look › Atmosphere, made as they play.
          </li>
          <li>
            <b>Beats</b> marks each clip’s beats on the Timeline (keys snap to them); <b>Drive a value</b> writes keys on any keyed value from a
            clip’s loudness, beats or hits.
          </li>
        </ol>
        <p>
          <K>Space</K> plays it all with the animation; Ctrl+Z undoes any audio change. Clips are saved with the scene and show as lanes at the
          top of the timeline (right-click one to split, duplicate or crossfade). On Bluetooth headphones, set <b>Headphone delay</b> so sound and
          picture line up while you work (renders are always in sync).
        </p>
      </>
    ),
  },
  {
    id: 'render',
    group: 'Shoot',
    title: 'Rendering a video',
    summary: 'VideoExport: the whole timeline or each shot, several sizes in one go.',
    where: { label: 'Shoot › Output', ws: 'shoot', tab: 'render' },
    body: (
      <>
        <p>
          Shoot › <b>Output</b> (Video) plays the timeline and records it through the VideoExport plugin, with the scene's audio mixed in. Leave
          Studio alone until it finishes.
        </p>
        <ul>
          <li>
            <b>What to render</b>: the <b>Whole timeline</b> (or from or to the playhead), or ticked <b>Shots</b>: one video per shot, each
            through its own camera.
          </li>
          <li>
            <b>Versions</b>: tick more than one size to get one video of each from a single render, each with its own <b>Framing</b> (the
            timeline's camera, adjusted, or its own view). Versions are saved with the scene.
          </li>
          <li>
            <b>Straight to video</b> sends each frame into the video as it's drawn, with no wait for encoding at the end. <b>Image files</b> keeps
            the frames. GIF and AVI always use image files.
          </li>
          <li>
            <b>Warm-up</b> lets hair and clothes settle first. <b>Play through</b> plays it all once, so a looping animation joins up.
          </li>
          <li>
            <b>Draft</b> renders much faster with slightly rougher edges. For MP4, <b>Balanced</b> encodes quickly, <b>Smallest files</b> takes
            longer, and <b>GPU</b> uses your graphics card.
          </li>
        </ul>
        <p>Videos are saved in VideoExport's output folder, named after the shot or size. <b>Open folder</b> takes you there.</p>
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
          <li><b>Take picture</b>, or one of <b>Each saved view</b> or <b>Each shot</b> (the camera and playhead are put back afterwards).</li>
          <li>Sizes from the window up to 4K, square, portrait and vertical; <b>+</b> adds versions, each with its own framing.</li>
          <li>
            <b>Quality</b> renders larger and scales down. <b>Smooth</b> averages many renders, <b>Real lens blur</b> gives true depth of field,
            and <b>16 bits per colour</b> keeps more detail (PNG only).
          </li>
          <li><b>Transparent background</b> needs Screencap.</li>
        </ul>
        <p>Pictures are saved in <code>UserData\cap</code>.</p>
      </>
    ),
  },

  // ------------------------------------------------------------------ Scene & library
  {
    id: 'scene-list',
    group: 'Scene & library',
    title: 'The scene list',
    summary: 'Select, hide, rename, reorder, duplicate and group the objects in the scene; add lights, cameras, folders and routes.',
    body: (
      <>
        <ul>
          <li>
            Click to select, <K>Ctrl</K>+click to add, <K>Shift</K>+click for a range, or <b>drag across rows</b> to select them. Click below the
            rows to let go of the selection.
          </li>
          <li>Right-click for the menu. On a selected row it works on the whole selection: hide, rename (numbered), duplicate, put in a new folder, delete and more.</li>
          <li>
            <b>Duplicate</b> (<K>Ctrl D</K>) makes Studio's copy in the same place, with what's inside, and selects it; projectors, fog banks,
            smoke and an item's sculpting come along. <b>Put in a new folder</b> (<K>Ctrl G</K>) groups the selection where the first of it was.
          </li>
          <li>
            <b>+</b> adds one of Studio's lights (a spot or sun shines from where the camera is, a point light sits above what it looks at), a
            camera where the view is, an empty folder or a <b>route</b>.
          </li>
          <li>
            <b>Routes</b>: Studio's own paths, which run on their own clock. <b>Animate › Paths</b> has smooth paths that follow the timeline
            instead, and can make one from a route.
          </li>
          <li>
            <b>Reorder</b>: drag a row by its grip (⋮⋮, on the right when you hover). Drop it between rows to move it, or on the middle of a folder
            or item to put it inside. <K>Alt ↑</K> <K>Alt ↓</K> move the selection up or down. The order is saved with the scene; <K>Ctrl Z</K>{' '}
            undoes it.
          </li>
          <li>
            Keys: <K>↑</K> <K>↓</K> select, <K>←</K> <K>→</K> fold and unfold (<K>Shift</K>: the whole branch), <K>H</K> hide, <K>F2</K> rename,{' '}
            <K>Ctrl D</K> duplicate, <K>Ctrl G</K> group, <K>Del</K> delete, <K>Esc</K> deselect.
          </li>
          <li>The funnel filters by type or shows animated objects only. The target button follows what you select in Studio.</li>
        </ul>
        <p>Duplicating, grouping and adding are one <K>Ctrl Z</K> each. Deleting objects can't be undone (projectors can), so the app asks first.</p>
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
          <li>Double-click to load, or <b>Import (merge)</b> to add a scene's objects to the open one. Search names and tags, star favourites.</li>
          <li><b>Blur pictures</b> blurs the thumbnails, for example while sharing your screen.</li>
          <li>
            <b>Move or share</b> packs the open scene with its audio, poses and motion clips into one zip, and imports such a zip on another PC.{' '}
            <b>Back up my library</b> zips everything in <code>UserData\StudioEX</code> (looks, rigs, LUTs, clips, faces, expressions,
            templates, sculpt presets, liquid looks) and your translations. Outfit cards and poses are the game's own files (
            <code>UserData\coordinate</code>, <code>UserData\studio\pose</code>) and aren't in it.
          </li>
        </ul>
        <h4>Characters</h4>
        <p>
          Character cards from <code>UserData\chara</code>. <b>Add</b> (or double-click) puts one in the scene. <b>Swap</b> replaces the selected
          character, keeping its pose and animation (it can't be undone).
        </p>
        <h4>Objects</h4>
        <p>
          Every item from Studio and from mods, with pictures. Double-click to add one. <b>Make all pictures</b> fills in the missing pictures in
          the background; <b>Refresh</b> after adding mods.
        </p>
        <h4>Templates</h4>
        <p>
          A scene's staging without its characters: the timeline length, shots and cameras, look, lighting rigs, render settings and audio. Save
          one from a scene, then apply the parts you want to another.
        </p>
      </>
    ),
  },
  {
    id: 'maps',
    group: 'Scene & library',
    title: 'Maps and backgrounds',
    summary: 'Load any map with a picture of it, its sun and extras; pictures behind the scene and frames over it.',
    where: { label: 'Library › Maps', library: 'maps' },
    body: (
      <>
        <h4>Maps</h4>
        <ul>
          <li>
            Every map from Studio and from mods, with pictures. Click one to load it into the scene; <b>No map</b> clears it. Ctrl+Z puts the
            last one back.
          </li>
          <li>
            A map gets its picture the first time it's loaded from here (from near its middle, without the characters). <b>Make … pictures</b>{' '}
            loads each missing one in turn and brings the scene's own map back after; <b>Picture from the view</b> retakes one from Studio's
            camera.
          </li>
          <li>★ marks favourites; <b>Recent</b> shows the ones you used last.</li>
          <li>
            <b>In this scene</b>: the loaded map's sun (day, evening, night), its extras, and its <b>Position</b> and <b>Turn</b>.
          </li>
        </ul>
        <h4>Backgrounds</h4>
        <ul>
          <li>
            <b>Backgrounds</b>: pictures from <code>UserData\bg</code> shown behind the scene. <b>Frames</b>: pictures from{' '}
            <code>UserData\frame</code> shown over Studio's view.
          </li>
          <li>
            Click one to use it, <b>None</b> for none; <b>Add a picture…</b> copies a PNG or JPG into the folder. Ctrl+Z puts the last one
            back.
          </li>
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
        <li>Press <K>Ctrl K</K> and choose <b>Record a quick action</b>, then make your changes in Keyframe Studio.</li>
        <li>Press <b>Stop</b> in the status bar and name it.</li>
        <li>
          Run it from <K>Ctrl K</K> (<b>Run: its name</b>), or from the quick actions page, where <b>Use the selection</b> makes it work on
          whatever is selected. <K>Ctrl Z</K> undoes a run step by step.
        </li>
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
        <li><b>Appearance</b>: dark, light or matching Windows, and the accent colour.</li>
        <li>
          <b>Mod settings</b>: every BepInEx plugin's settings, searchable, in place of the in-game F1 window. Changed values are highlighted
          with a reset button. Saved instantly.
        </li>
        <li>
          <b>Studio window</b>: hide Studio's menus and panels for a clean picture. Everything comes back when Keyframe Studio closes. Below
          it, <b>Studio's camera</b>: how fast Studio's view moves and turns, and how thick routes are drawn.
        </li>
        <li>
          <b>Translations</b>: translate Japanese names with Google, DeepL or a local model, review them, or type your own. Your edits are never
          overwritten, and they fix the names in the game too.
        </li>
        <li><b>Shortcuts</b>: every key and mouse action (<K>?</K> shows them anywhere).</li>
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
        <li>
          <K>Ctrl S</K> saves. The scene menu decides whether it saves over the open scene (the old version goes to{' '}
          <code>UserData\StudioEX\scene-backups</code>, the last 10 per scene) or as a new file. <K>Ctrl Shift S</K> always saves a new file.
        </li>
        <li>
          While the scene has unsaved changes, it's backed up every 10 minutes to <code>UserData\StudioEX\recovery</code> (Mod settings ›
          Recovery changes how often, or turns it off).
        </li>
        <li>
          If Studio closed unexpectedly, the next time the app connects it offers to <b>Open the backup</b>. The backup takes the place of the
          scene you were working on, so saving goes there. <b>Not now</b> leaves it in the folder.
        </li>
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
        <dd>
          Check that CharaStudio is running and that <b>About &amp; diagnostics</b> shows the bridge as installed. After installing or updating
          the bridge, restart CharaStudio.
        </dd>
        <dt>“Update the bridge” in the top bar</dt>
        <dd>
          The plugin in Studio doesn't match this app. Open About &amp; diagnostics, press <b>Update the bridge</b> and restart CharaStudio.
          Always update the app and the bridge together.
        </dd>
        <dt>A feature is greyed out or says it's off</dt>
        <dd>
          It needs a mod you don't have, or a version it doesn't recognise. <b>About &amp; diagnostics</b> lists each feature, the mod it uses and
          why it's off.
        </dd>
        <dt>A message disappeared before you could read it</dt>
        <dd>Every message is kept in <b>Messages</b>, at the right of the status bar.</dd>
        <dt>A character won't play the animation you picked</dt>
        <dd>
          If its motion comes from the Motion builder, change it there: the timeline puts its own clip back. Bone keys also play over a clip where
          they're keyed, so mute them to see the clip on its own.
        </dd>
        <dt>The pose doesn't match the keys</dt>
        <dd>
          A notice offers <b>Key changes</b> (keep the pose) or <b>Reset pose to keys</b>.
        </dd>
        <dt>Something moved further than you meant</dt>
        <dd>Press <K>Ctrl Z</K>; each drag is one step. If it keeps happening, please report it with diagnostics.</dd>
        <dt>Names are in Japanese</dt>
        <dd>Settings › <b>Translations</b> can translate them, and you can fix any name yourself.</dd>
        <dt>Windows warns about an unknown publisher</dt>
        <dd>The app isn't code-signed yet. Choose <b>More info › Run anyway</b>.</dd>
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
          <li>
            In <b>About &amp; diagnostics</b>, press <b>Copy diagnostics</b>. It copies the versions, your plugins and recent logs, with your
            Windows user name hidden.
          </li>
          <li>
            Open a{' '}
            <a href={ISSUES} target="_blank" rel="noreferrer">
              bug report on GitHub
            </a>
            , paste the diagnostics, and say what you did and what happened.
          </li>
          <li>Screenshots help. Please keep them safe for work: crop or blur anything explicit.</li>
        </ol>
        <p>
          Found a security problem? Please don't post it publicly. Use{' '}
          <a href={SECURITY} target="_blank" rel="noreferrer">
            private reporting
          </a>{' '}
          instead.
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
        <li>
          <b>Scenes</b> stay where Studio keeps them. Animation, shots, looks, lighting, sculpting and audio settings are saved inside the scene,
          so other people can open it.
        </li>
        <li>
          <b>Presets</b> (looks, rigs, LUTs, easings, faces, expressions, clips, templates, sculpt presets, liquid looks) are in{' '}
          <code>Koikatsu\UserData\StudioEX</code>. Poses are Studio's own, in <code>UserData\studio\pose</code>; outfits are Koikatsu outfit
          cards, in <code>UserData\coordinate</code>.
        </li>
        <li>
          <b>App settings</b> and the bridge's key are in <code>%APPDATA%\studio-ex</code>. Updating the app keeps both.
        </li>
        <li>
          <b>Moving to another PC, or sharing a scene?</b> A scene's audio files, and the poses and motion clips the Motion builder used, are
          separate files. Library › Scenes › <b>Move or share</b> packs them with the scene into one zip, and <b>Import</b> puts a zip's files in
          the right folders. <b>Back up my library</b> zips your presets and translations (not outfit cards or poses: copy those folders
          yourself); import it on the new PC.
        </li>
      </ul>
    ),
  },
];
