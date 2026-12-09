<p align="center">
  <img src="docs/images/logo.png" alt="Keyframe Studio" width="560">
</p>

<p align="center">
  <b>A modern editing window for Koikatsu CharaStudio</b><br>
  Animate, pose, light and render your scenes in a fast, keyboard-friendly app next to Studio —<br>
  with handles and overlays drawn right in Studio's own view.
</p>

<p align="center">
  <a href="../../releases"><img alt="Download" src="https://img.shields.io/badge/download-beta-ff4fa3?style=for-the-badge"></a>
  <a href="https://youtu.be/uluHS2Eyxk4"><img alt="Watch the intro" src="https://img.shields.io/badge/watch-the%20intro-35c5e0?style=for-the-badge&logo=youtube&logoColor=white"></a>
  <a href="../../issues/new/choose"><img alt="Report a bug" src="https://img.shields.io/badge/report-a%20bug-7c5cff?style=for-the-badge"></a>
  <img alt="Windows" src="https://img.shields.io/badge/windows-10%20%7C%2011-3a3f4b?style=for-the-badge">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3a3f4b?style=for-the-badge">
</p>

<p align="center">
  <img src="docs/images/app-animate.png" alt="Keyframe Studio: the Animate workspace with music and a sound in the Audio folder, a walk, a run and a pose as clips, an edit raising the arm on top, and the character's tracks sorted into body parts" width="900">
</p>

> **Beta.** Keyframe Studio works and is tested against a live CharaStudio, but it's new — expect rough edges.
> Your scenes stay ordinary Timeline scenes, so you can always open them without it.
> [Bug reports](../../issues/new/choose) are the most useful thing you can send.

## Why

CharaStudio is great at rendering and at running every mod you own, but animating in it means nested windows,
tiny gizmos and a lot of clicking. Keyframe Studio keeps Studio doing what it's good at and gives you a proper
editor beside it — ideal on a second monitor:

- **A real timeline.** Dope sheet and graph editor, keys you drag and snap, easing curves, folders, search, undo for everything.
- **Change a motion without breaking it.** Move, stretch, trim and repeat whole clips, and lay edits on top of a motion that ease in and out and switch off again.
- **Longer motions from Studio's own.** The Motion builder strings animations, poses and your clips together, blended, with feet that stay planted.
- **Pose where you look.** A pose editor with a 3D stand-in of the character (its own camera) and joints named the way a body moves — Bend, Raise, Twist, finger curls and grips; or click a joint in Studio's view and turn it on its rings; drag IK targets, items, lights, cameras and accessories.
- **Light like a 3D program.** Scene lights that really reach characters, rigs around a character, and a lighting maker where you drag lights and watch Studio follow.
- **Sculpt in Studio's view.** Reshape a body, hair, clothes, items or the map with brushes, in layers that can come in as a joint bends, with masks to keep what's finished safe.
- **Weather and atmosphere.** Fog that characters wade through, rain, snow and petals, wind, light beams, smoke, steam, underwater with caustics and bubbles, and projectors that cast shapes, gradients and rainbows.
- **Sound that fits the scene.** Clips in any format, a real mix (groups, ducking, a limiter), sound effects and spaces — underwater, a tunnel, a cave, a phone — rain and fire that sound as they look, and voice-overs.
- **Everything else in one place.** Faces and lip-sync, looks, grading and lens effects, maps and backgrounds, cameras and shots, videos and quality stills with several versions at once, and swapping a character while keeping its animation.
- **Nothing locked in.** Animations are stored by the existing **Timeline** plugin, so scenes stay compatible with vanilla Timeline and other people's setups.

## A quick look

### Pose right in Studio's view

<table>
  <tr>
    <td width="58%"><img src="docs/images/viewport-rings.jpg" alt="Skeleton overlay with a bone's rotation rings in Studio's viewport"></td>
    <td>
      <b>Skeleton, joints and handles</b> drawn over Studio's own picture — never in your renders.
      Click a joint and turn it on its rings; drag an IK target and only that limb goes to IK.
      FK and IK work together per limb, and scenes reload that way.
      <br><br>
      <img src="docs/images/viewport-fan.jpg" alt="Overlapping markers fanned out into labelled chips">
      <br><sub>Where markers overlap, rest the pointer and they fan out to pick from.</sub>
      <br><br>
      <img src="docs/images/viewport-modes.jpg" alt="Move, Rotate and Scale chips around an object's handles" width="300">
      <br><sub>Click the handles' middle — or rest on it — to switch Move / Rotate / Scale.</sub>
    </td>
  </tr>
</table>

### Or pose in the app

<p align="center"><img src="docs/images/app-pose-editor.png" alt="Character › Posing › Pose: the joints listed by body region, the character's skeleton as a 3D figure with the right upper arm picked and its rings showing, and Raise, Forward and Twist sliders for it" width="860"></p>

The **pose editor** (Character › Posing › Pose) shows the character's real skeleton as a figure in its own 3D view, so
Studio's camera stays where your shot is. Pick a joint on the figure, in the list or in Studio's view, and turn it with
sliders named the way a body moves — **Bend**, **Raise**, **Forward**, **Twist**, **Lean** — in degrees, or drag its
rings on the figure. Drag a hand or ankle and the limb bends to reach; drag the hips to move the whole body; drag a
limb's targets when it's posed by them. Studio follows as you go, and one drag is one undo step.

<table>
  <tr>
    <td width="58%"><img src="docs/images/app-pose-hand.png" alt="The pose editor zoomed in on the right hand, the index finger picked, with Fingers: grips (Open, Relaxed, Fist, Point, Holding, Pinch) and a curl and spread for each finger"></td>
    <td>
      <b>Hands and fine-tuning.</b> A curl and spread for each finger and grips to start from (fist, point, holding…).
      <b>Mirror</b> poses both sides at once; <b>Limits</b> stops joints where a body would. <b>◆</b> keys one joint, or a
      whole arm, hand or leg, at the playhead. <b>Mix in a saved pose</b> blends toward any pose in your library by any
      amount — the whole body or one part. Arrow keys step the picked joint, Tab moves to the next; double-click a
      joint to bring it into view.
    </td>
  </tr>
