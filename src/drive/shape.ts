import { mul, type Mat4 } from '../cad/transform';
import type { Circle2 } from '../parts/tracks';
import { loopAt, type DrivePart, type Rig, type V3 } from './rig';

/**
 * What of the vehicle can touch the ground, taken from the real meshes of its parts: the outside of the body
 * seen from six sides, the outline of every tyre and screw drum, the flanks of wheels and tracks.
 */

/**
 * A point of the body or an axle: `on` 0 = body, 1 = front axle, 2 = rear axle; `k` = the share of the axle's
 * travel that it makes (1, less on the bars between axle and frame).
 */
export interface HullPoint { x: number; y: number; z: number; part: number; on: 0 | 1 | 2; k: number }
/** Points that stand close together, in a box: its middle and half sizes. */
export interface HullTile { c: V3; e: V3; pts: HullPoint[]; on: 0 | 1 | 2 }

/** A round of radius `r` across the axis, `off` along it from the roller's centre. */
export interface Disc { off: number; r: number }
/** A point of a roller's side: `off` along the axis (+ = left), `u` ahead and `v` up from its centre. */
export interface FlankPoint { off: number; u: number; v: number }

export interface ShapeItem { p: DrivePart; tf: Mat4 }

const CELL = 10;
const TILE = 45;

/** The body from its six sides on a fine grid: how far it reaches there, for points of the ground inside it. */
export interface BodyMap { on: 0 | 1 | 2; seen: Map<number, { d: number; part: number }> }
const FINE = 3;
const cellOf = (a: number, s: 1 | -1, i: number, j: number) => ((i + 1000) * 2048 + (j + 1000)) * 6 + a * 2 + (s > 0 ? 1 : 0);

/**
 * The nearest way out of the body for the point (x, y, z) of an edge that looks along `edge`: depth, outward normal,
 * the part there; null = outside, or no way out that the edge could have come in by.
 */
export function insideBody(b: BodyMap, x: number, y: number, z: number, edge: readonly number[], most: number): { d: number; n: V3; part: number } | null {
  const i = Math.floor(x / FINE), j = Math.floor(y / FINE), k = Math.floor(z / FINE);
  let d = most, axis = -1, dir: 1 | -1 = 1, part = -1;
  for (const a of [2, 0, 1]) for (const s of [-1, 1] as const) {
    const q = b.seen.get(cellOf(a, s, a === 0 ? j : i, a === 2 ? j : k));
    if (!q) return null;
    const e = q.d - s * (a === 0 ? x : a === 1 ? y : z);
    if (e <= 0) return null;
    if (e >= d || s * edge[a] > -0.2) continue;
    d = e;
    axis = a;
    dir = s;
    part = q.part;
  }
  return axis < 0 ? null : { d, n: [axis === 0 ? dir : 0, axis === 1 ? dir : 0, axis === 2 ? dir : 0], part };
}

/** A roller's section: greatest radius every 2 mm along its axis, from `lo` to `hi`. */
export interface Section { lo: number; hi: number; r: Float64Array }
export function radiusAt(s: Section, off: number): number {
  const t = ((off - s.lo) / (s.hi - s.lo)) * (s.r.length - 1);
  const i = Math.max(0, Math.min(s.r.length - 2, Math.floor(t)));
  return s.r[i] + (s.r[i + 1] - s.r[i]) * (t - i);
}
function section(prof: { off: number; r: number }[]): Section {
  // the hull over it: a gap between two lugs or two turns of the thread is not a way in
  const hull: typeof prof = [];
  for (const q of prof) {
    while (hull.length > 1) {
      const a = hull[hull.length - 2], b = hull[hull.length - 1];
      if ((b.off - a.off) * (q.r - a.r) - (b.r - a.r) * (q.off - a.off) < 0) break;
      hull.pop();
    }
    hull.push(q);
  }
  const lo = prof[0].off, hi = prof[prof.length - 1].off;
  const r = Float64Array.from({ length: Math.max(2, Math.round((hi - lo) / 2) + 1) }, (_, k, n = Math.max(2, Math.round((hi - lo) / 2) + 1)) => {
    const x = lo + ((hi - lo) * k) / (n - 1);
    const i = Math.max(1, hull.findIndex((q) => q.off >= x - 1e-9));
    const a = hull[i - 1], b = hull[i] ?? hull[i - 1];
    return a.r + ((b.r - a.r) * (x - a.off)) / Math.max(1e-6, b.off - a.off);
  });
  return { lo, hi, r };
}

