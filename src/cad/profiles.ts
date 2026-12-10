import type { S2, V2 } from './csg';
import { poly } from './csg';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** CCW points of a centred rounded rectangle. r = 0 gives 4 corners. */
export function roundedRectPoints(w: number, h: number, r: number, segs: (r: number) => number): V2[] {
  const hw = w / 2;
  const hh = h / 2;
  r = Math.max(0, Math.min(r, hw - 1e-4, hh - 1e-4));
  if (r <= 1e-4) return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  const n = Math.max(2, Math.round(segs(r) / 4));
  const pts: V2[] = [];
  const corners: [number, number, number][] = [
    [hw - r, -hh + r, -90],
    [hw - r, hh - r, 0],
    [-hw + r, hh - r, 90],
    [-hw + r, -hh + r, 180],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= n; i++) {
      const a = (a0 + (90 * i) / n) * DEG;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return pts;
}

/** Spur gear geometry helpers (module m, z teeth, 20° pressure angle). */
export const gearPitchR = (m: number, z: number) => (m * z) / 2;
export const gearOuterR = (m: number, z: number) => (m * z) / 2 + m;
export const gearRootR = (m: number, z: number) => (m * z) / 2 - 1.25 * m;
export const gearCenterDistance = (m: number, z1: number, z2: number) => (m * (z1 + z2)) / 2;

/**
 * Involute spur gear outline as one polygon (CCW).
 * `backlash` thins each tooth (mm on the pitch circle), `pts` samples per flank.
 */
export function involuteGear(m: number, z: number, opts: { pa?: number; backlash?: number; pts?: number } = {}): S2 {
  const pa = (opts.pa ?? 20) * DEG;
  const backlash = opts.backlash ?? 0.1;
  const k = opts.pts ?? 6;
  const rp = gearPitchR(m, z);
  const rb = rp * Math.cos(pa);
  const ra = gearOuterR(m, z);
  const rf = Math.max(gearRootR(m, z), rb * 0.92, 0.5);
  const inv = (a: number) => Math.tan(a) - a;
  // half tooth angular thickness at pitch circle
  const halfPitch = (Math.PI * m) / 2 - backlash;
  const halfAngle = halfPitch / (2 * rp) + inv(pa);
  const flank: V2[] = []; // [r, theta] for one side, theta measured from tooth centre
  const rStart = Math.max(rb, rf);
  for (let i = 0; i <= k; i++) {
    const r = rStart + ((ra - rStart) * i) / k;
    const alpha = Math.acos(Math.min(1, rb / r));
    flank.push([r, halfAngle - inv(alpha)]);
  }
  const out: V2[] = [];
  const step = TAU / z;
  for (let t = 0; t < z; t++) {
    const c = t * step;
    // root before tooth
    out.push(polar(rf, c - step / 2 + 0.001));
    out.push(polar(rf, c - flank[0][1]));
    for (const [r, th] of flank) out.push(polar(r, c - th));
    for (let i = flank.length - 1; i >= 0; i--) out.push(polar(flank[i][0], c + flank[i][1]));
    out.push(polar(rf, c + flank[0][1]));
  }
  return poly(dedupe(out));
}

/** Track-drive sprocket: z rounded teeth for pins of diameter `pinD` on pitch `pitch`. */
export function sprocketProfile(z: number, pitch: number, pinD: number): S2 {
  const rp = pitch / (2 * Math.sin(Math.PI / z));
  const ro = rp + pinD * 0.55;
  const step = TAU / z;
  const out: V2[] = [];
  const valleyR = pinD / 2 + 0.25;
  for (let t = 0; t < z; t++) {
    const c = t * step;
    // seat for a pin: arc centred on pitch circle at angle c
    const cx = rp * Math.cos(c);
    const cy = rp * Math.sin(c);
    const dir = Math.atan2(cy, cx);
    // concave seat: from the trailing side, through the inside, to the leading side
    for (let i = 0; i <= 6; i++) {
      const a = dir - Math.PI / 2 - (Math.PI * i) / 6;
      out.push([cx + valleyR * Math.cos(a), cy + valleyR * Math.sin(a)]);
    }
    // tooth tip between pins
    const tip = c + step / 2;
    out.push(polar(ro * 0.97, tip - step * 0.12));
    out.push(polar(ro, tip));
    out.push(polar(ro * 0.97, tip + step * 0.12));
  }
  return poly(ensureCCW(dedupe(out)));
}

export function polar(r: number, a: number): V2 {
  return [r * Math.cos(a), r * Math.sin(a)];
}

function dedupe(pts: V2[]): V2[] {
  const out: V2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) out.push(p);
  }
  const f = out[0];
  const l = out[out.length - 1];
  if (out.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-4) out.pop();
  return out;
}

export function signedArea(pts: readonly V2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function ensureCCW(pts: V2[]): V2[] {
  return signedArea(pts) < 0 ? pts.slice().reverse() : pts;
}

/** Regular polygon (e.g. hex across-flats) centred at origin, one flat parallel to X. */
export function regularPolygon(n: number, acrossFlats: number): S2 {
  const R = acrossFlats / 2 / Math.cos(Math.PI / n);
  const pts: V2[] = [];
  for (let i = 0; i < n; i++) pts.push(polar(R, (TAU * i) / n + Math.PI / n + (n % 2 === 0 ? 0 : Math.PI / 2 - Math.PI / n)));
  return poly(ensureCCW(pts));
}

/** Circle with two flats (D-profile when one flat, double-D when `both`). */
export function flattedCircle(d: number, acrossFlats: number, both = true, segs = 48): S2 {
  const r = d / 2;
  const f = Math.min(acrossFlats / 2, r);
  const pts: V2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (TAU * i) / segs;
    let x = r * Math.cos(a);
    const y = r * Math.sin(a);
    if (x > f) x = f;
    if (both && x < -f) x = -f;
    pts.push([x, y]);
  }
  return poly(ensureCCW(dedupe(pts)));
}

/** Convex hull (counter-clockwise, no collinear points) of a point set: Andrew's monotone chain. */
export function convexHull(pts: readonly V2[]): V2[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: V2, a: V2, b: V2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: V2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-9) lower.pop();
    lower.push(q);
  }
  const upper: V2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-9) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Convex outline around circles (and extra points): the 2D hull, `segs` points per circle. */
export function circleHull(circles: readonly { x: number; y: number; r: number }[], extra: readonly V2[] = [], segs = 40): V2[] {
  const pts: V2[] = [...extra];
  for (const c of circles) for (let i = 0; i < segs; i++) pts.push([c.x + c.r * Math.cos((TAU * i) / segs), c.y + c.r * Math.sin((TAU * i) / segs)]);
  return convexHull(pts);
}

/** Smooth closed outline through a list of points (Catmull-Rom), sampled. */
export function smoothClosed(pts: readonly V2[], samplesPerSeg = 6): V2[] {
  const out: V2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let s = 0; s < samplesPerSeg; s++) {
      const t = s / samplesPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return ensureCCW(dedupe(out));
}
