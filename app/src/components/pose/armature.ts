import * as THREE from 'three';

/**
 * The pose editor's stand-in: the character's skeleton as a clean armature, the way 3D programs draw one — each bone a
 * slim diamond from its joint to the next (wide near the joint it turns about, tapering to a point), crisp edges, a
 * small dot on every joint. Bones are tinted by how their part is posed; the picked one takes the accent colour.
 * End bones (head, toes, finger tips) point on from their joint so every joint has a bone to grab. Unity's space.
 */

export type ArmatureMode = 'fk' | 'ik' | 'anim';

/** A diamond bone along +y from 0 to 1: a point at the joint, a square a little way along, a point at the end. */
function boneGeometry(): THREE.BufferGeometry {
  const w = 0.065, at = 0.12;
  const v = [
    [0, 0, 0],
    [w, at, w],
    [w, at, -w],
    [-w, at, -w],
    [-w, at, w],
    [0, 1, 0],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4],
    [5, 1, 2], [5, 2, 3], [5, 3, 4], [5, 4, 1],
  ];
  const pos: number[] = [];
  for (const f of faces) for (const i of f) pos.push(...v[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
/** A toe of either kind: the ball of the foot (cf_j_toes_L) or a separate toe some bodies have (cf_j_toes0_L, cf_j_toes10_L…). */
const TOE = /^cf_j_toes\d*_([LR])$/;

interface Bone {
  mesh: THREE.Mesh;
  edges: THREE.LineSegments;
  pick: number;
  /** where the bone ends: another joint, or a direction from this one */
  to: (P: THREE.Vector3[], R: THREE.Quaternion[], S: number) => THREE.Vector3 | null;
  from: number;
}

export class Armature {
  readonly group = new THREE.Group();
  private bones: Bone[] = [];
  private dots: { mesh: THREE.Mesh; joint: number; parent: number; small?: boolean }[] = [];
  private geo = boneGeometry();
  private edgeGeo = new THREE.EdgesGeometry(this.geo);
  private dotGeo = new THREE.SphereGeometry(1, 16, 10);
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private edgeMat = new THREE.LineBasicMaterial({ color: 0x1c1f26, transparent: true, opacity: 0.4 });
  private edgePicked = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });

  /** The parts' outlines in the theme's colours: plain (the stage's ground) and picked or lit (its text). */
  setEdgeColours(plain: THREE.Color, lit: THREE.Color) {
    this.edgeMat.color.copy(plain);
    this.edgePicked.color.copy(lit);
  }

  get pickables(): THREE.Object3D[] {
    // only what's shown (a hidden dot sits on its parent's and would steal its clicks)
    return [...this.dots.map((d) => d.mesh), ...this.bones.map((b) => b.mesh)].filter((m) => m.visible);
  }
  pickOf(o: THREE.Object3D): number {
    const d = this.dots.find((x) => x.mesh === o);
    if (d) return d.joint;
    return this.bones.find((b) => b.mesh === o)?.pick ?? -1;
  }

  private mat(key: string) {
    let m = this.mats.get(key);
    if (!m) this.mats.set(key, (m = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.55, metalness: 0.05 })));
    return m;
  }

  build(joints: { name: string; parent: number }[]) {
    for (const b of this.bones) this.group.remove(b.mesh, b.edges);
    for (const d of this.dots) this.group.remove(d.mesh);
    this.bones = [];
    this.dots = [];
    const at = new Map(joints.map((j, i) => [j.name, i]));
    const kids = joints.map(() => [] as number[]);
    joints.forEach((j, i) => j.parent >= 0 && kids[j.parent].push(i));
    const add = (from: number, pick: number, to: Bone['to']) => {
      const mesh = new THREE.Mesh(this.geo, this.mat('anim'));
      mesh.castShadow = true;
      const edges = new THREE.LineSegments(this.edgeGeo, this.edgeMat);
      this.group.add(mesh, edges);
      this.bones.push({ mesh, edges, pick, from, to });
    };
    // feet with separate toes fan from the foot joint like a hand from the wrist: a bone from it to each toe's base
    // (from the ball of the foot they'd run sideways, a star), and none from it to the ball itself
    const toeBase = /^cf_j_toes\d_([LR])$/;
    const fanned = new Set<number>();
    joints.forEach((j) => {
      const m = toeBase.exec(j.name);
      if (m) fanned.add(at.get(`cf_j_toes_${m[1]}`) ?? -1);
    });
    // a bone from each joint to each of its child joints
    joints.forEach((j, i) => {
      if (j.parent < 0) return;
      const p = j.parent;
      if (fanned.has(i)) return; // the ball of the foot: the fan covers it
      const m = toeBase.exec(j.name);
      if (m && fanned.has(p)) {
        // from the foot joint (the heel, where the toes hang from), else the ankle
        const from = at.get(`cf_j_foot_${m[1]}`) ?? at.get(`cf_j_leg03_${m[1]}`) ?? -1;
        if (from >= 0) {
          add(from, p, (P) => P[i]);
          return;
        }
      }
      add(p, p, (P) => P[i]);
    });
    // end bones: on from a joint with no child
    joints.forEach((j, i) => {
      if (kids[i].length) return;
      const p = j.parent;
      const toe = TOE.exec(j.name);
      if (j.name === 'cf_j_head') add(i, i, (P, R, S) => P[i].clone().add(new THREE.Vector3(0, S * 0.12, S * 0.01).applyQuaternion(R[i])));
      else if (toe && /^cf_j_toes\d0_/.test(j.name) && p >= 0) {
        // a toe's tip piece: on along its own toe, like a fingertip
        add(i, i, (P) => P[i].clone().add(tmp.subVectors(P[i], P[p]).multiplyScalar(0.75)));
      } else if (toe) {
        // a toe in one piece (big, little) or the ball of the foot: the way the toes really point — the middle toe's
        // own direction (base to tip), else the second or fourth toe's, else from the ankle along the foot
        const sd = toe[1];
        const pairs = [2, 1, 3].map((k) => [at.get(`cf_j_toes${k}_${sd}`) ?? -1, at.get(`cf_j_toes${k}0_${sd}`) ?? -1]).filter(([x, y]) => x >= 0 && y >= 0);
        const ankle = at.get(`cf_j_leg03_${sd}`) ?? -1;
        const ball = at.get(`cf_j_toes_${sd}`) ?? -1;
        const whole = j.name === `cf_j_toes_${sd}`;
        add(i, i, (P, _R, S) => {
          let dir: THREE.Vector3 | null = null, len = S * 0.03;
          if (pairs.length) {
            const [x, y] = pairs[0];
            dir = new THREE.Vector3().subVectors(P[y], P[x]);
            len = dir.length() * (whole ? 2.2 : 1.5);
          } else if (ankle >= 0 && ball >= 0) {
            dir = new THREE.Vector3().subVectors(P[ball], P[ankle]);
            dir.y *= 0.3;
          } else if (p >= 0) dir = new THREE.Vector3().subVectors(P[i], P[p]);
          if (!dir || dir.lengthSq() < 1e-12) return null;
          return P[i].clone().add(dir.normalize().multiplyScalar(len));
        });
      } else if (p >= 0) add(i, i, (P) => P[i].clone().add(tmp.subVectors(P[i], P[p]).multiplyScalar(0.75)));
    });
    // a dot on every joint (what's easiest to click)
    joints.forEach((j, i) => {
      const mesh = new THREE.Mesh(this.dotGeo, this.mat('dot'));
      this.group.add(mesh);
      this.dots.push({ mesh, joint: i, parent: j.parent, small: /thumb|index|middle|ring|little/.test(j.name) || TOE.test(j.name) });
    });
  }

  /** The joint under the pointer (-1: none): its bones and dot light up so it's clear what a click picks. */
  hover = -1;

  /** Joints turned along with the picked one (several picked): a lighter accent. */
  also = new Set<number>();

  place(P: THREE.Vector3[], R: THREE.Quaternion[], S: number, picked: number, modeOf: (i: number) => ArmatureMode, colors: { accent: THREE.Color; modes: Record<ArmatureMode, THREE.Color> }) {
    const base = new THREE.Color(0xc4c9d4);
    for (const k of ['fk', 'ik', 'anim'] as ArmatureMode[]) this.mat(k).color.copy(base).lerp(colors.modes[k], k === 'anim' ? 0 : 0.32);
    this.mat('picked').color.copy(colors.accent);
    this.mat('picked').emissive.copy(colors.accent).multiplyScalar(0.25);
    this.mat('hover').color.copy(base).lerp(colors.accent, 0.45).offsetHSL(0, 0, 0.08);
    this.mat('hover').emissive.copy(colors.accent).multiplyScalar(0.18);
    this.mat('also').color.copy(base).lerp(colors.accent, 0.7);
    this.mat('also').emissive.copy(colors.accent).multiplyScalar(0.12);
    this.mat('dot').color.set(0xe8eaf0);
    this.mat('dotPicked').color.copy(colors.accent).lerp(new THREE.Color(0xffffff), 0.25);
    for (const b of this.bones) {
      const a = P[b.from];
      const end = a ? b.to(P, R, S) : null;
      if (!a || !end) {
        b.mesh.visible = b.edges.visible = false;
        continue;
      }
      tmp.subVectors(end, a);
      const len = tmp.length();
      // a joint almost on its parent (the ankle's foot joint) gets no stub
      b.mesh.visible = b.edges.visible = len > S * 0.012;
      if (!b.mesh.visible) continue;
      b.mesh.position.copy(a);
      b.mesh.quaternion.setFromUnitVectors(UP, tmp.normalize());
      // as wide as a tenth of its length (the diamond's own shape), kept slender on long bones and visible on short ones
      const wide = Math.min(Math.max(len, S * 0.06), S * 0.26);
      b.mesh.scale.set(wide, len, wide);
      b.edges.position.copy(b.mesh.position);
      b.edges.quaternion.copy(b.mesh.quaternion);
      b.edges.scale.copy(b.mesh.scale);
      const on = b.pick === picked;
      b.mesh.material = on ? this.mat('picked') : b.pick === this.hover ? this.mat('hover') : this.also.has(b.pick) ? this.mat('also') : this.mat(modeOf(b.pick));
      b.edges.material = on || b.pick === this.hover || this.also.has(b.pick) ? this.edgePicked : this.edgeMat;
    }
    for (const d of this.dots) {
      const p = P[d.joint];
      const par = d.parent;
      // a joint almost on its parent shows the parent's dot only (it's still in the list), unless it's the one picked
      const hot = d.joint === this.hover;
      d.mesh.visible = !!p && (d.joint === picked || hot || par < 0 || !P[par] || p.distanceTo(P[par]) > S * 0.012);
      if (!d.mesh.visible) continue;
      d.mesh.position.copy(p);
      d.mesh.scale.setScalar(S * (d.joint === picked ? 0.011 : hot ? (d.small ? 0.0065 : 0.0105) : d.small ? 0.0042 : 0.0075));
      d.mesh.material = d.joint === picked || this.also.has(d.joint) ? this.mat('dotPicked') : hot ? this.mat('hover') : this.mat('dot');
    }
  }

  dispose() {
    this.geo.dispose();
    this.edgeGeo.dispose();
    this.dotGeo.dispose();
    this.mats.forEach((m) => m.dispose());
    this.edgeMat.dispose();
    this.edgePicked.dispose();
  }
}
