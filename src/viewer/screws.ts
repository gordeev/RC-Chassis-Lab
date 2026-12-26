/**
 * The screws layer: every recorded screw (`Assembly.fixings`) with its head, shank and nut as bought. Hidden ones
 * show faintly through the parts. Grey: a tool reaches it as the vehicle stands, violet: something comes off first,
 * red: no way in. A screw goes with the part its head rests on (steering preview, exploded view).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { screwShape, type ScrewAccess } from '../assembly/fasten';
import type { Fixing } from '../assembly/types';
import { LOCK_NUT_EXTRA } from '../assembly/ctx';
import { screwSpec, type ScrewHead } from '../model/catalog/hardware';

const FREE = new THREE.Color(0xc4ccd6);
const LATER = new THREE.Color(0xa67cff);
const STUCK = new THREE.Color(0xff4a3d);
const PICKED = new THREE.Color(0x4d9bff);
const Z = new THREE.Vector3(0, 0, 1);

/** `g` painted one shade (it multiplies the screw's own colour) and moved to `z`. */
function shade(g: THREE.BufferGeometry, k: number | [number, number, number], z = 0): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  out.deleteAttribute('uv');
  out.translate(0, 0, z);
  const n = out.getAttribute('position').count;
  const [r, gr, b] = typeof k === 'number' ? [k, k, k] : k;
  const c = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) c.set([r, gr, b], 3 * i);
  out.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return out;
}

/** A cylinder along Z from 0 to `h`, `r0` at the bottom, `r1` at the top. */
function rod(r0: number, r1: number, h: number, seg: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, h / 2);
  return g;
}

/** A domed head: `d` across, `h` tall. */
function dome(d: number, h: number): THREE.BufferGeometry {
  const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(d / 2, 0)];
  for (let i = 0; i <= 8; i++) {
    const a = (i / 8) * (Math.PI / 2);
    pts.push(new THREE.Vector2((d / 2) * (0.35 + 0.65 * Math.cos(a)) * (i === 8 ? 0.98 : 1), h * (0.12 + 0.88 * Math.sin(a))));
  }
  pts.push(new THREE.Vector2(0, h));
  const g = new THREE.LatheGeometry(pts, 24);
  g.rotateX(Math.PI / 2);
  return g;
}

