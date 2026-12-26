/**
 * Functional checks of a built assembly: parts that occupy the same space,
 * how far the steered wheels really turn before something hits, and the real
 * ground clearance under the lowest non-rolling part.
 *
 * Pure TypeScript: solid queries go through `CheckOps`, which the worker and
 * the tests back with the manifold evaluator.
 */
import { cyl, type S3 } from '../cad/csg';
import { apply, mul, translation, type Mat4 } from '../cad/transform';
import { screwSpec } from '../model/catalog/hardware';
import { alignZ } from '../parts/steering';
import { HULL_PROUD, LOCK_NUT_EXTRA } from './ctx';
import { solveSteer } from './linkage';
import { partParams } from './params';
import type { Assembly, Explain, SteerGroup, Warning } from './types';

type V3 = [number, number, number];

export interface ShapeInfo {
  min: V3;
  max: V3;
  volume: number;
  positions: Float32Array;
}

export interface CheckOps {
  shape(partId: string): ShapeInfo | undefined;
  intersect(a: string, ma: Mat4, b: string, mb: Mat4, withMesh: boolean): { volume: number; mesh: { positions: Float32Array; indices: Uint32Array } | null };
  /** volume shared by a free solid (placed by `m`) and part `b`; without it the screw check is skipped */
  probe?(node: S3, m: Mat4, b: string, mb: Mat4): number;
}

export interface Clash {
  a: string;
  b: string;
  ia: number;
  ib: number;
  volume: number;
  /** shared region, vehicle frame */
  mesh: { positions: Float32Array; indices: Uint32Array } | null;
}

export interface SteerLimit {
  /** degrees the vehicle can steer left / right before a wheel end hits something */
  left: number;
  right: number;
  wanted: number;
  blockLeft?: string;
  blockRight?: string;
}

export interface CheckResult {
  clashes: Clash[];
  steer: SteerLimit | null;
  ground: { z: number; part: string } | null;
  warnings: Warning[];
  passed: string[];
}

/** Overlap below this (mm³) is mesh noise or a deliberate snug fit. */
export const CLASH_MIN_VOLUME = 3;

interface Box { min: V3; max: V3 }

function worldBox(info: ShapeInfo, m: Mat4): Box {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 8; k++) {
    const p = apply(m, [k & 1 ? info.max[0] : info.min[0], k & 2 ? info.max[1] : info.min[1], k & 4 ? info.max[2] : info.min[2]]);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  return { min, max };
}

const overlaps = (a: Box, b: Box, shrink = 0.15) =>
  a.min[0] + shrink < b.max[0] && b.min[0] + shrink < a.max[0] && a.min[1] + shrink < b.max[1] && b.min[1] + shrink < a.max[1] && a.min[2] + shrink < b.max[2] && b.min[2] + shrink < a.max[2];

/** Rotation by `deg` about the line through `p` along unit `axis`. */

/**
 * First touch along a steering sweep 0…`max`: parts can pass through each other on the way and be clear
 * again at full lock, so the sweep is sampled every ≤5° before the caller narrows the angle down.
 */
/** steering limit at the linear actuator's end stop */
const STROKE_NAME = 'конец хода ползуна';

function firstHit(max: number, hitAt: (deg: number) => string | null): { lo: number; hi: number; hit: string } | null {
  const n = Math.max(1, Math.ceil(max / 5));
  let lo = 0;
  for (let i = 1; i <= n; i++) {
    const a = (max * i) / n;
    const hit = hitAt(a);
    if (hit) return { lo, hi: a, hit };
    lo = a;
  }
  return null;
}

