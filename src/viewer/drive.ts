import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DriveModel } from '../drive/model';
import { loopPoint, poseRig, type DrivePart } from '../drive/rig';
import { DriveSim, IDLE, type DriveInput } from '../drive/sim';
import { Terrain, rng, type Station, type Surface } from '../drive/terrain';
import { fill, h, svgEl } from '../ui/dom';
import { icon } from '../ui/icons';
import type { Viewer } from './viewer';

/** The test drive on the stage: the proving ground, the vehicle on it, keys, camera and the driver's panel. */

type Pressed = Set<string>;

const canvas = (w: number, hgt: number, draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hgt;
  draw(c.getContext('2d')!);
  return c;
};

function texture(c: HTMLCanvasElement, repeat = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Speckled fill: `n` dots of `size` px around the base colour. */
function speckle(g: CanvasRenderingContext2D, w: number, base: string, dots: string[], n: number, size: number, seed: number) {
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, w, w);
  for (let i = 0; i < n; i++) {
    g.fillStyle = dots[Math.floor(r() * dots.length)];
    g.fillRect(r() * w, r() * w, size * (0.5 + r()), size * (0.5 + r()));
  }
}

const FONT = "'DIN Alternate', Bahnschrift, 'D-DIN', 'Arial Narrow', sans-serif";
const MAT = '#17392f';
const SNOW = '#c3d0da';

/** Side of a ground texture's square, mm. */
const TILE: Record<Surface, number> = { floor: 500, snow: 500, wood: 420, stone: 240, sand: 260, carpet: 200, ice: 500, bottom: 200 };

function groundTexture(s: Surface): THREE.CanvasTexture {
  return texture(canvas(512, 512, (g) => {
    const W = 512;
    const lines = (step: number, color: string, w: number) => {
      g.strokeStyle = color;
      g.lineWidth = w;
      g.beginPath();
      for (let i = 0; i <= W + 1; i += step) {
        g.moveTo(i, 0);
        g.lineTo(i, W);
        g.moveTo(0, i);
        g.lineTo(W, i);
      }
      g.stroke();
    };
    switch (s) {
      case 'floor': // the cutting mat of the stage: 10 mm squares, every 100 mm a line
        g.fillStyle = '#0c3326';
        g.fillRect(0, 0, W, W);
        lines(W / 50, 'rgb(110 180 155 / 0.09)', 1);
        lines(W / 5, 'rgb(130 200 172 / 0.26)', 1.6);
        break;
      case 'snow': speckle(g, W, '#dfe7ec', ['#d3dde4', '#edf2f5', '#cbd7df', '#f6f9fa'], 2600, 7, 29); break;
      case 'wood': {
        speckle(g, W, '#c39a66', ['#b98f5b', '#caa371', '#bd9460'], 900, 7, 3);
        const r = rng(5);
        for (let i = 0; i < 90; i++) {
          g.strokeStyle = `rgb(110 72 34 / ${0.05 + 0.13 * r()})`;
          g.lineWidth = 0.6 + 1.6 * r();
          const y = r() * W, a = 5 * r();
          g.beginPath();
          for (let x = 0; x <= W; x += 32) g.lineTo(x, y + a * Math.sin((x / W) * 2 * Math.PI + i));
          g.stroke();
        }
        break;
      }
      case 'stone': speckle(g, W, '#7d8079', ['#6a6d68', '#8e918a', '#74736b', '#9a9b92'], 2600, 6, 11); break;
      case 'sand': speckle(g, W, '#d8bd86', ['#caae76', '#e4cc99', '#c2a56c', '#e9d5a8'], 9000, 2.4, 13); break;
      case 'carpet': speckle(g, W, '#7a2f36', ['#8b3a41', '#6a262c', '#93434a'], 5000, 4, 17); break;
      case 'ice': {
        speckle(g, W, '#bfe2ee', ['#b3d9e8', '#cdeaf3'], 700, 16, 19);
        const r = rng(23);
        g.strokeStyle = 'rgb(255 255 255 / 0.7)';
        for (let i = 0; i < 22; i++) {
          g.beginPath();
          let x = r() * W, y = r() * W;
          g.moveTo(x, y);
          for (let k = 0; k < 5; k++) g.lineTo((x += (r() - 0.5) * 120), (y += (r() - 0.5) * 120));
          g.stroke();
        }
        break;
      }
      case 'bottom':
        g.fillStyle = '#4f97a8';
        g.fillRect(0, 0, W, W);
        lines(W / 4, '#cfe9ee', 5);
        break;
    }
  }));
}

const E = 0.02; // half the thickness of a vertical face

/** Mesh lines along one side of a station: its breaks doubled so that jumps stay upright, and steps between them. */
function meshLines(cuts: number[], a: number, b: number, step: number): number[] {
  const at = [...new Set([a, ...cuts.filter((c) => c > a + 0.5 && c < b - 0.5), b].map((v) => Math.round(v * 1000) / 1000))].sort((p, q) => p - q);
  const out: number[] = [];
  at.forEach((c, i) => {
    out.push(c - E, c + E);
    const next = at[i + 1];
    if (!step || next === undefined) return;
    const n = Math.ceil((next - c) / step);
    for (let k = 1; k < n; k++) out.push(c + ((next - c) * k) / n);
  });
  return out;
}

/** One station's surface in its own frame (u, v, up), exactly the heights the physics feels. */
function stationGeometry(s: Station): { geo: THREE.BufferGeometry; us: number[]; vs: number[] } {
  const us = meshLines(s.cutsU, 0, s.len, s.du), vs = meshLines(s.cutsV, -s.wid / 2, s.wid / 2, s.dv);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const tile = TILE[s.surface];
  for (const u of us) for (const v of vs) {
    const z = u < 0 || u > s.len || Math.abs(v) > s.wid / 2 ? 0 : s.h(u, v);
    pos.push(u, v, z);
    uv.push((u + z) / tile, (v + z) / tile);
  }
  const n = vs.length;
  for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < n - 1; j++) {
    const a = i * n + j;
    idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return { geo, us, vs };
}

