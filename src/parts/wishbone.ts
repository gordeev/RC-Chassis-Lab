/**
 * Independent front suspension: a C-hub that carries the knuckle, a lower and an upper arm per side on
 * hinge pins along X, the bulkhead they hinge on, the shock tower and a coil-over in front of it.
 *
 * `wishGeom` lays it all out in the frame of the front axle: X forward from the axle, Y from the car's
 * centre line (left side), Z from the axle height; the parts below are modelled in print orientation and
 * come with the transform that puts them there.
 */
import type { S3, V2 } from '../cad/csg';
import { box, cyl, cylX, diff, extrude, inter, mirror, move, poly, rotate, union } from '../cad/csg';
import { circleHull } from '../cad/profiles';
import { Tf, mul, rotX, scaling, translation, type Mat4 } from '../cad/transform';
import { screwSpec } from '../model/catalog/hardware';
import type { SpringSpec } from '../model/catalog/types';
import { countersink, holeZ } from './common';

/** Hinge pins: countersunk M3×20 through the outer ends, M3×30 through tower, arm and rear wall. */
export const WISH_PIN_OUT = 20;
export const WISH_PIN_IN = 30;
const EAR = 4.5; // thickness of the outer fork's ears along X
const PLAY = 0.3; // play of an arm along its pin, each side
const RB = 4.2; // hinge barrel radius
const FLOOR = 3.5; // the arms' flat underside below the pin axis
const ARM_T = 6;
export const TOWER_T = 5;
const WALL_T = WISH_PIN_IN - TOWER_T - 2 * PLAY - WISH_PIN_OUT;
/** shock eye thickness and the screw into the boss behind it */
export const SHOCK_EYE = 4;
export const WISH_TAB = 4; // C-hub forks above and below the knuckle

type YZ = [number, number];

export interface WishIn {
  /** kingpin from the centre line, knuckle height between the forks, its radius */
  kp: number;
  gap: number;
  r: number;
  /** the steering arm: length, toe-in (rad), full lock (deg) */
  la: number;
  alpha: number;
  maxAngle: number;
  /** forward-most x (from the axle) the links reach at |y| ≤ yMax over the whole lock */
  linkFront: (yMax: number) => number;
  /** top of the chassis plate, from the axle height */
  baseZ: number;
  /** wanted wheel travel, both ways together */
  travel: number;
  spring: SpringSpec;
}

export interface WishGeom {
  kp: number;
  gap: number;
  r: number;
  baseZ: number;
  /** arms along X: rear ear … front ear; the hub between the ears; the tower's front face; the shock's plane */
  x0: number;
  x1: number;
  hub: [number, number];
  wall: [number, number];
  towerX: number;
  shockX: number;
  /** pins in YZ: inner and outer, lower and upper */
  lowIn: YZ;
  lowOut: YZ;
  upIn: YZ;
  upOut: YZ;
  /** shock eyes at ride height; `len` extended, `at` along the lower arm from its inner pin */
  shock: { at: number; low: YZ; top: YZ; len: number; ride: number };
  /** wheel travel up and down from ride height (mm), and what the shock could not give of the wanted one */
  bump: number;
  droop: number;
  short: number;
  /** lower arm length; below `WISH_MIN_ARM` there is no sensible suspension */
  arm: number;
  spring: SpringSpec;
}

export const WISH_MIN_ARM = 22;
/** outer pins from the kingpin: the arms' ears clear the hub's round forks */
export const wishPinIn = (r: number): number => r + 0.5 + RB;
/** outer pins above and below the axle */
export const wishPinZ = (gap: number): number => gap / 2 + 1;
/** inner lower pin from the centre line */
export const WISH_IN_Y = 11;
/** the steepest lower arm: a higher chassis lifts the inner pins by this much of its length */
export const WISH_RISE = 0.2;
/** the inner lower pin over the plate */
export const WISH_PIN_BASE = 5.2;