/** One screw, seat at the origin, head up (+Z), the nut `grip` below the seat. */
function screwGeometry(f: Fixing, kind: ScrewHead, grip: number): THREE.BufferGeometry {
  const { head, nutH } = screwShape(f, kind);
  const r = f.m / 2;
  const parts = [shade(rod(r, r, f.len, 16), 0.82, -f.len)];
  let top = head.h;
  if (f.csk) parts.push(shade(rod(r, head.d / 2, (head.d - f.m) / 2, 24), 1, -(head.d - f.m) / 2));
  else if (f.grub) top = 0;
  else if (kind === 'cap') parts.push(shade(rod(head.d / 2, head.d / 2, head.h, 24), 1));
  else if (kind === 'hex') parts.push(shade(rod(head.d / 2, head.d / 2, head.h, 6), 1));
  else parts.push(shade(dome(head.d, head.h), 1));
  // where the tool goes in
  if (head.tool === 'key') {
    const af = Number(head.size.replace(',', '.'));
    parts.push(shade(rod(af / Math.sqrt(3), af / Math.sqrt(3), 0.06, 6), 0.12, top));
  } else if (head.tool === 'driver') {
    const w = head.d * 0.62;
    for (const s of [0, 1]) parts.push(shade(new THREE.BoxGeometry(s ? w : f.m * 0.26, s ? f.m * 0.26 : w, 0.06), 0.12, top + 0.03));
  }
  if (f.nut) {
    const sp = screwSpec(f.m);
    const e = sp.nutAF / Math.sqrt(3);
    const z0 = f.trap ? (f.nutAt ?? 0) - grip : -grip - nutH;
    const body = f.nut === 'lock' ? nutH - LOCK_NUT_EXTRA : nutH;
    parts.push(shade(rod(e, e, body, 6), 0.95, f.trap ? z0 : -grip - body));
    // a lock nut's nylon ring, on its far side
    if (f.nut === 'lock') parts.push(shade(rod(sp.nutAF * 0.42, sp.nutAF * 0.47, LOCK_NUT_EXTRA, 20), [0.35, 0.55, 1], f.trap ? z0 + body : z0));
  }
  const g = mergeGeometries(parts.map((p) => p));
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

interface Group { geo: THREE.BufferGeometry; solid: THREE.InstancedMesh; ghost: THREE.InstancedMesh; list: number[] }

export class ScrewLayer {
  readonly group = new THREE.Group();
  private fix: Fixing[] = [];
  private access: ScrewAccess[] = [];
  private groups: Group[] = [];
  private own: THREE.Matrix4[] = [];
  private dirs: THREE.Vector3[] = [];
  private picked: number | null = null;
  private readonly mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.38 });
  private readonly ghostMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.32, depthTest: false, depthWrite: false });

  constructor() {
    this.group.visible = false;
  }

  /** The screws of a new assembly; they show once `setAccess` tells what they hold. */
  set(fix: Fixing[], kind: ScrewHead): void {
    for (const g of this.groups) {
      this.group.remove(g.solid, g.ghost);
      g.solid.dispose();
      g.ghost.dispose();
      g.geo.dispose();
    }
    this.groups = [];
    this.fix = fix;
    this.access = [];
    this.picked = null;
    this.dirs = fix.map((f) => new THREE.Vector3(f.b[0] - f.a[0], f.b[1] - f.a[1], f.b[2] - f.a[2]).normalize());
    this.own = fix.map((f, n) => new THREE.Matrix4().compose(new THREE.Vector3(...f.b), new THREE.Quaternion().setFromUnitVectors(Z, this.dirs[n]), new THREE.Vector3(1, 1, 1)));
    const by = new Map<string, { list: number[]; grip: number }>();
    fix.forEach((f, n) => {
      const grip = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1], f.b[2] - f.a[2]);
      const key = [f.m, f.len, f.csk ? 'csk' : f.grub ? 'grub' : '', f.nut ?? '', f.trap ? `t${f.nutAt ?? 0}` : '', f.nut ? grip.toFixed(1) : ''].join('|');
      const g = by.get(key);
      if (g) g.list.push(n);
      else by.set(key, { list: [n], grip });
    });
    for (const { list, grip } of by.values()) {
      const geo = screwGeometry(fix[list[0]], kind, grip);
      const solid = new THREE.InstancedMesh(geo, this.mat, list.length);
      const ghost = new THREE.InstancedMesh(geo, this.ghostMat, list.length);
      ghost.renderOrder = 8;
      solid.castShadow = false;
      this.group.add(solid, ghost);
      this.groups.push({ geo, solid, ghost, list });
    }
  }

  setAccess(list: ScrewAccess[]): void {
    this.access = list;
    this.paint();
  }

  get ready(): boolean {
    return this.access.length === this.fix.length && this.fix.length > 0;
  }

  /** `carried`: how far an instance is from where it was built; `pull`: mm the screws are drawn out along themselves. */
  place(carried: (instance: number) => THREE.Matrix4 | null, pull: number): void {
    if (!this.ready) return;
    for (const g of this.groups) {
      g.list.forEach((n, i) => {
        const m = this.own[n].clone();
        const f = this.fix[n];
        if (pull > 0) m.premultiply(new THREE.Matrix4().makeTranslation(this.dirs[n].clone().multiplyScalar(pull * (f.len + 6))));
        const c = this.access[n].seat === null ? null : carried(this.access[n].seat!);
        if (c) m.premultiply(c);
        g.solid.setMatrixAt(i, m);
        g.ghost.setMatrixAt(i, m);
      });
      for (const o of [g.solid, g.ghost]) {
        o.instanceMatrix.needsUpdate = true;
        o.computeBoundingSphere();
      }
    }
  }

  pick(n: number | null): void {
    if (n === this.picked) return;
    this.picked = n;
    this.paint();
  }

  /** The screw under the ray, one behind a part too (it shows through). */
  hit(ray: THREE.Raycaster): number | null {
    if (!this.group.visible || !this.ready) return null;
    const h = ray.intersectObjects(this.groups.map((g) => g.solid), false)[0];
    if (!h) return null;
    return this.groups.find((g) => g.solid === h.object)!.list[h.instanceId!];
  }

  private paint(): void {
    if (!this.ready) return;
    for (const g of this.groups) {
      g.list.forEach((n, i) => {
        const a = this.access[n];
        const c = n === this.picked ? PICKED : a.way === null ? STUCK : a.turn > 1 || a.parts.length || a.screws.length ? LATER : FREE;
        g.solid.setColorAt(i, c);
        g.ghost.setColorAt(i, c);
      });
      for (const o of [g.solid, g.ghost]) if (o.instanceColor) o.instanceColor.needsUpdate = true;
    }
  }
}
