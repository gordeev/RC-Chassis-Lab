/**
 * Fastening: every screw finds a hole in each part on its shank and room for its head and nut, meets no other
 * screw, and a tool gets to it. The tool is tried in every position it can be used in; what stands in its way
 * must come off first, and the whole vehicle must come apart screw by screw that way (and so go together).
 */
import { buildBvh, segments2, touches, type Bvh } from '../cad/bvh';
import { cyl, type S3 } from '../cad/csg';
import { apply, type Mat4 } from '../cad/transform';
import { screwHead, screwSpec, spannerR, type HeadSpec, type ScrewHead } from '../model/catalog/hardware';
import { alignZ } from '../parts/steering';
import { problemId, type CheckOps, type ShapeInfo } from './check';
import { LOCK_NUT_EXTRA } from './ctx';
import { partParams } from './params';
import type { Assembly, Fixing, Warning } from './types';

type V3 = [number, number, number];

/** How a tool gets to a screw: straight from above, a key's short end from the side, a ball end at a slant, a spanner. */
export type ToolWay = 'straight' | 'side' | 'slant' | 'spanner';

/** What the check found out about one screw, in the order of `Assembly.fixings`. */
export interface ScrewAccess {
  /** instances it holds together, and the one its head rests on */
  holds: number[];
  seat: number | null;
  /** null: the tool never reaches it */
  way: ToolWay | null;
  /** its nut is held with a spanner from the side, or a socket straight on */
  nutWay?: 'side' | 'straight';
  /** instances and screws that come off before it can be undone (are put on after it) */
  parts: number[];
  screws: number[];
  /** round of taking the vehicle apart it comes out in, 1 first */
  turn: number;
}

/** What has to be out of the way for one position of the tool. */
interface Way { kind: ToolWay; parts: Set<number>; screws: Set<number> }

const add = (p: V3, u: V3, d: number): V3 => [p[0] + u[0] * d, p[1] + u[1] * d, p[2] + u[2] * d];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** `v` turned by `deg` about the unit axis `u` through `o`. */
function turned(v: V3, o: V3, u: V3, deg: number): V3 {
  const a = (deg * Math.PI) / 180;
  const p: V3 = [v[0] - o[0], v[1] - o[1], v[2] - o[2]];
  const c = Math.cos(a), s = Math.sin(a), k = (u[0] * p[0] + u[1] * p[1] + u[2] * p[2]) * (1 - c);
  const x = cross(u, p);
  return [o[0] + p[0] * c + x[0] * s + u[0] * k, o[1] + p[1] * c + x[1] * s + u[1] * k, o[2] + p[2] * c + x[2] * s + u[2] * k];
}

/** World to part frame of an instance. */
function inverse(m: Mat4): Mat4 {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const r = [A / det, (c * h - b * i) / det, (b * f - c * e) / det, 0, B / det, (a * i - c * g) / det, (c * d - a * f) / det, 0, C / det, (b * g - a * h) / det, (a * e - b * d) / det, 0, 0, 0, 0, 1];
  const t = apply(r, [m[12], m[13], m[14]]);
  r[12] = -t[0];
  r[13] = -t[1];
  r[14] = -t[2];
  return r;
}

/** A screw's solids in the vehicle: its shank to the real tip, its head, its nut. */
export interface ScrewShape { dir: V3; tip: V3; head: HeadSpec; nutH: number }

/** `dir` points from the tip to the head; `tip` is where the shank really ends (past the nut). */
export function screwShape(f: Fixing, kind: ScrewHead): ScrewShape {
  const dir = unit([f.b[0] - f.a[0], f.b[1] - f.a[1], f.b[2] - f.a[2]]);
  const sp = screwSpec(f.m);
  return {
    dir,
    tip: add(f.b, dir, -f.len),
    head: screwHead(f.m, kind, f.grub ? 'grub' : f.csk ? 'csk' : 'head'),
    nutH: f.nut ? sp.nutH + (f.nut === 'lock' ? LOCK_NUT_EXTRA : 0) : 0,
  };
}