/** Shock length between eyes, extended, and its stroke (as `shockMock` draws it). */
export const SHOCK_NECK = 2.5;
export const shockLen = (s: SpringSpec): number => Math.round(s.freeLen + 14 + 2 * SHOCK_NECK);
export const shockStroke = (s: SpringSpec): number => Math.max(3, shockLen(s) * 0.48 - 8.2 - 2 * SHOCK_NECK);

/** Forward-most x of the turning knuckle arm (with the link's eye on its tip) at y ≥ yMin inboard of the kingpin. */
function armFront(o: WishIn, yMin: number): number {
  let best = -Infinity;
  for (let a = -o.maxAngle - 1; a <= o.maxAngle + 1; a += 1) {
    const phi = o.alpha + (a * Math.PI) / 180;
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    for (let l = 0; l <= o.la; l += 0.5) {
      const hw = l > o.la - 1 ? 4.7 : o.r * 0.75 + ((3.7 - o.r * 0.75) * l) / o.la;
      for (let k = 0; k < 24; k++) {
        const t = (k / 24) * 2 * Math.PI;
        const x = -l * c + hw * Math.cos(t);
        const y = l * s + hw * Math.sin(t);
        if (y >= yMin) best = Math.max(best, x);
      }
    }
  }
  return best;
}

export function wishGeom(o: WishIn): WishGeom {
  const dp = wishPinIn(o.r);
  const zp = wishPinZ(o.gap);
  const upY = WISH_IN_Y + 8;
  // along X: everything stands ahead of the swinging arm and the links
  const wallBack = WALL_T + PLAY;
  const hubLen = WISH_PIN_OUT - 2 * EAR - 2 * PLAY;
  const x0 = Math.max(
    armFront(o, dp - RB - 0.5) + 0.7,
    armFront(o, o.r + 0.3) + 0.7 - EAR - PLAY,
    o.linkFront(o.kp - o.r) + 0.7,
    o.linkFront(upY + 5) + 0.7 + wallBack,
    -EAR - PLAY - hubLen / 2,
  );
  const x1 = x0 + WISH_PIN_OUT;
  const hub: [number, number] = [x0 + EAR + PLAY, x1 - EAR - PLAY];
  const towerX = x1 + PLAY + TOWER_T;
  const shockX = towerX + o.spring.od / 2 + 1.2;
  // pins
  const outY = o.kp - dp;
  const arm0 = outY - WISH_IN_Y;
  const rise = Math.max(0, Math.min(arm0 * WISH_RISE, o.baseZ + WISH_PIN_BASE + zp));
  const lowOut: YZ = [outY, -zp];
  const lowIn: YZ = [WISH_IN_Y, -zp + rise];
  const upOut: YZ = [outY, zp];
  const upIn: YZ = [upY, zp + rise - 2]; // falls inward: the wheel gains camber in bump
  const g: WishGeom = {
    kp: o.kp, gap: o.gap, r: o.r, baseZ: o.baseZ, x0, x1, hub, wall: [x0 - wallBack, x0 - PLAY], towerX, shockX, lowIn, lowOut, upIn, upOut,
    shock: { at: 0, low: [0, 0], top: [0, 0], len: shockLen(o.spring), ride: 0 }, bump: 0, droop: 0, short: 0,
    arm: Math.hypot(lowOut[0] - lowIn[0], lowOut[1] - lowIn[1]), spring: o.spring,
  };
  // shock: its foot two thirds out on the lower arm, leaning in to the tower; extended at full droop
  const droop = o.travel * 0.4;
  const at = Math.max(12, Math.min(g.arm - RB - 6, g.arm * 0.66));
  g.shock.at = at;
  const foot = (p: WishPose): YZ => alongArm(lowIn, p.low, at);
  const low = foot(REST(g));
  const lean = 0.36;
  const topAt = (ride: number): YZ => [low[0] - ride * Math.sin(lean), low[1] + ride * Math.cos(lean)];
  const far = foot(wishPose(g, -droop));
  let lo = g.shock.len * 0.5;
  let hi = g.shock.len;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const t = topAt(mid);
    if (Math.hypot(t[0] - far[0], t[1] - far[1]) > g.shock.len) hi = mid;
    else lo = mid;
  }
  g.shock.ride = lo;
  g.shock.low = low;
  g.shock.top = topAt(lo);
  g.droop = droop;
  // bump: as far as the shock compresses
  const min = g.shock.len - shockStroke(o.spring);
  const want = o.travel - droop;
  const fits = (b: number) => {
    const p = foot(wishPose(g, b));
    return Math.hypot(g.shock.top[0] - p[0], g.shock.top[1] - p[1]) >= min;
  };
  let b = want;
  while (b > 0 && !fits(b)) b -= 0.25;
  g.bump = Math.max(0, b);
  g.short = want - g.bump;
  return g;
}

