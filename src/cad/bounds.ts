/**
 * Axis-aligned bounds of a CSG tree without evaluating it: exact for the shapes themselves and right-angle
 * turns, a little large for other turns and cuts (a cut never shrinks them). Used to lay things out before
 * any mesh exists.
 */
import type { S2, S3 } from './csg';
import { apply, identity, mul, rotXYZ, scaling, translation, type Mat4 } from './transform';

export interface Bounds { lo: [number, number, number]; hi: [number, number, number] }

type Rect = [number, number, number, number]; // x0, y0, x1, y1

const hull2 = (a: Rect | null, b: Rect | null): Rect | null => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
const ofPoints = (pts: readonly (readonly number[])[]): Rect | null => (pts.length ? [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))] : null);

function rectOf(s: S2): Rect | null {
  switch (s.t) {
    case 'rect': return [-s.w / 2, -s.h / 2, s.w / 2, s.h / 2];
    case 'circle': return [-s.r, -s.r, s.r, s.r];
    case 'poly': return ofPoints(s.pts);
    case 'u2': return s.ch.map(rectOf).reduce(hull2, null);
    case 'd2': return rectOf(s.ch[0]);
    case 'tr2': {
      const r = rectOf(s.ch);
      return r && [r[0] + s.v[0], r[1] + s.v[1], r[2] + s.v[0], r[3] + s.v[1]];
    }
    case 'rot2': {
      const r = rectOf(s.ch);
      const [c, d] = [Math.cos((s.a * Math.PI) / 180), Math.sin((s.a * Math.PI) / 180)];
      return r && ofPoints([[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]].map(([x, y]) => [x * c - y * d, x * d + y * c]));
    }
  }
}

const hull3 = (a: Bounds | null, b: Bounds | null): Bounds | null => (!a ? b : !b ? a : { lo: [0, 1, 2].map((k) => Math.min(a.lo[k], b.lo[k])) as Bounds['lo'], hi: [0, 1, 2].map((k) => Math.max(a.hi[k], b.hi[k])) as Bounds['hi'] });

/** The bounds of `b` moved by `m`. */
export function movedBounds(b: Bounds, m: Mat4): Bounds {
  const lo: Bounds['lo'] = [Infinity, Infinity, Infinity];
  const hi: Bounds['hi'] = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 8; k++) {
    const p = apply(m, [k & 1 ? b.hi[0] : b.lo[0], k & 2 ? b.hi[1] : b.lo[1], k & 4 ? b.hi[2] : b.lo[2]]);
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], p[i]);
      hi[i] = Math.max(hi[i], p[i]);
    }
  }
  return { lo, hi };
}

/** One solid shape of a tree: its bounds in its own frame, `m` from there to the frame asked for. */
interface Leaf { b: Bounds; m: Mat4 }

const reflect = (n: readonly number[]): Mat4 => {
  const l = Math.hypot(...n);
  const [x, y, z] = n.map((v) => v / l);
  return [1 - 2 * x * x, -2 * x * y, -2 * x * z, 0, -2 * x * y, 1 - 2 * y * y, -2 * y * z, 0, -2 * x * z, -2 * y * z, 1 - 2 * z * z, 0, 0, 0, 0, 1];
};

function leaves(n: S3, m: Mat4, out: Leaf[]): void {
  const leaf = (lo: Bounds['lo'], hi: Bounds['hi']) => out.push({ b: { lo, hi }, m });
  switch (n.t) {
    case 'empty': return;
    case 'box': return void leaf([0, 0, 0], [n.s[0], n.s[1], n.s[2]]);
    case 'cyl': {
      const r = Math.max(n.r, n.r2 ?? n.r);
      return void leaf([-r, -r, 0], [r, r, n.h]);
    }
    case 'sphere': return void leaf([-n.r, -n.r, -n.r], [n.r, n.r, n.r]);
    case 'ext': {
      let r = rectOf(n.s);
      if (!r) return;
      if (n.top !== undefined && n.top > 1) r = hull2(r, r.map((v) => v * n.top!) as Rect)!;
      if (n.twist) {
        const far = Math.hypot(Math.max(-r[0], r[2]), Math.max(-r[1], r[3]));
        r = [-far, -far, far, far];
      }
      return void leaf([r[0], r[1], 0], [r[2], r[3], n.h]);
    }
    case 'rev': {
      const r = rectOf(n.s);
      return void (r && leaf([-r[2], -r[2], r[1]], [r[2], r[2], r[3]]));
    }
    case 'u': return n.ch.forEach((c) => leaves(c, m, out));
    case 'd': return leaves(n.ch[0], m, out);
    case 'i': {
      const all = n.ch.map(boundsOf);
      if (all.some((b) => !b)) return;
      const lo = [0, 1, 2].map((k) => Math.max(...all.map((b) => b!.lo[k]))) as Bounds['lo'];
      const hi = [0, 1, 2].map((k) => Math.min(...all.map((b) => b!.hi[k]))) as Bounds['hi'];
      return void (lo.every((v, k) => v < hi[k]) && leaf(lo, hi));
    }
    case 'tr': return leaves(n.ch, mul(m, translation(n.v[0], n.v[1], n.v[2])), out);
    case 'rot': return leaves(n.ch, mul(m, rotXYZ(n.a[0], n.a[1], n.a[2])), out);
    case 'mir': return leaves(n.ch, mul(m, reflect(n.n)), out);
    case 'sc': return leaves(n.ch, mul(m, scaling(n.s[0], n.s[1], n.s[2])), out);
  }
}

/** Is `m` a turn by right angles only (its boxes stay boxes)? */
const squareOn = (m: Mat4) => [0, 1, 2].every((c) => [0, 1, 2].filter((r) => Math.abs(m[c * 4 + r]) > 1e-6).length === 1);

/**
 * A placed node as axis-aligned boxes, one per solid shape in it (cuts ignored); a shape that stands at an angle
 * comes in slices about `slice` mm long, so a slanted rod is not one big box.
 */
export function boxesOf(n: S3, m: Mat4, slice = 10): Bounds[] {
  const out: Leaf[] = [];
  leaves(n, m, out);
  return out.flatMap(({ b, m: at }) => {
    const size = b.hi.map((v, k) => v - b.lo[k]);
    const long = size.indexOf(Math.max(...size));
    const n = squareOn(at) ? 1 : Math.min(24, Math.max(1, Math.ceil(size[long] / slice)));
    return Array.from({ length: n }, (_, i) => {
      const lo: Bounds['lo'] = [...b.lo];
      const hi: Bounds['hi'] = [...b.hi];
      lo[long] = b.lo[long] + (size[long] * i) / n;
      hi[long] = b.lo[long] + (size[long] * (i + 1)) / n;
      return movedBounds({ lo, hi }, at);
    });
  });
}

/** Bounds of a node in its own frame; null for an empty one. */
export function boundsOf(n: S3): Bounds | null {
  return boxesOf(n, identity()).reduce<Bounds | null>(hull3, null);
}
