import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Armature } from './armature';

/**
 * The pose editor's stand-in figure: the character's real skeleton drawn as a simple body in its own 3D view (its
 * own camera — Studio's isn't moved). Click a joint to pick it; drag its rings to turn it, or drag a hand or foot to
 * reach. The figure moves at once (it works out the joints below itself); Studio follows a moment later and its
 * feed then sets the figure exactly.
 *
 * Everything is kept in Unity's coordinates inside one group that is mirrored in z for drawing (Unity is
 * left-handed): the maths (quaternions, Euler angles in Unity's order, YXZ here) is then the same as the bridge's.
 */

export interface FigJoint {
  name: string;
  parent: number;
}
export interface FigFrame {
  root: { pos: number[]; rot: number[] };
  pos: number[][];
  rot: number[][];
  /** the IK targets' positions (in the order of the targets prop) */
  targets?: number[][];
}
export interface FigTarget {
  index: number;
  label: string;
  limb: string;
}
export type FigMode = 'fk' | 'ik' | 'anim';
export type FigView = 'front' | 'side' | 'back' | 'top';

interface Props {
  joints: FigJoint[];
  frame: FigFrame | null;
  picked: string | null;
  /** how each joint is posed (its colour) */
  modeOf: (name: string) => FigMode;
  view: { v: FigView; n: number };
  /** bring a joint into view (a new n each time) */
  focus?: { name: string; n: number } | null;
  /** a joint clicked (add: with Ctrl or Shift — one more for the group turned together) */
  onPick: (name: string | null, add?: boolean) => void;
  /** joints turned along with the picked one */
  also?: string[];
  /** a ring dragged: the joint's new angles in its parent's frame (Unity order); done on release */
  onRotate: (name: string, euler: [number, number, number], drag: string, done: boolean) => void;
  /** a hand or foot dragged to a point (world, Unity) */
  onReach: (limb: 'armL' | 'armR' | 'legL' | 'legR', to: [number, number, number], drag: string, done: boolean) => void;
  /** a joint's name in words ("Right knee"), for the label under the pointer */
  labelOf?: (name: string) => string;
  /** what a ring turns, in the editor's words ("Bend", "Twist") */
  ringLabel?: (name: string, axis: number) => string;
  /** the character's IK targets, and whether a limb's are shown (it's posed by its target) */
  targets?: FigTarget[];
  targetShown?: (limb: string) => boolean;
  /** a target dragged to a point (world, Unity) */
  onTarget?: (index: number, to: [number, number, number], drag: string, done: boolean) => void;
  /** the whole body dragged (by its hips): the offset from where the drag began (world, Unity) */
  onMove?: (by: [number, number, number], drag: string, done: boolean) => void;
}

/** Each limb's joints from its root to its end (what reaching bends). */
const CHAIN: Record<string, string[]> = {
  armL: ['cf_j_arm00_L', 'cf_j_forearm01_L', 'cf_j_hand_L'],
  armR: ['cf_j_arm00_R', 'cf_j_forearm01_R', 'cf_j_hand_R'],
  legL: ['cf_j_thigh00_L', 'cf_j_leg01_L', 'cf_j_leg03_L'],
  legR: ['cf_j_thigh00_R', 'cf_j_leg01_R', 'cf_j_leg03_R'],
};

const REACH: Record<string, 'armL' | 'armR' | 'legL' | 'legR'> = { cf_j_hand_L: 'armL', cf_j_hand_R: 'armR', cf_j_leg03_L: 'legL', cf_j_leg03_R: 'legR' };

/** How thick each part is drawn, as a share of the figure's size. */
function thickness(name: string): number {
  if (/thumb|index|middle|ring|little/.test(name)) return 0.006;
  if (/toes/.test(name)) return 0.014;
  if (/foot|leg03/.test(name)) return 0.022;
  if (/hand/.test(name)) return 0.018;
  if (/forearm/.test(name)) return 0.026;
  if (/arm00/.test(name)) return 0.03;
  if (/shoulder/.test(name)) return 0.03;
  if (/leg01/.test(name)) return 0.034;
  if (/thigh/.test(name)) return 0.045;
  if (/neck/.test(name)) return 0.03;
  if (/head/.test(name)) return 0.03;
  if (/spine|waist|hips/.test(name)) return 0.11;
  return 0.02;
}