/** A painted text lying on the floor, read by whoever drives along +u. */
function floorText(text: string, size: number, color: string): THREE.Mesh {
  const c = canvas(256, 128, (g) => {
    g.fillStyle = color;
    g.font = `700 104px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 128, 70, 250);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size * 1.6), new THREE.MeshBasicMaterial({ map: texture(c, false), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.z = -Math.PI / 2; // its top points along +u
  return m;
}

function sign(n: number, title: string): THREE.Group {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 150, 10), new THREE.MeshStandardMaterial({ color: 0xd8dde3, roughness: 0.5 }));
  post.rotation.x = Math.PI / 2;
  post.position.z = 75;
  post.castShadow = true;
  const px = 96;
  let w = 0;
  const c = canvas(1024, px, (q) => {
    q.font = `700 58px ${FONT}`;
    w = Math.min(1000, 96 + 30 + q.measureText(title).width + 34);
    q.fillStyle = '#0e241f';
    q.beginPath();
    q.roundRect(2, 2, w - 4, px - 4, 16);
    q.fill();
    q.strokeStyle = '#f3d462';
    q.lineWidth = 4;
    q.stroke();
    q.fillStyle = '#f3d462';
    q.beginPath();
    q.roundRect(2, 2, 92, px - 4, 16);
    q.fill();
    q.textBaseline = 'middle';
    q.textAlign = 'center';
    q.fillStyle = '#1a2a12';
    q.fillText(String(n), 48, px / 2 + 4);
    q.textAlign = 'left';
    q.fillStyle = '#eaf2ed';
    q.fillText(title, 118, px / 2 + 4);
  });
  const t = texture(c, false);
  t.repeat.set(w / 1024, 1);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, toneMapped: false }));
  s.scale.set((46 * w) / px, 46, 1);
  s.position.z = 170;
  g.add(post, s);
  return g;
}

/** Small things thrown about: sand from the wheels, drops of water. */
class Spray {
  readonly mesh: THREE.InstancedMesh;
  private readonly n = 220;
  private next = 0;
  private live = 0;
  private readonly p = new Float32Array(this.n * 7); // place, speed, time left
  private readonly m = new THREE.Matrix4();
  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.7, 0), new THREE.MeshStandardMaterial({ roughness: 0.6 }), this.n);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < this.n; i++) {
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, new THREE.Color(0xffffff));
    }
  }

  add(at: number[], v: number[], color: THREE.Color) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.p.set([...at, ...v, 0.7], i * 7);
    this.mesh.setColorAt(i, color);
    this.mesh.instanceColor!.needsUpdate = true;
    this.live = 1;
  }

  move(dt: number) {
    if (this.live <= 0) return;
    this.live -= dt;
    for (let i = 0; i < this.n; i++) {
      const o = i * 7;
      if (this.p[o + 6] <= 0) continue;
      this.p[o + 6] -= dt;
      this.p[o + 5] -= 9810 * dt;
      for (let k = 0; k < 3; k++) this.p[o + k] += this.p[o + 3 + k] * dt;
      const s = this.p[o + 6] > 0 ? Math.min(1, this.p[o + 6] * 3) : 0;
      this.mesh.setMatrixAt(i, this.m.makeScale(s, s, s).setPosition(this.p[o], this.p[o + 1], this.p[o + 2]));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** The proving ground as three.js objects (Z-up, turned with its group). */
/** Pressed snow behind the wheels, tracks and screws: the last stretch of it. */
class Trail {
  readonly mesh: THREE.InstancedMesh;
  private readonly n = 2400;
  private next = 0;
  private readonly was: { x: number; y: number; a: number }[] = [];
  private readonly d = new THREE.Object3D();

  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x8397a6, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), this.n);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
  }

  /** Roller `i` stands at (x, y), pressing a patch of 2·long × 2·wide along `a`. */
  press(i: number, x: number, y: number, a: number, long: number, wide: number) {
    const w = this.was[i];
    if (w && Math.hypot(x - w.x, y - w.y) < Math.min(long, wide) && Math.abs(Math.sin((a - w.a) / 2)) * 2 * Math.max(long, wide) < Math.min(long, wide)) return;
    this.was[i] = { x, y, a };
    this.d.position.set(x, y, 0.4);
    this.d.rotation.z = a;
    this.d.scale.set(2 * long, 2 * wide, 1);
    this.d.updateMatrix();
    this.mesh.setMatrixAt(this.next, this.d.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.next = (this.next + 1) % this.n;
    this.mesh.count = Math.max(this.mesh.count, this.next || this.n);
  }

  clear() {
    this.mesh.count = this.next = this.was.length = 0;
  }
}

class GroundView {
  readonly group = new THREE.Group();
  private readonly floor: THREE.Mesh;
  private sand: { s: Station; mesh: THREE.Mesh; us: number[]; vs: number[]; dirty: boolean } | null = null;
  private water: { mesh: THREE.Mesh; base: Float32Array } | null = null;
  private readonly signs: THREE.Group[] = [];
  readonly spray = new Spray();
  readonly trail = new Trail();
  private readonly marks: THREE.MeshBasicMaterial[] = [];
  /** everything that is bare field: it changes with the season */
  private readonly field: THREE.MeshStandardMaterial[] = [];
  private readonly fieldMaps: Record<Terrain['field'], THREE.Texture>;

  constructor(ground: Terrain) {
    this.group.rotation.x = -Math.PI / 2;
    // the floor goes on for ever: a sheet that follows the vehicle, with holes where the stations lie
    this.fieldMaps = { floor: groundTexture('floor'), snow: groundTexture('snow') };
    const size = 40000;
    const mat = new THREE.MeshStandardMaterial({ map: this.fieldMaps.floor, roughness: 0.94 });
    const rects = ground.stations.map((s) => {
      const a = Terrain.world(s, 0, -s.wid / 2), b = Terrain.world(s, s.len, s.wid / 2);
      return new THREE.Vector4(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.holes = { value: rects };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <project_vertex>', '#include <project_vertex>\nvAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vAt;\nuniform vec4 holes[${rects.length}];`)
        .replace('void main() {', `void main() {\nfor (int i = 0; i < ${rects.length}; i++) { vec4 r = holes[i]; if (vAt.x > r.x && vAt.x < r.z && -vAt.z > r.y && -vAt.z < r.w) discard; }`);
    };
    this.field.push(mat);
    const sheet = new THREE.PlaneGeometry(size, size), uv = sheet.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * size) / TILE.floor, (uv.getY(i) * size) / TILE.floor);
    this.floor = new THREE.Mesh(sheet, mat);
    this.floor.receiveShadow = true;
    this.group.add(this.floor, this.spray.mesh, this.trail.mesh);
    const mats = new Map<Surface, THREE.MeshStandardMaterial>();
    for (const s of ground.stations) this.group.add(this.station(s, mats));
  }

  /** Snow or the bare mat between the stations. */
  setField(f: Terrain['field']) {
    for (const m of this.field) {
      m.map = this.fieldMaps[f];
      m.color.set(f === 'snow' ? 0xc9ced2 : m === this.field[0] ? 0xffffff : 0xc8d8d0);
    }
    for (const m of this.marks) m.color.set(f === 'snow' ? 0x4a3a14 : 0xffffff);
    this.trail.clear();
  }

  private station(s: Station, mats: Map<Surface, THREE.MeshStandardMaterial>): THREE.Group {
    const g = new THREE.Group();
    g.position.set(s.at[0], s.at[1], 0);
    g.rotation.z = Math.atan2(s.dir[1], s.dir[0]);
    let mat = mats.get(s.surface);
    if (!mat) {
      const map = s.surface === 'floor' ? this.fieldMaps.floor : groundTexture(s.surface);
      mat = new THREE.MeshStandardMaterial({ map, roughness: s.surface === 'ice' ? 0.06 : s.surface === 'wood' ? 0.7 : 0.95 });
      mat.color.set({ floor: 0xc8d8d0, snow: 0xc9ced2, sand: 0xc4b08a, wood: 0xcfc2ae, carpet: 0x7a7a7a, stone: 0xb4b4b0, ice: 0xffffff, bottom: 0xa8c4cc }[s.surface]);
      mats.set(s.surface, mat);
      if (s.surface === 'floor') this.field.push(mat);
    }
    const { geo, us, vs } = stationGeometry(s);
    const smooth = s.surface === 'sand';
    let shown = geo;
    if (smooth) {
      geo.computeVertexNormals();
      // (ruts are darker: the damp sand under the dry)
      geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(us.length * vs.length * 3).fill(1), 3));
      mat.vertexColors = true;
    } else {
      shown = toCreasedNormals(geo, (28 * Math.PI) / 180);
      geo.dispose();
    }
    const mesh = new THREE.Mesh(shown, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = s.surface !== 'carpet' && s.surface !== 'ice';
    g.add(mesh);
    if (smooth) this.sand = { s, mesh, us, vs, dirty: false };
    if (s.surface === 'carpet') g.add(this.pile(s));
    if (s.water !== undefined) {
      const from = s.cutsU[0];
      const w = new THREE.PlaneGeometry(s.len - from, s.wid, 70, 40);
      const sheet = new THREE.Mesh(w, new THREE.MeshPhysicalMaterial({ color: 0x1f7fa8, transparent: true, opacity: 0.55, roughness: 0.22, envMapIntensity: 0.35, depthWrite: false }));
      sheet.position.set((s.len + from) / 2 - 12, 0, s.water);
      sheet.receiveShadow = true;
      g.add(sheet);
      this.water = { mesh: sheet, base: (w.getAttribute('position').array as Float32Array).slice() };
    }
    // a light frame round what lies flush with the floor, so its edge is seen
    if (['sand', 'bottom', 'ice', 'floor'].includes(s.surface)) {
      const a = -s.wid / 2, b = s.wid / 2;
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[0, a], [s.len, a], [s.len, b], [0, b]].map(([u, v]) => new THREE.Vector3(u, v, 0.7))), new THREE.LineBasicMaterial({ color: 0xf3d462, transparent: true, opacity: 0.55 }));
      g.add(line);
    }
    const p = sign(s.n, s.title);
    p.position.set(-30, s.wid / 2 + 12, 0);
    this.signs.push(p);
    g.add(p);
    for (const z of s.zones) if (z.mark) {
      const u = Math.max(z.u0, -60) - 80, v = (z.v0 + z.v1) / 2;
      const on = u > -40;
      const at = (q: number) => (q > 0 ? s.h(q, v) : 0);
      const t = floorText(z.mark, 78, on && s.surface === 'wood' ? '#4a3212' : '#f3d462');
      t.position.set(u, v, at(u) + 0.8);
      if (on) t.rotation.set(0, -Math.atan2(at(u + 20) - at(u - 20), 40), -Math.PI / 2, 'YXZ');
      if (!on || s.surface !== 'wood') this.marks.push(t.material as THREE.MeshBasicMaterial);
      g.add(t);
    }
    return g;
  }

  /** The carpet's pile: tufts that lean about, darker along the border. */
  private pile(s: Station): THREE.InstancedMesh {
    const pitch = 8;
    const nu = Math.floor(s.len / pitch), nv = Math.floor(s.wid / pitch);
    const tuft = new THREE.ConeGeometry(4.6, 7, 3, 1, true).rotateX(Math.PI / 2);
    const mesh = new THREE.InstancedMesh(tuft, new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }), nu * nv);
    const r = rng(31);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), e = new THREE.Euler();
    const c = new THREE.Color();
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u = (i + 0.5 + 0.5 * (r() - 0.5)) * (s.len / nu), v = (j + 0.5 + 0.5 * (r() - 0.5)) * (s.wid / nv) - s.wid / 2;
      const edge = Math.min(u, s.len - u, s.wid / 2 - Math.abs(v));
      const band = edge < 40 ? 0xd9b45b : edge < 95 ? 0x2c4a63 : (Math.floor(u / 130) + Math.floor((v + 400) / 130)) % 2 ? 0x9a3b42 : 0x85313a;
      mesh.setMatrixAt(i * nv + j, m.compose(new THREE.Vector3(u, v, 6), q.setFromEuler(e.set((r() - 0.5) * 0.6, (r() - 0.5) * 0.6, r() * 3)), one));
      mesh.setColorAt(i * nv + j, c.set(band).offsetHSL(0, 0, (r() - 0.5) * 0.06));
    }
    mesh.receiveShadow = true;
    return mesh;
  }

  /** A roller stands `sink` mm deep in the sand at (x, y): its rut stays. */
  rut(x: number, y: number, dir: number, long: number, wide: number, sink: number) {
    const S = this.sand;
    if (!S || sink < 0.15) return;
    sink = Math.max(1.4, sink);
    const [u0, v0] = Terrain.local(S.s, x, y);
    const reach = Math.hypot(long, wide);
    if (u0 < -reach || u0 > S.s.len + reach || Math.abs(v0) > S.s.wid / 2 + reach) return;
    const a = dir - Math.atan2(S.s.dir[1], S.s.dir[0]);
    const c = Math.cos(a), s = Math.sin(a);
    const pos = S.mesh.geometry.getAttribute('position') as THREE.BufferAttribute, color = S.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const n = S.vs.length;
    for (let i = 1; i < S.us.length - 1; i++) {
      const du = S.us[i] - u0;
      if (Math.abs(du) > reach) continue;
      for (let j = 1; j < n - 1; j++) {
        const dv = S.vs[j] - v0;
        if (Math.abs(du * c + dv * s) > long || Math.abs(dv * c - du * s) > wide) continue;
        const z = S.s.h(S.us[i], S.vs[j]) - sink;
        if (pos.getZ(i * n + j) <= z + 0.1) continue;
        pos.setZ(i * n + j, z);
        const dark = 1 - 0.09 * Math.min(4, sink);
        color.setXYZ(i * n + j, dark, dark, dark);
        S.dirty = true;
      }
    }
  }

  frame(t: number, dt: number, x: number, y: number, eye: THREE.Vector3) {
    // a sign right before the eye would only be in the way
    for (const g of this.signs) g.visible = g.getWorldPosition(new THREE.Vector3()).distanceTo(eye) > 520;
    this.floor.position.set(Math.round(x / 500) * 500, Math.round(y / 500) * 500, 0);
    if (this.sand?.dirty) {
      this.sand.dirty = false;
      for (const a of ['position', 'color']) (this.sand.mesh.geometry.getAttribute(a) as THREE.BufferAttribute).needsUpdate = true;
      this.sand.mesh.geometry.computeVertexNormals();
    }
    if (this.water) {
      const pos = this.water.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const b = this.water.base;
      for (let i = 0; i < pos.count; i++) pos.setZ(i, 1.1 * Math.sin(b[i * 3] / 37 + t * 1.9) + 0.9 * Math.sin(b[i * 3 + 1] / 29 - t * 2.3 + b[i * 3] / 90));
      pos.needsUpdate = true;
      this.water.mesh.geometry.computeVertexNormals();
    }
    this.spray.move(dt);
  }

  dispose() {
    for (const t of Object.values(this.fieldMaps)) t.dispose();
    this.group.traverse((o) => {
      const q = o as THREE.Mesh;
      q.geometry?.dispose();
      for (const m of [q.material ?? []].flat()) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
  }
}

/** A one-piece track belt runs by bending: every vertex keeps its place across the belt and moves along the loop. */
class BeltView {
  readonly mesh: THREE.Mesh;
  private readonly at: Float32Array; // way along the loop, outward, across
  constructor(p: DrivePart, private readonly circles: { x: number; z: number; r: number }[], private readonly length: number, private readonly pitch: number, m: number[]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.positions.slice(), 3));
    g.setIndex(new THREE.BufferAttribute(p.indices, 1));
    g.applyMatrix4(new THREE.Matrix4().fromArray(m));
    const flat = toCreasedNormals(g, 0.6);
    g.dispose();
    this.mesh = new THREE.Mesh(flat, new THREE.MeshPhysicalMaterial({ color: 0x1d1f22, roughness: 0.92 }));
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    const f = loopPoint(circles);
    const n = 720;
    const pts = Array.from({ length: n }, (_, i) => f((i * length) / n));
    const pos = flat.getAttribute('position');
    this.at = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let best = 0, d = Infinity;
      for (let k = 0; k < n; k++) {
        const e = (pts[k].x - x) ** 2 + (pts[k].z - z) ** 2;
        if (e < d) {
          d = e;
          best = k;
        }
      }
      const q = pts[best], a = (q.ang * Math.PI) / 180;
      this.at.set([(best * length) / n + (x - q.x) * Math.cos(a) + (z - q.z) * Math.sin(a), (x - q.x) * Math.sin(a) - (z - q.z) * Math.cos(a), pos.getY(i)], i * 3);
    }
  }

  run(path: number) {
    const f = loopPoint(this.circles);
    const shift = -path - Math.floor(-path / this.pitch) * this.pitch;
    const pos = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const q = f((((this.at[i * 3] + shift) % this.length) + this.length) % this.length), a = (q.ang * Math.PI) / 180;
      const o = this.at[i * 3 + 1];
      pos.setXYZ(i, q.x + o * Math.sin(a), this.at[i * 3 + 2], q.z - o * Math.cos(a));
    }
    pos.needsUpdate = true;
  }
}

