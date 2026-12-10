/** Tracked running gear: sprocket, idler, road wheels, links, side plates; belt path. */
import type { S3 } from '../cad/csg';
import { box, cyl, cylY, diff, extrude, inter, move, poly, rect, union } from '../cad/csg';
import { sprocketProfile } from '../cad/profiles';
import { circleHull, flattedCircle } from '../cad/profiles';
import { holeZ, screwClear } from './common';

export const sprocketPitchR = (z: number, pitch: number) => pitch / (2 * Math.sin(Math.PI / z));

/**
 * Drive sprocket: two toothed discs with a hub. Axis Z, base z=0. Bore: D-shaft (TT, `boreFlat` with
 * `single` = one flat as on N20) or round + set screw. `boss`: a hub stalk of radius `r` from z=0 down
 * to z=-len (through the side plate to a short motor shaft).
 */
export function sprocket(o: { z: number; pitch: number; pinD: number; width: number; bore: number; boreFlat?: number; single?: boolean; tol: number; boss?: { len: number; r: number } }): S3 {
  const disc = extrude(sprocketProfile(o.z, o.pitch, o.pinD), 4);
  const rp = sprocketPitchR(o.z, o.pitch);
  const gap = o.width * 0.38;
  const hub = cyl(rp * 0.55, 8 + gap);
  const boss = o.boss && o.boss.len > 0 ? move(cyl(o.boss.r, o.boss.len + 0.5), 0, 0, -o.boss.len) : null;
  const body = union(disc, move(disc, 0, 0, 4 + gap), hub, ...(boss ? [boss] : []));
  const bore = o.boreFlat ? move(extrude(flattedCircle(o.bore + o.tol, o.boreFlat + o.tol, !o.single), 140), 0, 0, -40) : holeZ(o.bore + o.tol, 200);
  const lighten = [0, 1, 2, 3, 4].map((i) => {
    const a = (i * 2 * Math.PI) / 5;
    return move(holeZ(rp * 0.28), Math.cos(a) * rp * 0.55, Math.sin(a) * rp * 0.55, 0);
  });
  return diff(body, move(bore, 0, 0, -10), ...(rp > 18 ? lighten : []));
}

/** Road wheel / idler: flanged wheel running inside the track guide horns. Axis Z, base z=0. */
export function roadWheel(o: { d: number; width: number; bore: number; flange: boolean }): S3 {
  const r = o.d / 2;
  const w = o.width;
  const half = (w - 5) / 2;
  const a = cyl(r, half);
  const b = move(cyl(r, half), 0, 0, half + 5);
  const core = cyl(r * 0.62, w);
  const body = union(a, b, core, ...(o.flange ? [move(cyl(r + 1.2, 1.2), 0, 0, 0), move(cyl(r + 1.2, 1.2), 0, 0, w - 1.2)] : []));
  const spokes = r > 12 ? [0, 1, 2, 3, 4, 5].map((i) => move(holeZ(r * 0.3), Math.cos((i * Math.PI) / 3) * r * 0.75, Math.sin((i * Math.PI) / 3) * r * 0.75, 0)) : [];
  return diff(body, holeZ(o.bore, 200), ...spokes);
}

/**
 * Track link (one pitch). Print orientation: pad on the bed. Hinge pins along
 * Y; outer knuckles at x = -pitch/2, centre knuckle at x = +pitch/2.
 * Guide horn up (inside of the track), grouser down... printed side up: the
 * grouser is on the pad's outer face (z<0 in vehicle), here the pad is z ∈ [0, t].
 */
export function trackLink(o: { pitch: number; width: number; t: number; pinD: number; tol: number; hornGap: number }): S3 {
  const p = o.pitch;
  const r = o.t / 2 + 0.9;
  const pad = move(box(p - 2 * r - 0.6, o.width, o.t, true), 0, 0, o.t / 2);
  const outerW = o.width * 0.3;
  const centreW = o.width - 2 * outerW - 1.2;
  const kA = [-1, 1].map((s) => move(cylY(r, outerW, { center: true }), -p / 2, (s * (o.width - outerW)) / 2, r));
  const kB = move(cylY(r, centreW, { center: true }), p / 2, 0, r);
  const bridgeA = [-1, 1].map((s) => move(box(r * 2, outerW, o.t, true), -p / 2 + r, (s * (o.width - outerW)) / 2, o.t / 2));
  const bridgeB = move(box(r * 2, centreW, o.t, true), p / 2 - r, 0, o.t / 2);
  // central guide horn on the inner face; it runs in the gap of the road wheels / sprocket discs
  const horns = [move(box(p * 0.45, Math.max(1.6, o.hornGap - 2), o.t + 4.5, 'xy'), 0, 0, 0)];
  const pin = move(cylY((o.pinD + o.tol + 0.2) / 2, o.width + 2, { center: true }), 0, 0, r);
  return diff(union(pad, ...kA, kB, ...bridgeA, bridgeB, ...horns), move(pin, -p / 2, 0, 0), move(pin, p / 2, 0, 0),
    // clearance for the neighbour's knuckles
    ...[-1, 1].map((s) => move(cylY(r + 0.4, outerW + 0.8, { center: true }), p / 2, (s * (o.width - outerW)) / 2, r)),
    move(cylY(r + 0.4, centreW + 0.8, { center: true }), -p / 2, 0, r));
}