const NAMES = { hole: 'нет отверстия в', head: 'головке мешает', nut: 'гайке мешает', tip: 'концу мешает' } as const;
const DIRS = 12; // tool directions round a screw, every 30°

export function checkFixings(
  asm: Assembly,
  ops: CheckOps,
  infos: readonly (ShapeInfo | undefined)[],
  boxes: readonly ({ min: V3; max: V3 } | null)[],
  o: { head: ScrewHead; access: boolean },
): { warnings: Warning[]; screws: ScrewAccess[] } {
  const fix = asm.fixings ?? [];
  const names = new Map(asm.parts.map((p) => [p.id, p.name]));
  const found = new Map<string, Warning>();
  const label = (f: Fixing) => `Винт M${f.m} (${f.what})`;
  const report = (f: Fixing, kind: string, text: string, part?: string, level: Warning['level'] = 'error') => {
    const key = `fix:${f.what}:${kind}${part ? `:${problemId(part)}` : ''}`;
    if (!found.has(key)) found.set(key, { level, msg: `${label(f)}: ${text}`, scope: part ? partParams(part) ?? [] : [], ...(part ? { parts: [part] } : {}), key });
  };
  const shapes = fix.map((f) => screwShape(f, o.head));
  const grown = (p: V3, q: V3, r: number) => ({ min: [0, 1, 2].map((i) => Math.min(p[i], q[i]) - r) as V3, max: [0, 1, 2].map((i) => Math.max(p[i], q[i]) + r) as V3 });
  const near = (box: { min: V3; max: V3 }) => {
    const out: number[] = [];
    boxes.forEach((b, k) => {
      if (b && [0, 1, 2].every((i) => box.min[i] < b.max[i] && b.min[i] < box.max[i])) out.push(k);
    });
    return out;
  };
  const volumes = (p: V3, q: V3, r: number, skip: readonly string[]): [number, number][] => {
    const { tf, len } = alignZ(p, q);
    const node = cyl(r, len, { seg: 12 });
    return near(grown(p, q, r)).filter((k) => !skip.includes(asm.instances[k].part)).map((k): [number, number] => [k, ops.probe!(node, tf.m, asm.instances[k].part, asm.instances[k].m)]);
  };

  // ---- holes and seats
  const seats: (number | null)[] = [];
  const holds: number[][] = fix.map((f, n) => {
    const { dir: u, head, nutH, tip } = shapes[n];
    const own = f.drawn ?? [];
    const sp = screwSpec(f.m);
    for (const [k, v] of volumes(add(f.a, u, 0.05), add(f.b, u, -0.05), 0.4, [...own, ...(f.into ?? [])])) if (v > 0.05) report(f, 'hole', `${NAMES.hole} «${names.get(asm.instances[k].part)}»`, asm.instances[k].part);
    if (head.h) for (const [k, v] of volumes(add(f.b, u, 0.05), add(f.b, u, head.h), head.d / 2 + 0.1, own)) if (v > 0.3) report(f, 'head', `${NAMES.head} «${names.get(asm.instances[k].part)}»`, asm.instances[k].part);
    if (f.nut && !f.trap) for (const [k, v] of volumes(add(f.a, u, -nutH), add(f.a, u, -0.05), f.rest ? sp.nutAF / 2 : sp.nutAF / Math.sqrt(3) + 0.1, own)) if (v > 0.3) report(f, 'nut', `${NAMES.nut} «${names.get(asm.instances[k].part)}»`, asm.instances[k].part);
    // a trapped nut lies in its pocket
    if (f.trap && !own.length) for (const [k, v] of volumes(add(f.a, u, (f.nutAt ?? 0) + 0.1), add(f.a, u, (f.nutAt ?? 0) + nutH - 0.1), sp.nutAF / 2 - 0.1, own)) if (v > 0.5) report(f, 'nut', `${NAMES.nut} «${names.get(asm.instances[k].part)}»`, asm.instances[k].part);
    const over = f.len - Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1], f.b[2] - f.a[2]);
    if (over > 0.1 && !f.grub) for (const [k, v] of volumes(tip, add(f.a, u, -0.05), f.m / 2 - 0.1, own)) if (v > 0.3) report(f, 'tip', `${NAMES.tip} «${names.get(asm.instances[k].part)}»`, asm.instances[k].part);
    // what it holds: material right round the shank
    const reach = Math.max(sp.clearance / 2 + 1, (f.washer ?? 0) / 2);
    const ring = volumes(add(f.a, u, 0.05), add(f.b, u, -0.05), reach, own).filter(([k, v]) => v > 1 || f.into?.includes(asm.instances[k].part)).map(([k]) => k);
    const under = volumes(add(f.b, u, f.csk ? -1.6 : -0.6), add(f.b, u, -0.05), reach, own).filter(([k]) => ring.includes(k)).sort((p, q) => q[1] - p[1])[0];
    seats[n] = under?.[0] ?? ring[0] ?? null;
    const held = new Set([...ring.map((k) => asm.instances[k].part + k), ...own]);
    if (held.size + (f.into ? 1 : 0) < 2 && !f.grub && !f.pin) report(f, 'loose', held.size ? `держит только «${names.get(asm.instances[ring[0]]?.part ?? own[0])}», прижать не к чему` : 'ничего не держит', ring.length ? asm.instances[ring[0]].part : undefined);
    return ring;
  });

  // ---- screw against screw
  if (ops.overlap) {
    const solids = fix.map((f, n): { p: V3; q: V3; r: number }[] => {
      const { dir: u, head, nutH, tip } = shapes[n];
      const out = [{ p: tip, q: f.b, r: f.m / 2 }];
      if (head.h) out.push({ p: f.b, q: add(f.b, u, head.h), r: head.d / 2 });
      if (f.csk) out.push({ p: add(f.b, u, -(head.d - f.m) / 4), q: f.b, r: head.d / 2 - 0.2 });
      if (f.nut) out.push(f.trap ? { p: add(f.a, u, f.nutAt ?? 0), q: add(f.a, u, (f.nutAt ?? 0) + nutH), r: screwSpec(f.m).nutAF / Math.sqrt(3) } : { p: add(f.a, u, -nutH), q: f.a, r: screwSpec(f.m).nutAF / Math.sqrt(3) });
      return out.map((s) => ({ p: [...s.p] as V3, q: [...s.q] as V3, r: s.r }));
    });
    const solidOf = ({ p, q, r }: { p: V3; q: V3; r: number }): [S3, Mat4] => {
      const { tf, len } = alignZ(p, q);
      return [cyl(r, len, { seg: 16 }), tf.m];
    };
    for (let i = 0; i < fix.length; i++) for (let j = i + 1; j < fix.length; j++) {
      if (Math.sqrt(segments2(shapes[i].tip, add(fix[i].b, shapes[i].dir, 4), shapes[j].tip, add(fix[j].b, shapes[j].dir, 4))) > 12) continue;
      let v = 0;
      for (const a of solids[i]) for (const b of solids[j]) {
        if (segments2(a.p, a.q, b.p, b.q) >= (a.r + b.r) ** 2) continue;
        v = Math.max(v, ops.overlap(...solidOf(a), ...solidOf(b)));
      }
      if (v > 0.2) {
        const key = `fix:${fix[i].what}:screw:${fix[j].what}`;
        if (!found.has(key)) found.set(key, { level: 'error', msg: `${label(fix[i])} упирается в ${fix[i].what === fix[j].what ? 'соседний такой же' : `винт M${fix[j].m} (${fix[j].what})`}`, scope: [], key });
      }
    }
  }

  const screws: ScrewAccess[] = holds.map((h, n) => ({ holds: h, seat: seats[n], way: 'straight', parts: [], screws: [], turn: 1 }));
  if (o.access) takeApart(asm, infos, shapes, holds, grown, near, screws, (n, by) => {
    const f = fix[n];
    const parts = by.parts.map((k) => asm.instances[k].part);
    const what = parts.length ? parts.map((id) => `«${names.get(id)}»`).filter((x, i, l) => l.indexOf(x) === i).slice(0, 2).join(' и ') : by.screws.length ? `винт (${fix[by.screws[0]].what})` : '';
    const key = `fix:${f.what}:access`;
    if (!found.has(key)) found.set(key, { level: 'warn', msg: `${label(f)}: инструментом не подлезть${what ? ` — мешает ${what}` : ''}`, scope: parts.length ? partParams(parts[0]) ?? [] : [], ...(parts.length ? { parts: [...new Set(parts)] } : {}), key });
  });
  return { warnings: [...found.values()], screws };
}