export const alongArm = (pin: YZ, ang: number, d: number): YZ => [pin[0] + d * Math.cos(ang), pin[1] + d * Math.sin(ang)];
const angleOf = (a: YZ, b: YZ): number => Math.atan2(b[1] - a[1], b[0] - a[0]);

/** Arm angles (rad, up from +Y) and the hub's turn about X with its lower pin's place. */
export interface WishPose { low: number; up: number; tilt: number; at: YZ }

const REST = (g: WishGeom): WishPose => ({ low: angleOf(g.lowIn, g.lowOut), up: angleOf(g.upIn, g.upOut), tilt: 0, at: g.lowOut });

/** The four-bar linkage with the wheel `dz` over ride height. */
export function wishPose(g: WishGeom, dz: number): WishPose {
  const rest = REST(g);
  const La = Math.hypot(g.lowOut[0] - g.lowIn[0], g.lowOut[1] - g.lowIn[1]);
  const Lb = Math.hypot(g.upOut[0] - g.upIn[0], g.upOut[1] - g.upIn[1]);
  const H = Math.hypot(g.upOut[0] - g.lowOut[0], g.upOut[1] - g.lowOut[1]);
  const at = (low: number): WishPose => {
    const q = alongArm(g.lowIn, low, La);
    // upper outer pin: Lb from the upper inner pin, H from q, on the outer side
    const dx = q[0] - g.upIn[0];
    const dy = q[1] - g.upIn[1];
    const D = Math.hypot(dx, dy);
    const a = (Lb * Lb - H * H + D * D) / (2 * D);
    const h = Math.sqrt(Math.max(0, Lb * Lb - a * a));
    const u: YZ = [g.upIn[0] + (a * dx - h * dy) / D, g.upIn[1] + (a * dy + h * dx) / D];
    return { low, up: angleOf(g.upIn, u), tilt: angleOf(q, u) - angleOf(g.lowOut, g.upOut), at: q };
  };
  /** the wheel's centre line at the kingpin */
  const wheelZ = (p: WishPose) => p.at[1] + (g.kp - g.lowOut[0]) * Math.sin(p.tilt) - g.lowOut[1] * Math.cos(p.tilt);
  let lo = rest.low - 0.7;
  let hi = rest.low + 0.7;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (wheelZ(at(mid)) > dz) hi = mid;
    else lo = mid;
  }
  return at((lo + hi) / 2);
}

/** Motions from ride height to `dz` in the vehicle frame (axle at `x`, `z`): one matrix per moving piece, side ±1. */
export function wishMoves(g: WishGeom, dz: number, x: number, z: number, side: 1 | -1): { low: Mat4; up: Mat4; hub: Mat4; shock: Mat4 } {
  const rest = REST(g);
  const p = wishPose(g, dz);
  const turn = (from: YZ, a: number, to: YZ): Mat4 =>
    mul(translation(x, side * to[0], z + to[1]), mul(rotX((side * a * 180) / Math.PI), translation(-x, -side * from[0], -z - from[1])));
  const foot0 = g.shock.low;
  const foot = alongArm(g.lowIn, p.low, g.shock.at);
  // the shock turns about its top eye and shortens
  const spin = (a: number): Mat4 => rotX((side * a * 180) / Math.PI);
  const k = Math.hypot(g.shock.top[0] - foot[0], g.shock.top[1] - foot[1]) / g.shock.ride;
  const squeeze = mul(translation(x, side * foot[0], z + foot[1]), mul(spin(angleOf(foot, g.shock.top)), mul(scaling(1, k, 1), mul(spin(-angleOf(foot0, g.shock.top)), translation(-x, -side * foot0[0], -z - foot0[1])))));
  return {
    low: turn(g.lowIn, p.low - rest.low, g.lowIn),
    up: turn(g.upIn, p.up - rest.up, g.upIn),
    hub: turn(g.lowOut, p.tilt, p.at),
    shock: squeeze,
  };
}

