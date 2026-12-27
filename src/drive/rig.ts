import { steerPose } from '../assembly/check';
import type { Assembly, PartDef } from '../assembly/types';
import { apply, identity, mul, rotX, rotY, rotZ, translation, type Mat4 } from '../cad/transform';
import type { Config } from '../model/config';
import { beltPath, linkPath, type Circle2 } from '../parts/tracks';

/**
 * What every instance of the assembly does while the vehicle drives: which ones spin with a wheel, stand on
 * an axle, swing between the axle and the frame, run round with the track. The drive model reads it for the
 * masses, the 3D view for the pictures.
 */

export type V3 = [number, number, number];

/** A part as the drive needs it: its definition with the mesh in its own frame. */
export interface DrivePart extends Pick<PartDef, 'id' | 'name' | 'role' | 'group' | 'finish' | 'material'> {
  volume: number;
  /** one of them on the scales, g (src/assembly/weight.ts) */
  grams: number;
  min: V3;
  max: V3;
  positions: Float32Array;
  indices: Uint32Array;
}

export type DriveAsm = Pick<Assembly, 'instances' | 'steer' | 'kin' | 'linkage' | 'poses' | 'rolling' | 'stats' | 'fixings' | 'screwHead' | 'loose'>;

/** A bar between the frame (`a`) and the axle (`b`): it turns about `a`, and `stretch`es if it is a shock. */
interface Swing { k: number; a: V3; b: V3; stretch: boolean }

export interface AxleRig {
  /** the axle's line, vehicle frame; half the track */
  x: number;
  z: number;
  half: number;
  /** instances standing on it, wheels included */
  members: Set<number>;
  swings: Swing[];
  /** leaf springs: their middle goes with the axle, their ends (`top`) stay */
  leaves: { k: number; top: number; mid: number }[];
}

/** Independent wheels: the instances' full bump and droop poses, blended by the travel. */
interface WishRig { bump: number; droop: number; up: Map<number, Mat4>; down: Map<number, Mat4>; side: Map<number, 1 | -1> }

export interface Rig {
  asm: DriveAsm;
  steerOpt: { wheelbase: number; ackermann: boolean };
  front: AxleRig | null;
  rear: AxleRig | null;
  wish: WishRig | null;
  /** instances turning with roller `r` about a line along Y (or X for a drum) through `at`, `k` times as fast */
  spins: { k: number; r: number; at: V3; ratio: number; along: 'x' | 'y' }[];
  /** the track's loop of a side: its links, or the pieces of its belt */
  loops: { r: number; side: 1 | -1; circles: Circle2[]; length: number; links: { k: number; s: number }[]; belts: number[]; pitch: number; teeth: number; linkPitch: number }[];
}

/** Rollers the rig refers to (see `RollerSpec` in model.ts). */
export interface RigRoller {
  kind: 'wheel' | 'track' | 'drum';
  side: 1 | -1;
  x: number; y: number; z: number; r: number;
  front: boolean;
  /** a drum's instance, and its thread: 1 = right-hand (part `auger-l`), -1 = left-hand */
  screw?: { inst: number; hand: 1 | -1 };
}