/** Every triangle's corners and points on its sides at most `step` apart, in the vehicle's frame. */
function eachPoint({ p, tf }: ShapeItem, step: number, f: (x: number, y: number, z: number) => void): void {
  const v = placed(p, tf);
  for (let i = 0; i < v.length; i += 3) f(v[i], v[i + 1], v[i + 2]);
  const I = p.indices;
  for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = I[t + e], b = I[t + ((e + 1) % 3)];
    if (a > b) continue; // (its neighbour has the same side the other way round)
    const dx = v[b * 3] - v[a * 3], dy = v[b * 3 + 1] - v[a * 3 + 1], dz = v[b * 3 + 2] - v[a * 3 + 2];
    const n = Math.min(200, Math.floor(Math.hypot(dx, dy, dz) / step));
    for (let i = 1; i <= n; i++) f(v[a * 3] + (dx * i) / (n + 1), v[a * 3 + 1] + (dy * i) / (n + 1), v[a * 3 + 2] + (dz * i) / (n + 1));
  }
}

function placed(p: DrivePart, tf: Mat4): Float64Array {
  const n = p.positions.length / 3;
  const v = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = p.positions[i * 3], y = p.positions[i * 3 + 1], z = p.positions[i * 3 + 2];
    v[i * 3] = tf[0] * x + tf[4] * y + tf[8] * z + tf[12];
    v[i * 3 + 1] = tf[1] * x + tf[5] * y + tf[9] * z + tf[13];
    v[i * 3 + 2] = tf[2] * x + tf[6] * y + tf[10] * z + tf[14];
  }
  return v;
}

/** Greatest radius about an axis per `bin` mm along it. */
function outline(items: ShapeItem[], at: V3, axis: 0 | 1, bin: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const q of items) eachPoint(q, bin, (x, y, z) => {
    const s = axis ? y - at[1] : x - at[0], r = Math.hypot(axis ? x - at[0] : y - at[1], z - at[2]);
    const k = Math.round(s / bin);
    if (r > (out.get(k) ?? 0)) out.set(k, r);
  });
  return out;
}

/**
 * A wheel: the rounds it rolls on (both edges of the tread, its middle, the shoulders), and points on its two
 * sides out to the end of the axle. `tyre` is the tyre alone, `all` everything that turns with it.
 */
export function wheelShape(tyre: ShapeItem, all: ShapeItem[], at: V3): { discs: Disc[]; flank: FlankPoint[]; section: Section } {
  const bin = 2;
  const prof = [...outline([tyre], at, 1, bin)].map(([k, r]) => ({ off: k * bin, r })).sort((a, b) => a.off - b.off);
  const R = Math.max(...prof.map((q) => q.r));
  const tread = prof.filter((q) => q.r > R - 0.8);
  const [e0, e1] = [tread[0], tread[tread.length - 1]];
  const face = prof.filter((q) => q.r > 0.75 * R);
  const [f0, f1] = [face[0], face[face.length - 1]];
  const discs: Disc[] = [{ ...e0, r: R }, { ...e1, r: R }];
  if (e1.off - e0.off > 8) discs.push({ off: (e0.off + e1.off) / 2, r: R });
  for (const [f, e] of [[f0, e0], [f1, e1]]) if (Math.abs(f.off - e.off) > 3) discs.push(f);

  // ---- the sides: how far everything reaches on each, at the tyre's rim, half way in, at the axle
  const flank: FlankPoint[] = [];
  const bands: { lo: number; hi: number; r: number; n: number }[] = [{ lo: 0.7 * R, hi: 2 * R, r: 0, n: 16 }, { lo: 0.35 * R, hi: 0.7 * R, r: 0.52 * R, n: 8 }, { lo: 0, hi: 0.2 * R, r: 0, n: 1 }];
  const ends = bands.map(() => [Infinity, -Infinity]);
  for (const q of all) eachPoint(q, 3, (x, y, z) => {
    const r = Math.hypot(x - at[0], z - at[2]), s = y - at[1];
    bands.forEach((b, i) => {
      if (r < b.lo || r > b.hi) return;
      ends[i][0] = Math.min(ends[i][0], s);
      ends[i][1] = Math.max(ends[i][1], s);
    });
  });
  for (const side of [0, 1]) bands.forEach((b, i) => {
    const off = ends[i][side];
    if (!Number.isFinite(off)) return;
    const r = i ? b.r : (side ? f1 : f0).r;
    for (let k = 0; k < b.n; k++) {
      const a = (2 * Math.PI * k) / b.n;
      flank.push({ off, u: r * Math.cos(a), v: r * Math.sin(a) });
    }
  });
  return { discs, flank, section: section(prof) };
}

