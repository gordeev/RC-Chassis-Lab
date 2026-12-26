/**
 * Parts longer than the print bed: where to cut them and how the pieces join.
 * Flat plates get dovetail keys through their whole thickness (glued); frame
 * rails get a butt joint with a splice plate bolted to the outside of the web.
 * Parts are long along X in print orientation and centred on x = 0.
 */
import type { S3 } from '../cad/csg';
import { box, diff, extrude, inter, move, poly, union } from '../cad/csg';
import { nutTrap, screwClear } from './common';
import { screwSpec } from '../model/catalog/hardware';

/** Dovetail key: depth along X past the cut, neck and head width. */
export const KEY = { depth: 6, neck: 6, head: 10 };

/**
 * Longest piece of width `w` that fits a bedX × bedY bed, turned on the bed if
 * that helps (whole degrees, as the bed check does), `margin` mm spare.
 */
export function maxPieceLen(w: number, bedX: number, bedY: number, margin = 4): number {
  const bx = bedX - margin;
  const by = bedY - margin;
  let best = 0;
  for (let deg = 0; deg <= 90; deg++) {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    if (w * s > bx || w * c > by) continue;
    const l1 = c > 1e-9 ? (bx - w * s) / c : Infinity;
    const l2 = s > 1e-9 ? (by - w * c) / s : Infinity;
    best = Math.max(best, Math.min(l1, l2));
  }
  return best;
}

/**
 * Cut positions for a part of length L (centred on 0): as few pieces as fit
 * `maxLen`, each cut as close to even spacing as the `avoid` x-intervals allow
 * (holes, cut-outs). Empty when the part fits whole.
 */
export function cutPlan(L: number, maxLen: number, avoid: [number, number][]): number[] {
  if (maxLen <= 0 || L <= maxLen) return [];
  const clear = (x: number) => avoid.every(([a, b]) => x < a || x > b);
  const plan = (n: number): { cuts: number[]; ok: boolean } => {
    const cuts: number[] = [];
    let prev = -L / 2;
    let ok = true;
    for (let k = 1; k < n; k++) {
      const ideal = -L / 2 + (L * k) / n;
      // this piece must fit, and so must the rest after it
      const lo = Math.max(prev + 1, L / 2 - (n - k) * maxLen);
      const hi = prev + maxLen;
      let best = Math.min(hi, Math.max(lo, ideal));
      let found = false;
      for (let d = 0; ideal + d <= hi || ideal - d >= lo; d += 0.5) {
        const hit = [ideal + d, ideal - d].find((x) => x >= lo && x <= hi && clear(x));
        if (hit !== undefined) {
          best = hit;
          found = true;
          break;
        }
      }
      ok &&= found;
      cuts.push(best);
      prev = best;
    }
    return { cuts, ok };
  };
  // fewest pieces whose every cut is clear; one more piece when the cut windows are all blocked
  const n0 = Math.ceil(L / maxLen);
  for (let n = n0; n <= n0 + 2; n++) {
    const p = plan(n);
    if (p.ok) return p.cuts;
  }
  return plan(n0).cuts;
}

function keys(x0: number, w: number, z0: number, h: number, grow: number): S3 {
  const n = Math.max(1, Math.min(4, Math.round(w / 32)));
  const k = Math.min(1, w / (n * 14));
  const neck = KEY.neck * k + 2 * grow;
  const head = KEY.head * k + 2 * grow;
  const d = KEY.depth * k + grow;
  return union(...Array.from({ length: n }, (_, i) => {
    const y = -w / 2 + (w * (i + 0.5)) / n;
    return move(extrude(poly([[x0 - 1, y - neck / 2], [x0 + d, y - head / 2], [x0 + d, y + head / 2], [x0 - 1, y + neck / 2]]), h), 0, 0, z0);
  }));
}

/** x-interval a dovetail joint at x needs free of holes and cut-outs. */
export function dovetailSpan(w: number, pad = 5): [number, number] {
  return [-pad - 1, KEY.depth * Math.min(1, w / (Math.max(1, Math.min(4, Math.round(w / 32))) * 14)) + pad];
}

/**
 * Pieces of a flat part cut at `cuts`: the piece before each cut carries the
 * dovetail keys, the next one the sockets (`fit` clearance per side). Keys go
 * through the whole height (zLo..zHi) so every piece prints flat as before.
 */
export function dovetailSplit(node: S3, cuts: number[], o: { w: number; zLo: number; zHi: number; fit: number; span?: number }): S3[] {
  const big = 5000;
  const h = o.zHi - o.zLo + 2;
  // `span`: full width where the part is wider than at the cuts (wings)
  const zone = (lo: number, hi: number) => move(box(hi - lo, Math.max(o.w, o.span ?? 0) + 40, h, 'xy'), (lo + hi) / 2, 0, o.zLo - 1);
  const xs = [-big, ...cuts, big];
  const out: S3[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    let region: S3 = zone(xs[i], xs[i + 1]);
    if (i + 1 < xs.length - 1) region = union(region, keys(xs[i + 1], o.w, o.zLo - 1, h, 0));
    if (i > 0) region = diff(region, keys(xs[i], o.w, o.zLo - 1, h, o.fit));
    out.push(inter(node, region));
  }
  return out;
}

/** Pieces of a part cut straight at `cuts` (butt joints), `gap` mm between pieces. */
export function buttSplit(node: S3, cuts: number[], o: { w: number; zLo: number; zHi: number; gap: number }): S3[] {
  const big = 5000;
  const xs = [-big, ...cuts, big];
  const out: S3[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const lo = xs[i] + (i > 0 ? o.gap / 2 : 0);
    const hi = xs[i + 1] - (i + 2 < xs.length ? o.gap / 2 : 0);
    out.push(inter(node, move(box(hi - lo, o.w + 40, o.zHi - o.zLo + 2, 'xy'), (lo + hi) / 2, 0, o.zLo - 1)));
  }
  return out;
}

/** Screw positions (x from the joint) of a rail splice: two per side. */
export function spliceScrews(m: number): number[] {
  const p = Math.max(8, m * 3);
  return [-(p * 1.5 + 1), -(p / 2 + 1), p / 2 + 1, p * 1.5 + 1];
}

/**
 * Rail splice plate (fishplate) across a butt joint, on the outside of the
 * web: flat on the bed (z ∈ [0, thick]), bolted through the web, nuts in
 * traps on its free face.
 */
export function railSplice(o: { w: number; m: number; tol: number }): { node: S3; len: number; thick: number } {
  const nutDepth = screwSpec(o.m).nutH + o.tol;
  const thick = Math.ceil(2 * (nutDepth + 1.7)) / 2;
  const xs = spliceScrews(o.m);
  const len = 2 * (Math.abs(xs[0]) + Math.max(5, o.m * 2));
  const bar = move(box(len, o.w, thick, 'xy'), 0, 0, 0);
  const cuts = xs.flatMap((x) => [move(screwClear(o.m, o.tol, 50), x, 0, 0), move(nutTrap(o.m, o.tol, thick - nutDepth, 2), x, 0, 0)]);
  return { node: diff(bar, ...cuts), len, thick };
}