</table>

### Animate like you would in an animation app

<p align="center"><img src="docs/images/app-graph.png" alt="Graph editor showing a head rotation's curves in degrees" width="860"></p>

Dope sheet and graph editor (`Tab`), **Key changes** to key exactly what you moved in Studio, auto-key, snapping
to keys / the playhead / ruler ticks, easing presets and your own saved curves, values you can drag or type, motion
paths and onion-skin ghosts, folders (an eye mutes a whole folder or object), search and a type filter — and one undo history for all of it.

Dense motions stay readable: zoomed out, keys become bars that show how much is moving, and a motion's blocks are **clips**
you move, stretch, trim and repeat. With **Edits on top** you raise an arm or turn a head over part of a motion; the keys
underneath stay as they were.

<table>
  <tr>
    <td width="50%"><img src="docs/images/app-face.png" alt="Animate › Face: expressions keyed at the playhead with a close-up"></td>
    <td width="50%"><img src="docs/images/app-look-picture.png" alt="Look › Picture: the list of effects grouped into colour, lens and depth, with Grading picked and its tone curve beside it"></td>
  </tr>
  <tr>
    <td><b>Face</b> — expressions keyed at the playhead, lip-sync from audio with vowel shapes, natural blinks.</td>
    <td><b>Look</b> — every render setting, built-in effects (grading with tone curves, LUTs, fog, depth of field, grain…), materials, lighting, presets.</td>
  </tr>
  <tr>
    <td><img src="docs/images/app-output.png" alt="Shoot › Output: still pictures with sizes to pick several of, quality settings (smoothing, real lens blur, ray-traced shade, 16 bits per colour), file type and framing"></td>
    <td><img src="docs/images/app-view-options.png" alt="The Overlays menu open over the bottom bar: overlays including the camera route, and what a click selects"></td>
  </tr>
  <tr>
    <td><b>Shoot</b> — shots and cameras, audio clips, video renders (straight to video, several sizes and framings from one render, audio mixed in), quality stills (many renders averaged, real lens blur, ray-traced shade, 16-bit).</td>
    <td><b>View</b> — overlays, handles, motion paths, ghosts and the camera route, toggled from the bottom bar, each with its own menu.</td>
  </tr>
</table>

### Longer motions from Studio's own animations

<p align="center"><img src="docs/images/app-motion-builder.png" alt="Animate › Motion builder: a walk, a run and a pose in a row on a character's lane, blended, with Feet planted on" width="860"></p>

The **Motion builder** puts Studio's animations, poses and your motion clips in a row on a lane for each character
and blends each into the next. Drag, trim and blend the blocks; set speed, mirror and **Feet planted**, which keeps
a foot still while it's down, so Studio's on-the-spot walks and runs really cross the floor, smoothly and in step from
one gait into the next. Pick several blocks to change them together, and give a character a **path** to walk along.
It's all built into ordinary keys you can edit, as one undo step.

### Lighting you can see and drag

<p align="center"><img src="docs/images/app-lighting-maker.png" alt="Look › Lighting: Studio's lights, lights on characters and a three-point rig in one list; the rig open in the lighting maker, its lights drawn from above and from the side, and the key light's kind, colour, strength, reach and cone below" width="860"></p>

**Look › Lighting** lists Studio's own lights, lights on characters and every light, rig and projector in the scene,
each with a switch, and opens one editor for the one you pick. In the **lighting maker** a rig's lights are drawn
from above and from the side: drag one and it moves in Studio as you drag, drop in spot, point or sun lights, set
each one's place in degrees and metres, and save the rig to fit any character. **Lights on characters** makes scene
lights reach characters like in any 3D program, whatever shader they use, and **Built-in light** turns down the anime
shaders' always-lit look until only your lights light them.

### Sculpt bodies, clothes, items and the map

<p align="center"><img src="docs/images/app-sculpt.png" alt="Character › Sculpt: the brushes and options, three sculpt layers with one following the right elbow as it bends, and two masks in their own colours" width="860"></p>

<table>
  <tr>
    <td width="52%"><img src="docs/images/viewport-sculpt.jpg" alt="Sculpting in Studio's view: the sleeve under the brush as a wireframe, the brush's ring with the points it will move lit up, and a masked cuff tinted in its mask's colour"></td>
    <td>
      <b>Character › Sculpt</b> turns Studio's view into a sculpting tool: inflate, smooth, flatten, pinch, crease or grab
      the body, hair, clothes and accessories (or a studio item, or the map), with mirror, falloffs and a wireframe of the
      part under the brush. Clothes over a sculpted spot follow it, so the body doesn't poke through.
      <br><br>
      Each fix goes in its own <b>layer</b>, with a weight you can key, or one that comes in as a joint bends, a piece of
      clothing comes off or the mouth opens. <b>Masks</b>, each in its own colour, keep finished areas safe. Pick points or
      faces to move them by numbers, add finer detail, and save it all with the character card or as a preset.
    </td>
  </tr>
</table>

### Weather, atmosphere and sound

