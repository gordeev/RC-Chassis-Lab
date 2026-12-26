/**
 * Steering: knuckles on vertical kingpins, front beam (plate chassis), links.
 * Knuckle local frame (vehicle orientation, left side): kingpin = Z axis
 * through the origin, stub axle along +Y at z=0, steering arm toward -X.
 */
import type { S3, V3 } from '../cad/csg';
import { box, circle, cyl, cylX, cylY, diff, extrude, inter, move, move2, poly, rect, rotate, union, union2 } from '../cad/csg';
import { Tf } from '../cad/transform';
import { screwSpec } from '../model/catalog/hardware';
import { holeZ, screwClear, screwTap } from './common';

export interface KnuckleGeom {
  gap: number; // height between C-hub tabs (knuckle body height)
  stubLen: number; // from kingpin to the wheel hub face
  arm: [number, number]; // arm tip (x, y) relative to the kingpin, z = armZ
  armZ: number;
}

/** Radius of a solid axle's drag link eyes: at the knuckle's forward arm (and of its boss) and at the servo horn. */
export const DRAG_EYE_R = 3.8;
export const HORN_EYE_R = 3.5;
/** Width of that forward arm short of its boss. */
const DRAG_ARM_W = 5.6;

/** Knuckle body radius around the kingpin; `jointR` > 0 makes room for a drive joint. */
export function knuckleRadius(axleD: number, jointR = 0): number {
  return jointR > 0 ? jointR + 0.8 + 3 : Math.max(5, axleD / 2 + 3.5);
}

/**
 * Steering arm placement: an arm near the knuckle top goes flush with it (the
 * knuckle then prints upside down, arm on the bed); any other arm becomes a web
 * down to the knuckle bottom (printed as modelled). Returns the arm top, the
 * arm's z range and whether the print is flipped.
 */
export function knuckleArm(g: KnuckleGeom): { top: number; z0: number; flip: boolean } {
  const h = g.gap - 0.6;
  const armT = 4;
  if (h / 2 - (g.armZ + armT / 2) < 1.5) return { top: h / 2, z0: h / 2 - armT, flip: true };
  return { top: g.armZ + armT / 2, z0: -h / 2, flip: false };
}

/** Distance from the kingpin to where the stub axle starts inside the knuckle. */
export function knuckleStubStart(o: { axleD: number; tol: number; kingpinM: number; jointR?: number }): number {
  return o.jointR ? o.jointR + 0.5 : (screwSpec(o.kingpinM).clearance + o.tol) / 2 + 1.2;
}

/**
 * Knuckle for the LEFT side. Body between the tabs (z ∈ [-gap/2, gap/2]),
 * stub-axle boss toward +Y, steering arm toward the arm tip (Ackermann angle
 * already in `arm`). The stub bore never crosses the kingpin: a plain knuckle
 * has a blind bore that starts past the kingpin hole; with `jointR` the body
 * is a C open to the axle, with a chamber for the drive joint between the
 * upper and lower kingpin bosses (split kingpins, one screw from each side). `jointH`: the chamber's
 * half height when the joint reaches farther about the kingpin than it is thick (double cardan).
 * `drag`: a second arm to this tip (x, y) at the steering arm's level: the servo's drag link pulls it.
 */