const centre = (p: DrivePart, m: Mat4): V3 => apply(m, [(p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2]);

/** The two ends of a long part (its longest side), inset by half its thickness: about where its eyes are. */
function barEnds(p: DrivePart, m: Mat4): [V3, V3] {
  const size = p.max.map((v, i) => v - p.min[i]);
  const ax = size.indexOf(Math.max(...size));
  const inset = Math.min(...size.filter((_, i) => i !== ax), size[ax] / 4) / 2;
  const mid = p.min.map((v, i) => (v + p.max[i]) / 2);
  const end = (v: number): V3 => apply(m, mid.map((q, i) => (i === ax ? v : q)));
  return [end(p.min[ax] + inset), end(p.max[ax] - inset)];
}

const near = (q: V3, x: number, reach: number) => Math.abs(q[0] - x) < reach;

/** What stands on a solid axle and what swings between it and the frame. */
function axleRig(cfg: Config, asm: DriveAsm, parts: Map<string, DrivePart>, front: boolean, x: number, z: number, half: number): AxleRig {
  const rig: AxleRig = { x, z, half, members: new Set(), swings: [], leaves: [] };
  const reach = Math.min(45, cfg.body.wheelbase * 0.2);
  const steered = new Set(asm.steer.flatMap((g) => [...g.members, ...(g.joint?.members ?? [])]));
  const linkage = new Set(asm.linkage);
  const word = front ? 'front' : 'rear';
  const shaft: { k: number; ends: V3[] }[] = [];
  asm.instances.forEach((q, k) => {
    const p = parts.get(q.part);
    if (!p) return;
    const id = q.part;
    const c = centre(p, q.m);
    if (/^ds-/.test(id)) {
      if (id.endsWith(word)) shaft.push({ k, ends: barEnds(p, q.m) });
      return;
    }
    if (Math.sign(c[0]) !== (front ? 1 : -1) && !(front && linkage.has(id))) return;
    if (/^(susp-link|shock-(?!tower))/.test(id)) {
      const [e0, e1] = barEnds(p, q.m);
      const [a, b] = id.startsWith('shock') ? (e0[2] > e1[2] ? [e0, e1] : [e1, e0]) : Math.abs(e0[0] - x) > Math.abs(e1[0] - x) ? [e0, e1] : [e1, e0];
      rig.swings.push({ k, a, b, stretch: id.startsWith('shock') });
    } else if (/^leaf-spring/.test(id)) {
      const lo = apply(q.m, p.min)[2], hi = apply(q.m, p.max)[2];
      rig.leaves.push({ k, top: Math.max(lo, hi), mid: Math.min(lo, hi) });
    } else if (
      p.group === 'wheels' || steered.has(k) || (front && linkage.has(id)) ||
      new RegExp(`^(axle-${word}|axle-stub-${word}|axle-pinion-${word}|c-hub|knuckle|ring-|bevel-pinion|link-\\d|horn-ext|drag-link|micro-(beam|bracket|cover))`).test(id) ||
      (/^(uj-|bearing-(?!block)|circlip)/.test(id) && near(c, x, reach)) ||
      (front && /^servo/.test(id) && cfg.steering.kind === 'servo') ||
      (cfg.type === 'crawler' && cfg.drive.motorAt === 'axle' && /^(motor|spur-|pinion-)/.test(id))
    ) rig.members.add(k);
  });
  if (shaft.length) {
    // tube and rod of a driveshaft lie on one line: its far end stays at the gearbox
    const ends = shaft.flatMap((s) => s.ends).sort((p, q) => Math.abs(q[0] - x) - Math.abs(p[0] - x));
    for (const s of shaft) rig.swings.push({ k: s.k, a: ends[0], b: ends[ends.length - 1], stretch: true });
  }
  return rig;
}

export function buildRig(cfg: Config, asm: DriveAsm, parts: Map<string, DrivePart>, rollers: RigRoller[], suspended: { front: boolean; rear: boolean }, circles: Circle2[]): Rig {
  const rig: Rig = {
    asm, steerOpt: { wheelbase: cfg.body.wheelbase, ackermann: cfg.steering.ackermann },
    front: null, rear: null, wish: null, spins: [], loops: [],
  };
  const wheels = rollers.filter((r) => r.kind === 'wheel');
  const wish = cfg.type === 'buggy';
  for (const front of [true, false]) {
    if (!(front ? suspended.front : suspended.rear) || wish) continue;
    const w = wheels.find((r) => r.front === front)!;
    rig[front ? 'front' : 'rear'] = axleRig(cfg, asm, parts, front, w.x, w.z, Math.abs(w.y));
  }
  if (wish && suspended.front && asm.poses?.length) {
    const hub = asm.steer[0]?.members[0];
    const lift = (i: number) => new Map(asm.poses![i].moves).get(hub)?.[14] ?? 0;
    const up = asm.poses.findIndex((_, i) => lift(i) > 0), down = asm.poses.findIndex((_, i) => lift(i) < 0);
    const moves = (i: number) => new Map(i < 0 ? [] : asm.poses![i].moves);
    const side = new Map<number, 1 | -1>();
    for (const m of [moves(up), moves(down)]) for (const k of m.keys()) {
      const q = asm.instances[k];
      side.set(k, centre(parts.get(q.part)!, q.m)[1] >= 0 ? 1 : -1);
    }
    rig.wish = { bump: up < 0 ? 0 : lift(up), droop: down < 0 ? 0 : -lift(down), up: moves(up), down: moves(down), side };
  }

  // what turns with the wheels: everything round their axis line
  asm.instances.forEach((q, k) => {
    const p = parts.get(q.part);
    if (!p) return;
    const c = centre(p, q.m);
    const id = q.part;
    if (p.group === 'wheels' || /^(axle-(front|rear|stub)(?!-(top|bottom))|stub-axle|ring-|spur-|uj-)/.test(id)) {
      // (a part lying off the line, such as a gearbox gear, does not turn here)
      const r = wheels.findIndex((w) => Math.abs(c[0] - w.x) < 1.5 && Math.abs(c[2] - w.z) < 1.5 && (Math.abs(c[1]) < 3 || Math.sign(c[1]) === w.side));
      if (r >= 0) rig.spins.push({ k, r, at: [wheels[r].x, 0, wheels[r].z], ratio: 1, along: 'y' });
      return;
    }
    const teeth = /^pinion-(\d+)/.exec(id);
    // a pinion beside its spur on the wheel axis, both along Y
    if (teeth && Math.abs(q.m[9]) > 0.99) {
      const spur = asm.instances.find((o) => /^spur-\d+/.test(o.part) && Math.hypot(o.m[12] - c[0], o.m[14] - c[2]) < 80);
      const z = spur && +/^spur-(\d+)/.exec(spur.part)![1];
      const r = spur ? rollers.findIndex((w) => Math.abs(w.x - spur.m[12]) < 2 && Math.abs(w.z - spur.m[14]) < 2) : -1;
      if (z && r >= 0) rig.spins.push({ k, r, at: [c[0], 0, c[2]], ratio: -z / +teeth[1], along: 'y' });
    }
  });

  rollers.forEach((r, i) => {
    if (r.screw) rig.spins.push({ k: r.screw.inst, r: i, at: [0, r.y, r.z], ratio: r.screw.hand, along: 'x' });
    if (r.kind !== 'track') return;
    const { length } = beltPath(circles, 8);
    const loop: Rig['loops'][number] = { r: i, side: r.side, circles, length, links: [], belts: [], pitch: 0, teeth: cfg.tracks.sprocketTeeth, linkPitch: cfg.tracks.pitch };
    const links: number[] = [];
    asm.instances.forEach((q, k) => {
      const p = parts.get(q.part)!;
      const c = centre(p, q.m);
      if (Math.sign(c[1]) !== r.side) return;
      if (q.part === 'track-link') links.push(k);
      else if (q.part.startsWith('track-belt')) loop.belts.push(k);
      else if (/^(sprocket|idler|road-wheel)/.test(q.part)) {
        const ci = circles.find((o) => Math.hypot(o.x - q.m[12], o.z - q.m[14]) < 1);
        if (ci) rig.spins.push({ k, r: i, at: [ci.x, 0, ci.z], ratio: r.r / ci.r, along: 'y' });
      }
    });
    loop.links = links.map((k, n) => ({ k, s: n / links.length }));
    loop.pitch = asm.stats.beltTeeth ? length / asm.stats.beltTeeth : links.length ? length / links.length : 0;
    // the sprocket turns a tooth a link: its valleys stay on the hinges
    if (links.length) for (const s of rig.spins) if (s.r === i && asm.instances[s.k].part.startsWith('sprocket')) s.ratio = (r.r * 2 * Math.PI) / (loop.teeth * loop.pitch);
    rig.loops.push(loop);
  });
  return rig;
}

/** The motion of a solid axle whose left and right wheels stand `l` and `r` higher than drawn. */
export function axleMove(a: AxleRig, l: number, r: number): Mat4 {
  const roll = Math.atan2(l - r, 2 * a.half) / (Math.PI / 180);
  return mul(translation(a.x, 0, a.z + (l + r) / 2), mul(rotX(roll), translation(-a.x, 0, -a.z)));
}

/** Turns `a → b` onto `a → c` about `a`; `stretch`ed to reach it, or as long as it is. */
function swingTo(a: V3, b: V3, c: V3, stretch: boolean): Mat4 {
  const v0 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const l0 = Math.hypot(...v0) || 1, l1 = Math.hypot(...v1) || 1;
  const u = v0.map((q) => q / l0), w = v1.map((q) => q / l1);
  const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const cs = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  const g = 1 / Math.max(1e-6, 1 + cs);
  const R = (i: number, j: number) => {
    const K = i === j ? 0 : (i + 1) % 3 === j ? -cr[3 - i - j] : cr[3 - i - j];
    return (i === j ? cs : 0) + K + g * cr[i] * cr[j];
  };
  const e = stretch ? l1 / l0 - 1 : 0;
  const m = identity();
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += R(i, k) * ((k === j ? 1 : 0) + e * u[k] * u[j]);
    m[j * 4 + i] = s;
  }
  return mul(translation(a[0], a[1], a[2]), mul(m, translation(-a[0], -a[1], -a[2])));
}