/** Toe change (deg) at `dz`: the link (inner ball `pin` y, both balls `linkZ` over the axle) against the arms' arcs. */
export function bumpSteer(g: WishGeom, dz: number, o: { tipY: number; linkZ: number; armX: number; innerZ?: number }): number {
  const p = wishPose(g, dz);
  const c = Math.cos(p.tilt);
  const s = Math.sin(p.tilt);
  const y = p.at[0] + (o.tipY - g.lowOut[0]) * c - (o.linkZ - g.lowOut[1]) * s;
  const z = p.at[1] + (o.tipY - g.lowOut[0]) * s + (o.linkZ - g.lowOut[1]) * c;
  const inner = o.innerZ ?? o.linkZ;
  const len = Math.hypot(o.tipY, o.linkZ - inner);
  const dyLink = Math.sqrt(Math.max(0, len * len - (z - inner) ** 2)) - y;
  return (Math.atan2(dyLink, Math.abs(o.armX)) * 180) / Math.PI;
}

export interface Placed { node: S3; tf: Tf }

/** C-hub of the left side: kingpin forks outboard, the two hinge lugs inboard. Prints on its front face. */
export function wishHub(g: WishGeom, o: { tol: number; kingpinM: number }): Placed {
  const [hx0, hx1] = g.hub;
  const dp = g.kp - g.lowOut[0];
  const zp = g.upOut[1];
  const webOut = -(g.r + 0.8);
  const forks = [-1, 1].map((s) => move(
    union(
      extrude(poly(circleHull([{ x: 0, y: 0, r: g.r }], [[hx0, -g.r - 0.4], [hx1, -g.r - 0.4]])), WISH_TAB),
      move(box(hx1 - hx0, 5, WISH_TAB, 'y'), hx0, -g.r - 2.8, 0),
    ), 0, 0, s > 0 ? g.gap / 2 : -g.gap / 2 - WISH_TAB));
  const web = move(box(hx1 - hx0, 5, 2 * zp, true), (hx0 + hx1) / 2, webOut - 2.5, 0);
  const lugs = [-1, 1].map((s) => move(cylX(4, hx1 - hx0), hx0, -dp, s * zp));
  const node = diff(
    union(...forks, web, ...lugs),
    holeZ(screwSpec(o.kingpinM).clearance + o.tol, 100),
    ...[-1, 1].map((s) => move(cylX((screwSpec(3).clearance + o.tol) / 2, 100, { center: true }), 0, -dp, s * zp)),
  );
  // front face (x = hx1) on the bed
  return { node: move(rotate(node, 0, 90, 0), 0, 0, hx1), tf: Tf.of().move(0, 0, -hx1).rot(0, -90, 0).move(0, g.kp, 0) };
}

/**
 * Arm of the left side, flat on the bed: Y from the inner pin (0) to the outer one (`len`), X as in the
 * car, Z from its underside. `shockAt`: the lower arm's bracket for the shock's foot reaches forward.
 */