export function knuckle(g: KnuckleGeom, o: { axleD: number; tol: number; kingpinM: number; jointR?: number; jointH?: number; journal?: { r: number; len: number }; drag?: [number, number] }): S3 {
  const r = knuckleRadius(o.axleD, o.jointR);
  const h = g.gap - 0.6;
  const body = cyl(r, h, { center: true });
  // `journal`: the printed joint's stub yoke runs in a bore of the stub boss, out to `len` from the kingpin
  const am = knuckleArm(g);
  // the stub boss gets a 45° ridge on the side that faces down in print, so its underside
  // grows at 45° instead of hanging as a half cylinder
  const rs = o.journal ? Math.max(o.axleD / 2 + 3, o.journal.r + 2) : o.axleD / 2 + 3;
  const ls = o.journal ? Math.max(g.stubLen - 1, o.journal.len) : g.stubLen - 1;
  const ridge = am.flip
    ? inter(rotate(move(box(2 * rs, ls, 2 * rs, 'x'), 0, 0, -rs), 0, 45, 0), move(box(4 * rs, ls, h / 2, 'x'), 0, 0, 0))
    : inter(rotate(move(box(2 * rs, ls, 2 * rs, 'x'), 0, 0, -rs), 0, 45, 0), move(box(4 * rs, ls, h / 2, 'x'), 0, 0, -h / 2));
  const stub = union(cylY(rs, ls), ridge);
  const armH = am.top - am.z0;
  const lay = (pts: [number, number][]) => move(extrude(poly(pts), armH), 0, 0, am.z0);
  const len = Math.hypot(...g.arm);
  const arms = [
    rotate(lay([[0, -r * 0.75], [len, -3.5], [len + 3.5, 0], [len, 3.5], [0, r * 0.75]]), 0, 0, (Math.atan2(g.arm[1], g.arm[0]) * 180) / Math.PI),
    move(cyl(4, armH), ...g.arm, am.z0),
  ];
  if (o.drag) {
    // keeps to the wheel's side all the way, so that the C-hub's pad goes inside it when the front turns inboard
    const [x, y] = o.drag;
    const root = Math.min(r * 0.75, 4);
    const out = y + DRAG_EYE_R;
    arms.push(lay([[0, -root], [x * 0.55, out - DRAG_ARM_W], [x, out - DRAG_ARM_W], [x, out], [x * 0.2, out], [0, root]]), move(cyl(DRAG_EYE_R, armH), x, y, am.z0));
  }
  const cuts: S3[] = [holeZ(screwSpec(o.kingpinM).clearance + o.tol, 100), ...[g.arm, ...(o.drag ? [o.drag] : [])].map(([x, y]) => move(screwTap(3, 40), x, y, 0))];
  if (o.jointR) {
    const jr = o.jointR + 0.8;
    const jh = (o.jointH ?? o.jointR) + 0.8;
    // chamber for the joint, the inboard half open for the inner shaft to swing in
    cuts.push(cyl(jr, 2 * jh, { center: true }), move(box(2 * r + 2, r + 1, 2 * jh, true), 0, -(r + 1) / 2, 0));
    cuts.push(cylY(o.axleD / 2 + o.tol / 2 + 0.3, 200));
    // teardrop bore: its roof in print (vehicle -Z when printed upside down) rises at 45° instead of bridging
    if (o.journal) {
      const jr = o.journal.r;
      cuts.push(cylY(jr, 200), inter(rotate(move(box(2 * jr, 200, 2 * jr, 'x'), 0, 0, -jr), 0, 45, 0), move(box(4 * jr, 200, 4 * jr, 'x'), 0, 0, am.flip ? -4 * jr : 0)));
    }
  } else {
    cuts.push(move(cylY(o.axleD / 2 + o.tol / 2, 200), 0, knuckleStubStart(o), 0));
  }
  return diff(union(body, stub, ...arms), ...cuts);
}

/** Knuckle turned for printing (see `knuckleArm`): the arm side on the bed. */
export function knucklePrint(k: S3, g: KnuckleGeom): { node: S3; toVehicle: Tf } {
  const lift = (g.gap - 0.6) / 2;
  if (!knuckleArm(g).flip) return { node: move(k, 0, 0, lift), toVehicle: Tf.of().move(0, 0, -lift) };
  return { node: move(rotate(k, 180, 0, 0), 0, 0, lift), toVehicle: Tf.of().move(0, 0, -lift).rot(180, 0, 0) };
}

/** Thickness of `frontBeam` along X (its bar and forks span ±FRONT_BEAM_W/2 around the kingpins). */
export const FRONT_BEAM_W = 10;

/**
 * How far inboard of its kingpin a knuckle reaches inside the front beam's bar band
 * (|x| ≤ FRONT_BEAM_W/2 + 1) while it steers ±maxAngle: the body (radius r) and the arm
 * (length `la` at Ackermann angle `alpha`, rad, rearward). The beam's fork clearance must exceed it.
 */
export function knuckleReach(r: number, la: number, alpha: number, maxAngle: number): number {
  const band = FRONT_BEAM_W / 2 + 2;
  let reach = r;
  for (let a = -maxAngle - 2; a <= maxAngle + 2.01; a += 1) {
    const phi = alpha + (a * Math.PI) / 180; // arm direction from -X toward the inboard side
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    for (let l = 0; l <= la + 4; l += 0.5) {
      const hw = l >= la ? 4 : r * 0.75 + ((3.5 - r * 0.75) * l) / la;
      for (const k of [-1, 1]) {
        // arm point l along the arm, offset k·hw across it; inboard = +, rearward x = -
        const x = -l * c - k * hw * sn;
        const y = l * sn + k * hw * c;
        if (Math.abs(x) <= band) reach = Math.max(reach, y);
      }
    }
  }
  return reach;
}