/** Part of the way from "as it stands" to `m` (small motions): blended axes, squared up again. */
export function blend(m: Mat4, t: number): Mat4 {
  if (t <= 0) return identity();
  const o = identity().map((v, i) => v + (m[i] - v) * t);
  const len = (i: number) => Math.hypot(o[i], o[i + 1], o[i + 2]) || 1;
  const x = [0, 1, 2].map((i) => o[i] / len(0));
  const d = x[0] * o[4] + x[1] * o[5] + x[2] * o[6];
  const y0 = [0, 1, 2].map((i) => o[4 + i] - d * x[i]);
  const ly = Math.hypot(...y0) || 1;
  const y = y0.map((v) => v / ly);
  const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, o[12], o[13], o[14], 1];
}

export interface RigState {
  /** inner wheel angle, deg, + = left */
  steer: number;
  /** wheel travel per roller, mm, + = up; and how far each has rolled, mm */
  q: ArrayLike<number>;
  path: ArrayLike<number>;
}

/**
 * Extra transform of every instance that moves (vehicle frame, before the instance's own), and the track
 * belts' run, mm. `steerCache` keeps the solved linkage between calls.
 */
export function poseRig(rig: Rig, rollers: RigRoller[], st: RigState, steerCache: { deg: number; pose: Map<number, Mat4> }): Map<number, Mat4> {
  const out = new Map<number, Mat4>();
  const { asm } = rig;
  if (asm.steer.length && Math.abs(steerCache.deg - st.steer) > 0.02) {
    steerCache.deg = st.steer;
    steerCache.pose = steerPose(asm, st.steer, rig.steerOpt);
  }
  const then = (k: number, m: Mat4) => out.set(k, out.has(k) ? mul(m, out.get(k)!) : m);
  // innermost first: spin, then steering, then the suspension
  for (const s of rig.spins) {
    const w = rollers[s.r];
    const a = ((st.path[s.r] / w.r) * s.ratio * 180) / Math.PI;
    const turn = s.along === 'y' ? rotY(a % 360) : rotX(a % 360);
    then(s.k, mul(translation(s.at[0], s.at[1], s.at[2]), mul(turn, translation(-s.at[0], -s.at[1], -s.at[2]))));
  }
  if (asm.steer.length) for (const [k, m] of steerCache.pose) then(k, m);
  for (const front of [true, false]) {
    const a = front ? rig.front : rig.rear;
    if (!a) continue;
    const of = (side: number) => st.q[rollers.findIndex((r) => r.kind === 'wheel' && r.front === front && r.side === side)] ?? 0;
    const M = axleMove(a, of(1), of(-1));
    for (const k of a.members) then(k, M);
    for (const s of a.swings) then(s.k, swingTo(s.a, s.b, apply(M, s.b), s.stretch));
    for (const l of a.leaves) {
      const side = asm.instances[l.k].m[13] >= 0 ? 1 : -1;
      const f = Math.max(0.1, 1 - (((of(1) + of(-1)) / 2 + side * 0.35 * (of(1) - of(-1)) / 2)) / Math.max(8, l.top - l.mid));
      const m = identity();
      m[10] = f;
      m[14] = l.top * (1 - f);
      then(l.k, m);
    }
  }
  if (rig.wish) {
    const w = rig.wish;
    const of = (side: number) => st.q[rollers.findIndex((r) => r.kind === 'wheel' && r.front && r.side === side)] ?? 0;
    for (const [k, side] of w.side) {
      const q = of(side);
      const m = q >= 0 ? w.up.get(k) : w.down.get(k);
      const full = q >= 0 ? w.bump : w.droop;
      if (m && full > 0) then(k, blend(m, Math.min(1.2, Math.abs(q) / full)));
    }
  }
  for (const l of rig.loops) {
    if (!l.links.length) continue;
    const n = l.links.length;
    // seen from +Y the loop runs counter-clockwise: its lower run goes ahead, a vehicle's goes back
    const run = -st.path[l.r] / l.pitch;
    const shift = run - Math.floor(run);
    const step = Math.floor(run);
    const { samples } = linkPath(l.circles, l.teeth, l.linkPitch, shift);
    const rest = linkPath(l.circles, l.teeth, l.linkPitch).samples;
    for (let i = 0; i < n; i++) {
      const to = samples[(((i + step) % n) + n) % n], from = rest[i];
      out.set(l.links[i].k, mul(translation(to.x, 0, to.z), mul(rotY(from.ang - to.ang), translation(-from.x, 0, -from.z))));
    }
  }
  return out;
}