export function rotationAbout(p: V3, axis: V3, deg: number): Mat4 {
  const a = (deg * Math.PI) / 180;
  const [x, y, z] = axis;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  const r: Mat4 = [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
  return mul(translation(p[0], p[1], p[2]), mul(r, translation(-p[0], -p[1], -p[2])));
}

/**
 * Steered wheel angle on one side for the inner-wheel lock `deg` (+ = left turn): with Ackermann the
 * outer wheel turns less, both aimed at one point on the rear axle line.
 */
export function wheelAngle(deg: number, side: 1 | -1, kp: number, o: { wheelbase: number; ackermann: boolean }): number {
  if (!o.ackermann || Math.abs(deg) < 0.01) return deg;
  const inner = Math.sign(deg) === side;
  if (inner) return deg;
  const t = Math.tan((Math.abs(deg) * Math.PI) / 180);
  const rc = o.wheelbase / t + kp; // turn centre to the car centre line
  return (Math.sign(deg) * Math.atan(o.wheelbase / (rc + kp)) * 180) / Math.PI;
}

/**
 * Pose of a knuckle's drive joint (`SteerGroup.joint`) when its wheel turns `deg`: half the turn about
 * the kingpin, its middle moved to halfway between the bend pins (one fixed on the axle shaft, one
 * turning with the stub, each `s` from the kingpin).
 */
function jointPose(g: SteerGroup, deg: number): Mat4 {
  const out: V3 = [0, g.pivot[1] >= 0 ? 1 : -1, 0];
  const r = apply(rotationAbout([0, 0, 0], g.axis, deg), out);
  const s = g.joint?.s ?? 0;
  return mul(translation((s / 2) * (r[0] - out[0]), (s / 2) * (r[1] - out[1]), (s / 2) * (r[2] - out[2])), rotationAbout(g.pivot, g.axis, deg / 2));
}

/**
 * Steering preview pose: the extra transform of every instance that moves when the inner wheel locks
 * `deg` (+ = left). Knuckles, stubs and wheels turn about their kingpins. With the linkage recorded
 * (`asm.kin`) the outer wheel, rod, links, horn and slider take their solved positions; past the point
 * where the linkage jams (or without it) the outer wheel follows ideal Ackermann and the linkage the
 * mean displacement of the arm tips.
 */
export function steerPose(asm: Pick<Assembly, 'kin' | 'steer' | 'instances' | 'linkage'>, deg: number, o: { wheelbase: number; ackermann: boolean }): Map<number, Mat4> {
  if (asm.kin) {
    const st = solveSteer(asm.kin, deg);
    if (st.ok) {
      const out = new Map<number, Mat4>(st.poses);
      for (const g of asm.steer) {
        const a = g.pivot[1] >= 0 ? st.left : st.right;
        const rot = rotationAbout(g.pivot, g.axis, a);
        for (const k of g.members) out.set(k, rot);
        if (g.joint) for (const k of g.joint.members) out.set(k, jointPose(g, a));
      }
      return out;
    }
  }
  const out = new Map<number, Mat4>();
  const disp: V3[] = [];
  for (const g of asm.steer) {
    const side = g.pivot[1] >= 0 ? 1 : -1;
    const a = wheelAngle(deg, side, Math.abs(g.pivot[1]), o);
    const rot = rotationAbout(g.pivot, g.axis, a);
    for (const k of g.members) out.set(k, rot);
    if (g.joint) for (const k of g.joint.members) out.set(k, jointPose(g, a));
    if (g.tip) {
      const p = apply(rot, g.tip);
      disp.push([p[0] - g.tip[0], p[1] - g.tip[1], p[2] - g.tip[2]]);
    }
  }
  if (disp.length) {
    const d = [0, 1, 2].map((i) => disp.reduce((s, v) => s + v[i], 0) / disp.length);
    const tr = translation(d[0], d[1], d[2]);
    // drive-joint parts stay out of it (the centre driveshafts' blocks are the knuckles' part too)
    const jointParts = new Set(asm.steer.flatMap((g) => g.joint?.members ?? []).map((k) => asm.instances[k].part));
    const linkage = new Set(asm.linkage.filter((p) => !jointParts.has(p)));
    asm.instances.forEach((inst, k) => {
      if (linkage.has(inst.part) && !out.has(k)) out.set(k, tr);
    });
  }
  return out;
}

/** Clashes of the turned wheel ends (steer members, as in the sweep) with the parts that stay put, at a pose. */
export function poseClashes(asm: Assembly, ops: CheckOps, pose: Map<number, Mat4>, withMeshes = true): Clash[] {
  const allowed = new Set(asm.allow.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  const moving = new Set(asm.steer.flatMap((g) => g.members));
  const linkage = new Set(asm.linkage);
  const infos = asm.instances.map((i) => ops.shape(i.part));
  const statics = asm.instances.map((_, k) => k).filter((k) => !pose.has(k) && infos[k] && !linkage.has(asm.instances[k].part));
  const staticBox = new Map(statics.map((k) => [k, worldBox(infos[k]!, asm.instances[k].m)]));
  const out: Clash[] = [];
  const posedLinkage = [...pose.keys()].filter((k) => linkage.has(asm.instances[k].part));
  for (const k of [...moving, ...posedLinkage]) {
    const info = infos[k];
    const rot = pose.get(k);
    if (!info || !rot) continue;
    const m = mul(rot, asm.instances[k].m);
    const bk = worldBox(info, m);
    for (const s of statics) {
      if (!overlaps(bk, staticBox.get(s)!)) continue;
      const a = asm.instances[k].part;
      const b = asm.instances[s].part;
      if (allowed.has(`${a}|${b}`)) continue;
      const r = ops.intersect(a, m, b, asm.instances[s].m, withMeshes);
      if (r.volume >= CLASH_MIN_VOLUME) out.push({ a, b, ia: k, ib: s, volume: r.volume, mesh: r.mesh });
    }
  }
  return out.sort((p, q) => q.volume - p.volume);
}

export function checkAssembly(asm: Assembly, ops: CheckOps, opts: { clearance: number; maxAngle: number | null; withMeshes?: boolean }): CheckResult {
  const names = new Map(asm.parts.map((p) => [p.id, p.name]));
  const group = new Map(asm.parts.map((p) => [p.id, p.group]));
  const allowed = new Set<string>();
  for (const [a, b] of asm.allow) {
    allowed.add(`${a}|${b}`);
    allowed.add(`${b}|${a}`);
  }
  const isAllowed = (a: string, b: string) => allowed.has(`${a}|${b}`);
  const rolling = new Set(asm.rolling);
  const infos = asm.instances.map((i) => ops.shape(i.part));
  const boxes = asm.instances.map((inst, k) => (infos[k] ? worldBox(infos[k]!, inst.m) : null));
  const warnings: Warning[] = [];
  const passed: string[] = [];

  // ---- static clashes
  const clashes: Clash[] = [];
  const seenPair = new Set<string>();
  for (let i = 0; i < asm.instances.length; i++) {
    const bi = boxes[i];
    if (!bi) continue;
    for (let j = i + 1; j < asm.instances.length; j++) {
      const bj = boxes[j];
      if (!bj || !overlaps(bi, bj)) continue;
      const a = asm.instances[i].part;
      const b = asm.instances[j].part;
      if (isAllowed(a, b)) continue;
      const r = ops.intersect(a, asm.instances[i].m, b, asm.instances[j].m, opts.withMeshes ?? true);
      if (r.volume < CLASH_MIN_VOLUME) continue;
      clashes.push({ a, b, ia: i, ib: j, volume: r.volume, mesh: r.mesh });
    }
  }
  clashes.sort((p, q) => q.volume - p.volume);
  for (const c of clashes) {
    const key = [c.a, c.b].sort().join('|');
    if (seenPair.has(key)) continue;
    seenPair.add(key);
    const base = `«${names.get(c.a)}» пересекается с «${names.get(c.b)}» (${fmtVol(c.volume)})`;
    const ex = explainOf(asm.explain ?? [], c.a, c.b);
    const scope = [...new Set([...(partParams(c.a) ?? []), ...(partParams(c.b) ?? [])])];
    warnings.push({
      level: 'error',
      msg: ex ? `${base}: ${ex.why}` : `${base} — зона показана красным`,
      ...(ex ? { paths: ex.paths } : {}),
      scope,
      parts: [c.a, c.b],
      key: `clash:${[problemId(c.a), problemId(c.b)].sort().join('|')}`,
    });
  }
  if (clashes.length === 0) passed.push('Детали не пересекаются друг с другом');

  // ---- suspension travel: the moved pieces against everything else
  for (const pose of asm.poses ?? []) {
    const m = new Map(pose.moves);
    const at = asm.instances.map((inst, k) => (m.has(k) ? mul(m.get(k)!, inst.m) : inst.m));
    const box = asm.instances.map((_, k) => (m.has(k) && infos[k] ? worldBox(infos[k]!, at[k]) : boxes[k]));
    const seen = new Set<string>();
    for (const i of m.keys()) for (let j = 0; j < asm.instances.length; j++) {
      if (i === j || (m.has(j) && (j < i || m.get(i) === m.get(j))) || !box[i] || !box[j] || !overlaps(box[i]!, box[j]!)) continue;
      const a = asm.instances[i].part;
      const b = asm.instances[j].part;
      const key = [a, b].sort().join('|');
      // what already clashes at rest is reported there
      if (isAllowed(a, b) || seen.has(key) || seenPair.has(key)) continue;
      const r = ops.intersect(a, at[i], b, at[j], false);
      if (r.volume < CLASH_MIN_VOLUME) continue;
      seen.add(key);
      const scope = [...new Set([...(partParams(a) ?? []), ...(partParams(b) ?? [])])];
      warnings.push({ level: 'error', msg: `${pose.label}: «${names.get(a)}» задевает «${names.get(b)}» (${fmtVol(r.volume)})`, scope, parts: [a, b], key: `pose:${pose.label}:${[problemId(a), problemId(b)].sort().join('|')}` });
    }
    if (!seen.size) passed.push(`${pose.label}: ничего не задевает`);
  }

  // ---- steering sweep
  let steer: SteerLimit | null = null;
  if (opts.maxAngle !== null && asm.steer.length) {
    const moving = new Set<number>(asm.steer.flatMap((g) => g.members));
    const linkage = new Set(asm.linkage);
    const statics = asm.instances.map((_, k) => k).filter((k) => !moving.has(k) && boxes[k] && !linkage.has(asm.instances[k].part));
    const wanted = opts.maxAngle;
    const limit = { left: wanted, right: wanted, blockLeft: undefined as string | undefined, blockRight: undefined as string | undefined };
    const kin = asm.kin;
    if (kin) {
      // the real linkage: both wheels, the rod, links and horn move together; a closure that fails is a jam
      const JAM = '\u0000jam';
      const STROKE = '\u0000stroke';
      const posedLink = [...solveSteer(kin, 1).poses.keys()];
      const hitAt = (deg: number): string | null => {
        const st = solveSteer(kin, deg);
        if (!st.ok) return JAM;
        if (kin.slider?.travel !== undefined && Math.abs(st.slide) > kin.slider.travel + 1e-6) return STROKE;
        const moved: [number, Mat4][] = [];
        for (const g of asm.steer) {
          const rot = rotationAbout(g.pivot, g.axis, g.pivot[1] >= 0 ? st.left : st.right);
          for (const k of g.members) moved.push([k, mul(rot, asm.instances[k].m)]);
        }
        for (const k of posedLink) moved.push([k, mul(st.poses.get(k)!, asm.instances[k].m)]);
        for (const [k, m] of moved) {
          const info = infos[k];
          if (!info) continue;
          const bk = worldBox(info, m);
          for (const s of statics) {
            if (!overlaps(bk, boxes[s]!)) continue;
            const a = asm.instances[k].part;
            const b = asm.instances[s].part;
            if (isAllowed(a, b)) continue;
            if (ops.intersect(a, m, b, asm.instances[s].m, false).volume >= CLASH_MIN_VOLUME) return b;
          }
        }
        return null;
      };
      for (const dir of [1, -1] as const) {
        const key = dir > 0 ? 'left' : 'right';
        const first = firstHit(wanted, (a) => hitAt(dir * a));
        if (!first) continue;
        let { lo, hi, hit: blocker } = first;
        while (hi - lo > 0.5) {
          const mid = (lo + hi) / 2;
          const h = hitAt(dir * mid);
          if (h) {
            hi = mid;
            blocker = h;
          } else lo = mid;
        }
        limit[key] = Math.floor(lo * 2) / 2;
        const name = blocker === JAM ? 'мёртвую точку рулевых тяг' : blocker === STROKE ? STROKE_NAME : names.get(blocker);
        if (dir > 0) limit.blockLeft = name;
        else limit.blockRight = name;
      }
    } else
    for (const g of asm.steer) {
      // obstacles: anything inside the sphere the wheel end sweeps
      let rad = 0;
      for (const k of g.members) {
        const b = boxes[k];
        if (!b) continue;
        for (let c = 0; c < 8; c++) rad = Math.max(rad, Math.hypot((c & 1 ? b.max[0] : b.min[0]) - g.pivot[0], (c & 2 ? b.max[1] : b.min[1]) - g.pivot[1]));
      }
      const zone: Box = { min: [g.pivot[0] - rad, g.pivot[1] - rad, -Infinity], max: [g.pivot[0] + rad, g.pivot[1] + rad, Infinity] };
      const near = statics.filter((k) => overlaps(boxes[k]!, zone, 0));
      const hitAt = (deg: number): string | null => {
        const rot = rotationAbout(g.pivot, g.axis, deg);
        for (const k of g.members) {
          const info = infos[k];
          if (!info) continue;
          const m = mul(rot, asm.instances[k].m);
          const bk = worldBox(info, m);
          for (const s of near) {
            if (!overlaps(bk, boxes[s]!)) continue;
            const a = asm.instances[k].part;
            const b = asm.instances[s].part;
            if (isAllowed(a, b)) continue;
            if (ops.intersect(a, m, b, asm.instances[s].m, false).volume >= CLASH_MIN_VOLUME) return b;
          }
        }
        return null;
      };
      for (const dir of [1, -1] as const) {
        const key = dir > 0 ? 'left' : 'right';
        const cap = limit[key];
        const first = firstHit(cap, (a) => hitAt(dir * a));
        if (!first) continue;
        // binary search the free angle to 0.5°
        let { lo, hi, hit: blocker } = first;
        while (hi - lo > 0.5) {
          const mid = (lo + hi) / 2;
          const h = hitAt(dir * mid);
          if (h) {
            hi = mid;
            blocker = h;
          } else lo = mid;
        }
        limit[key] = Math.floor(lo * 2) / 2;
        if (dir > 0) limit.blockLeft = names.get(blocker);
        else limit.blockRight = names.get(blocker);
      }
    }
    steer = { left: limit.left, right: limit.right, wanted, blockLeft: limit.blockLeft, blockRight: limit.blockRight };
    const worst = Math.min(steer.left, steer.right);
    if (worst < wanted - 0.5) {
      const parts = [steer.left < wanted ? `влево ${steer.left}° — упирается в «${steer.blockLeft}»` : null, steer.right < wanted ? `вправо ${steer.right}° — упирается в «${steer.blockRight}»` : null].filter(Boolean).join('; ');
      // at the actuator's end stop only its stroke, the arm and the angle matter; against a part, the layout too
      const strokeOnly = [steer.left < wanted ? steer.blockLeft : null, steer.right < wanted ? steer.blockRight : null].every((b) => b === null || b === STROKE_NAME);
      const paths = strokeOnly ? ['steering.maxAngle', 'steering.kind', 'linear.stroke', 'steering.armLen'] : ['steering.maxAngle', 'steering.armLen', 'body.track', 'wheels.w'];
      warnings.push({ level: worst < wanted * 0.6 ? 'error' : 'warn', msg: `Колёса поворачиваются меньше заданных ${wanted}°: ${parts}`, paths, scope: strokeOnly ? ['steering', 'linear'] : ['steering', 'body.width', 'wheels.d', 'suspension'], key: 'steer' });
    } else passed.push(`Колёса поворачиваются на ±${wanted}° без касаний`);
  }

  // ---- real ground clearance under non-rolling parts
  let ground: { z: number; part: string } | null = null;
  asm.instances.forEach((inst, k) => {
    const info = infos[k];
    if (!info || group.get(inst.part) === 'wheels' || rolling.has(inst.part)) return;
    const m = inst.m;
    const pos = info.positions;
    let zmin = Infinity;
    for (let v = 0; v < pos.length; v += 3) {
      const z = m[2] * pos[v] + m[6] * pos[v + 1] + m[10] * pos[v + 2] + m[14];
      if (z < zmin) zmin = z;
    }
    if (!ground || zmin < ground.z) ground = { z: zmin, part: inst.part };
  });
  if (ground) {
    const g = ground as { z: number; part: string };
    const z = Math.round(g.z * 10) / 10;
    const paths = groundFix(g.part);
    const about = { paths, scope: partParams(g.part) ?? [], parts: [g.part], key: `ground:${problemId(g.part)}` };
    if (z < 0.5) warnings.push({ level: 'error', msg: `«${names.get(g.part)}» опускается до земли (${z} мм) — машина ляжет на него`, ...about });
    else if (z < Math.min(opts.clearance * 0.6, opts.clearance - 6)) warnings.push({ level: 'warn', msg: `Реальный клиренс ${z} мм вместо ${opts.clearance}: ниже всех «${names.get(g.part)}» — будет цеплять пузом`, ...about });
    else passed.push(`Реальный клиренс ${z} мм (ниже всех — «${names.get(g.part)}»)`);
  }

  // ---- a tank climbs with its tracks: nothing else may meet an obstacle first
  const proud = outOfTracks(asm, infos);
  if (proud) {
    for (const end of ['front', 'rear'] as const) {
      const all = proud[end];
      if (!all.length) continue;
      const worst = all[0];
      // a bumper covers what is behind it: take it off and the hull draws back by itself
      const list = worst.part.startsWith('bumper') ? [worst] : all;
      if (worst.part.startsWith('hull-plate') && asm.warnings.some((w) => w.key === HULL_PROUD)) continue;
      const mm = Math.round(worst.by);
      const more = list.length > 1 ? ` (и ещё ${list.slice(1, 3).map((q) => `«${names.get(q.part)}»`).join(', ')}${list.length > 3 ? '…' : ''})` : '';
      warnings.push({
        // a note for a bumper, put there on purpose, and for the tail: the nose meets every step
        level: end === 'front' && !worst.part.startsWith('bumper') ? 'warn' : 'info',
        msg: `${end === 'front' ? 'Спереди' : 'Сзади'} за гусеницы на ${mm} мм выступает «${names.get(worst.part)}»${more}: ${end === 'front' ? 'на препятствие танк упрётся этим, а не заедет' : 'задним ходом на препятствие танк упрётся этим'}`,
        paths: proudFix(list.map((q) => q.part)),
        scope: partParams(worst.part) ?? [],
        parts: list.map((q) => q.part),
        key: `proud:${end}:${problemId(worst.part)}`,
      });
    }
    if (!proud.front.length && !proud.rear.length) passed.push('Препятствие спереди и сзади первыми встречают гусеницы');
  }

  // ---- fastening: every screw finds a hole in each part on its shank, and room for its head and nut
  const fix = asm.fixings ?? [];
  if (fix.length && ops.probe) {
    const found = new Map<string, Warning>();
    for (const f of fix) {
      const sp = screwSpec(f.m);
      const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1], f.b[2] - f.a[2]);
      if (len < 0.2) continue;
      const u: V3 = [(f.b[0] - f.a[0]) / len, (f.b[1] - f.a[1]) / len, (f.b[2] - f.a[2]) / len];
      const at = (p: V3, d: number): V3 => [p[0] + u[0] * d, p[1] + u[1] * d, p[2] + u[2] * d];
      const nutH = sp.nutH + LOCK_NUT_EXTRA;
      // [from, to, radius, what is in the way, allowed overlap mm³]
      const probes: [V3, V3, number, string, number][] = [[at(f.a, 0.05), at(f.b, -0.05), 0.4, 'нет отверстия в', 0.05]];
      if (!f.csk) probes.push([at(f.b, 0.05), at(f.b, 0.05 + sp.headH), sp.headD / 2 + 0.2, 'головке мешает', 0.3]);
      if (f.nut) probes.push([at(f.a, -0.05 - nutH), at(f.a, -0.05), sp.nutAF / Math.sqrt(3) + 0.2, 'гайке мешает', 0.3]);
      for (const [p0, p1, r, kind, tolV] of probes) {
        const { tf, len: l } = alignZ(p0, p1);
        const node = cyl(r, l, { seg: 12 });
        const box: Box = { min: [0, 1, 2].map((i) => Math.min(p0[i], p1[i]) - r) as V3, max: [0, 1, 2].map((i) => Math.max(p0[i], p1[i]) + r) as V3 };
        asm.instances.forEach((inst, k) => {
          if (!boxes[k] || !overlaps(box, boxes[k]!, 0) || f.drawn?.includes(inst.part)) return;
          const key = `fix:${f.what}:${kind}:${problemId(inst.part)}`;
          if (found.has(key)) return;
          if (ops.probe!(node, tf.m, inst.part, inst.m) <= tolV) return;
          found.set(key, {
            level: 'error',
            msg: `Винт M${f.m} (${f.what}): ${kind} «${names.get(inst.part)}»`,
            scope: partParams(inst.part) ?? [],
            parts: [inst.part],
            key,
          });
        });
      }
    }
    warnings.push(...found.values());
    if (!found.size) passed.push(`Винты (${fix.length}): отверстия на месте, головкам и гайкам хватает места`);
  }
  return { clashes, steer, ground, warnings, passed };
}