/**
 * Front beam for a plate chassis: a flat C-hub profile in the YZ plane (bar,
 * forks above and below each knuckle, post down to the pad) extruded `barW`
 * along X, plus the mounting pad that runs forward from the bar's back face.
 * Vehicle frame: kingpins at (0, ±kp), knuckle centre height z=0. The part
 * prints lying on that back face (`node` is already turned, `toVehicle` maps
 * it back): forks, holes and pad all grow up from the bed without supports.
 * `notch` lowers the bar top between ±halfW (room for a servo horn above);
 * `topHoles` are tapped holes along Z into the bar top at those y.
 */
export function frontBeam(o: { kp: number; gap: number; tab: number; r: number; padDown: number; padL: number; padW: number; tol: number; m: number; kingpinM: number; notch?: { halfW: number; top: number }; topHoles?: number[]; topM?: number; swing?: number }): { node: S3; toVehicle: Tf; holes: [number, number][]; tapped: number[]; barW: number; top: number } {
  const barW = FRONT_BEAM_W;
  const barH = o.gap + 2 * o.tab;
  const zb = -barH / 2;
  // the knuckle (body + arm root) swings within `swing` of the kingpin between the forks
  const swing = Math.max(o.r + 6, o.swing ?? 0);
  const parts: S3[] = [box(barW, 2 * (o.kp - swing), barH, true)];
  for (const s of [-1, 1]) {
    const y0 = s * (o.kp - swing - 1);
    const y1 = s * (o.kp + o.r + 2);
    for (const z of [o.gap / 2 + o.tab / 2, -o.gap / 2 - o.tab / 2]) parts.push(move(box(barW, Math.abs(y1 - y0), o.tab, true), 0, (y0 + y1) / 2, z));
  }
  const postW = Math.min(2 * o.kp * 0.4, o.padW);
  parts.push(move(box(barW, postW, o.padDown + 1, 'xy'), 0, 0, zb - o.padDown));
  const padX0 = -barW / 2;
  parts.push(move(box(o.padL, o.padW, 4, 'y'), padX0, 0, zb - o.padDown));
  const sc = screwSpec(o.m);
  // a pad too short for two rows of heads takes one row in its middle
  const hx = o.padL - 10 < sc.headD + 1 ? [padX0 + o.padL / 2] : [padX0 + 5, padX0 + o.padL - 5];
  const holes: [number, number][] = hx.flatMap((x) => [[x, -o.padW / 2 + 5], [x, o.padW / 2 - 5]] as [number, number][]);
  // no key gets to a pad screw under the bar: it comes up from under the plate into a post between pad and bar
  const tapped = holes.map(([x]) => (Math.abs(x) < barW / 2 + sc.headD / 2 + 0.5 ? Math.min(14, o.padDown + o.tab - 1) : 0));
  holes.forEach(([x, y], i) => {
    if (tapped[i]) parts.push(move(cyl(4.5, o.padDown + 0.5), x, y, zb - o.padDown));
  });
  const cuts: S3[] = [
    ...[-1, 1].map((s) => move(holeZ(screwSpec(o.kingpinM).clearance + o.tol, 200), 0, s * o.kp, 0)),
    // clearance for the knuckle between the forks
    ...[-1, 1].map((s) => move(box(barW + 2, 2 * swing, o.gap, true), 0, s * o.kp, 0)),
    ...holes.map(([x, y], i) => move(tapped[i] ? screwTap(o.m, 2 * tapped[i] + 1) : screwClear(o.m, o.tol), x, y, zb - o.padDown)),
  ];
  let top = barH / 2;
  if (o.notch) {
    cuts.push(move(box(barW + 2, 2 * o.notch.halfW, barH, 'xy'), 0, 0, o.notch.top));
  }
  for (const y of o.topHoles ?? []) cuts.push(move(screwTap(o.topM ?? 3, 16), 0, y, barH / 2 - 8));
  const node = diff(union(...parts), ...cuts);
  return { node: move(rotate(node, 0, -90, 0), 0, 0, barW / 2), toVehicle: Tf.of().move(0, 0, -barW / 2).rot(0, 90, 0), holes, tapped, barW, top };
}