/**
 * Take the vehicle apart: a screw comes out once its tool has a way in and the screw a way out. A part in the way
 * counts until no screw left joins it to what this one holds; then it (or the whole piece it sits on) is off.
 */
function takeApart(
  asm: Assembly,
  infos: readonly (ShapeInfo | undefined)[],
  shapes: ScrewShape[],
  holds: number[][],
  grown: (p: V3, q: V3, r: number) => { min: V3; max: V3 },
  near: (box: { min: V3; max: V3 }) => number[],
  out: ScrewAccess[],
  stuck: (n: number, by: { parts: number[]; screws: number[] }) => void,
): void {
  const fix = asm.fixings!;
  const drawn = new Set(fix.flatMap((f) => f.drawn ?? []));
  const trees = new Map<string, Bvh>();
  const inv = new Map<number, Mat4>();
  const tree = (k: number): Bvh => {
    const id = asm.instances[k].part;
    let t = trees.get(id);
    if (!t) trees.set(id, t = buildBvh(infos[k]!.positions, infos[k]!.indices));
    return t;
  };
  /** instances and screws a rod of radius `r` from `p` to `q` runs into */
  const hit = (way: Way, n: number, p: V3, q: V3, r: number, only?: (k: number) => boolean) => {
    for (const k of near(grown(p, q, r))) {
      if (way.parts.has(k) || drawn.has(asm.instances[k].part) || (only && !only(k))) continue;
      let m = inv.get(k);
      if (!m) inv.set(k, m = inverse(asm.instances[k].m));
      if (touches(tree(k), apply(m, p), apply(m, q), r)) way.parts.add(k);
    }
    fix.forEach((f, j) => {
      if (j === n || way.screws.has(j)) return;
      const s = shapes[j];
      const rh = s.head.d / 2;
      const hits = (a: V3, b: V3, rr: number) => segments2(p, q, a, b) < (r + rr) ** 2;
      if (hits(s.tip, f.b, f.m / 2) || (s.head.h > 0 && hits(add(f.b, s.dir, Math.min(rh, s.head.h / 2)), add(f.b, s.dir, s.head.h / 2), Math.min(rh, s.head.h / 2 + 1)))
        || (f.nut && !f.trap && hits(add(f.a, s.dir, -s.nutH / 2), add(f.a, s.dir, -s.nutH / 2), screwSpec(f.m).nutAF / Math.sqrt(3)))) way.screws.add(j);
    });
  };
  const side = (u: V3): V3[] => {
    const x = unit(cross(u, Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
    const y = cross(u, x);
    return Array.from({ length: DIRS }, (_, d) => {
      const a = (2 * Math.PI * d) / DIRS;
      return [0, 1, 2].map((i) => x[i] * Math.cos(a) + y[i] * Math.sin(a)) as V3;
    });
  };
  const fresh = (kind: ToolWay): Way => ({ kind, parts: new Set(), screws: new Set() });
  const join = (...w: Way[]): Way => ({ kind: w[0].kind, parts: new Set(w.flatMap((x) => [...x.parts])), screws: new Set(w.flatMap((x) => [...x.screws])) });
  /** `len` directions in a row as one swing */
  const swings = (ways: Way[], len: number): Way[] => ways.map((_, d) => join(...Array.from({ length: len }, (_, i) => ways[(d + i) % ways.length])));
  /** a spanner on a hex `af` whose flats run from `p` to `p + u·h`, in each direction */
  const spanners = (n: number, p: V3, u: V3, h: number, af: number): Way[] => side(u).map((d) => {
    const w = fresh('spanner');
    const c = add(p, u, Math.max(1.6, h / 2 + 0.2));
    const s = cross(u, d);
    hit(w, n, add(c, d, af / 2), add(c, d, 60), 1.4);
    for (const k of [-1, 1]) hit(w, n, add(add(c, s, k * (af / 2 + 1.6)), d, -af / 3), add(add(c, s, k * (af / 2 + 1.6)), d, af), 1.4);
    return w;
  });

  interface Turned { turn: Way[]; hold: Way[]; must: Way }
  const headWays = (n: number): Turned => {
    const f = fix[n];
    const s = shapes[n];
    const at = (deg: number, only?: (k: number) => boolean): Turned => {
      // a grub in a gear on its shaft: the shaft turned by `deg`
      let b = f.b;
      let u = s.dir;
      if (deg) {
        const k = holds[n].find((i) => asm.instances[i].part === f.spins)!;
        const m = asm.instances[k].m;
        const [o, z] = [[m[12], m[13], m[14]] as V3, unit([m[8], m[9], m[10]])];
        b = turned(f.b, o, z, deg);
        u = turned(s.dir, [0, 0, 0], z, deg);
      }
      const top = add(b, u, s.head.h);
      const r = s.head.toolR + 0.25;
      const must = fresh('straight');
      const rb = f.grub ? f.m / 2 : s.head.d / 2 - 0.05;
      hit(must, n, add(b, u, rb + 0.05), add(b, u, Math.max(rb + 0.1, f.len + s.head.h - rb)), rb, only);
      const straight = fresh('straight');
      hit(straight, n, add(top, u, r), add(top, u, s.head.tool === 'driver' ? 75 : s.head.tool === 'key' ? s.head.long : 50), r, only);
      if (s.head.tool === 'driver') return { turn: [straight], hold: [straight], must };
      if (s.head.tool === 'spanner') {
        const sp = spanners(n, b, u, s.head.h, screwSpec(f.m).nutAF);
        return { turn: [straight, ...swings(sp, 2)], hold: [straight, ...sp], must };
      }
      const dirs = side(u);
      const arm = add(top, u, s.head.short - s.head.toolR);
      const bent = dirs.map((d) => {
        const w = fresh('side');
        hit(w, n, add(top, u, r), arm, r, only);
        hit(w, n, arm, add(arm, d, s.head.long), r, only);
        return w;
      });
      const slant = dirs.map((d) => {
        const w = fresh('slant');
        const v = unit([0, 1, 2].map((i) => u[i] + d[i] * Math.tan((20 * Math.PI) / 180)) as V3);
        hit(w, n, add(top, v, r + 0.3), add(top, v, s.head.long), r, only);
        return w;
      });
      return { turn: [straight, ...swings(bent, 3), ...slant], hold: [straight, ...bent, ...slant], must };
    };
    const base = at(0);
    if (!f.spins) return base;
    const gear = holds[n].find((i) => asm.instances[i].part === f.spins);
    if (gear === undefined) return base;
    const own = at(0, (k) => k === gear);
    if (!f.nut) own.must = fresh('straight'); // it turns out along the thread it cut there
    const every = Array.from({ length: 24 }, (_, i) => at(15 * i, (k) => k !== gear));
    return {
      turn: every.flatMap((e) => e.turn.map((w, i) => join(w, own.turn[i], e.must, own.must))),
      hold: [],
      must: fresh('straight'),
    };
  };
  const nutWays = (n: number): Turned | null => {
    const f = fix[n];
    if (!f.nut || f.trap) return null;
    const s = shapes[n];
    const sp = screwSpec(f.m);
    const back: V3 = [-s.dir[0], -s.dir[1], -s.dir[2]];
    const must = fresh('straight');
    const e = sp.nutAF / Math.sqrt(3);
    const end = Math.max(0, f.len - Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1], f.b[2] - f.a[2]));
    // a nut that rests against a wall stays there while the screw comes out of it
    if (!f.rest) hit(must, n, add(f.a, back, e + 0.05), add(f.a, back, Math.max(e + 0.1, end + s.nutH - e)), e);
    // it only has to be brought there, with fingers or tweezers
    if (f.rest) return { turn: [], hold: side(back).map((d) => {
      const w = fresh('side');
      const c = add(f.a, back, s.nutH / 2 + 0.05);
      hit(w, n, c, add(c, d, 30), s.nutH / 2);
      return w;
    }), must };
    const socket = fresh('straight');
    const r = spannerR(sp.nutAF);
    hit(socket, n, add(f.a, back, r + 0.3), add(f.a, back, 45), r);
    const ring = spanners(n, f.a, back, s.nutH, sp.nutAF);
    return { turn: [socket, ...swings(ring, 2)], hold: [socket, ...ring], must };
  };

  const heads = fix.map((_, n) => headWays(n));
  const nuts = fix.map((_, n) => nutWays(n));
  const left = new Set(fix.map((_, n) => n));
  const root = new Map<number, number>();
  const find = (k: number): number => {
    let r = k;
    while ((root.get(r) ?? r) !== r) r = root.get(r)!;
    root.set(k, r);
    return r;
  };
  const rejoin = () => {
    root.clear();
    for (const n of left) for (const k of holds[n]) root.set(find(k), find(holds[n][0]));
  };
  /** what of `w` is still in the way of screw `n` */
  const inWay = (n: number, w: Way): { parts: number[]; screws: number[] } => {
    const home = holds[n].length ? find(holds[n][0]) : -1;
    return {
      parts: [...w.parts].filter((k) => holds[n].includes(k) || (home >= 0 && find(k) === home && [...left].some((j) => holds[j].includes(k)))),
      screws: [...w.screws].filter((j) => left.has(j) && holds[j].some((k) => find(k) === home)),
    };
  };
  const size = (b: { parts: number[]; screws: number[] }) => b.parts.length + b.screws.length;
  /** the clearest way in: by what stands there now, `full`: by all that ever stood there */
  const best = (n: number, full: boolean) => {
    const cost = (w: Way) => (full ? w.parts.size + w.screws.size : 0) + 1000 * size(inWay(n, w));
    const min = (l: Way[]) => l.reduce<Way | null>((a, w) => (a && cost(a) <= cost(w) ? a : w), null);
    const h = heads[n];
    const t = nuts[n];
    if (!t) return { head: min(h.turn)!, nut: null as Way | null, all: join(min(h.turn)!, h.must) };
    const pairs = ([[min(h.turn), min(t.hold)], [min(h.hold), min(t.turn)]] as const).filter(([a, b]) => a && b) as [Way, Way][];
    const [a, b] = pairs.reduce((p, q) => (cost(p[0]) + cost(p[1]) <= cost(q[0]) + cost(q[1]) ? p : q));
    return { head: a, nut: b, all: join(a, b, h.must, t.must) };
  };
  for (let turn = 1; left.size; turn++) {
    rejoin();
    const now: number[] = [];
    for (const n of left) {
      const w = best(n, true);
      if (size(inWay(n, w.all))) continue;
      now.push(n);
      out[n] = { ...out[n], way: w.head.kind, ...(w.nut ? { nutWay: w.nut.kind === 'spanner' ? 'side' as const : 'straight' as const } : {}), parts: [...w.all.parts], screws: [...w.all.screws], turn };
    }
    if (!now.length) {
      for (const n of left) {
        const by = inWay(n, best(n, false).all);
        out[n] = { ...out[n], way: null, ...by, turn };
        stuck(n, by);
      }
      return;
    }
    for (const n of now) left.delete(n);
  }
}