const css = (v: string, fb: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || fb;

/** The floor grid in two of the theme's colours (its middle lines stronger), faint. */
function makeGrid(centre: string, lines: string) {
  const grid = new THREE.GridHelper(4, 16, new THREE.Color(centre), new THREE.Color(lines));
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.22;
  return grid;
}

export function PoseFigure(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  // the parts the effects below share
  const st = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    world: THREE.Group;
    man: Armature;
    key: THREE.DirectionalLight;
    floor: THREE.Mesh;
    tgroup: THREE.Group;
    tmeshes: THREE.Mesh[];
    tpos: THREE.Vector3[];
    thover: number;
    /** a drag is under way: Studio's frames (a moment behind) wait until it ends, so the figure doesn't flicker */
    dragging: boolean;
    rings: THREE.Group;
    grid: THREE.GridHelper;
    /** the theme's colours last used (the grid, rings, outlines and target diamonds follow theme and accent) */
    themeKey: string;
    tcolor: THREE.Color;
    thot: THREE.Color;
    pos: THREE.Vector3[];
    rot: THREE.Quaternion[];
    size: number;
    framed: boolean;
    draw: () => void;
  } | null>(null);

  // ---- set up once
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    // a small studio: warm key light with a soft shadow, a cool fill, a rim from behind, sky and floor bounce
    scene.add(new THREE.HemisphereLight(0xfff3e4, 0x2e333d, 0.9));
    const key = new THREE.DirectionalLight(0xfff0dc, 2.4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xc9dcff, 0.7);
    fill.position.set(-3, 1.5, 2);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 1.1);
    rim.position.set(0, 2.5, -4);
    scene.add(rim);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.15;
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    const world = new THREE.Group();
    world.scale.set(1, 1, -1); // Unity's left-handed space, drawn the right way round
    scene.add(world);
    const grid = makeGrid(css('--text-2', '#7d828f'), css('--text-3', '#575b66'));
    world.add(grid);
    // the floor only shows the shadow
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.ShadowMaterial({ opacity: 0.32 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    world.add(floor);
    const man = new Armature();
    world.add(man.group);
    const rings = new THREE.Group();
    world.add(rings);
    for (let k = 0; k < 3; k++) {
      // coloured like the X / Y / Z numbers (set from the theme in place)
      const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.045, 8, 64), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.9 }));
      m.renderOrder = 10;
      m.userData.axis = k;
      rings.add(m);
    }
    rings.visible = false;
    const tgroup = new THREE.Group();
    world.add(tgroup);
    const s = {
      renderer,
      scene,
      camera,
      controls,
      world,
      man,
      key,
      floor,
      tgroup,
      tmeshes: [] as THREE.Mesh[],
      tpos: [] as THREE.Vector3[],
      thover: -1,
      dragging: false,
      rings,
      grid,
      themeKey: '',
      tcolor: new THREE.Color(0xe3b341),
      thot: new THREE.Color(0xffd166),
      pos: [] as THREE.Vector3[],
      rot: [] as THREE.Quaternion[],
      size: 0.5,
      framed: false,
      draw: () => {},
    };
    st.current = s;
    applyTheme();

    const resize = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    // tests drive the figure like a person: where a joint or a ring is on screen (only with the debug flag)
    try {
      if (localStorage.getItem('kf.debug') === '1') {
        const onScreen = (o: THREE.Vector3) => {
          const p = o.clone().project(camera);
          const r = renderer.domElement.getBoundingClientRect();
          return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
        };
        (window as unknown as { __kfFigure: unknown }).__kfFigure = {
          joint: (name: string) => {
            const i = live.current.joints.findIndex((j) => j.name === name);
            if (i < 0 || !s.pos[i]) return null;
            world.updateMatrixWorld();
            return onScreen(s.pos[i].clone().applyMatrix4(world.matrixWorld));
          },
          target: (k: number) => {
            const m = s.tmeshes[k];
            if (!m || !m.visible) return null;
            world.updateMatrixWorld(true);
            return onScreen(m.getWorldPosition(new THREE.Vector3()));
          },
          ring: (k: number, turn = 0) => {
            const ring = rings.children[k];
            if (!ring || !rings.visible) return null;
            world.updateMatrixWorld(true);
            return onScreen(new THREE.Vector3(Math.cos(turn), Math.sin(turn), 0).applyMatrix4(ring.matrixWorld));
          },
        };
      }
    } catch {
      /* no storage: no hook */
    }
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      man.dispose();
      renderer.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      el.removeChild(renderer.domElement);
      st.current = null;
    };
  }, []);

  // ---- the mannequin's parts, made again when the joints change (the same joints again: kept, and the view too)
  const builtFor = useRef('');
  useEffect(() => {
    const s = st.current;
    if (!s) return;
    const names = props.joints.map((j) => `${j.name}:${j.parent}`).join('|');
    if (names === builtFor.current) return;
    builtFor.current = names;
    s.man.build(props.joints);
    s.framed = false;
  }, [props.joints]);

  /** The grid, rings, outlines and target diamonds in the theme's colours (again when the theme or accent changes). */
  const applyTheme = () => {
    const s = st.current;
    if (!s) return;
    const cs = getComputedStyle(document.documentElement);
    const v = ['--text-2', '--text-3', '--axis-x', '--axis-y', '--axis-z', '--bg-0', '--text-0', '--posing-ik'].map((n) => cs.getPropertyValue(n).trim());
    const key = v.join(',');
    if (key === s.themeKey) return;
    s.themeKey = key;
    const [centre, lines, ax, ay, az, ground, text, ik] = v;
    const old = s.grid;
    s.grid = makeGrid(centre || '#7d828f', lines || '#575b66');
    s.grid.position.copy(old.position);
    s.grid.scale.copy(old.scale);
    s.world.remove(old);
    old.geometry.dispose();
    (old.material as THREE.Material).dispose();
    s.world.add(s.grid);
    [ax || '#ff6b6b', ay || '#5ee08a', az || '#5aa9ff'].forEach((c, k) => ((s.rings.children[k] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(c));
    s.man.setEdgeColours(new THREE.Color(ground || '#111216'), new THREE.Color(text || '#ffffff'));
    s.tcolor.set(ik || '#ff9f2e');
    s.thot.copy(s.tcolor).lerp(new THREE.Color(0xffffff), 0.35);
    for (const m of s.tmeshes) (m.material as THREE.MeshStandardMaterial).emissive.copy(s.tcolor).multiplyScalar(0.18);
  };

  // ---- the IK targets' handles: small diamonds in the target colour (as in the legend)
  useEffect(() => {
    const s = st.current;
    if (!s) return;
    for (const m of s.tmeshes) {
      s.tgroup.remove(m);
      (m.material as THREE.Material).dispose();
      m.geometry.dispose();
    }
    s.tmeshes = (props.targets ?? []).map((_t, k) => {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: s.tcolor, roughness: 0.4, flatShading: true, emissive: s.tcolor.clone().multiplyScalar(0.18) }));
      m.userData.target = k;
      m.castShadow = true;
      s.tgroup.add(m);
      return m;
    });
  }, [props.targets]);

  // ---- placing everything from the joints' positions
  const place = () => {
    const s = st.current;
    if (!s || !s.pos.length) return;
    applyTheme();
    const { joints, picked, modeOf } = live.current;
    const size = s.size;
    const pi = picked ? joints.findIndex((j) => j.name === picked) : -1;
    const also = live.current.also ?? [];
    s.man.also = new Set(also.map((n) => joints.findIndex((j) => j.name === n)).filter((i) => i >= 0));
    s.man.place(s.pos, s.rot, size, pi, (i) => modeOf(joints[i].name), {
      accent: new THREE.Color(css('--accent', '#ff9f43')),
      modes: { fk: new THREE.Color(css('--posing-fk', '#539bf5')), ik: new THREE.Color(css('--posing-ik', '#e3b341')), anim: new THREE.Color(css('--posing-anim', '#8b909c')) },
    });
    // the key light and its shadow follow the figure
    const hips = joints.findIndex((j) => j.name === 'cf_j_hips');
    const c = (hips >= 0 ? s.pos[hips] : s.pos[0]).clone();
    s.world.updateMatrixWorld();
    const cs = c.clone().applyMatrix4(s.world.matrixWorld);
    s.key.target.position.copy(cs);
    s.key.position.copy(cs).add(new THREE.Vector3(size * 1.1, size * 2.2, size * 1.6));
    const sc = s.key.shadow.camera;
    sc.left = sc.bottom = -size * 1.1;
    sc.right = sc.top = size * 1.1;
    sc.near = size * 0.2;
    sc.far = size * 6;
    sc.updateProjectionMatrix();
    // targets of limbs posed by them
    const { targets, targetShown } = live.current;
    s.tmeshes.forEach((m, k) => {
      const t = targets?.[k];
      const p = s.tpos[k];
      m.visible = !!t && !!p && (targetShown?.(t.limb) ?? false);
      if (!m.visible) return;
      m.position.copy(p);
      m.scale.setScalar(size * (k === s.thover ? 0.022 : 0.016));
      (m.material as THREE.MeshStandardMaterial).color.copy(k === s.thover ? s.thot : s.tcolor);
    });
    // rings on the picked joint: its own axes
    s.rings.visible = pi >= 0;
    if (pi >= 0) {
      s.rings.position.copy(s.pos[pi]);
      const q = s.rot[pi];
      // rings sized to the part: small on a finger or toe, a little bigger on a hand or foot, larger on the body
      const fine = /thumb|index|middle|ring|little|toes/.test(picked!);
      const rr = fine ? size * 0.022 : /hand|leg03|foot/.test(picked!) ? size * 0.04 : Math.max(size * 0.07, thickness(picked!) * size * 1.8);
      // ring k turns about axis k: a torus lies in its xy plane (axis z)
      const to = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
      s.rings.children.forEach((ring, k) => {
        ring.quaternion.copy(q).multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), to[k]));
        ring.scale.setScalar(rr);
      });
    }
  };

  // ---- a frame from Studio (or from our own working out)
  const setFrame = (f: FigFrame | null) => {
    const s = st.current;
    if (!s || !f || s.dragging) return;
    s.pos = f.pos.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    s.rot = f.rot.map((q) => new THREE.Quaternion(q[0], q[1], q[2], q[3]));
    s.tpos = (f.targets ?? []).map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    // the figure's size: the longest run of bones, roughly head to foot
    const hips = live.current.joints.findIndex((j) => j.name === 'cf_j_hips');
    const head = live.current.joints.findIndex((j) => j.name === 'cf_j_head');
    if (hips >= 0 && head >= 0 && !s.framed) {
      let chain = 0;
      for (let i = head; i >= 0 && live.current.joints[i].parent >= 0; i = live.current.joints[i].parent) chain += s.pos[i].distanceTo(s.pos[live.current.joints[i].parent]);
      s.size = Math.max(0.2, chain * 2.2); // about the standing height
      s.grid.scale.setScalar(s.size * 1.2);
      s.floor.scale.setScalar(s.size * 1.3);
      frameView(live.current.view.v);
      s.framed = true;
    }
    s.grid.position.set(f.root.pos[0], f.root.pos[1], f.root.pos[2]);
    s.floor.position.set(f.root.pos[0], f.root.pos[1] + 0.0005, f.root.pos[2]);
    place();
  };

  /** Where the camera looks from: in front of the character, beside it, behind or above. */
  const frameView = (v: FigView) => {
    const s = st.current;
    const f = live.current.frame;
    if (!s || !f || !s.pos.length) return;
    // the whole figure in view: the middle of its joints, as far back as it is big
    const box = new THREE.Box3().setFromPoints(s.pos);
    const centre = box.getCenter(new THREE.Vector3());
    const extent = box.getSize(new THREE.Vector3()).length();
    const rq = new THREE.Quaternion(...(f.root.rot as [number, number, number, number]));
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rq);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rq);
    const dir = v === 'front' ? fwd : v === 'back' ? fwd.clone().negate() : v === 'side' ? right : new THREE.Vector3(0, 1, 0);
    const dist = Math.max(s.size * 1.3, extent * 2.05);
    const eye = centre.clone().addScaledVector(dir, dist);
    if (v === 'top') eye.addScaledVector(fwd, dist * 0.02);
    // into the drawn (mirrored) space
    const toScene = (p: THREE.Vector3) => p.clone().applyMatrix4(s.world.matrixWorld);
    s.world.updateMatrixWorld();
    s.controls.target.copy(toScene(centre));
    s.camera.position.copy(toScene(eye));
    s.camera.near = s.size * 0.02;
    s.camera.far = s.size * 60;
    s.camera.updateProjectionMatrix();
    s.controls.update();
  };

  useEffect(() => setFrame(props.frame), [props.frame]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => place(), [props.picked, props.modeOf, props.also]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => frameView(props.view.v), [props.view]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!props.focus) return;
    const i = props.joints.findIndex((j) => j.name === props.focus!.name);
    if (i >= 0) focusJoint(i);
  }, [props.focus]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Glide the camera to a joint, from the side it's looked at now: close for a finger or toe, a little further for a
   * hand, foot or head, further for an arm, leg or the back.
   */
  const focusJoint = (i: number) => {
    const s = st.current;
    if (!s || !s.pos[i]) return;
    const n = live.current.joints[i].name;
    const dist =
      /thumb|index|middle|ring|little|toes\d/.test(n) ? s.size * 0.3
      : /hand|leg03|foot|toes|head/.test(n) ? s.size * 0.4
      : /neck|shoulder/.test(n) ? s.size * 0.55
      : s.size * 0.8;
    s.world.updateMatrixWorld();
    const target = s.pos[i].clone().applyMatrix4(s.world.matrixWorld);
    const dir = new THREE.Vector3().subVectors(s.camera.position, s.controls.target);
    if (dir.lengthSq() < 1e-10) dir.set(0, 0, 1);
    dir.normalize();
    const fromT = s.controls.target.clone(), fromP = s.camera.position.clone();
    const toP = target.clone().addScaledVector(dir, dist);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const t0 = performance.now(), ms = still ? 0 : 320;
    const step = () => {
      const k = ms ? Math.min(1, (performance.now() - t0) / ms) : 1;
      const e = 1 - Math.pow(1 - k, 3); // ease out
      s.controls.target.lerpVectors(fromT, target, e);
      s.camera.position.lerpVectors(fromP, toP, e);
      s.controls.update();
      if (k < 1) requestAnimationFrame(step);
    };
    step();
  };

  // ---- pointer: pick, turn on a ring, reach with a hand or foot
  useEffect(() => {
    const s = st.current;
    const el = host.current;
    if (!s || !el) return;
    const canvas = s.renderer.domElement;
    const ray = new THREE.Raycaster();
    const ndc = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    const screenOf = (worldUnity: THREE.Vector3) => {
      const p = worldUnity.clone().applyMatrix4(s.world.matrixWorld).project(s.camera);
      const r = canvas.getBoundingClientRect();
      return new THREE.Vector2(r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height);
    };
    let job:
      | { kind: 'ring'; i: number; k: number; axis: THREE.Vector3; start: THREE.Quaternion; parent: THREE.Quaternion; c: THREE.Vector2; a0: number; drag: string; moved: boolean }
      | { kind: 'reach'; i: number; limb: 'armL' | 'armR' | 'legL' | 'legR'; plane: THREE.Plane; grab: THREE.Vector3; drag: string; moved: boolean; x0: number; y0: number; pos0: THREE.Vector3[]; rot0: THREE.Quaternion[]; last?: [number, number, number] }
      | { kind: 'target'; k: number; plane: THREE.Plane; grab: THREE.Vector3; drag: string; moved: boolean; x0: number; y0: number }
      | { kind: 'move'; i: number; plane: THREE.Plane; from: THREE.Vector3; drag: string; moved: boolean; x0: number; y0: number; pos0: THREE.Vector3[]; tpos0: THREE.Vector3[] }
      | { kind: 'click'; i: number | null; x0: number; y0: number }
      | null = null;
    let dragN = 0;
    let pending: (() => void) | null = null;
    let raf = 0;
    const later = (f: () => void) => {
      pending = f;
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          const p = pending;
          pending = null;
          p?.();
        });
    };

    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      s.world.updateMatrixWorld();
      ray.setFromCamera(ndc(e), s.camera);
      const { joints, picked } = live.current;
      // a ring of the picked joint first
      if (s.rings.visible) {
        const hit = ray.intersectObjects(s.rings.children, false)[0];
        if (hit && picked) {
          const i = joints.findIndex((j) => j.name === picked);
          const k = hit.object.userData.axis as number;
          const axis = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)][k].applyQuaternion(s.rot[i]);
          const parent = joints[i].parent >= 0 ? s.rot[joints[i].parent].clone() : new THREE.Quaternion();
          const c = screenOf(s.pos[i]);
          job = { kind: 'ring', i, k, axis, start: s.rot[i].clone(), parent, c, a0: Math.atan2(e.clientY - c.y, e.clientX - c.x), drag: `fig-ring-${++dragN}-${Date.now()}`, moved: false };
          hotRing(k);
          canvas.style.cursor = 'grabbing';
          s.controls.enabled = false;
          canvas.setPointerCapture(e.pointerId);
          return;
        }
      }
      // a target handle: drag it
      const th = ray.intersectObjects(s.tmeshes.filter((m) => m.visible), false)[0];
      if (th) {
        const k = th.object.userData.target as number;
        const { plane, at } = planeAt(s.tpos[k], e);
        job = { kind: 'target', k, plane, grab: at.clone().sub(s.tpos[k]), drag: `fig-target-${++dragN}-${Date.now()}`, moved: false, x0: e.clientX, y0: e.clientY };
        s.controls.enabled = false;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      const hit = ray.intersectObjects(s.man.pickables, false)[0];
      let i: number | null = null;
      if (hit) i = s.man.pickOf(hit.object);
      // the hips: drag to move the whole body (a click still picks them)
      if (i != null && i >= 0 && joints[i].name === 'cf_j_hips' && live.current.onMove) {
        const { plane, at } = planeAt(s.pos[i], e);
        job = { kind: 'move', i, plane, from: at, drag: `fig-move-${++dragN}-${Date.now()}`, moved: false, x0: e.clientX, y0: e.clientY, pos0: s.pos.map((v) => v.clone()), tpos0: s.tpos.map((v) => v.clone()) };
        s.controls.enabled = false;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      // a hand or ankle (its ball, the palm or the foot): drag to reach, a click still picks it
      if (i != null && i >= 0 && REACH[joints[i].name]) {
        // a hand or ankle: drag to reach (a click still picks it)
        const camDir = new THREE.Vector3();
        s.camera.getWorldDirection(camDir);
        const inv = s.world.matrixWorld.clone().invert();
        const dirU = camDir.clone().transformDirection(inv);
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(dirU, s.pos[i]);
        const local = ray.ray.clone().applyMatrix4(inv);
        const at = new THREE.Vector3();
        local.intersectPlane(plane, at);
        job = { kind: 'reach', i, limb: REACH[joints[i].name], plane, grab: at.clone().sub(s.pos[i]), drag: `fig-reach-${++dragN}-${Date.now()}`, moved: false, x0: e.clientX, y0: e.clientY, pos0: s.pos.map((v) => v.clone()), rot0: s.rot.map((q) => q.clone()) };
        s.controls.enabled = false;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      job = { kind: 'click', i: i != null && i >= 0 ? i : null, x0: e.clientX, y0: e.clientY };
    };

    /** The plane facing the camera through a point (Unity space), and where the pointer meets it. */
    const planeAt = (p: THREE.Vector3, e: PointerEvent) => {
      s.world.updateMatrixWorld();
      const camDir = new THREE.Vector3();
      s.camera.getWorldDirection(camDir);
      const inv = s.world.matrixWorld.clone().invert();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir.transformDirection(inv), p);
      ray.setFromCamera(ndc(e), s.camera);
      const at = new THREE.Vector3();
      ray.ray.clone().applyMatrix4(inv).intersectPlane(plane, at);
      return { plane, at };
    };
    const onPlane = (plane: THREE.Plane, e: PointerEvent) => {
      s.world.updateMatrixWorld();
      ray.setFromCamera(ndc(e), s.camera);
      const at = new THREE.Vector3();
      return ray.ray.clone().applyMatrix4(s.world.matrixWorld.clone().invert()).intersectPlane(plane, at) ? at : null;
    };

    /** Everything from joint i down turned by q about a pivot (the figure working ahead of Studio). */
    const turnBelow = (i: number, q: THREE.Quaternion, pivot: THREE.Vector3) => {
      const { joints } = live.current;
      const under = (k: number) => {
        for (let p = k; p >= 0; p = joints[p].parent) if (p === i) return true;
        return false;
      };
      joints.forEach((_, k) => {
        if (!under(k)) return;
        s.pos[k] = s.pos[k].clone().sub(pivot).applyQuaternion(q).add(pivot);
        s.rot[k] = q.clone().multiply(s.rot[k]);
      });
    };

    /** Reaching, worked out in the figure the way the bridge does it (so the limb follows the pointer at once). */
    const reachHere = (j: { limb: string; pos0: THREE.Vector3[]; rot0: THREE.Quaternion[] }, goal: THREE.Vector3) => {
      const { joints, frame } = live.current;
      const idx = (CHAIN[j.limb] ?? []).map((n) => joints.findIndex((x) => x.name === n));
      if (idx.length < 3 || idx.some((x) => x < 0)) return;
      s.pos = j.pos0.map((v) => v.clone());
      s.rot = j.rot0.map((q) => q.clone());
      const [r, m, e] = idx;
      const R0 = s.pos[r].clone(), M0 = s.pos[m].clone(), E0 = s.pos[e].clone();
      const La = M0.distanceTo(R0), Lb = E0.distanceTo(M0);
      const to = goal.clone().sub(R0);
      const dist = to.length();
      if (dist < 1e-6 || La < 1e-6 || Lb < 1e-6) return;
      const reach = THREE.MathUtils.clamp(dist, Math.abs(La - Lb) + 1e-4, La + Lb - 1e-4);
      const u = to.divideScalar(dist);
      const flat = (v: THREE.Vector3) => v.clone().sub(u.clone().multiplyScalar(v.dot(u)));
      let side = flat(M0.clone().sub(R0));
      if (side.lengthSq() < La * La * 4e-4) {
        const rq = frame ? new THREE.Quaternion(...(frame.root.rot as [number, number, number, number])) : new THREE.Quaternion();
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rq);
        side = flat(j.limb.startsWith('leg') ? fwd : fwd.negate());
      }
      if (side.lengthSq() < 1e-12) return;
      const perp = side.normalize();
      const ca = THREE.MathUtils.clamp((La * La + reach * reach - Lb * Lb) / (2 * La * reach), -1, 1);
      const newM = R0.clone().addScaledVector(u, La * ca).addScaledVector(perp, La * Math.sqrt(Math.max(0, 1 - ca * ca)));
      const newE = R0.clone().addScaledVector(u, reach);
      turnBelow(r, new THREE.Quaternion().setFromUnitVectors(M0.clone().sub(R0).normalize(), newM.clone().sub(R0).normalize()), R0);
      turnBelow(m, new THREE.Quaternion().setFromUnitVectors(s.pos[e].clone().sub(s.pos[m]).normalize(), newE.clone().sub(s.pos[m]).normalize()), s.pos[m].clone());
      // the hand or foot keeps its angle in the world
      turnBelow(e, j.rot0[e].clone().multiply(s.rot[e].clone().invert()), s.pos[e].clone());
      place();
    };

    // ---- hover: what's under the pointer lights up, a label names it, the pointer says it can be clicked or dragged
    const tip = document.createElement('div');
    tip.className = 'pe-tip';
    el.appendChild(tip);
    const showTip = (text: string | null, e?: PointerEvent) => {
      if (!text || !e) {
        tip.style.opacity = '0';
        return;
      }
      const r = el.getBoundingClientRect();
      tip.textContent = text;
      tip.style.opacity = '1';
      tip.style.transform = `translate(${Math.round(e.clientX - r.left + 14)}px, ${Math.round(e.clientY - r.top + 16)}px)`;
    };
    const ringMats = s.rings.children.map((m) => (m as THREE.Mesh).material as THREE.MeshBasicMaterial);
    const hotRing = (k: number) => ringMats.forEach((m, i) => (m.opacity = k < 0 ? 0.9 : i === k ? 1 : 0.28));
    let hovered = -1;
    let hoverRing = -1;
    const hover = (e: PointerEvent) => {
      const { joints, picked, labelOf, ringLabel } = live.current;
      const r = canvas.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      let joint = -1, ring = -1, target = -1;
      if (inside) {
        s.world.updateMatrixWorld();
        ray.setFromCamera(ndc(e), s.camera);
        if (s.rings.visible && picked) {
          const h = ray.intersectObjects(s.rings.children, false)[0];
          if (h) ring = h.object.userData.axis as number;
        }
        if (ring < 0) {
          const th = ray.intersectObjects(s.tmeshes.filter((m) => m.visible), false)[0];
          if (th) target = th.object.userData.target as number;
        }
        if (ring < 0 && target < 0) {
          const h = ray.intersectObjects(s.man.pickables, false)[0];
          if (h) joint = s.man.pickOf(h.object);
        }
      }
      if (target !== s.thover) {
        s.thover = target;
        place();
      }
      if (ring !== hoverRing) {
        hoverRing = ring;
        hotRing(ring);
      }
      if (joint !== hovered) {
        hovered = joint;
        s.man.hover = joint;
        place();
      }
      canvas.style.cursor = ring >= 0 || target >= 0 ? 'grab' : joint >= 0 ? (joints[joint].name === 'cf_j_hips' ? 'move' : 'pointer') : '';
      if (ring >= 0 && picked) showTip(`${ringLabel?.(picked, ring) ?? ['X', 'Y', 'Z'][ring]} — drag around the ring`, e);
      else if (target >= 0) showTip(`${live.current.targets?.[target]?.label ?? 'Target'} — drag to move the target`, e);
      else if (joint >= 0) {
        const n = joints[joint].name;
        const name = labelOf?.(n) ?? n;
        showTip(REACH[n] ? `${name} — click to pick, drag to reach` : n === 'cf_j_hips' && live.current.onMove ? `${name} — click to pick, drag to move the body` : name, e);
      } else showTip(null);
    };
    const leave = () => {
      if (job) return;
      showTip(null);
      if (hovered >= 0 || hoverRing >= 0) {
        hovered = hoverRing = -1;
        s.man.hover = -1;
        hotRing(-1);
        place();
      }
    };

    const move = (e: PointerEvent) => {
      if (!job) return hover(e);
      if (job.kind !== 'click') s.dragging = true;
      if (job.kind === 'ring') {
        const j = job;
        const a = Math.atan2(e.clientY - j.c.y, e.clientX - j.c.x);
        let d = a - j.a0;
        // which way round the ring turns on screen depends on whether its axis points at the camera
        s.world.updateMatrixWorld();
        const axisScene = j.axis.clone().transformDirection(s.world.matrixWorld);
        const toCam = new THREE.Vector3().subVectors(s.camera.position, s.rings.position.clone().applyMatrix4(s.world.matrixWorld)).normalize();
        if (axisScene.dot(toCam) < 0) d = -d;
        // the world is mirrored for drawing: screen turns flip
        d = -d;
        if (e.shiftKey) d *= 0.25;
        const q = new THREE.Quaternion().setFromAxisAngle(j.axis, d).multiply(j.start);
        const local = j.parent.clone().invert().multiply(q);
        const eu = new THREE.Euler().setFromQuaternion(local, 'YXZ');
        const deg = (r: number) => Math.round(THREE.MathUtils.radToDeg(r) * 100) / 100;
        j.moved = true;
        // the figure at once, then Studio; the label says how far
        solveFrom(j.i, q);
        const turned = Math.round(THREE.MathUtils.radToDeg(d) * 10) / 10;
        const name = live.current.joints[j.i].name;
        showTip(`${live.current.ringLabel?.(name, j.k) ?? ['X', 'Y', 'Z'][j.k]} ${turned >= 0 ? '+' : ''}${turned}°`, e);
        const euler: [number, number, number] = [deg(eu.x), deg(eu.y), deg(eu.z)];
        later(() => live.current.onRotate(live.current.joints[j.i].name, euler, j.drag, false));
        return;
      }
      if (job.kind === 'reach') {
        const j = job;
        if (!j.moved && Math.hypot(e.clientX - j.x0, e.clientY - j.y0) < 3) return;
        j.moved = true;
        s.world.updateMatrixWorld();
        ray.setFromCamera(ndc(e), s.camera);
        const inv = s.world.matrixWorld.clone().invert();
        const local = ray.ray.clone().applyMatrix4(inv);
        const at = new THREE.Vector3();
        if (!local.intersectPlane(j.plane, at)) return;
        const to = at.sub(j.grab);
        reachHere(j, to);
        const p: [number, number, number] = [to.x, to.y, to.z];
        j.last = p;
        later(() => live.current.onReach(j.limb, p, j.drag, false));
        return;
      }
      if (job.kind === 'target') {
        const j = job;
        if (!j.moved && Math.hypot(e.clientX - j.x0, e.clientY - j.y0) < 3) return;
        j.moved = true;
        const at = onPlane(j.plane, e);
        if (!at) return;
        const to = at.sub(j.grab);
        s.tpos[j.k] = to.clone();
        place();
        const p: [number, number, number] = [to.x, to.y, to.z];
        const index = live.current.targets?.[j.k]?.index ?? -1;
        if (index >= 0) later(() => live.current.onTarget?.(index, p, j.drag, false));
        return;
      }
      if (job.kind === 'move') {
        const j = job;
        if (!j.moved && Math.hypot(e.clientX - j.x0, e.clientY - j.y0) < 3) return;
        j.moved = true;
        const at = onPlane(j.plane, e);
        if (!at) return;
        const by = at.sub(j.from);
        s.pos = j.pos0.map((v) => v.clone().add(by));
        s.tpos = j.tpos0.map((v) => v.clone().add(by));
        place();
        const b: [number, number, number] = [by.x, by.y, by.z];
        showTip('Moving the body', e);
        later(() => live.current.onMove?.(b, j.drag, false));
      }
    };

    const up = (e: PointerEvent) => {
      const j = job;
      job = null;
      // a move still waiting for the next frame is dropped: the release below sends the final value, and a late
      // "not done yet" after it would open the finished drag's undo step again
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      pending = null;
      s.controls.enabled = true;
      if (s.dragging) {
        s.dragging = false;
        // Studio's latest frame after it has caught up with the end of the drag
        window.setTimeout(() => setFrame(live.current.frame), 250);
      }
      // back to plain hover (the label, the lit part under the pointer)
      window.setTimeout(() => hover(e), 0);
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        /* not captured */
      }
      if (!j) return;
      const { joints } = live.current;
      if (j.kind === 'ring') {
        if (j.moved) {
          const local = j.parent.clone().invert().multiply(s.rot[j.i]);
          const eu = new THREE.Euler().setFromQuaternion(local, 'YXZ');
          const deg = (r: number) => Math.round(THREE.MathUtils.radToDeg(r) * 100) / 100;
          live.current.onRotate(joints[j.i].name, [deg(eu.x), deg(eu.y), deg(eu.z)], j.drag, true);
        }
        return;
      }
      if (j.kind === 'reach') {
        if (j.moved) {
          ray.setFromCamera(ndc(e), s.camera);
          const inv = s.world.matrixWorld.clone().invert();
          const at = new THREE.Vector3();
          if (ray.ray.clone().applyMatrix4(inv).intersectPlane(j.plane, at)) {
            const to = at.sub(j.grab);
            live.current.onReach(j.limb, [to.x, to.y, to.z], j.drag, true);
          } else if (j.last) live.current.onReach(j.limb, j.last, j.drag, true);
        } else live.current.onPick(joints[j.i].name, e.ctrlKey || e.shiftKey);
        return;
      }
      if (j.kind === 'target') {
        const index = live.current.targets?.[j.k]?.index ?? -1;
        if (j.moved && index >= 0) {
          const p = s.tpos[j.k];
          live.current.onTarget?.(index, [p.x, p.y, p.z], j.drag, true);
        }
        return;
      }
      if (j.kind === 'move') {
        if (j.moved) {
          const by = s.pos[j.i].clone().sub(j.pos0[j.i]);
          live.current.onMove?.([by.x, by.y, by.z], j.drag, true);
        } else live.current.onPick(joints[j.i].name, e.ctrlKey || e.shiftKey);
        return;
      }
      // a click (not an orbit): pick what's under it, or nothing
      if (Math.hypot(e.clientX - j.x0, e.clientY - j.y0) < 4) live.current.onPick(j.i != null ? joints[j.i].name : null, e.ctrlKey || e.shiftKey);
    };

    /** A joint turned in the figure: it and everything below it move with it (until Studio's frame comes). */
    const solveFrom = (i: number, q: THREE.Quaternion) => {
      const { joints } = live.current;
      const old = s.rot[i].clone();
      const delta = q.clone().multiply(old.clone().invert());
      const pivot = s.pos[i].clone();
      s.rot[i] = q;
      const below = (k: number): boolean => {
        for (let p = joints[k].parent; p >= 0; p = joints[p].parent) if (p === i) return true;
        return false;
      };
      joints.forEach((_, k) => {
        if (!below(k)) return;
        s.pos[k] = s.pos[k].clone().sub(pivot).applyQuaternion(delta).add(pivot);
        s.rot[k] = delta.clone().multiply(s.rot[k]);
      });
      place();
    };

    // double-click a part: bring it into view
    const dbl = (e: MouseEvent) => {
      s.world.updateMatrixWorld();
      const r = canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), s.camera);
      const h = ray.intersectObjects(s.man.pickables, false)[0];
      if (h) focusJoint(s.man.pickOf(h.object));
    };
    canvas.addEventListener('dblclick', dbl);
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointerleave', leave);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointercancel', up);
      tip.remove();
      canvas.removeEventListener('dblclick', dbl);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      cancelAnimationFrame(raf);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={host} className="pose-figure" />;
}