/**
 * Flat link along X from 0 to len, eyes at both ends, base z=0. `mid` adds a
 * boss in the middle with a short slot along X (the servo horn pin of a
 * one-piece tie rod: the slot takes up the Ackermann mismatch).
 */
export function link(len: number, o: {
  eyeR: number; hole: number; t: number; w?: number; hole2?: number;
  mid?: { r: number; hole: number; slot: number; across?: boolean; at?: number; off?: number; frame?: boolean };
  /** a tab standing up at x = len/2 the rod's width thick, `top` high, a slot through it across the rod
   * (along Y) from z0 to z1, `slotW` wide: a lying servo's horn pin rides up and down in it; `at`: another x */
  tab?: { top: number; z0: number; z1: number; slotW: number; at?: number };
  /** the eyes' holes open both ways like an hourglass: the link tilts on its screws (independent suspension) */
  tilt?: boolean;
  /** the far eye: its own radius, standing on a foot this high over the link's top */
  foot?: { r: number; h: number };
}): S3 {
  const w = o.w ?? o.eyeR * 1.3;
  const bar = move(box(len, w, o.t, 'y'), 0, 0, 0);
  const midX = o.mid?.at ?? len / 2;
  const m = o.mid;
  // the slot along X (or across, along Y) centred `off` from (midX, 0); its boss a disc of radius r, or with
  // `frame` just a rim of radius r round the slot (a pin that only moves one way leaves no unused half)
  const along = (n: S3) => move(m?.across ? rotate(n, 0, 0, 90) : n, midX, 0, 0);
  const span = (n: S3) => (m ? union(move(n, (m.off ?? 0) - m.slot / 2, 0, 0), move(n, (m.off ?? 0) + m.slot / 2, 0, 0)) : n);
  const boss = !m ? [] : m.frame ? [along(union(span(cyl(m.r, o.t)), move(box(m.slot, 2 * m.r, o.t, 'xy'), m.off ?? 0, 0, 0)))] : [move(cyl(m.r, o.t), midX, 0, 0)];
  const eyes = union(cyl(o.eyeR, o.t), move(o.foot ? cyl(o.foot.r, o.t + o.foot.h) : cyl(o.eyeR, o.t), len, 0, 0), ...boss);
  const flare = (d: number) => (o.tilt ? [cyl(d / 2 + 1, o.t * 0.4, { r2: d / 2 }), move(cyl(d / 2, o.t * 0.4 + 0.01, { r2: d / 2 + 1 }), 0, 0, o.t * 0.6)] : []);
  const cuts = [holeZ(o.hole), move(holeZ(o.hole2 ?? o.hole), len, 0, 0), ...flare(o.hole), ...flare(o.hole2 ?? o.hole).map((n) => move(n, len, 0, 0))];
  if (m) cuts.push(along(union(span(holeZ(m.hole)), move(box(m.slot, m.hole, 100, true), m.off ?? 0, 0, 0))));
  const tabs: S3[] = [];
  if (o.tab) {
    // profile in XZ (a wide foot tapering up), extruded across the rod's width
    const tw = o.tab.slotW + 2 * 2.6;
    const tx = o.tab.at ?? len / 2;
    const foot = Math.min(tw + 8, tw + o.tab.top * 0.6);
    const prof = poly([[-foot / 2, 0], [foot / 2, 0], [tw / 2, Math.min(o.tab.top - 2, Math.max(o.t, o.tab.z0))], [tw / 2, o.tab.top - tw / 2], [0, o.tab.top], [-tw / 2, o.tab.top - tw / 2], [-tw / 2, Math.min(o.tab.top - 2, Math.max(o.t, o.tab.z0))]]);
    tabs.push(move(rotate(extrude(prof, w), 90, 0, 0), tx, w / 2, 0));
    const sr = o.tab.slotW / 2;
    cuts.push(move(rotate(extrude(union2(rect(o.tab.slotW, Math.max(0.01, o.tab.z1 - o.tab.z0), 0), move2(circle(sr), 0, (o.tab.z1 - o.tab.z0) / 2), move2(circle(sr), 0, -(o.tab.z1 - o.tab.z0) / 2)), w + 2), 90, 0, 0), tx, w / 2 + 1, (o.tab.z0 + o.tab.z1) / 2));
  }
  return diff(union(bar, eyes, ...tabs), ...cuts);
}