<table>
  <tr>
    <td width="50%"><img src="docs/images/app-atmosphere.png" alt="Look › Atmosphere: fog, wind, weather, light beams, sky clouds and underwater in one list, bubbles placed in the scene, and Underwater open with its water colour, clearness, light shafts and wobble"></td>
    <td width="50%"><img src="docs/images/app-audio.png" alt="Shoot › Audio: every clip's waveform over the timeline, the mix, sound space, air sounds and clips in a list, and the Sound space set to Underwater for voices, effects and the air"></td>
  </tr>
  <tr>
    <td><b>Look › Atmosphere</b> — ground fog that characters stir as they move, wind, rain, snow, dust and petals (rain can soak characters), light beams, sky clouds, and fog banks, steam, smoke, campfires and bubbles you place in the scene. <b>Underwater</b> tints, blurs and wobbles the picture with light shafts, and a <b>caustics</b> projector throws rippling light on everything below it.</td>
    <td><b>Shoot › Audio</b> — any number of clips in any format, with trims, repeats, fades, volume over time and placed sound that follows a character. A real <b>mix</b> (voices, music and effects, ducking, a limiter), <b>sound effects</b> per clip or for the whole scene (underwater, tunnel, cave, behind a wall, phone…), rain, wind and fire that sound as they look, beats to snap to, voice-overs and Studio's own music and voices.</td>
  </tr>
</table>

<p align="center"><img src="docs/images/app-maps.png" alt="Library › Maps: every map as a picture taken in the game, with the map in the scene marked and its sun, position and turn on the left" width="860"></p>

**Library › Maps** shows every map and mod map as a picture taken in the game: click one to load it, star favourites,
and set its sun, extras, position and turn. **Library › Backgrounds** does the same for pictures behind the scene and
frames over it.

## Get started

**You need:** Koikatsu (or Koikatsu Party) with CharaStudio, BepInEx 5.4 and KKAPI — any HF Patch or BetterRepack
has them — and the **Timeline** plugin for animation. Other plugins (KKPE, MaterialEditor, KKABMX, VideoExport,
Screencap, NodesConstraints, xukmi FX, RealPOV, LockOnPlugin, LightManager, HideAllUI) are used when you have them;
features that need a missing one say so. When a mod update breaks something, Keyframe Studio tells you what's off and
which version worked.

1. **Download** the latest zip from [Releases](../../releases) and unzip it anywhere.
2. Start **Keyframe Studio.exe** and press **Set up the bridge**. It finds your Koikatsu folder (or you choose it),
   checks BepInEx and installs the small bridge plugin in one click.
3. Start **CharaStudio**. Keyframe Studio connects by itself — the dot in the top bar turns green.
4. Load a scene, click a character, open **Animate** and press `?` for the shortcuts.