/** A track: three lines across its width and the two edges of its loop, a point every 14 mm. */
export function trackShape(circles: Circle2[], length: number, w: number, at: V3): { discs: Disc[]; flank: FlankPoint[]; edge: { x: number; z: number; nx: number; nz: number }[] } {
  const n = Math.max(12, Math.round(length / 14));
  const { samples } = loopAt(circles, length, n, 0);
  return {
    discs: [-0.48, 0, 0.48].map((k) => ({ off: k * w, r: 0 })),
    edge: loopAt(circles, length, Math.round(length / 7), 0).samples.map((q) => {
      const a = (q.ang * Math.PI) / 180;
      return { x: q.x, z: q.z, nx: Math.sin(a), nz: -Math.cos(a) };
    }),
    flank: [-w / 2, w / 2].flatMap((off) => samples.map((q) => ({ off, u: q.x - at[0], v: q.z - at[2] }))),
  };
}

/** Round of the corners of a drum's outline, mm. */
const EDGE = 3;

/**
 * A screw drum along X: its outline over the blades as a loop of small circles (as a track's), and rounds
 * across the axis from end to end (`off` along X).
 */
export function drumShape(drum: ShapeItem, at: V3): { circles: Circle2[]; rings: Disc[]; section: Section } {
  const bin = 2;
  const prof = [...outline([drum], at, 0, bin)].map(([k, r]) => ({ x: k * bin, r })).sort((a, b) => a.x - b.x);
  const sec = section(prof.map((q) => ({ off: q.x, r: q.r })));
  // the corners of its outline only: ends of the straight stretches
  const { lo: x0, hi: x1 } = sec;
  const corners = simplify([...sec.r].map((r, i, a) => ({ x: x0 + ((x1 - x0) * i) / (a.length - 1), r })), 0.6);
  const low = corners.map((q) => ({ x: Math.max(x0 + EDGE, Math.min(x1 - EDGE, q.x)), r: Math.max(EDGE + 1, q.r) }));
  for (let i = low.length - 1; i > 0; i--) if (Math.hypot(low[i].x - low[i - 1].x, low[i].r - low[i - 1].r) < 1) low.splice(i, 1);
  const circles: Circle2[] = [
    ...low.map((q) => ({ x: at[0] + q.x, z: at[2] - q.r + EDGE, r: EDGE })),
    ...[...low].reverse().map((q) => ({ x: at[0] + q.x, z: at[2] + q.r - EDGE, r: EDGE })),
  ];
  const n = Math.max(3, Math.min(14, Math.round((x1 - x0) / 14)));
  const rings = Array.from({ length: n }, (_, i) => x0 + 1 + ((x1 - x0 - 2) * i) / (n - 1)).map((off) => ({ off, r: radiusAt(sec, off) }));
  return { circles, rings, section: sec };
}

/** The points of a polyline that it cannot do without (within `tol`), at most 6. */
function simplify<T extends { x: number; r: number }>(line: T[], tol: number): T[] {
  const keep = new Set([0, line.length - 1]);
  while (keep.size < 6) {
    const at = [...keep].sort((a, b) => a - b);
    let worst = tol, w = -1;
    for (let j = 1; j < at.length; j++) {
      const a = line[at[j - 1]], b = line[at[j]];
      for (let i = at[j - 1] + 1; i < at[j]; i++) {
        const d = Math.abs(line[i].r - a.r - ((b.r - a.r) * (line[i].x - a.x)) / (b.x - a.x));
        if (d > worst) {
          worst = d;
          w = i;
        }
      }
    }
    if (w < 0) break;
    keep.add(w);
  }
  return [...keep].sort((a, b) => a - b).map((i) => line[i]);
}