const GONE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyT', 'KeyC', 'KeyV', 'KeyG', 'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Digit1', 'Digit2', 'Digit3', 'Escape'];

/**
 * What the camera button goes through. `turn`: where the camera stands, degrees from the vehicle's heading;
 * `far`, `up`: how far off and how high, shares of the usual distance; `follow`: it turns with the vehicle.
 */
const VIEWS = [
  { name: 'За машиной', turn: 180, far: 1, up: 0.36, follow: true, on: false },
  { name: 'Сбоку', turn: -90, far: 0.72, up: 0.12, follow: true, on: false },
  { name: 'Сверху', turn: 180, far: 0.02, up: 1.1, follow: true, on: false },
  { name: 'С крыши', turn: 180, far: 0, up: 0, follow: true, on: true },
  { name: 'Свободная', turn: 135, far: 1.35, up: 0.8, follow: false, on: false },
];

/** One ride: made on entering the mode, `stop`ped on leaving it. */
export class TestDrive {
  readonly sim: DriveSim;
  private readonly ground = new Terrain();
  private readonly view: GroundView;
  private readonly hud: HTMLElement;
  private readonly keys: Pressed = new Set();
  private readonly steerCache = { deg: 0, pose: new Map<number, number[]>() };
  private readonly belts: { b: BeltView; r: number; k: number }[] = [];
  private vehicle: THREE.Group;
  private sun: THREE.DirectionalLight;
  private last = performance.now();
  private throttle = 0;
  private levers = { l: 0, r: 0 };
  private gear: number;
  private readonly gears: number[];
  private twoLevers = false;
  private shot = 0;
  /** the camera on the vehicle: where it stands and what it looks at, the vehicle's frame */
  private readonly roof: { from: THREE.Vector3; to: THREE.Vector3 };
  private yaw = 0;
  private readonly fov: number;
  private focus = new THREE.Vector3();
  private shown = 0;
  private told = 0;
  private news = { text: '', until: 0 };
  private padWas: boolean[] = [];
  private readonly out: (() => void)[] = [];
  private readonly els: Record<'speed' | 'where' | 'tilt' | 'passed' | 'list' | 'say' | 'hint' | 'gears', HTMLElement>;
  private readonly camBtn: HTMLButtonElement;
  private readonly fieldBtn: HTMLButtonElement;
  /** seconds the steering key has been held where two screws cannot turn */
  private sideways = 0;
  private readonly leverBtn: HTMLButtonElement;