Windows may warn about an unknown publisher the first time (the app isn't code-signed yet): choose
**More info → Run anyway**. The app tells you when a new version is out (a notice in the top bar; it only asks
GitHub for the newest release, and you can turn it off). Updating: replace the folder, then **Settings › About &
diagnostics › Update the bridge**, and restart CharaStudio. **Settings › Help & guide** (`F1`) has a searchable topic for every page,
plus good habits and common fixes.
Your presets live in `Koikatsu\UserData\StudioEX` and app settings in `%APPDATA%\studio-ex`, so updates keep them.
**Moving to another PC or sharing a scene:** Library › Scenes › **Move or share** packs the open scene with the audio, poses and
motion clips it uses into one zip (and imports one), and backs up your library (looks, rigs, clips, faces, outfits, templates,
translations) for restoring on the new PC.

## Testing and reporting bugs

Thank you for testing! When something goes wrong:

1. In Keyframe Studio open **Settings (⚙) › About & diagnostics** and press **Copy diagnostics**. It copies versions,
   installed plugins, feature status and the recent logs, with your Windows user name hidden.
2. [Open a bug report](../../issues/new/choose), paste it, and say what you did and what happened.
3. Screenshots help — please keep them **safe for work** (crop or blur anything explicit).

Most edits are one `Ctrl+Z` away, and nothing is saved into your scene until you save it in Studio.
Missed a popup? Everything that popped up is kept in **Messages** in the status bar.

## Workspaces

| Workspace | What's there |
| --- | --- |
| **Animate** (`Ctrl+1`) | Timeline (dope sheet / graph) · Motion builder (with its motion clip shelf) · Face · Paths · Cleanup — the transport bar underneath; keyframe or track details on the right |
| **Character** (`Ctrl+2`) | Poses · Posing · Animations · Face shape · Outfit · Body · Sculpt · Wet — the selected character's attachments and transform on the right |
| **Look** (`Ctrl+3`) | Presets · Picture (colour, lens, depth, toon — Studio's settings and Keyframe Studio's effects together) · Lighting (Studio's lights, lights on characters, every light, rig and projector in the scene, each with one editor) · Atmosphere (fog, wind, weather, beams, clouds, and fog banks, steam, smoke and bubbles placed in the scene) · Materials — the selected object on the right |
| **Shoot** (`Ctrl+4`) | Shots & camera · Audio · Output (a video or pictures) — frame guides, the camera and the selected object on the right |
| **Library** (`Ctrl+5`) | Scenes · Scene check · Characters · Objects (every item with pictures) · Maps (with pictures) · Backgrounds (pictures behind the scene and frames over it) · Templates |
| **Settings** (`Ctrl+,`) | Help & guide (`F1`) · Appearance (dark or light, accent colour, size) · Mod settings · Studio window · Translations · Shortcuts · About & diagnostics (updates, bug reports) |

The ⚙ menu also has the theme, accent colour and size (compact, comfortable or large), keep-on-top, **mini mode** (`Ctrl+Shift+M` — just the timeline in a small
window kept on top of Studio) and saved layouts. The scene menu (the scene's name, top left) saves: **Ctrl+S** saves
over the open scene and keeps the version it replaces in `UserData/StudioEX/scene-backups` (the last 10 of each
scene); **Ctrl+Shift+S** makes a new file, like Studio's Save. While a scene has unsaved changes it's backed up every
10 minutes, and if Studio closes unexpectedly the app offers the backup the next time it connects.

<details>
<summary><b>Every feature</b></summary>

| Area | What you get |
| --- | --- |
| **Viewport overlays** (bottom bar › View, Character › Posing and Body) | Drawn in Studio's own view, never in renders: skeleton with clickable joints (blue where FK poses them), IK targets (on their joint when idle), accessories, selection outline, lights (direction, cone, reach), scene cameras, the depth-of-field focus point, names on hover. Where markers overlap, rest the pointer and they fan out into labelled chips to pick from |
| **Viewport handles** | Rings to turn a bone (its axes + a view ring), arrows / cubes / free-move to move and scale objects, lights, cameras, IK targets and accessories; Local or World axes; Ctrl snaps, Shift fine; click the middle (or rest on it) to switch Move / Rotate / Scale. **Snapping**: drag an object's middle onto any surface (items, the map, characters; Alt for one drag), turn it to match, line it up with its neighbours, or drop it onto what's below (`Ctrl+B` in Studio). Only the touched part goes to FK (a limb to IK) from the pose on screen — FK and IK work together per limb, and scenes reload that way. Studio's camera holds still over a handle; each drag is one undo. **Drag a hand or foot** and the limb bends to reach it while staying posed by its joints (nothing switches to IK); drag the elbow or knee to swing the limb with the hand or foot planted; Shift for depth, Esc to cancel |
| **Dope sheet** | Tracks grouped per object with summary keys; a character's bone tracks sorted into body parts (Spine & head, Right arm, Face…), closed with their keys on one row and named in words ("Thigh 0"); drag/box select, copy/paste/duplicate, easing hotkeys, context menus, audio lanes in their own folder, undo/redo. **Snap** lands on keys (this track only / all tracks / none), the playhead, ruler ticks and clip edges, with a line and tag saying what; Alt places freely |
| **Graph editor** (`Tab`) | Real value curves over time. Rotations shown as X/Y/Z degrees (Unity order, unwrapped). Drag keys ↕ to change values, ↔ to retime; double-click a curve to insert a key; normalise mode to overlay different units |
| **Clips** | A folder's keys are one block on the timeline: drag to move, drag an end to stretch, repeat, cut, mute; open it for its tracks. A Motion builder motion shows its named blocks; your own keys become a clip with **Make a clip**. Keys too dense to tell apart show as bars with the movement inside |
| **Edits on top** | Change a hand, a look or a step over part of a motion without touching its keys: an edit eases in and out, moves, trims, has a strength, switches off, or merges into the keys. Saved with the scene, and baked into ordinary Timeline keys so it plays without Keyframe Studio |
| **Keyframe panel** | Time, and the key's **value to drag or type** (rotations as X/Y/Z degrees; Studio follows live, one drag one undo). Easing to the next key with tangent handles, multi-point curves, presets matching Timeline's, and **My easings** (save your own curves, rename, delete) |
| **Add track** | Every Timeline track type for the selection, plus a **Bones** section: a character's bones and IK targets by body part, each with Rotation / Position — the joint picked in the viewport first |
| **Key changes / Auto-key** | Keyframe Studio notices what you changed in Studio since the last seek (any track type, plus bones/objects without tracks) — **Key changes** keys exactly that; **Auto** (`R`) keys it automatically when you release the mouse. Self-animating things (spinning items, physics bones) are detected and ignored. **Key the whole pose** (timeline header, Character › Posing, Ctrl+K palette) keys a character exactly as it is — place, every joint and target, optionally the face — making the tracks it needs: the way to set a first key; a pose only the animation holds is taken over by joints first, nothing moves, one undo step. Posing in CharaStudio, **Ctrl+K** keys the same way without switching windows (**Ctrl+Shift+K**: the whole object), with a short message in Studio's window; more Studio hotkeys (play, auto-key, frame guides) can be set in Mod settings › Hotkeys in Studio |
| **Motion paths & ghosts** (bottom bar › View) | Paths of hands, feet, head, objects and the camera target over the timeline; onion-skin ghosts at neighbouring keys |
| **Camera route** (bottom bar › View) | Where the camera stands over its keys, drawn in Studio's view with a handle on each key: drag one to put the camera elsewhere at that moment (it keeps aiming at its subject), Shift+drag to move the subject too; one undo step per drag |
| **Organizing tracks** | Group the list by **Objects** or your own **Folders** (Timeline's, saved in the scene) from the timeline toolbar. **Folder** makes one from the selected tracks and names it; drag tracks onto a folder to move them in, onto the Tracks header to take them out; rename, ungroup, open / close all. **Search** (`Ctrl+F`) matches track, object, folder and type names (several words narrow it down); the **type filter** shows only bones, transform, face, character, camera, lights, items, look & effects or other |
| **Foot & hand locking** (Animate › Cleanup) | Keep a foot or hand on one spot over a time range while the body moves: no sliding feet, a hand that stays on the table. Keys the limb's IK target only where needed (within ~2 mm), eases back into its own motion afterwards (0–0.5 s), and warns when the body moves further than the arm or leg reaches. A limb posed with FK switches to IK with its motion kept. **Check foot sliding** offers **Lock** on each slide it finds. One undo step |
| **Cleanup** (Animate › Cleanup) | Lock a foot or hand, smooth, retime, make loop, find and fix sudden moves, check foot sliding — each one undo step. Works on the keys selected in the timeline, or a character's whole tracks in one click |
| **Motion builder** (Animate) | Longer motions from Studio's animations, poses and your motion clips in a row on a lane per character, blended into each other (smooth or linear). Drag to move, trim either end, blend; edges snap to other blocks, the playhead and the ends; ripple, nudge, zoom. Per block: speed, in-point, **mirror**, and **feet planted** (a foot on the ground stays put; Studio's on-the-spot walks and runs travel across the floor; a walk or run blending in from another starts in step with it). Ctrl / Shift-click or **Select all** to change several blocks at once. A character can walk a **path** (Animate › Paths). Built into ordinary keys in a Motion folder as one undo step; your edits to those keys are kept through rebuilds; saved with the scene |
| **Motion clips** (Animate › Motion builder › Clips) | Save the selected keys of one character as a clip (body, face, any track type); apply it at the playhead on any character — replace or add on top, strength, blend, speed, repeats; one undo step |
| **Face** (Animate) & **Lip-sync** | Expressions keyed at the playhead; lip-sync from audio (loudness + A/I/U/E/O vowel shapes) with voice per character, part of a clip, style presets, vowel map and all speakers at once; natural blinks |
| **Character** | Animation browser (33k+ clips incl. mods, searchable, a tree and recently used, Now playing; try clips out with the keyboard — Enter keeps one, Esc puts back what was playing; also Ctrl+K › Change animation, or right-click a character in the scene list — picking a clip makes it play: FK / IK that would hold the body still go off and a stopped animation starts, one undo), speed/options, FK/IK + parts, eyebrows/eyes/mouth, eye & neck look, blush/tears, hands, outfit + per-slot clothing state, accessories (MoreAccessories slots). Multi-select applies to all selected characters |
| **Posing** (Character) | **Pose editor** (the Pose view): the character's real skeleton as a 3D stand-in in its own view (orbit, Front / Side / Back / Top — Studio's camera stays put); joints by body region; click one on the figure, in the list or in Studio's view (all three follow) and turn it with sliders named for the body — Bend, Raise, Forward, Twist, Lean, Curl… in degrees — or drag its rings on the figure, or drag a hand or ankle to reach. Finger curl and spread per finger, grips (open, relaxed, fist, point, holding, pinch), a whole-back bend shared over the spine, straighten, mirror a joint, copy a whole arm, hand or leg across; **◆ key one joint** or a whole arm, hand or leg at the playhead; drag a limb's **targets** on the figure, or the hips to **move the whole body**; **Mirror** (pose both sides at once), **natural limits**, **mix in a saved pose** by any amount (the whole body or one part); keys: ↑ ↓ ← → / Page Up / Down step the picked joint, Tab moves to the next; **Hold this pose** (also on the Animations tab: hold a frame of an animation to edit it). Each part is taken over from the pose on screen (nothing jumps), one drag is one undo step, and Studio follows live. Also how each part is posed, in plain words: **Joints** (FK) or a **Target** (IK) per arm, leg and the hips, switched without the pose jumping (also IK → FK), plus neck, fingers, hair, bust and skirt. With KKPE: **target strength** per hand, foot, shoulder, thigh and the body, **bend goals** for elbows and knees, **joint correction** (crotch, ankles), **copy an arm, hand or leg to the other side**, **physics** as one list and one editor — the bust and buttocks, hair, skirt, accessories and the **colliders** (what hair, skirt and the bust bump into: size, length, outside / inside, centre and direction, grouped by body region) — and **every bone** by region. A **◆** beside a value keys it at the playhead (its KKPE track is added the first time). With AdvIK: **shoulders** that follow a reaching arm, spine stiffness, the spine's, shoulders' and toes' joints on top of IK; **breathing** (asleep, calm, normal, out of breath, or your own) that follows the timeline once its rate is keyed; and **fit to body**, which moves the targets to fit after a swap or a size change. One view at a time: Pose, Strength and joints, Shoulders and spine, Breathing, Fit to body, Physics, Every bone. Each change is one undo step |
| **Poses** (Character) | Studio-compatible pose library (`.dat` and PNG poses, folders, thumbnails), save, apply, **mirror** (`M`), copy pose between characters |
| **Face shape** (Character) | KKPE face parts and shapes on a close-up: one **Size** slider per part, move, turn and shape folded until you need them; shapes in groups that say how many are in use; saved faces and expressions with tags, before/after |
| **Outfit** (Character) | **Outfits as Koikatsu's own outfit cards** (UserData/coordinate, so the character maker opens them too): the newest ones as pictures to click, a picture grid of every card with search, and **Save this outfit** — the clothes and accessories with what mods keep on them, plus which accessories are hidden and what's half off (put back with the card). Putting one on dresses every selected character, one undo. Accessories by body area with Solo, clipping checks. **Skin and display**: skin gloss, eyebrows and eyes behind or over the bangs, male body options |
| **Body** (Character) | ABMX body sliders: click a region on a small figure, pick a part from a short list (each line says its size and whether it's moved or turned), change it in one editor. **Size** keeps the part's proportions; shape, length, move and turn are below. **Both sides together** mirrors left and right the way cards store them; when they differ it says so and copies one side over. Changed only, search adds a bone, reset a region; click a joint in Studio's view and its slider is picked (or offered to add); every change (both sides, a whole region) is one undo step |
| **Sculpt** (Character) | Worked in Studio's view on a character's body, hair, clothes and accessories, a studio item or the map (several selected at once). **Brushes**: inflate, deflate, grab, smooth, relax, flatten, pinch, crease, mask; size, strength, five falloffs, mirror, `[` `]` size and Shift for strength, Esc takes back a stroke, a wireframe of the part under the brush with the points it will move lit up; **Over Studio** puts the brush tools in a small window over Studio; experimental pen pressure. Edits hold in every pose, and clothes over a sculpted spot of the body follow it, keeping their gap. **Select**: pick points or faces (click, box, grow / shrink) with soft selection, then move with handles or move / turn / scale by numbers; hide faces. **Layers**: weight (keyable), hide, solo, rename, mirror, merge; a layer can come in with a joint turning or moving, a piece of clothing's state, or the mouth or eyes opening. **Masks**: several, each with its colour (tinted in Studio's view), strength and on switch; grow, shrink, smooth, sharpen, fill, invert, from the pick or from where a layer moved things. **More points** for finer detail. Saved on the character card (and in scenes), clothes on outfit cards, items and the map with the scene; preset files; copy to another character; one undo step per stroke |
| **Wet** (Character) | Liquids painted on a character, an item or the map in Studio's view, with the same brush as Sculpt (and the same **Over Studio** window): **Wet**, **Dry** and **Soften**, size, strength, falloffs, mirror. Several liquids, each with its own colour, opacity, gloss and how much it darkens what's under it; start from water, sweat, tears, blood, wine, milky, oil, honey or mud, or save your own looks; an amount you can key so it comes and goes over time. **Drips**: click to start one and it runs down the surface as the character is posed, around curves, each a little different; run down over time from where they were placed, or set how far with a keyable Run; pick drips by part to change or remove them. **The game's own liquid** (its five areas, none / some / lots), keyable. Saved with the character (in the scene and on a character card), items and the map with the scene; one undo step per stroke |
| **Item attachments** (Character) | Right-click an item → **Attach to…** a scene object or a character joint; adjust grip, pause, resume, detach. Requires NodesConstraints |
| **Transform / Object** | Transform for any object (multi-select edits only the axis you touch), **copy and paste** a position, rotation or scale between objects (right across folders), **Arrange** several: line them up with the first by their sides or middles, space them evenly or with a set gap; everything in Studio's item panel (colours, glass and shadow tint, patterns with repeat and placement, opacity, glow, ignore lights, outline, picture panels, FK, jiggle, anim speed), light color/intensity/range/spot/shadows, folder & camera names, view-through-camera |
| **Look** | **Picture**: one list of effects (LUTs, colour correction, bloom, depth of field, SSAO, vignette, fog, sun shafts, toon shading, and Keyframe Studio's own), grouped into colour, lens, depth and characters, each with a switch and its main value; pick one to edit it. Where Studio and Keyframe Studio both have an effect, both are under one name. **Look presets**: 25 built-in looks (times of day, weather, mood lighting, film styles, Noir, Neon Night, Underwater, misty mornings, storm clouds, a steam room…), each a colour gradient until its first use; save your own, apply all or some groups at any strength. Keyframe Studio's effects: two-tone fog, colour correction (white balance in kelvin), **Grading** (tone curves, colour by colour, split toning, bleach bypass, density), **LUT files** (.cube / PNG, two slots, light-only or colour-only), bloom, ambient occlusion (radius in metres, shade colour), sharpening, vignette with a lens's natural falloff, lens distortion, spectral fringes, grain, bokeh depth of field, **lens flare** (and flares and beams per light), bloom streaks, **lens dirt** (built-in or your own picture), motion blur, **underwater** (water colour and clearness, a wobble, light shafts from the surface, darker with depth) (and xukmi FX when installed); all keyable and in videos. **Scopes**: histogram, waveform, RGB parade, vectorscope. **Studio effects off** in one click. **Materials** through KK_MaterialEditor: one material at a time, values grouped by what they do (colours, shadow, shine, rim light, outline…) with a Changed only filter, or one value across every material of a shader. **Lighting**: one list like Picture — Studio's character and map lights, lights on characters, and every light, rig and projector in the scene with its switch — and one editor for the picked one (a light's colour, strength, reach, cone, shadows, whether it lights characters, what it aims at); add rigs around a character (each drawn from above and from the side) and **projectors** — window light, blinds, leaf shadows, shapes (circle, heart, star…) and rippling caustics, in one colour, a **gradient** of up to six colours (across, from the middle or around, its centre where you want it) or a cycling **rainbow**, lighting, shading or painting what they hit, all keyable; selecting a light in Studio picks it. **Lighting maker**: start a rig of your own or open any rig in the scene — its lights from above and by height and distance; drag them and they move in Studio as you drag (one undo per drag), drop in spot, point or sun lights, set each one's place in degrees and metres, kind, colour, strength, reach, cone and shadows, and save it as a rig that fits any character. **Lights on characters**: scene lights reach characters like in any 3D program — Keyframe Studio draws them onto characters itself (any shader, soft or with a toon edge, keyable strength; **Built-in light** turns down the anime shaders' always-lit look until only lights — Studio's character light included — light the character), or one click puts a character on Az Standard shaders, which take the lights the usual way (one undo, Back to original) |
| **Atmosphere** (Look) | One list with a switch each and one editor: **ground fog** that characters wade through and stir, **wind** (with gusts) that moves hair, clothes, smoke and weather, **weather** — rain (can soak characters), snow, dust, petals — **light beams**, **sky clouds**; and placed in the scene as folders you can move or attach to a character part or any object: **fog banks**, cloud and steam volumes, **smoke and steam plumes**, a **campfire** with firelight and embers, **bubbles** (from a mouth by default). Values keyable, outlines while selected, saved with the scene and in looks (built-in atmosphere looks, and an **Underwater** look with caustics and bubbles). Videos start two seconds early so plumes and weather are already there |
| **Shots** (Shoot › Shots & camera) | A **shot track** along the timeline: drag shots to move them, drag an edge to trim, drag the edge two shots share to move the cut, drag past a neighbour to swap; split at the playhead, duplicate, snapping to frames, cuts and the playhead; gaps and overlaps shown (one click fixes overlaps). Or a **storyboard** of big pictures with notes, drag to reorder, saved as one picture to share. Each shot has a status (idea, blocked, framed, final), notes, a frame shape, and a camera type: **still** (Studio's view or an angle), **camera keys** (with a camera move across the shot), **first person** through a character's eyes, or **follow** a body part. A **monitor** shows the edit at the playhead through each shot's own camera (your Studio view isn't moved), with the shot's name, timecode, frame and guides. **Angles** keep camera setups to reuse: drag one onto a shot, or onto the empty track for a new shot; each is mirrored in one of Studio's saved views. **Play the edit**: the monitor and renders follow the shots — nothing keyed; a shot with camera keys plays its keys. Studio's own view stays your work camera unless you turn on **In Studio's view too**; a chip in the status bar says when first person or follow has Studio's camera, with Stop. **Transitions** per cut: a hard **cut**, a **glide** (the camera travels between the two shots' cameras; short = a whip pan), a **dip to black / white**, or a **dissolve** — centred on the cut, any length, smooth or linear; shown as a marker and a shaded window on the track, and played in Studio, on the monitor and in renders (Play the edit). **Bake cuts** writes cuts and glides as camera keys (dips and dissolves keep playing from Play the edit). Shots are also draggable on the dope sheet's ruler. Every change is one undo step |
| **Camera & frame guides** (Shoot, on the right) | **Camera**: Studio's lens, **Key camera** / **Cut here**, camera moves (orbit, dolly, crane…), first person, follow, scene cameras. **Over Studio** puts the lens, guides, angles, Key camera, Shot at playhead and Take picture in a small window over Studio. **Frame guides**: thirds, golden ratio, diagonals, spiral, safe areas, frame shapes — drawn on the monitor and in Studio's window, never in renders. **G** turns them all off and back on from anywhere (also the monitor's **Guides** button and the View menu) |
| **Audio** (Shoot) | Any number of clips synced to the timeline, from WAV, MP3, OGG, FLAC, M4A and more, a **voice-over** recorded while the animation plays, or **Studio's own** music and character voices. Each with volume, balance, speed, trims, fades, **repeat**, **volume over time**, split, duplicate and crossfade, and a **voice, music or effects** group; **placed sound** from a character's mouth or any object, quieter away from the camera and heard from its side. **Mix**: a level for each group and everything, music **ducks** under voices, **even out loudness**, a limiter so renders never clip, and **Save the mix** as a WAV. **Sound effects** per clip — underwater, tunnel, cave, small room, bathroom, big hall, church, behind a wall, far away, echo, phone, radio, megaphone, dream — with amount, size and tone, and a **sound space** that puts the whole scene there (its amount keyable to dive in or walk into a tunnel). **Air sounds**: rain, wind, a campfire and steam made from the atmosphere as it plays. **Beats** marked on the timeline lanes, where keys and clips snap; **Drive a value** keys anything from a clip's loudness, beats or hits. Lanes in the dope sheet; headphone (Bluetooth) delay; everything in renders exactly as it plays; saved with the scene |
| **Video** (Shoot › Output) | Through VideoExport, or MP4 and WEBM without it (needs `ffmpeg.exe`): plays the timeline **through the shots** when Play the edit is on (their cameras, cuts and transitions; shots with camera keys play their keys), audio mixed in, other shapes framed (not squished), several **versions** (sizes and framings) from one render, render queue per shot. **Straight to video** sends frames into the encoder as they render (no image files, no encoding wait); a quick warm-up for physics; **Draft** for fast checks; MP4 encoding balanced, smallest, or on the GPU |
| **Pictures** (Shoot › Output) | Supersampled pictures, PNG/JPG, transparent background, one per saved view or shot, several versions in one press. **Quality**: 16-256 renders averaged in one frame (smooth edges and effects), **real lens blur** at an f-stop (focus on the eyes, the view centre or a distance; a second sharp distance — focus stacking; a tilted focus plane), **ray-traced shade** from the scene's real shapes, **16-bit PNG**, sizes up to what the graphics card holds |
| **Templates** (Library) | A scene's staging without its characters — timeline, shots and cameras, look, lighting rigs, render settings, audio — applied to another scene |
| **Library** | Scene browser (`Ctrl+O`), **Scene check** (missing mods, what slows the scene, each with its fix, and every mod the scene uses), character cards (add, or swap a character and keep its keys, bone edits and attachments), **Objects** (every item and mod with rendered pictures, big preview from any side, add with one click), **Maps** (every map and mod map with pictures taken in the game, load one, its sun and extras), **Backgrounds** (pictures behind the scene and frames over it, add your own), templates. Quick actions (record and replay steps) from `Ctrl+K` |
| **Scene list** | The scene's objects as a tree with search, a type filter and Studio's selection followed. Click, Ctrl / Shift-click or **drag across rows** to select; the right-click menu works on the whole selection (hide, rename numbered, **duplicate** (`Ctrl+D`, projectors, fog banks and item sculpting included), **put in a new folder** (`Ctrl+G`), delete, change animation, copy names). **+** adds one of Studio's spot, point or sun lights placed from the view, a camera where the view is, a folder or one of Studio's routes. **Drag a row by its grip** to reorder it or drop it into a folder or item; Alt+↑ / ↓ move the selection. The order is saved with the scene; undoable |
| **Paths** (Animate) | Smooth paths (a curve through a few points) on a map from above, with the characters and the camera: drag points, add, remove, loop. What you put on a path follows it **on the timeline** — a start time, how long, an easing, facing the way it goes with gradual turns — as ordinary keys, so scrubbing and renders match. A character can **walk** a path: their Motion builder walk, feet planted, carried along the curve. Studio's own routes are there too, with Make a path from it. One undo step each |
| **Undo everywhere** | One history for timeline, viewport handles, character panel, ABMX, sculpting, transform, light, item, look and scene-list edits; a slider or handle drag is one undo step |
| **Saving & recovery** | Ctrl+S over the open scene with the replaced version kept (last 10 per scene) or as a new file. While a scene has unsaved changes it's backed up every 10 minutes (Mod settings › Recovery); after Studio closes unexpectedly the app offers the backup, which opens in place of the scene it came from |
| **Help & guide** (Settings, `F1`) | A topic for every page by workspace, searchable, each with a button to the page it's about |
| **Appearance** (Settings) | Dark or light theme (or follow Windows), an accent colour (orange, pink, blue, green or violet) and the size: compact, comfortable or large |
| **Studio window** (Settings) | Hide Studio's menus and other plugins' panels so it's just the picture (HideAllUI when installed); Studio's camera move and turn speeds |
| **Mod settings** (Settings) | Every BepInEx plugin setting (100+ plugins) searchable in one window, plugins grouped by area with the ones changed from default first, typed editors, changed-only filter, reset to default |
| **Translations** (Settings) | Every Japanese string Keyframe Studio has shown, tagged Yours / Machine / Game, opening on the ones that need a look, grouped by where they were seen. **Auto-translate** new names with Google, DeepL or a local AI; results are pushed into AutoTranslator so the in-game UI improves too |

</details>

## Compatibility

Each mod-dependent feature checks the exact classes and members it uses when Studio starts. If a mod is missing
or has changed, only that feature switches off and tells you why; an untested version that still matches stays on
and is marked "untested". When a popular plugin is installed it does the job (so scenes stay compatible with other
people); Keyframe Studio's own version fills in when it's missing.

| Feature | Mod | Tested with |
| --- | --- | --- |
| Animation (dope sheet, graph, keys, auto-key, ghosts) | Timeline | 1.3.0, 1.6 |
| Face shape: face parts, saved faces, shapes | KKPE | 2.17.0, 2.22 |
| Bone sliders (ABMX) | KKABMX | 5.2, 5.4 |
| Posing: shoulders and spine, breathing, fit to body | AdvIKPlugin | 1.7.1 |
| Look: material tweaks, material rules in presets | Material Editor | 3.7.0, 4.1 |
| Look: second colour LUT | KK_TwoLut | — |
| Output: video (MP4 and WEBM also work without it when an `ffmpeg.exe` is found: in VideoExport's folder, `UserData\StudioEX\ffmpeg` or on the PATH) | VideoExport | 1.3.0, 2.1.1 |
| Output: pictures with a transparent background | Screencap (BepisPlugins) | — |
| Item attachments | NodesConstraints | 1.3.2, 1.7 |
| First person / follow / light aiming / clean window (used when installed) | RealPOV / LockOnPlugin / LightManager / HideAllUI | — |
| FK and IK together on load (kept compatible) | KK_FKIK | — |
| English names | XUnity AutoTranslator | — |

## How it works

```
┌──────────────── CharaStudio ────────────────┐                ┌────────── Keyframe Studio ──────────┐
│ BepInEx · Timeline · KKPE · your mods        │   WebSocket    │ Animate · Character · Look · Shoot  │
│ KKStudioEX.Bridge.dll (overlays & handles) ──┼── 127.0.0.1 ──▶│ Electron + React + TypeScript       │
└──────────────────────────────────────────────┘     :47615     └─────────────────────────────────────┘
```

The **bridge** is a BepInEx plugin (C#, .NET 3.5 / Unity 5.6) with a local WebSocket server: it exposes the
scene and Timeline, draws the overlays and handles in Studio's view, and keeps one shared undo history. It only
listens on your own machine (`127.0.0.1`) and only answers clients holding its token, so web pages can't reach it
([SECURITY.md](SECURITY.md)); the port is in `BepInEx/config/studioex.bridge.cfg`.

<details>
<summary><b>Building from source</b></summary>

| Folder | What |
| --- | --- |
| `plugin/StudioBridge` | The bridge plugin. Builds against your game's own DLLs. |
| `app` | The desktop app (Electron + React + TypeScript + Vite). |
| `shaders` | The Unity 5.6.2f1 project the effect shaders are compiled with (embedded in the bridge). |
| `tests` | Live suites that drive a running CharaStudio through the bridge, and unit tests. |
| `tools` | Packaging: `node tools/package.mjs` makes the portable zip with the bridge inside. |

```powershell
# the bridge (needs the .NET SDK)
cd plugin/StudioBridge
dotnet build -c Release -p:Deploy=true                       # copies to D:\Games\Koikatsu\BepInEx\plugins\KKStudioEX
dotnet build -c Release -p:Deploy=true -p:GameDir="E:\KK"    # another install location

# the app (needs Node 22+)
cd app
npm install
npm run dev      # hot-reloading development mode
npm start        # production build + run

# a release zip (repo root)
node tools/package.mjs
```

**Tests.** Live suites (`tests/suites/*.mjs`) drive a running CharaStudio through the bridge. Each starts from an
empty scene and removes the files it creates. **They replace the scene open in Studio — save first.**

```powershell
npm test                      # every suite (asks before touching Studio)
node tests/run.mjs face look  # suites whose name contains a word (or a number: node tests/run.mjs 35)
node tests/run.mjs --list     # what exists · --yes skips the question · --verbose prints every check
node tests/run.mjs stress     # large-scene stress test (not in the default run)
npm run test:unit             # the pure maths (no Studio needed)
npm run check:mods            # mods with releases newer than the ones tested
```

The viewport overlays and handles are tested with a simulated mouse (`gizmo.simulate`, suite 35).

**Protocol.** JSON over WebSocket at `ws://127.0.0.1:47615/?token=<token>`, where the token is the contents of
`%APPDATA%\studio-ex\bridge-token` (written by the bridge; connections without it are refused — see
[SECURITY.md](SECURITY.md)). Request `{"id":1,"cmd":"timeline.seek","args":{"t":1.5}}` →
`{"id":1,"ok":true,"result":…}`; the bridge pushes `{"event":"timeline.tick"|"scene.changed"|"selection"|"gizmo.target"|…,"data":…}`.
Commands live in `plugin/StudioBridge/src/Api/*.cs`, wire types in `app/src/bridge/types.ts`.

</details>

## License

[MIT](LICENSE). Keyframe Studio is an unofficial fan tool and isn't affiliated with ILLUSION or the authors of the
plugins it works with.