/** `n` points round the loop, all moved on by `d` mm. */
export function loopAt(circles: Circle2[], length: number, n: number, d: number): { samples: { x: number; z: number; ang: number }[] } {
  const at = loopPoint(circles);
  return { samples: Array.from({ length: n }, (_, i) => at((((i * length) / n + d) % length + length) % length)) };
}

type Seg = { len: number; x: number; z: number; ang: number; r: number };
const loops = new WeakMap<Circle2[], (s: number) => { x: number; z: number; ang: number }>();

/** Point of the loop at `s` mm from its start (the same start and way round as `beltPath`). */
export function loopPoint(circles: Circle2[]): (s: number) => { x: number; z: number; ang: number } {
  const old = loops.get(circles);
  if (old) return old;
  const segs: Seg[] = [];
  const k = circles.length;
  const normal = (a: Circle2, b: Circle2) => Math.atan2(b.z - a.z, b.x - a.x) - Math.acos(Math.max(-1, Math.min(1, (a.r - b.r) / Math.hypot(b.x - a.x, b.z - a.z))));
  const norm = circles.map((c, i) => normal(c, circles[(i + 1) % k]));
  for (let i = 0; i < k; i++) {
    const c = circles[i], n = circles[(i + 1) % k], a = norm[i];
    const x0 = c.x + c.r * Math.cos(a), z0 = c.z + c.r * Math.sin(a);
    const x1 = n.x + n.r * Math.cos(a), z1 = n.z + n.r * Math.sin(a);
    segs.push({ len: Math.hypot(x1 - x0, z1 - z0), x: x0, z: z0, ang: Math.atan2(z1 - z0, x1 - x0), r: 0 });
    let out = norm[(i + 1) % k];
    while (out < a) out += 2 * Math.PI;
    segs.push({ len: (out - a) * n.r, x: n.x, z: n.z, ang: a, r: n.r });
  }
  const deg = 180 / Math.PI;
  const f = (s: number) => {
    let i = 0;
    while (i < segs.length - 1 && s > segs[i].len) s -= segs[i++].len;
    const g = segs[i];
    if (!g.r) return { x: g.x + s * Math.cos(g.ang), z: g.z + s * Math.sin(g.ang), ang: g.ang * deg };
    const a = g.ang + s / g.r;
    return { x: g.x + g.r * Math.cos(a), z: g.z + g.r * Math.sin(a), ang: (a + Math.PI / 2) * deg };
  };
  loops.set(circles, f);
  return f;
}

/** Where a pivot's wheel centre and axis stand when it turns `deg` about `axis` through `p`. */
export function turnAbout(p: V3, axis: V3, deg: number, q: V3): V3 {
  // (kingpins stand close to upright: their small lean is kept)
  const yaw = Math.abs(axis[2]) > 0.999 ? mul(translation(p[0], p[1], p[2]), mul(rotZ(deg), translation(-p[0], -p[1], -p[2]))) : null;
  if (yaw) return apply(yaw, q);
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const v = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const d = (axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]) * (1 - c);
  const w = [axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]];
  return [p[0] + v[0] * c + w[0] * s + axis[0] * d, p[1] + v[1] * c + w[1] * s + axis[1] * d, p[2] + v[2] * c + w[2] * s + axis[2] * d];
}