/**
 * Side plate (one per side): vertical plate with axle holes. Print flat: plate in XY, base z=0.
 * With `outline` the plate is the convex hull of those circles (axles, inside the track loop) and
 * the `band` rectangle [x0, x1, y0, y1] (hull mount): no corner reaches past the track; else a
 * rounded L×H rectangle.
 */
export function sidePlate(o: {
  L: number; H: number; t: number; holes: { x: number; y: number; d: number }[]; mountHoles: { x: number; y: number; m: number }[]; tol: number;
  outline?: { circles: { x: number; y: number; r: number }[]; band: [number, number, number, number] };
}): S3 {
  const ol = o.outline;
  const hull = (inset: number) => {
    if (!ol) return null;
    const [x0, x1, y0, y1] = ol.band;
    const corners: [number, number][] = [[x0 + inset, y0 + inset], [x1 - inset, y0 + inset], [x1 - inset, y1 - inset], [x0 + inset, y1 - inset]];
    return poly(circleHull(ol.circles.map((c) => ({ ...c, r: Math.max(0.5, c.r - inset) })), corners));
  };
  const body = ol ? extrude(hull(0)!, o.t) : extrude(rect(o.L, o.H, 6), o.t);
  // windows keep a 5 mm rim inside the outline
  const keep = ol ? move(extrude(hull(5)!, 30), 0, 0, -10) : null;
  const lighten: S3[] = [];
  const n = Math.floor(o.L / 30);
  for (let i = 0; i < n; i++) {
    const x = -o.L / 2 + 20 + i * ((o.L - 40) / Math.max(1, n - 1));
    if (o.holes.some((h) => Math.abs(h.x - x) < 14) || o.mountHoles.some((h) => Math.abs(h.x - x) < 10)) continue;
    const win = move(extrude(rect(14, o.H * 0.38, 3), 20), x, 0, -5);
    lighten.push(keep ? inter(win, keep) : win);
  }
  return diff(body, ...o.holes.map((h) => move(holeZ(h.d + o.tol, 50), h.x, h.y, 0)), ...o.mountHoles.map((h) => move(screwClear(h.m, o.tol, 50), h.x, h.y, 0)), ...lighten);
}

// ------------------------------------------------------------------ belt path

export interface Circle2 { x: number; z: number; r: number }
export interface PathSample { x: number; z: number; ang: number } // ang = tangent direction (deg) in the XZ plane

/**
 * Belt around convex circles listed counter-clockwise when looking from +Y
 * (x right, z up). Returns `n` evenly spaced samples and the total length.
 */
export function beltPath(circles: Circle2[], n?: number, pitch?: number): { samples: PathSample[]; length: number } {
  const k = circles.length;
  type Seg = { kind: 'line'; a: [number, number]; b: [number, number] } | { kind: 'arc'; c: Circle2; a0: number; a1: number };
  const segs: Seg[] = [];
  // external tangent from circle i to circle j (both traversed CCW)
  const tangent = (c1: Circle2, c2: Circle2) => {
    const dx = c2.x - c1.x, dz = c2.z - c1.z;
    const d = Math.hypot(dx, dz);
    const base = Math.atan2(dz, dx);
    const off = Math.acos(Math.max(-1, Math.min(1, (c1.r - c2.r) / d)));
    const a = base - off; // normal direction of the tangent point (right-hand side for CCW travel)
    return { a, p1: [c1.x + c1.r * Math.cos(a), c1.z + c1.r * Math.sin(a)] as [number, number], p2: [c2.x + c2.r * Math.cos(a), c2.z + c2.r * Math.sin(a)] as [number, number] };
  };
  const tans = circles.map((c, i) => tangent(c, circles[(i + 1) % k]));
  for (let i = 0; i < k; i++) {
    const t = tans[i];
    segs.push({ kind: 'line', a: t.p1, b: t.p2 });
    const next = circles[(i + 1) % k];
    const aIn = t.a;
    let aOut = tans[(i + 1) % k].a;
    while (aOut < aIn) aOut += 2 * Math.PI;
    segs.push({ kind: 'arc', c: next, a0: aIn, a1: aOut });
  }
  const lens = segs.map((s) => (s.kind === 'line' ? Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) : s.c.r * (s.a1 - s.a0)));
  const length = lens.reduce((a, b) => a + b, 0);
  const count = n ?? Math.max(8, Math.round(length / (pitch ?? 10)));
  const samples: PathSample[] = [];
  for (let i = 0; i < count; i++) {
    let d = (length * i) / count;
    let j = 0;
    while (j < segs.length - 1 && d > lens[j]) d -= lens[j++];
    const s = segs[j];
    if (s.kind === 'line') {
      const f = lens[j] > 0 ? d / lens[j] : 0;
      const dir = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]);
      samples.push({ x: s.a[0] + (s.b[0] - s.a[0]) * f, z: s.a[1] + (s.b[1] - s.a[1]) * f, ang: (dir * 180) / Math.PI });
    } else {
      const a = s.a0 + d / s.c.r;
      // counter-clockwise travel: tangent = normal + 90°
      samples.push({ x: s.c.x + s.c.r * Math.cos(a), z: s.c.z + s.c.r * Math.sin(a), ang: ((a + Math.PI / 2) * 180) / Math.PI });
    }
  }
  return { samples, length };
}