/** The outside of everything that does not roll, seen from its six sides on a grid of `CELL` mm. */
export function bodyShape(items: ShapeItem[], rolls: (p: DrivePart) => boolean, rig: Rig, names: string[]): { hull: HullTile[]; maps: BodyMap[] } {
  type Seen = { d: number; q: HullPoint };
  const seen = [0, 1, 2].map(() => new Map<number, Seen>());
  const maps = ([0, 1, 2] as const).map((on): BodyMap => ({ on, seen: new Map() }));
  items.forEach((item, k) => {
    const { p, tf } = item;
    if (!p || rolls(p)) return;
    // bars and springs between an axle and the frame go with it in part
    let on: 0 | 1 | 2 = rig.front?.members.has(k) ? 1 : rig.rear?.members.has(k) ? 2 : 0;
    let share: ((x: number, y: number, z: number) => number) | null = null;
    for (const [axle, n] of [[rig.front, 1], [rig.rear, 2]] as const) {
      const s = axle?.swings.find((q) => q.k === k), l = axle?.leaves.find((q) => q.k === k);
      if (s) {
        const d = s.b.map((v, i) => v - s.a[i]), len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
        share = (x, y, z) => Math.max(0, Math.min(1, ((x - s.a[0]) * d[0] + (y - s.a[1]) * d[1] + (z - s.a[2]) * d[2]) / len));
        on = n;
      } else if (l) {
        share = (_x, _y, z) => Math.max(0, Math.min(1, (l.top - z) / Math.max(1, l.top - l.mid)));
        on = n;
      }
    }
    let part = names.indexOf(p.name);
    if (part < 0) part = names.push(p.name) - 1;
    const map = seen[on], fine = maps[on].seen;
    // one of six sides (`a` = the axis looked along, `s` = from which end), a cell of it, and the point there
    const put = (a: 0 | 1 | 2, s: 1 | -1, i: number, j: number, x: number, y: number, z: number) => {
      const key = cellOf(a, s, i, j);
      const d = s * (a === 0 ? x : a === 1 ? y : z);
      const was = map.get(key);
      if (was && was.d >= d - 0.01) return;
      map.set(key, { d, q: { x, y, z, part, on, k: on ? (share ? share(x, y, z) : 1) : 0 } });
    };
    const reach = (a: 0 | 1 | 2, s: 1 | -1, i: number, j: number, d: number) => {
      const key = cellOf(a, s, i, j), was = fine.get(key);
      if (!was) fine.set(key, { d, part });
      else if (d > was.d) {
        was.d = d;
        was.part = part;
      }
    };
    const reachAll = (x: number, y: number, z: number) => {
      const i = Math.floor(x / FINE), j = Math.floor(y / FINE), k = Math.floor(z / FINE);
      for (const s of [1, -1] as const) {
        reach(0, s, j, k, s * x);
        reach(1, s, i, k, s * y);
        reach(2, s, i, j, s * z);
      }
    };
    const v = placed(p, tf);
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      if (!share) reachAll(x, y, z);
      const c = [Math.floor(x / CELL), Math.floor(y / CELL), Math.floor(z / CELL)];
      for (const s of [1, -1] as const) {
        put(0, s, c[1], c[2], x, y, z);
        put(1, s, c[0], c[2], x, y, z);
        put(2, s, c[0], c[1], x, y, z);
      }
    }
    // faces larger than a cell: at the middle of every cell they cover
    const I = p.indices;
    // (the maps also along every edge: a cell the part covers only in part has its middle outside it)
    if (!share) for (let t = 0; t < I.length; t++) {
      const A = I[t] * 3, B = I[t % 3 === 2 ? t - 2 : t + 1] * 3;
      if (A > B) continue;
      const n = Math.ceil((1.5 * Math.hypot(v[B] - v[A], v[B + 1] - v[A + 1], v[B + 2] - v[A + 2])) / FINE);
      for (let i = 1; i < n; i++) reachAll(v[A] + ((v[B] - v[A]) * i) / n, v[A + 1] + ((v[B + 1] - v[A + 1]) * i) / n, v[A + 2] + ((v[B + 2] - v[A + 2]) * i) / n);
    }
    for (let t = 0; t < I.length; t += 3) for (const a of [0, 1, 2] as const) {
      const b = a === 0 ? 1 : 0, c = a === 2 ? 1 : 2;
      const [A, B, C] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3];
      const ab = v[A + b], ac = v[A + c], bb = v[B + b], bc = v[B + c], cb = v[C + b], cc = v[C + c];
      if (!share) {
        const i0 = Math.floor(Math.min(ab, bb, cb) / FINE), i1 = Math.floor(Math.max(ab, bb, cb) / FINE);
        const j0 = Math.floor(Math.min(ac, bc, cc) / FINE), j1 = Math.floor(Math.max(ac, bc, cc) / FINE);
        const det = (bb - ab) * (cc - ac) - (cb - ab) * (bc - ac);
        if ((i1 > i0 || j1 > j0) && Math.abs(det) > 1e-6) {
          const s = (det > 0) === (a !== 1) ? 1 : -1;
          for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
            const pb = (i + 0.5) * FINE, pc = (j + 0.5) * FINE;
            const m = ((pb - ab) * (cc - ac) - (cb - ab) * (pc - ac)) / det, n = ((bb - ab) * (pc - ac) - (pb - ab) * (bc - ac)) / det;
            if (m < 0 || n < 0 || m + n > 1) continue;
            reach(a, s, i, j, s * (v[A + a] + m * (v[B + a] - v[A + a]) + n * (v[C + a] - v[A + a])));
          }
        }
      }
      const i0 = Math.floor(Math.min(ab, bb, cb) / CELL), i1 = Math.floor(Math.max(ab, bb, cb) / CELL);
      const j0 = Math.floor(Math.min(ac, bc, cc) / CELL), j1 = Math.floor(Math.max(ac, bc, cc) / CELL);
      if (i1 === i0 && j1 === j0) continue;
      const det = (bb - ab) * (cc - ac) - (cb - ab) * (bc - ac);
      if (Math.abs(det) < 1e-6) continue;
      // which way it looks along `a` (the winding of the axes b, c is reversed for a = 1)
      const s = (det > 0) === (a !== 1) ? 1 : -1;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const pb = (i + 0.5) * CELL, pc = (j + 0.5) * CELL;
        const m = ((pb - ab) * (cc - ac) - (cb - ab) * (pc - ac)) / det, n = ((bb - ab) * (pc - ac) - (pb - ab) * (bc - ac)) / det;
        if (m < 0 || n < 0 || m + n > 1) continue;
        const d = v[A + a] + m * (v[B + a] - v[A + a]) + n * (v[C + a] - v[A + a]);
        put(a, s, i, j, a === 0 ? d : pb, a === 0 ? pb : a === 1 ? d : pc, a === 2 ? d : pc);
      }
    }
  });

  const tiles: HullTile[] = [];
  for (const map of seen) {
    const boxes = new Map<string, HullPoint[]>();
    const once = new Set<string>();
    for (const { q } of map.values()) {
      const id = `${Math.round(q.x / 2)},${Math.round(q.y / 2)},${Math.round(q.z / 2)}`;
      if (once.has(id)) continue;
      once.add(id);
      const box = `${Math.floor(q.x / TILE)},${Math.floor(q.y / TILE)},${Math.floor(q.z / TILE)}`;
      const list = boxes.get(box);
      if (list) list.push(q);
      else boxes.set(box, [q]);
    }
    for (const pts of boxes.values()) {
      const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
      for (const q of pts) [q.x, q.y, q.z].forEach((c, i) => {
        lo[i] = Math.min(lo[i], c);
        hi[i] = Math.max(hi[i], c);
      });
      tiles.push({ c: lo.map((c, i) => (c + hi[i]) / 2) as V3, e: lo.map((c, i) => (hi[i] - c) / 2) as V3, pts, on: pts[0].on });
    }
  }
  return { hull: tiles, maps: maps.filter((q) => q.seen.size) };
}

/** Parts turned with their wheel, for `wheelShape`: near its middle and in its group. */
export function onWheel(items: ShapeItem[], at: V3, r: number): ShapeItem[] {
  return items.filter(({ p, tf }) => {
    if (p?.group !== 'wheels') return false;
    const c = mul(tf, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2, 1]);
    return Math.hypot(c[12] - at[0], c[14] - at[2]) < 0.6 * r && Math.abs(c[13] - at[1]) < 1.2 * r;
  });
}