export function wishArm(g: WishGeom, which: 'low' | 'up', o: { tol: number }): Placed {
  const [a, b] = which === 'low' ? [g.lowIn, g.lowOut] : [g.upIn, g.upOut];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const { x0, x1 } = g;
  const w = x1 - x0;
  const [hx0, hx1] = g.hub;
  const fork = RB + 1; // the hub's lug swings in a slot this deep past the pin
  const zMid = -FLOOR;
  const solids: S3[] = [
    move(cylX(RB, w), x0, 0, 0),
    move(cylX(RB, w), x0, len, 0),
    move(box(w, len, ARM_T, 'z'), x0, 0, zMid + ARM_T / 2),
  ];
  // the plan of the plate, X from x0: solid ends, a window between
  const winL = len - 2 * RB - fork - 6;
  const cuts: S3[] = [];
  if (winL > 7 && which === 'up') cuts.push(move(box(w - 2 * 5, winL, 40, true), (x0 + x1) / 2, RB + 3 + winL / 2, 0));
  if (which === 'low') {
    const xs = g.shockX - SHOCK_EYE / 2 - 0.2;
    const y = g.shock.at;
    const h = 2 * FLOOR;
    const y0 = Math.max(y - 10, 6.4); // outboard of the tower's edge
    solids.push(move(extrude(poly([[x1 - 1, y0], [x1, y0], [xs, y - 4.5], [xs, y + 4.5], [x1, Math.min(len - RB, y + 9)], [x1 - 1, Math.min(len - RB, y + 9)]]), h), 0, 0, -FLOOR));
    // ribs along both edges: the arm bends in this plane
    for (const x of [x0, x1 - 3]) solids.push(move(box(3, len, h, 'z'), x, 0, 0));
    cuts.push(move(rotate(cyl(screwSpec(3).tap / 2, xs - x1 + 6), 0, 90, 0), x1 - 6, y, 0));
    if (winL > 14) cuts.push(move(box(w - 12, winL - 8, 40, true), (x0 + x1) / 2 - 1, RB + 3 + (winL - 8) / 2, 0));
  }
  // fork slot for the hub's lug
  cuts.push(move(box(hx1 - hx0 + 2 * PLAY, 2 * fork + 1, 40, 'x'), (hx0 + hx1) / 2, len - fork, -20));
  // inner pin runs free; the outer one is countersunk in front and cuts its thread in the rear ear
  const free = (screwSpec(3).clearance + o.tol) / 2;
  cuts.push(move(cylX(free, 200, { center: true }), 0, 0, 0));
  cuts.push(move(cylX(screwSpec(3).tap / 2, 200, { center: true }), 0, len, 0));
  cuts.push(move(rotate(countersink(3, o.tol, 0), 0, 90, 0), x1, len, 0));
  const bed = inter(union(...solids), move(box(400, 400, 100, 'xy'), 0, 0, -FLOOR));
  const ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  return { node: move(diff(bed, ...cuts), 0, 0, FLOOR), tf: Tf.of().move(0, 0, -FLOOR).rot(ang, 0, 0).move(0, a[0], a[1]) };
}

export interface Bulkhead extends Placed {
  /** screws into the plate, x from the axle: `up` ones from under it */
  holes: { x: number; y: number; up: boolean }[];
  /** footprint on the plate, x from the axle */
  foot: { x0: number; x1: number; halfW: number };
  /** heights of the tower's own two screws */
  bolts: number[];
}