/** Half height of a `hornLink`: its horn eye's radius; the link lies this far under the horn pin. */
export const HORN_LINK_R = 4.5;
/**
 * Steering link of a lying servo: the horn pin runs along the car, the knuckle's screw stands, so the near eye
 * stands on edge (axis Y, `t` thick) and the far one lies flat (axis Z). Origin on the horn pin's axis, the
 * flat bottom HORN_LINK_R under it; the bar is no wider than the eye until it is past the horn's arm. Both
 * bores open like an hourglass: the link tilts as the pin sinks and the wheels travel.
 */
export function hornLink(len: number, o: { t: number; pin: number; screw: number }): S3 {
  const r = HORN_LINK_R;
  const near = union(cylY(r, o.t, { center: true }), move(box(2 * r, o.t, r, true), 0, 0, -r / 2));
  const bar = extrude(poly([[0, -o.t / 2], [6.5, -o.t / 2], [11, -3.5], [len, -3.5], [len, 3.5], [11, 3.5], [6.5, o.t / 2], [0, o.t / 2]]), 4);
  const glass = (d: number, h: number) => union(cyl(d / 2, h + 2, { center: true }), ...[1, -1].map((s) => rotate(move(cyl(d / 2, h * 0.4 + 0.01, { r2: d / 2 + 1 }), 0, 0, h * 0.1), s > 0 ? 0 : 180, 0, 0)));
  return diff(
    union(near, move(union(bar, move(cyl(r, 4), len, 0, 0)), 0, 0, -r)),
    rotate(glass(o.pin, o.t), 90, 0, 0),
    move(glass(o.screw, 4), len, 0, -r + 2),
  );
}

/**
 * Threaded rod with ball ends (bought), along X from 0 to len: the ends `t` thick with their bottom at z = `z0`,
 * the balls' bores `holes` along Z. `stand`: the near end on edge instead, that thick, its bore along Y at z = 0.
 */
export function rodEndMock(len: number, o: { t: number; z0: number; holes: [number, number]; stand?: number; r?: number }): S3 {
  const r = o.r ?? 4;
  const zc = o.z0 + o.t / 2;
  const eye = (x: number) => move(cyl(r, o.t), x, 0, o.z0);
  const near = o.stand ? union(cylY(r, o.stand, { center: true }), move(box(5, 5, Math.abs(zc), true), 0, 0, zc / 2)) : eye(0);
  return diff(
    union(near, eye(len), move(cylX(1.5, len), 0, 0, zc)),
    o.stand ? cylY(o.holes[0] / 2, o.stand + 2, { center: true }) : move(holeZ(o.holes[0], 60), 0, 0, 0),
    move(holeZ(o.holes[1], 60), len, 0, 0),
  );
}

/** Transform that maps local +X (0 → len) onto the segment a → b. */
export function alignX(a: V3, b: V3): { tf: Tf; len: number } {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const yaw = (Math.atan2(dy, dx) * 180) / Math.PI;
  const pitch = (-Math.asin(len > 0 ? dz / len : 0) * 180) / Math.PI;
  return { tf: Tf.of().rot(0, pitch, yaw).move(a[0], a[1], a[2]), len };
}

/** Transform that maps local +Z (0 → len) onto the segment a → b. */
export function alignZ(a: V3, b: V3): { tf: Tf; len: number } {
  const { tf, len } = alignX(a, b);
  return { tf: Tf.of().rot(0, 90, 0).then(tf), len };
}

/**
 * Horn extension for the servo of a solid axle (printed): a plate along +X from the spline (origin) to the
 * link pin at `len`, z ∈ [0, HORN_EXT_T]; its end stands on a boss `drop` high over the plate, which holds a link
 * that runs lower than the spline (turned over in the vehicle: the boss hangs down).
 */
export const HORN_EXT_T = 3;
export function hornExtension(len: number, drop = 0): S3 {
  const t = HORN_EXT_T;
  return diff(
    union(cyl(6, t), move(extrude(rect(len, 6, 3), t), len / 2, 0, 0), move(cyl(HORN_EYE_R, t + drop), len, 0, 0)),
    holeZ(2.5), move(holeZ(1.6), len, 0, 0), move(holeZ(1.6), len * 0.45, 0, 0),
  );
}
