/**
 * Distance queries against a triangle mesh: does a straight rod (a tool, a screw on its way in) touch its surface.
 * Much cheaper than a solid intersection, so thousands of tool positions can be tried.
 */
type V3 = readonly [number, number, number];

export interface Bvh {
  /** triangles in leaf order: 9 coordinates each */
  tri: Float64Array;
  /** per node: box (6), then first child or first triangle, then the number of triangles (0: an inner node) */
  box: Float64Array;
  link: Int32Array;
}

const LEAF = 6;

export function buildBvh(positions: Float32Array, indices: Uint32Array): Bvh {
  const n = indices.length / 3;
  const order = new Uint32Array(n);
  const mid = new Float64Array(3 * n);
  const lo = new Float64Array(3 * n);
  const hi = new Float64Array(3 * n);
  for (let t = 0; t < n; t++) {
    order[t] = t;
    for (let i = 0; i < 3; i++) {
      const a = positions[3 * indices[3 * t] + i], b = positions[3 * indices[3 * t + 1] + i], c = positions[3 * indices[3 * t + 2] + i];
      lo[3 * t + i] = Math.min(a, b, c);
      hi[3 * t + i] = Math.max(a, b, c);
      mid[3 * t + i] = (lo[3 * t + i] + hi[3 * t + i]) / 2;
    }
  }
  const box: number[] = [];
  const link: number[] = [];
  const build = (from: number, to: number): number => {
    const id = link.length / 2;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let k = from; k < to; k++) for (let i = 0; i < 3; i++) {
      b[i] = Math.min(b[i], lo[3 * order[k] + i]);
      b[3 + i] = Math.max(b[3 + i], hi[3 * order[k] + i]);
    }
    box.push(...b);
    link.push(from, to - from);
    if (to - from <= LEAF) return id;
    const size = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
    const ax = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
    order.subarray(from, to).sort((p, q) => mid[3 * p + ax] - mid[3 * q + ax]);
    const half = (from + to) >> 1;
    build(from, half); // always the next node
    const right = build(half, to);
    link[2 * id] = right;
    link[2 * id + 1] = 0;
    return id;
  };
  if (n) build(0, n);
  const tri = new Float64Array(9 * n);
  for (let k = 0; k < n; k++) for (let v = 0; v < 3; v++) for (let i = 0; i < 3; i++) tri[9 * k + 3 * v + i] = positions[3 * indices[3 * order[k] + v] + i];
  return { tri, box: Float64Array.from(box), link: Int32Array.from(link) };
}

/** Whether the mesh's surface comes within `r` of the segment from `p` to `q`. */
export function touches(bvh: Bvh, p: V3, q: V3, r: number): boolean {
  if (!bvh.link.length) return false;
  const { box, link, tri } = bvh;
  const stack = [0];
  while (stack.length) {
    const id = stack.pop()!;
    if (!segmentMeetsBox(p, q, box, 6 * id, r)) continue;
    const count = link[2 * id + 1];
    if (!count) {
      stack.push(id + 1, link[2 * id]);
      continue;
    }
    for (let k = link[2 * id]; k < link[2 * id] + count; k++) if (segmentNearTriangle(p, q, tri, 9 * k, r * r)) return true;
  }
  return false;
}

/** Segment against a box grown by `r` on every side. */
function segmentMeetsBox(p: V3, q: V3, box: Float64Array, o: number, r: number): boolean {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const lo = box[o + i] - r;
    const hi = box[o + 3 + i] + r;
    const d = q[i] - p[i];
    if (Math.abs(d) < 1e-12) {
      if (p[i] < lo || p[i] > hi) return false;
      continue;
    }
    const a = (lo - p[i]) / d;
    const b = (hi - p[i]) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return false;
  }
  return true;
}

function segmentNearTriangle(p: V3, q: V3, t: Float64Array, o: number, r2: number): boolean {
  const a: V3 = [t[o], t[o + 1], t[o + 2]];
  const b: V3 = [t[o + 3], t[o + 4], t[o + 5]];
  const c: V3 = [t[o + 6], t[o + 7], t[o + 8]];
  if (segments2(p, q, a, b) <= r2 || segments2(p, q, b, c) <= r2 || segments2(p, q, c, a) <= r2) return true;
  // the edges are far: the closest point is inside the triangle, under an end of the segment or where it goes through
  const ab = sub(b, a);
  const ac = sub(c, a);
  const n = cross(ab, ac);
  const nn = dot(n, n);
  if (nn < 1e-18) return false;
  const dp = dot(sub(p, a), n);
  const dq = dot(sub(q, a), n);
  const inside = (x: V3): boolean => {
    const ap = sub(x, a);
    const u = dot(cross(ap, ac), n);
    const v = dot(cross(ab, ap), n);
    return u >= 0 && v >= 0 && u + v <= nn;
  };
  if ((dp * dp) / nn <= r2 && inside(p)) return true;
  if ((dq * dq) / nn <= r2 && inside(q)) return true;
  if (dp * dq >= 0) return false;
  const k = dp / (dp - dq);
  return inside([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k]);
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Squared distance between two segments. */
export function segments2(p1: V3, q1: V3, p2: V3, q2: V3): number {
  const d1 = sub(q1, p1);
  const d2 = sub(q2, p2);
  const r = sub(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  let s = 0;
  let t = 0;
  if (a > 1e-12 || e > 1e-12) {
    if (a <= 1e-12) t = clamp(f / e);
    else {
      const c = dot(d1, r);
      if (e <= 1e-12) s = clamp(-c / a);
      else {
        const b = dot(d1, d2);
        const den = a * e - b * b;
        s = den > 1e-12 ? clamp((b * f - c * e) / den) : 0;
        t = (b * s + f) / e;
        if (t < 0) [t, s] = [0, clamp(-c / a)];
        else if (t > 1) [t, s] = [1, clamp((b - c) / a)];
      }
    }
  }
  const x = r[0] + d1[0] * s - d2[0] * t;
  const y = r[1] + d1[1] * s - d2[1] * t;
  const z = r[2] + d1[2] * s - d2[2] * t;
  return x * x + y * y + z * z;
}