/** Part id without its size suffixes ('shock-49' -> 'shock', 'link-hanger-9-15' -> 'link-hanger'): same problem across sizes. */
export function problemId(id: string): string {
  return id.replace(/(-\d+(\.\d+)?)+$/, '');
}

function explainOf(list: Explain[], a: string, b: string): Explain | undefined {
  const m = (id: string, ps: string[]) => ps.some((p) => id === p || id.startsWith(p));
  return list.find((e) => (m(a, e.a) && m(b, e.b)) || (m(a, e.b) && m(b, e.a)));
}

function fmtVol(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(1)} см³` : `${Math.round(v)} мм³`;
}

/** Standing out of the tracks by less than this does not stop a tank, mm. */
const PROUD_MIN = 0.5;

/**
 * Parts that stand out of the tracks' side outline ahead and behind, the farthest first; null without tracks.
 * An obstacle comes as a wall, a ramp or a step's edge from below: the outline is compared in every direction
 * from straight ahead to steeply down.
 */
export function outOfTracks(asm: Assembly, infos: readonly (ShapeInfo | undefined)[]): { front: { part: string; by: number }[]; rear: { part: string; by: number }[] } | null {
  const N = 29; // every 3°, up to 84° below the horizon
  const dirs = Array.from({ length: N }, (_, k) => [Math.cos((k * Math.PI) / 60), Math.sin((k * Math.PI) / 60)]);
  const track = new Float64Array(2 * N).fill(-Infinity);
  const others = new Map<string, Float64Array>();
  asm.instances.forEach((inst, i) => {
    const info = infos[i];
    if (!info) return;
    let h: Float64Array = track;
    if (!inst.part.startsWith('track-')) {
      h = others.get(inst.part) ?? new Float64Array(2 * N).fill(-Infinity);
      others.set(inst.part, h);
    }
    const m = inst.m;
    const pos = info.positions;
    for (let v = 0; v < pos.length; v += 3) {
      const x = m[0] * pos[v] + m[4] * pos[v + 1] + m[8] * pos[v + 2] + m[12];
      const z = m[2] * pos[v] + m[6] * pos[v + 1] + m[10] * pos[v + 2] + m[14];
      for (let k = 0; k < N; k++) {
        const down = dirs[k][1] * z;
        const along = dirs[k][0] * x;
        if (along - down > h[k]) h[k] = along - down;
        if (-along - down > h[N + k]) h[N + k] = -along - down;
      }
    }
  });
  if (track[0] === -Infinity) return null;
  const side = (from: number) => [...others]
    .map(([part, h]) => ({ part, by: Math.max(...dirs.map((_, k) => h[from + k] - track[from + k])) }))
    .filter((q) => q.by > PROUD_MIN)
    .sort((a, b) => b.by - a.by);
  return { front: side(0), rear: side(N) };
}

/** Settings that take parts (the farthest out first) back behind the tracks. */
function proudFix(parts: string[]): string[] {
  if (parts[0].startsWith('bumper')) return ['body.bumpers'];
  if (parts.includes('tt-cradle')) return ['drive.motorTurn', 'body.wheelbase'];
  if (/^(spur|pinion)-/.test(parts[0])) return ['drive.spur', 'drive.module', 'tracks.sprocketTeeth'];
  if (parts[0].startsWith('motor')) return ['tracks.sprocketTeeth', 'drive.spur'];
  return ['body.wheelbase', 'body.clearance', 'body.length'];
}

/** Settings that lift the lowest part off the ground, by part id. */
function groundFix(part: string): string[] {
  if (/^(spur|pinion)-/.test(part)) return ['drive.spur', 'drive.pinion', 'drive.module', 'wheels.d'];
  if (/^(axle-housing|diff|ring)/.test(part)) return ['drive.ring', 'wheels.d'];
  if (part.startsWith('bumper')) return ['body.bumpers', 'body.clearance'];
  return ['body.clearance', 'wheels.d'];
}