  constructor(private readonly viewer: Viewer, private readonly host: HTMLElement, private readonly m: DriveModel, parts: Map<string, DrivePart>, private readonly leave: () => void) {
    this.sim = new DriveSim(m, this.ground);
    this.sim.advance(0.1, IDLE);
    this.view = new GroundView(this.ground);
    const top = m.topSpeed * 0.0036;
    this.gears = [5, 15].filter((v) => v < top * 0.8).concat(top);
    this.gear = 0;

    // ---- the driver's panel
    const btn = (ic: string, label: string, title: string, run: () => void) => h('button', { type: 'button', title, 'aria-label': title, onclick: (e: Event) => { (e.currentTarget as HTMLElement).blur(); run(); } }, svgEl(icon(ic)), h('span', { class: 'lbl' }, label));
    const el = (cls: string, live = false) => h('div', { class: cls, ...(live ? { role: 'status', 'aria-live': 'polite' } : {}) });
    this.els = { speed: el('drive-speed'), where: el('drive-where'), tilt: el('drive-tilt'), passed: el('drive-passed'), list: el('drive-list'), say: el('drive-say', true), hint: el('drive-hint'), gears: h('div', { class: 'toolgroup drive-gears', role: 'group', 'aria-label': 'Газ' }) };
    this.camBtn = btn('camera', 'Камера', `Сменить вид (C): ${VIEWS.map((v) => v.name.toLowerCase()).join(', ')}`, () => this.nextView());
    const ends = m.hull.flatMap((t) => t.pts), top0 = Math.max(...ends.map((p) => p.z)), x0 = Math.min(...ends.map((p) => p.x)), x1 = Math.max(...ends.map((p) => p.x));
    this.roof = { from: new THREE.Vector3(x0 + 0.1 * (x1 - x0), 0, top0 + 0.35 * m.base), to: new THREE.Vector3(x1 + 0.6 * m.base, 0, 0) };
    this.fieldBtn = btn('snow', 'Снег', 'Снег вокруг препятствий вместо твёрдого пола (G)', () => this.setField(this.ground.field === 'snow' ? 'floor' : 'snow'));
    this.leverBtn = btn('sliders', 'Два рычага', 'Управление бортами по отдельности (V): Q/A — левый, E/D — правый', () => this.toggleLevers());
    this.hud = h('div', { class: 'drive-hud' },
      h('div', { class: 'drive-top' },
        h('div', { class: 'toolgroup', role: 'group', 'aria-label': 'Тест-драйв' },
          btn('close', 'Выйти', 'Вернуться в конструктор (Esc)', () => this.leave()),
          h('span', { class: 'sep' }),
          btn('reset', 'На колёса', 'Поставить на колёса, где стоит (R)', () => this.sim.upright()),
          btn('undo', 'К старту', 'Вернуть на старт (T)', () => this.toStart()),
          h('span', { class: 'sep' }), this.camBtn, this.fieldBtn, m.kind === 'car' ? null : this.leverBtn),
        h('div', { class: 'drive-card' }, this.els.passed, this.els.list)),
      this.els.say,
      h('div', { class: 'drive-foot' },
        h('div', { class: 'drive-dash' }, this.els.speed, h('div', { class: 'drive-state' }, this.els.where, this.els.tilt), this.els.gears),
        this.els.hint),
      this.pads());
    this.host.append(this.hud);
    this.syncButtons();

    // ---- the scene
    const scene = viewer.scene;
    this.fov = viewer.camera.fov;
    const lent = viewer.setDrive(() => this.frame());
    this.vehicle = lent.vehicle;
    this.sun = lent.light;
    scene.add(this.view.group, this.sun.target);
    const sh = this.sun.shadow.camera;
    const was = { l: sh.left, r: sh.right, t: sh.top, b: sh.bottom, bg: scene.background };
    Object.assign(sh, { left: -750, right: 750, top: 750, bottom: -750 });
    sh.updateProjectionMatrix();
    // two screws turn on the spot on snow only
    this.setField(m.kind === 'screw' && !m.crossed ? 'snow' : 'floor');
    this.out.push(() => {
      Object.assign(sh, { left: was.l, right: was.r, top: was.t, bottom: was.b });
      sh.updateProjectionMatrix();
      scene.background = was.bg;
      scene.fog = null;
      scene.remove(this.view.group, this.sun.target);
    });
    for (const l of m.rig.loops) for (const k of l.belts) {
      const q = m.rig.asm.instances[k];
      const b = new BeltView(parts.get(q.part)!, l.circles, l.length, l.pitch, q.m);
      this.vehicle.add(b.mesh);
      this.belts.push({ b, r: l.r, k });
    }

    // ---- camera behind the vehicle
    const c = viewer.controls;
    c.enablePan = false;
    c.minDistance = 120;
    c.maxDistance = 5000;
    this.lookFrom();

    // ---- keys: they are the vehicle's while it drives, and nobody else's
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f, { capture: true });
      this.out.push(() => window.removeEventListener(t, f, { capture: true }));
    };
    on('keydown', (e) => {
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey || e.altKey || !KEYS.includes(e.code)) return;
      e.preventDefault();
      if (!e.repeat) this.key(e.code);
      this.keys.add(e.code);
    });
    on('keyup', (e) => {
      e.stopPropagation();
      this.keys.delete(e.code);
    });
    on('blur', () => this.keys.clear());
    (document.activeElement as HTMLElement | null)?.blur();
    this.frame();
  }

  stop() {
    for (const f of this.out) f();
    for (const b of this.belts) {
      this.vehicle.remove(b.b.mesh);
      b.b.mesh.geometry.dispose();
      (b.b.mesh.material as THREE.Material).dispose();
    }
    this.view.dispose();
    this.hud.remove();
    this.lens(false);
    this.viewer.setDrive(null);
  }

  private key(code: string) {
    if (code === 'Escape') this.leave();
    else if (code === 'KeyR') this.sim.upright();
    else if (code === 'KeyT') this.toStart();
    else if (code === 'KeyC') this.nextView();
    else if (code === 'KeyV') this.toggleLevers();
    else if (code === 'KeyG') this.setField(this.ground.field === 'snow' ? 'floor' : 'snow');
    else if (code.startsWith('Digit')) this.setGear(+code[5] - 1);
  }

  private setField(f: Terrain['field']) {
    this.ground.field = f;
    this.view.setField(f);
    const far = f === 'snow' ? SNOW : MAT;
    this.viewer.scene.background = new THREE.Color(far);
    this.viewer.scene.fog = new THREE.Fog(far, 5000, 15000);
    this.fieldBtn.setAttribute('aria-pressed', String(f === 'snow'));
  }

  private toStart() {
    this.sim.place(0, 0, 0);
    this.lookFrom();
  }

  private setGear(i: number) {
    this.gear = Math.min(this.gears.length - 1, i);
    this.syncButtons();
  }

  private nextView() {
    this.shot = (this.shot + 1) % VIEWS.length;
    this.news = { text: `Камера: ${VIEWS[this.shot].name.toLowerCase()}`, until: performance.now() + 1300 };
    this.lookFrom();
    this.syncButtons();
  }

  private toggleLevers() {
    if (this.m.kind === 'car') return;
    this.twoLevers = !this.twoLevers;
    this.syncButtons();
  }

  private syncButtons() {
    this.camBtn.querySelector('.lbl')!.textContent = VIEWS[this.shot].name;
    this.leverBtn.setAttribute('aria-pressed', String(this.twoLevers));
    fill(this.els.gears, ...(this.gears.length > 1 ? this.gears.map((v, i) => h('button', {
      type: 'button', 'aria-pressed': String(i === this.gear), title: `Полный газ — до ${Math.round(v)} км/ч (${i + 1})`,
      onclick: (e: Event) => { (e.currentTarget as HTMLElement).blur(); this.setGear(i); },
    }, `${v < 10 ? +v.toFixed(1) : Math.round(v)}`)) : []), this.gears.length > 1 ? h('span', { class: 'drive-unit' }, 'км/ч') : null);
    const k = (s: string) => h('kbd', {}, s);
    const move = this.twoLevers ? [k('Q'), k('A'), ' левый борт ', k('E'), k('D'), ' правый ', k('W'), k('S'), ' оба']
      : [k('W'), k('S'), ' газ, назад ', k('A'), k('D'), this.m.kind === 'car' ? ' руль' : this.m.kind === 'screw' && !this.m.crossed ? ' поворот, на твёрдом — боком' : ' поворот, на месте тоже',
        ...(this.m.crab ? [' ', k('Q'), k('E'), ' боком'] : [])];
    fill(this.els.hint, h('span', {}, ...move), h('span', {}, k('пробел'), ' тормоз ', k('Shift'), ' медленно'), h('span', {}, k('R'), ' на колёса ', k('T'), ' к старту ', k('C'), ' камера ', k('G'), ' снег'), h('span', {}, 'мышь — обзор, колесо — ближе'));
  }

  /** Arrows for a finger (shown on touch screens). */
  private pads(): HTMLElement {
    const pad = (code: string, text: string, label: string) => {
      const b = h('button', { type: 'button', class: `pad pad-${code}`, 'aria-label': label }, text);
      const up = () => this.keys.delete(code);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        this.keys.add(code);
      });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(t, up);
      return b;
    };
    const aside = this.m.crab ? h('div', { class: 'aside' }, pad('KeyQ', '⇤', 'Боком влево'), pad('KeyE', '⇥', 'Боком вправо')) : null;
    return h('div', { class: 'drive-pads' }, aside, h('div', {}, pad('ArrowLeft', '◀', 'Влево'), pad('ArrowRight', '▶', 'Вправо')), h('div', {}, pad('ArrowDown', '▼', 'Назад'), pad('ArrowUp', '▲', 'Газ')));
  }

  // ---------------------------------------------------------------- every frame

  private input(dt: number): DriveInput {
    const on = (...c: string[]) => c.some((q) => this.keys.has(q));
    const axis = (p: boolean, n: boolean) => (p ? 1 : 0) - (n ? 1 : 0);
    // a key is all or nothing: ease it in, like a finger does
    const ease = (from: number, to: number) => (Math.sign(to) !== Math.sign(from) && from ? 0 : from) + Math.max(-dt * 4, Math.min(dt * 4, to - (Math.sign(to) !== Math.sign(from) && from ? 0 : from)));
    let brake = on('Space');
    let steer = 0;
    let crab = 0;
    if (this.twoLevers) {
      const both = axis(on('KeyW', 'ArrowUp'), on('KeyS', 'ArrowDown'));
      this.levers.l = ease(this.levers.l, both || axis(on('KeyQ'), on('KeyA')));
      this.levers.r = ease(this.levers.r, both || axis(on('KeyE'), on('KeyD')));
    } else {
      this.throttle = ease(this.throttle, axis(on('KeyW', 'ArrowUp'), on('KeyS', 'ArrowDown')));
      steer = axis(on('KeyA', 'ArrowLeft'), on('KeyD', 'ArrowRight'));
      if (this.m.crab) crab = axis(on('KeyQ'), on('KeyE'));
    }
    let throttle = this.throttle;
    let levers = this.twoLevers ? { ...this.levers } : null;
    // a gamepad: triggers and the left stick, or a stick for each side
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (pad) {
      const dead = (v = 0) => (Math.abs(v) < 0.12 ? 0 : v);
      const gas = (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0);
      if (levers) levers = { l: levers.l || -dead(pad.axes[1]), r: levers.r || -dead(pad.axes[3]) };
      else {
        if (Math.abs(gas) > 0.05) throttle = gas;
        steer ||= -dead(pad.axes[0]);
        if (this.m.crab) crab ||= -dead(pad.axes[2]);
      }
      brake ||= !!pad.buttons[0]?.pressed;
      pad.buttons.forEach((b, i) => {
        if (b.pressed && !this.padWas[i]) this.key(({ 1: 'KeyC', 3: 'KeyR', 9: 'Escape' } as Record<number, string>)[i] ?? '');
        this.padWas[i] = b.pressed;
      });
    }
    const slow = on('ShiftLeft', 'ShiftRight') ? 0.35 : 1;
    return { throttle, steer, brake, levers, crab, limit: (this.gears[this.gear] / (this.m.topSpeed * 0.0036)) * slow };
  }

  private world(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, z, -y);
  }

  /** The camera to where the view that is on has it. */
  private lookFrom() {
    const o = this.sim.origin();
    const c = this.viewer.controls, cam = this.viewer.camera;
    const v = VIEWS[this.shot];
    this.lens(v.on);
    this.focus = this.world(o[0], o[1], o[2] + 45);
    this.yaw = this.sim.heading;
    const d = Math.max(620, this.m.base * 4.4);
    c.target.copy(this.focus);
    const a = this.yaw + (v.turn * Math.PI) / 180;
    cam.position.copy(this.focus).add(new THREE.Vector3(Math.cos(a) * v.far * d, v.up * d, -Math.sin(a) * v.far * d));
  }

  /** The camera on the vehicle sees wider, leans with it and leaves the mouse alone. */
  private lens(on: boolean) {
    const { camera: cam, controls: c } = this.viewer;
    if (c.enabled === !on) return;
    c.enabled = !on;
    cam.fov = on ? 62 : this.fov;
    cam.updateProjectionMatrix();
    if (!on) cam.up.set(0, 1, 0);
  }

  private frame(): boolean {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const { sim, m } = this;
    const input = this.input(dt);
    sim.advance(dt, input);
    this.sideways = m.kind === 'screw' && !input.levers && Math.abs(input.steer) > 0.3 && !sim.turns() ? this.sideways + dt : 0;

    // ---- the vehicle
    const moves = poseRig(m.rig, m.rollers, { steer: sim.steer, q: sim.travel, path: sim.path }, this.steerCache);
    for (const b of this.belts) {
      moves.set(b.k, GONE);
      b.b.run(sim.path[b.r]);
    }
    this.viewer.setDrivePose(sim.matrix(), moves);
    const o = sim.origin();
    this.throw(dt);

    // ---- the camera goes with it
    const c = this.viewer.controls, cam = this.viewer.camera;
    const f = this.world(o[0], o[1], o[2] + 45);
    const by = f.clone().sub(this.focus);
    this.focus.copy(f);
    c.target.copy(f);
    cam.position.add(by);
    const view = VIEWS[this.shot];
    if (view.on) {
      const M = this.vehicle.matrixWorld;
      this.vehicle.updateMatrixWorld();
      cam.position.copy(this.roof.from).applyMatrix4(M);
      cam.up.set(0, 0, 1).transformDirection(M);
      cam.lookAt(this.roof.to.clone().applyMatrix4(M));
    } else if (view.follow && (sim.R[8] > 0.3 || sim.rides())) {
      const d = Math.atan2(Math.sin(sim.heading - this.yaw), Math.cos(sim.heading - this.yaw));
      const turn = d * (1 - Math.exp(-dt * 3.6));
      this.yaw += turn;
      cam.position.sub(f).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn).add(f);
    }
    const low = this.ground.height(cam.position.x, -cam.position.z) + 18;
    if (cam.position.y < low) cam.position.y = low;

    // ---- the light, its shadow map moved by whole texels so that edges do not crawl
    const step = 1500 / 2048;
    const dir = new THREE.Vector3(300, 600, 250);
    const side = new THREE.Vector3(0, 1, 0).cross(dir).normalize(), up = dir.clone().cross(side).normalize();
    const at = f.clone();
    for (const a of [side, up]) {
      const v = at.dot(a);
      at.addScaledVector(a, Math.round(v / step) * step - v);
    }
    this.sun.target.position.copy(at);
    this.sun.target.updateMatrixWorld();
    this.sun.position.copy(at).add(dir);

    this.view.frame(sim.time, dt, o[0], o[1], cam.position);
    if (now - this.shown > 90) {
      this.shown = now;
      this.tell(now);
    }
    return view.on;
  }

  private readonly sandColor = new THREE.Color(0xd8bd86);
  private readonly waterColor = new THREE.Color(0xbfe6f4);

  /** Ruts, sand and drops from the wheels. */
  private throw(dt: number) {
    const { sim, m, ground } = this;
    const R = sim.R;
    const M = sim.matrix();
    m.rollers.forEach((r, i) => {
      const px = M[0] * r.x + M[4] * r.y + M[8] * r.z + M[12], py = M[1] * r.x + M[5] * r.y + M[9] * r.z + M[13], pz = M[2] * r.x + M[6] * r.y + M[10] * r.z + M[14];
      const st = ground.stationAt(px, py);
      const turn = sim.ahead(r);
      const slip = Math.abs(turn - sim.forward), v = Math.hypot(sim.vx, sim.vy);
      const back = -Math.sign(turn || 1);
      const long = r.kind === 'wheel' ? 0.35 * r.r : r.kind === 'track' ? m.base / 2 : r.w / 2, wide = (r.kind === 'drum' ? r.r * 0.9 : r.w * 0.55);
      if (st?.surface === 'sand') {
        this.view.rut(px, py, sim.heading, long, wide, sim.sink[i]);
        if (Math.random() < dt * Math.min(60, slip / 12)) this.view.spray.add([px + R[0] * back * r.r * 0.6, py + R[1] * back * r.r * 0.6, pz - r.r * 0.7], [R[0] * back * (150 + slip * 0.5) + (Math.random() - 0.5) * 160, R[1] * back * (150 + slip * 0.5) + (Math.random() - 0.5) * 160, 250 + Math.random() * Math.min(900, slip * 0.7)], this.sandColor);
      } else if (!st && ground.field === 'snow') {
        if (sim.pressed[i] > 0) this.view.trail.press(i, px, py, Math.atan2(R[1], R[0]) + (r.kind === 'wheel' && r.front ? (sim.steer * Math.PI) / 180 : 0), long, r.kind === 'drum' ? r.r * 0.45 : wide);
      } else if (st?.water !== undefined && pz - r.r < st.water && Math.random() < dt * Math.min(50, (v + slip) / 14)) {
        this.view.spray.add([px, py, st.water + 1], [sim.vx * 0.5 + (Math.random() - 0.5) * 420, sim.vy * 0.5 + (Math.random() - 0.5) * 420, 260 + Math.random() * Math.min(1100, v * 0.8 + 200)], this.waterColor);
      }
    });
  }

  private tell(now: number) {
    const i = this.sim.info();
    const e = this.els;
    const v = Math.abs(i.speed) < 0.05 ? 0 : i.speed;
    fill(e.speed, h('b', {}, Math.abs(v).toFixed(1).replace('.', ',')), h('span', {}, v < 0 ? 'км/ч назад' : 'км/ч'));
    fill(e.where, h('span', {}, i.station ? `${i.station.n}. ${i.station.title}` : 'Площадка'), h('b', {}, i.surface));
    const deg = (a: number) => `${Math.abs(Math.round(a))}°`;
    fill(e.tilt, h('span', {}, i.pitch > 1.5 ? 'подъём' : i.pitch < -1.5 ? 'спуск' : 'уклон'), h('b', {}, deg(i.pitch)), h('span', {}, 'крен'), h('b', {}, deg(i.roll)));
    const all = this.ground.stations.reduce((s, q) => s + q.zones.length, 0);
    if (i.passed.length !== this.told) {
      if (i.passed.length > this.told) this.news = { text: `Пройдено: ${i.passed[i.passed.length - 1]}`, until: now + 2200 };
      this.told = i.passed.length;
      fill(e.passed, h('span', {}, 'Пройдено'), h('b', {}, `${this.told} из ${all}`));
      fill(e.list, ...i.passed.slice(-6).reverse().map((t) => h('div', {}, svgEl(icon('ok')), t)));
    } else if (!e.passed.childElementCount) fill(e.passed, h('span', {}, 'Пройдено'), h('b', {}, `0 из ${all}`));
    const bad = i.stuck?.text ?? (i.wet > 2 ? `Вода выше электроники на ${Math.round(i.wet)} мм` : '');
    const text = bad || (now < this.news.until ? this.news.text : this.sideways > 0.6 ? 'На твёрдом два шнека не поворачивают, а катят машину боком. Поворот — на снегу (G), песке и ковре' : '');
    // (an old text stays while its plate fades out)
    if (text && e.say.textContent !== text) e.say.textContent = text;
    e.say.className = `drive-say${text ? ' on' : ''}${bad ? ' bad' : ''}`;
  }
}