/** Block between the arms with the wall their pins screw into; stands on the plate. */
export function wishBulkhead(g: WishGeom, o: { tol: number; screw: number }): Bulkhead {
  const zb = g.baseZ;
  const top = g.upIn[1] + 5;
  const bw = 2 * (WISH_IN_Y - RB - 0.6);
  const xf = g.x1 + PLAY;
  const [w0, w1] = g.wall;
  const footX = w0 - 9;
  const halfW = WISH_IN_Y + 4;
  const block = move(box(xf - w0, bw, top - zb, 'y'), w0, 0, zb);
  const outline: V2[] = circleHull([g.lowIn, g.upIn].flatMap(([y, z]) => [{ x: y, y: z, r: 5 }, { x: -y, y: z, r: 5 }]), [[halfW, zb], [-halfW, zb]]);
  // drawn across × up, extruded along X
  const wall = move(rotate(extrude(poly(outline), w1 - w0), 90, 0, 90), w0, 0, 0);
  const foot = move(box(w0 - footX + 1, 2 * halfW, 3.5, 'y'), footX, 0, zb);
  const rib = (y: number) => move(rotate(extrude(poly([[0, 0], [8.5, 0], [0, 12]]), 3), 90, 0, 180), w0 + 0.01, y - 1.5, zb + 3);
  const bolts = [zb + 13, top - 5];
  const ups = [w0 + 7, xf - 7];
  const hy = halfW - 5.5;
  const node = diff(
    union(block, wall, foot, rib(0)),
    ...[g.lowIn, g.upIn].flatMap(([y, z]) => [1, -1].map((s) => move(cylX(screwSpec(3).tap / 2, 200, { center: true }), 0, s * y, z))),
    ...bolts.map((z) => move(cylX(screwSpec(3).tap / 2, 13), xf - 12, 0, z)),
    ...ups.map((x) => move(cyl(screwSpec(o.screw).tap / 2, 11), x, 0, zb - 1)),
    ...[1, -1].map((s) => move(holeZ(screwSpec(o.screw).clearance + o.tol, 30), footX + 4.5, s * hy, zb)),
  );
  return {
    node: move(node, 0, 0, -zb), tf: Tf.of().move(0, 0, zb),
    holes: [...ups.map((x) => ({ x, y: 0, up: true })), ...[1, -1].map((s) => ({ x: footX + 4.5, y: s * hy, up: false }))],
    foot: { x0: footX, x1: xf, halfW }, bolts,
  };
}

/** Shock tower: a plate on the front of the bulkhead, held by its two screws and the arms' pins; prints on its back. */
export function wishTower(g: WishGeom, bolts: number[], o: { tol: number }): Placed {
  const t = g.shock.top;
  const pins: YZ[] = [g.lowIn, g.upIn];
  const outline = union(
    ...[1, -1].map((s) => extrude(poly(circleHull([{ x: s * t[0], y: t[1], r: 5.5 }, { x: s * g.upIn[0], y: g.upIn[1], r: 5.5 }, { x: 0, y: g.upIn[1] - 2, r: 7 }])), TOWER_T)),
    // a bar across each pair of pins and a column between them: the lower arms' shock brackets rise beside it
    ...pins.map(([y, z]) => extrude(poly(circleHull([{ x: y, y: z, r: 5.5 }, { x: -y, y: z, r: 5.5 }])), TOWER_T)),
    extrude(poly([[-WISH_IN_Y - 2, g.baseZ], [WISH_IN_Y + 2, g.baseZ], [WISH_IN_Y + 2, g.upIn[1]], [-WISH_IN_Y - 2, g.upIn[1]]]), TOWER_T),
    extrude(poly(circleHull([{ x: t[0], y: t[1], r: 4 }, { x: -t[0], y: t[1], r: 4 }])), TOWER_T),
  );
  const bossH = g.shockX - SHOCK_EYE / 2 - 0.2 - (g.towerX - TOWER_T);
  const node = diff(
    union(inter(outline, move(box(400, 400, 100, 'x'), 0, g.baseZ + 0.3, -1)), ...[1, -1].map((s) => move(cyl(4.5, bossH, { r2: 4 }), s * t[0], t[1], 0))),
    ...[1, -1].map((s) => move(holeZ(screwSpec(3).tap, 100), s * t[0], t[1], 0)),
    ...pins.flatMap(([y, z]) => [1, -1].map((s) => move(countersink(3, o.tol, TOWER_T), s * y, z, 0))),
    ...bolts.map((z) => move(countersink(3, o.tol, TOWER_T), 0, z, 0)),
  );
  // plan: across × up; its front (+Z in print) looks forward
  return { node, tf: Tf.of().rot(90, 0, 90).move(g.towerX - TOWER_T, 0, 0) };
}

/** The other side's part: mirrored across the car's centre plane, with the same bed face. */
export function wishMirror(p: Placed): Placed {
  // M' = S·M·S keeps the mirrored node (y → −y) in the mirrored place
  const m = p.tf.m;
  const s = [1, -1, 1, 1];
  const mm = m.map((v, i) => v * s[i % 4] * s[Math.floor(i / 4)]);
  return { node: mirror(p.node, 0, 1, 0), tf: new Tf(mm) };
}

