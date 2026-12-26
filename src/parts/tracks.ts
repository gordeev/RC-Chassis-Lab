/** Tracked running gear: sprocket, idler, road wheels, links or a TPU belt, side plates; belt path. */
import type { S3, V2 } from '../cad/csg';
import { box, cyl, cylX, cylY, diff, extrude, inter, move, poly, rect, rotate, union } from '../cad/csg';
import { regularPolygon, sprocketProfile } from '../cad/profiles';
import { circleHull, flattedCircle } from '../cad/profiles';
import { holeZ, screwClear } from './common';
import { screwSpec } from '../model/catalog/hardware';

export const sprocketPitchR = (z: number, pitch: number) => pitch / (2 * Math.sin(Math.PI / z));

/**
 * Drive sprocket: two toothed discs with a hub. Axis Z, base z=0. Bore: D-shaft (TT, `boreFlat` with
 * `single` = one flat as on N20) or round + set screw. `boss`: a hub stalk of radius `r` from z=0 down
 * to z=-len (through the side plate to a short motor shaft).
 */
export function sprocket(o: { z: number; pitch: number; pinD: number; width: number; bore: number; boreFlat?: number; single?: boolean; tol: number; boss?: { len: number; r: number }; gap?: number }): S3 {
  const disc = extrude(sprocketProfile(o.z, o.pitch, o.pinD), 4);
  const rp = sprocketPitchR(o.z, o.pitch);
  const gap = o.gap ?? o.width * 0.38;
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

/** Road wheel / idler: flanged wheel running inside the track guide horns (`gap`, default 5 mm). Axis Z, base z=0; `sink`: the axle screw's head lies this deep in the top (outer) face. */
export function roadWheel(o: { d: number; width: number; bore: number; flange: boolean; gap?: number; sink?: { r: number; depth: number } }): S3 {
  const r = o.d / 2;
  const w = o.width;
  const g = o.gap ?? 5;
  const half = (w - g) / 2;
  const a = cyl(r, half);
  const b = move(cyl(r, half), 0, 0, half + g);
  const core = cyl(r * 0.62, w);
  const body = union(a, b, core, ...(o.flange ? [move(cyl(r + 1.2, 1.2), 0, 0, 0), move(cyl(r + 1.2, 1.2), 0, 0, w - 1.2)] : []));
  const spokes = r > 12 ? [0, 1, 2, 3, 4, 5].map((i) => move(holeZ(r * 0.3), Math.cos((i * Math.PI) / 3) * r * 0.75, Math.sin((i * Math.PI) / 3) * r * 0.75, 0)) : [];
  return diff(body, holeZ(o.bore, 200), ...spokes, ...(o.sink && o.sink.depth > 0 ? [move(cyl(o.sink.r, o.sink.depth + 1), 0, 0, w - o.sink.depth)] : []));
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

/** Radius of a side plate's bosses round the road wheels' axles. */
export const WHEEL_BOSS_R = 5.2;

/**
 * Side plate (one per side): vertical plate with axle holes. Print flat: plate in XY, base z=0.
 * With `outline` the plate is the convex hull of those circles (axles, inside the track loop) and
 * the `band` rectangle [x0, x1, y0, y1] (hull mount): no corner reaches past the track; else a
 * rounded L×H rectangle. `bosses`: on the top (outer) face round the wheels' axles, `h` tall, with a pocket for
 * the axle's lock nut `pocket` deep in the bottom (inner) face.
 */
export function sidePlate(o: {
  L: number; H: number; t: number; holes: { x: number; y: number; d: number }[]; mountHoles: { x: number; y: number; m: number }[]; tol: number;
  outline?: { circles: { x: number; y: number; r: number }[]; band: [number, number, number, number] };
  /** rectangular windows (centre x, y; size l × h), e.g. the idler tensioner's slot */
  windows?: { x: number; y: number; l: number; h: number }[];
  bosses?: { at: { x: number; y: number }[]; h: number; m: number; pocket: number };
}): S3 {
  const wins = o.windows ?? [];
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
    if (o.holes.some((h) => Math.abs(h.x - x) < 14) || o.mountHoles.some((h) => Math.abs(h.x - x) < 10) || wins.some((w) => Math.abs(w.x - x) < w.l / 2 + 12)) continue;
    const win = move(extrude(rect(14, o.H * 0.38, 3), 20), x, 0, -5);
    lighten.push(keep ? inter(win, keep) : win);
  }
  const bs = o.bosses;
  const nut = bs ? extrude(regularPolygon(6, screwSpec(bs.m).nutAF + o.tol + 0.15), bs.pocket + 1) : null;
  // the bosses give way to the heads of the hull screws beside them
  const pads = bs && bs.h > 0
    ? [diff(union(...bs.at.map((p) => move(cyl(WHEEL_BOSS_R, o.t + bs.h), p.x, p.y, 0))), ...o.mountHoles.map((h) => move(cyl(screwSpec(h.m).headD / 2 + 0.8, 200), h.x, h.y, o.t)))]
    : [];
  return diff(union(body, ...pads), ...(nut ? bs!.at.map((p) => move(nut, p.x, p.y, -1)) : []), ...o.holes.map((h) => move(holeZ(h.d + o.tol, 400), h.x, h.y, 0)), ...o.mountHoles.map((h) => move(screwClear(h.m, o.tol, 400), h.x, h.y, 0)), ...lighten,
    ...wins.map((w) => move(extrude(rect(w.l, w.h, 1), 50), w.x, w.y, -10)));
}

// ------------------------------------------------------------------ idler tensioner

/** Compression spring: rate k = G·d⁴ / (8·n·Dm³) (steel, G ≈ 79 GPa), active coils n (given or from a usual pitch), solid length (n + 2)·d with closed ends. */
export function springCalc(s: { L0: number; D: number; d: number; n: number }): { k: number; n: number; solid: number; Di: number } {
  const Dm = s.D - s.d;
  const pitch = Math.max(s.d + 0.3 * Dm, 1.6 * s.d);
  const n = s.n > 0 ? s.n : Math.max(2, (s.L0 - 3 * s.d) / pitch);
  return { k: (79000 * s.d ** 4) / (8 * n * Dm ** 3), n, solid: (n + 2) * s.d, Di: s.D - 2 * s.d };
}

/** Tensioner layout (mm): tongue Lt × Ht in the side-plate window, travel back / forward, the spring line `zSp` over the axle. */
export const TENSIONER = { Lt: 9, Ht: 9, back: 3, fwd: 5, zSp: 4.6, wallT: 6, baseT: 3 };

/** Depth of the pockets for the running gear's M3 lock nuts. */
export const AXLE_NUT = screwSpec(3).nutH + 1.6 + 0.1;

/** Body depth inside the side plate: the spring and the screw head fit it. */
export const tensionerDepth = (D: number): number => Math.max(D + 3, 8);

/**
 * Idler slider (left side; the right one is its mirror). Frame: x forward, y outward, z up; origin on the
 * idler axle at the side plate's inner face. A tongue (Lt × Ht) rides in the side plate's window and
 * carries the axle; the body inside bears on the plate's inner face above and below the window. The
 * adjuster screw goes through it along X above the axle (head on the front face); the spring seats on its
 * rear face. Returned in print orientation: inner face on the bed, tongue up.
 */
export function idlerSlider(o: { sideT: number; D: number; below: number; tol: number; screw: number }): { node: S3; depth: number } {
  const { Lt, Ht, zSp } = TENSIONER;
  const cd = tensionerDepth(o.D);
  const ySp = -cd / 2;
  const top = Math.max(Ht / 2 + 3, zSp + o.D / 2 + 1.5);
  const z0 = -Ht / 2 - o.below;
  const body = move(box(Lt, cd, top - z0), -Lt / 2, -cd, z0);
  const tongue = move(rotate(extrude(rect(Lt, Ht, 1), o.sideT + 0.5), -90, 0, 0), 0, 0, 0);
  const sp = screwSpec(o.screw);
  const node = diff(union(body, tongue),
    move(cylY((3.4 + o.tol) / 2, 60, { center: true }), 0, 0, 0),
    // the axle's lock nut, let into the inner face with its flats up and down (the adjuster runs over it)
    move(rotate(rotate(extrude(regularPolygon(6, screwSpec(3).nutAF + o.tol + 0.1), AXLE_NUT + 1), 0, 0, 30), -90, 0, 0), 0, -cd - 1, 0),
    move(cylX((3.4 + o.tol) / 2, Lt + 2, { center: true }), 0, ySp, zSp),
    // the screw head's seat in front, the spring's behind
    move(cylX(sp.headD / 2 + 0.4, 1.2), Lt / 2 - 1.2 + 0.01, ySp, zSp),
    move(cylX(o.D / 2 + 0.4, 1.0), -Lt / 2 - 0.01, ySp, zSp),
  );
  return { node: move(rotate(node, 90, 0, 0), 0, 0, cd), depth: cd };
}

/**
 * Tensioner stop: stands on the hull floor against the side plate's inner face, the spring's rear seat on
 * its front face (x = 0), the adjuster's nut trapped in its wall (dropped in from the top). It is also the
 * side plate's front mount: an M3 from outside through the side plate into a nut dropped into its middle
 * block (`side`: that screw's x, at height `zs`); one screw down through its base into the hull. Frame: x
 * forward, y centred on the spring line, base z = 0 (hull top). Symmetric in y: one part for both sides.
 * `back`: the side plate's screw this much further back, off a road wheel's axle.
 */
export function tensionStop(o: { zSp: number; zs: number; D: number; tol: number; screw: number; back?: number }): { node: S3; holes: [number, number][]; seat: number; baseL: number; side: number } {
  const { wallT, baseT } = TENSIONER;
  const adj = screwSpec(3); // the adjuster is an M3
  const sp = screwSpec(o.screw);
  const w = tensionerDepth(o.D) - 0.6; // 0.3 mm off the side plate and off the slider's line
  const h = o.zSp + o.D / 2 + 2;
  const slotL = sp.nutAF + 0.4;
  const slotW = sp.nutH + 0.4;
  const side = -wallT - 1.2 - slotL / 2 - (o.back ?? 0);
  const blockX0 = side - slotL / 2 - 1.6;
  const hb = o.zs + slotL / Math.sqrt(3) + 1.2;
  const xv = blockX0 - sp.headD / 2 - 0.6;
  const baseL = -xv + sp.headD / 2 + 1.5;
  const node = diff(
    union(move(box(wallT, w, h, 'y'), -wallT, 0, 0), move(box(-blockX0 - wallT, w, hb, 'y'), blockX0, 0, 0), move(box(baseL, w, baseT, 'y'), -baseL, 0, 0)),
    // adjuster: through the wall into its nut (flats across Y, dropped in from the top)
    move(cylX((3.4 + o.tol) / 2, wallT + 2, { center: true }), -wallT / 2, 0, o.zSp),
    move(box(adj.nutH + 0.4, adj.nutAF + 0.4, h, 'xy'), -wallT / 2, 0, o.zSp - (adj.nutAF + 0.4) / Math.sqrt(3)),
    move(cylX(o.D / 2 + 0.4, 1.0), -1.0 + 0.01, 0, o.zSp),
    // side plate screw (along Y) into its nut
    move(cylY((sp.clearance + o.tol) / 2, w + 2, { center: true }), side, 0, o.zs),
    move(box(slotL, slotW, 50, 'xy'), side, 0, o.zs - slotL / Math.sqrt(3)),
    // the hull screw, its head on the base
    move(screwClear(o.screw, o.tol, 20), xv, 0, -1),
  );
  return { node, holes: [[xv, 0]], seat: baseT, baseL, side };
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

// ------------------------------------------------------------------ TPU belt

/** Printed TPU belt: a band `t` thick with tooth bars on its inner face, grousers outside and guide horns. */
export interface BeltSpec {
  t: number;
  width: number;
  /** tooth bar diameter; the sprocket seats bars of `sprPinD` */
  lugD: number;
  sprPinD: number;
  /** inner face to tooth-bar centre: the sprocket's tooth tips clear the face */
  e: number;
  /** inner face to tooth top (where the road wheels run) */
  toothH: number;
  grouserH: number;
  grouserL: number;
  hornW: number;
  /** horn height over the tooth tops; 0 = no horns (too narrow a belt or too small a sprocket) */
  hornH: number;
  /** groove the road wheels and the idler leave for the horns (0 = none) */
  wheelGap: number;
}

/** Belt for a sprocket of pitch radius `rp`, road wheels of radius `rr`, band `t` thick. */
export function beltSpec(pitch: number, t: number, width: number, rp: number, rr: number): BeltSpec {
  const lugD = Math.min(5, Math.max(2.4, pitch * 0.34));
  const sprPinD = lugD + 0.5;
  // the sprocket's tooth tips stand 0.55·pinD over its pitch circle: the inner face 0.6 over them
  const e = 0.55 * sprPinD + 0.6;
  const toothH = e + lugD / 2;
  const hornW = 2.4;
  // the horn runs between the sprocket's edge discs (gap = width − 8) clear of its hub, and in a groove of
  // the road wheels and the idler clear of their cores (0.62 r); its chamfer (toward the bed) widens it by hornH
  const idlerR = rp - lugD / 2;
  const h = Math.min(3, width - 8 - hornW - 1.5, 0.45 * rp - lugD / 2 - 1, 0.38 * Math.min(rr, idlerR) - 0.8);
  const hornH = h >= 1 ? Math.round(h * 10) / 10 : 0;
  return {
    t, width, lugD, sprPinD, e, toothH,
    grouserH: Math.min(2, Math.max(1, pitch * 0.12)),
    grouserL: pitch * 0.3,
    hornW, hornH,
    wheelGap: hornH ? hornW + hornH + 1.5 : 0,
  };
}

/** One tooth in the belt's local frame: x along the run, y inward from the band's centre line, z across (0..w). */
function beltTooth(s: BeltSpec): S3 {
  const u0 = s.t / 2;
  const top = u0 + s.toothH;
  const parts: S3[] = [
    move(cyl(s.lugD / 2, s.width), 0, u0 + s.e, 0),
    move(box(s.lugD, s.e + 0.3, s.width), -s.lugD / 2, u0 - 0.3, 0),
    move(box(s.grouserL, s.grouserH + 0.3, s.width), -s.grouserL / 2, -u0 - s.grouserH, 0),
  ];
  if (s.hornH > 0) {
    // printed standing on its edge (z up): a 45° chamfer under the horn instead of an overhang
    const half = (s.hornW + s.hornH) / 2;
    const z0 = s.width / 2 - half;
    const z1 = s.width / 2 + half;
    const u1 = top + s.hornH;
    const prof = poly([[u0 + s.e, z0], [top, z0], [u1, z0 + s.hornH], [u1, z1], [u0 + s.e, z1]]);
    const hl = s.lugD * 0.8;
    // profile (u, z) extruded along the run: (X, Y, Z) → (Z, X, Y)
    parts.push(move(rotate(extrude(prof, hl), 90, 0, 90), -hl / 2, 0, 0));
  }
  return union(...parts);
}

/**
 * Closed TPU belt with `n` teeth round `circles` (its centre line, counter-clockwise seen from +Y). Loop frame:
 * the loop in XY (x along the car, y up), the width along Z (0..w): printed standing on its edge in the shape
 * it runs in, so it goes on unstretched. `teeth`: the tooth positions on the centre line.
 */
export function trackBelt(circles: Circle2[], n: number, s: BeltSpec): { node: S3; teeth: PathSample[] } {
  const ring = (d: number) => poly(beltPath(circles.map((c) => ({ ...c, r: c.r + d })), 240).samples.map((p): V2 => [p.x, p.z]));
  const band = diff(extrude(ring(s.t / 2), s.width), move(extrude(ring(-s.t / 2), s.width + 2), 0, 0, -1));
  const teeth = beltPath(circles, n).samples;
  const tooth = beltTooth(s);
  return { node: union(band, ...teeth.map((p) => move(rotate(tooth, 0, 0, p.ang), p.x, p.z, 0))), teeth };
}

/** Knuckle radius of a belt hinge on a pin of diameter `pinD`. */
export const beltKnuckleR = (s: BeltSpec, pinD: number) => Math.max(s.t / 2 + 1, pinD / 2 + 1.2);

/**
 * A belt (loop frame, see `trackBelt`) cut where it is longer than the bed: each cut is a point on the straight
 * top run and one on the bottom run (centre line), left to right. Each cut point becomes a hinge on a pin
 * across the belt: the piece on the left carries the two outer knuckles, the one on the right the middle one.
 */
export function splitBelt(node: S3, cuts: { top: V2; bot: V2 }[], s: BeltSpec, pinD: number, tol: number): S3[] {
  const B = 1e4;
  const w = s.width;
  const rk = beltKnuckleR(s, pinD);
  const w1 = w / 4;
  const g = 0.4;
  const at = (p: V2, n: S3) => move(n, p[0], p[1], 0);
  const joints = (c: { top: V2; bot: V2 }) => [c.top, c.bot];
  const pieces: S3[] = [];
  for (let j = 0; j <= cuts.length; j++) {
    const L = cuts[j - 1];
    const R = cuts[j];
    const mid = (c?: { top: V2; bot: V2 }) => (c ? (c.top[1] + c.bot[1]) / 2 : 0);
    // the region between the two cut lines (each: down from the top run's cut, across the hollow inside the
    // loop, down through the bottom run's cut), counter-clockwise
    const lx = L ? [L.top[0], L.bot[0]] : [-B, -B];
    const rx = R ? [R.top[0], R.bot[0]] : [B, B];
    const pts: V2[] = [[lx[0], B], [lx[0], mid(L)], [lx[1], mid(L)], [lx[1], -B], [rx[1], -B], [rx[1], mid(R)], [rx[0], mid(R)], [rx[0], B]];
    const region = move(extrude(poly(pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1])), w + 4), 0, 0, -2);
    const add: S3[] = [];
    const cut: S3[] = [];
    for (const p of R ? joints(R) : []) {
      add.push(at(p, cyl(rk, w1)), at(p, move(cyl(rk, w1), 0, 0, w - w1)));
      cut.push(at(p, move(cyl(rk + 0.4, w - 2 * w1), 0, 0, w1)));
    }
    for (const p of L ? joints(L) : []) {
      add.push(at(p, move(cyl(rk, w - 2 * w1 - 2 * g), 0, 0, w1 + g)));
      cut.push(at(p, move(cyl(rk + 0.4, w1 + g + 1), 0, 0, -1)), at(p, move(cyl(rk + 0.4, w1 + g + 1), 0, 0, w - w1 - g)));
    }
    for (const p of [...(L ? joints(L) : []), ...(R ? joints(R) : [])]) cut.push(at(p, move(cyl((pinD + tol) / 2 + 0.1, w + 4), 0, 0, -2)));
    pieces.push(diff(union(inter(node, region), ...add), ...cut));
  }
  return pieces;
}
