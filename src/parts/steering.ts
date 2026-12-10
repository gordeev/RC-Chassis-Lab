/**
 * Steering: knuckles on vertical kingpins, front beam (plate chassis), links.
 * Knuckle local frame (vehicle orientation, left side): kingpin = Z axis
 * through the origin, stub axle along +Y at z=0, steering arm toward -X.
 */
import type { S3, V3 } from '../cad/csg';
import { box, cyl, cylY, diff, extrude, move, poly, rect, rotate, union } from '../cad/csg';
import { Tf } from '../cad/transform';
import { screwSpec } from '../model/catalog/hardware';
import { holeZ, screwClear, screwTap } from './common';

export interface KnuckleGeom {
  gap: number; // height between C-hub tabs (knuckle body height)
  stubLen: number; // from kingpin to the wheel hub face
  arm: [number, number]; // arm tip (x, y) relative to the kingpin, z = armZ
  armZ: number;
}

/** Knuckle body radius around the kingpin; `jointR` > 0 makes room for a drive joint. */
export function knuckleRadius(axleD: number, jointR = 0): number {
  return jointR > 0 ? jointR + 0.8 + 3 : Math.max(5, axleD / 2 + 3.5);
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
 * upper and lower kingpin bosses (split kingpins, one screw from each side).
 */
export function knuckle(g: KnuckleGeom, o: { axleD: number; tol: number; kingpinM: number; jointR?: number }): S3 {
  const r = knuckleRadius(o.axleD, o.jointR);
  const h = g.gap - 0.6;
  const body = cyl(r, h, { center: true });
  const stub = move(cylY(o.axleD / 2 + 3, g.stubLen - 1), 0, 0, 0);
  const [ax, ay] = g.arm;
  const len = Math.hypot(ax, ay);
  const ang = (Math.atan2(ay, ax) * 180) / Math.PI;
  const armT = 4;
  const arm = move(rotate(extrude(poly([[0, -r * 0.75], [len, -3.5], [len + 3.5, 0], [len, 3.5], [0, r * 0.75]]), armT), 0, 0, ang), 0, 0, g.armZ - armT / 2);
  const armBoss = move(cyl(4, armT), ax, ay, g.armZ - armT / 2);
  const cuts: S3[] = [holeZ(screwSpec(o.kingpinM).clearance + o.tol, 100), move(screwTap(3, 40), ax, ay, 0)];
  if (o.jointR) {
    const jr = o.jointR + 0.8;
    // chamber for the joint, the inboard half open for the inner shaft to swing in
    cuts.push(cyl(jr, 2 * jr, { center: true }), move(box(2 * r + 2, r + 1, 2 * jr, true), 0, -(r + 1) / 2, 0));
    cuts.push(cylY(o.axleD / 2 + o.tol / 2 + 0.3, 200));
  } else {
    cuts.push(move(cylY(o.axleD / 2 + o.tol / 2, 200), 0, knuckleStubStart(o), 0));
  }
  return diff(union(body, stub, arm, armBoss), ...cuts);
}

/** Front beam for plate chassis: bar along Y with C-hub forks at both ends, mounting pad down to the plate. */
export function frontBeam(o: { kp: number; gap: number; tab: number; r: number; padDown: number; padL: number; padX?: number; tol: number; m: number; kingpinM: number }): { node: S3; holes: [number, number][] } {
  const barH = o.gap + 2 * o.tab;
  const barW = 10;
  // the knuckle (body + arm root) swings within `swing` of the kingpin between the forks
  const swing = o.r + 6;
  const bar = box(barW, 2 * o.kp - 2 * swing, barH, true);
  const forks: S3[] = [];
  for (const s of [-1, 1]) {
    for (const z of [o.gap / 2 + o.tab / 2, -o.gap / 2 - o.tab / 2]) {
      forks.push(move(box(barW, swing + 1, o.tab, true), 0, s * (o.kp - (swing + 1) / 2), z));
      forks.push(move(cyl(o.r + 1, o.tab, { center: true }), 0, s * o.kp, z));
    }
  }
  // the pad may sit ahead of the bar (padX) to leave room for the servo behind it
  const px = o.padX ?? 0;
  const pad = move(box(o.padL, 2 * o.kp * 0.55, 4, 'xy'), px, 0, -barH / 2 - o.padDown);
  const post = move(box(barW, 2 * o.kp * 0.4, o.padDown + 1, 'xy'), 0, 0, -barH / 2 - o.padDown);
  const holes: [number, number][] = [[px - o.padL / 2 + 5, -o.kp * 0.35], [px - o.padL / 2 + 5, o.kp * 0.35], [px + o.padL / 2 - 5, -o.kp * 0.35], [px + o.padL / 2 - 5, o.kp * 0.35]];
  const node = diff(
    union(bar, ...forks, o.padDown > 0 ? union(pad, post) : move(box(o.padL, 2 * o.kp * 0.55, 4, 'xy'), px, 0, -barH / 2)),
    ...[-1, 1].map((s) => move(holeZ(screwSpec(o.kingpinM).clearance + o.tol, 200), 0, s * o.kp, 0)),
    // clearance for the knuckle between the forks
    ...[-1, 1].map((s) => move(cyl(swing, o.gap, { center: true }), 0, s * o.kp, 0)),
    ...holes.map(([x, y]) => move(screwClear(o.m, o.tol), x, y, -barH / 2 - o.padDown)),
  );
  return { node, holes };
}

/** Flat link with two eyes, centre distance `len` along X from the origin. Base z=0. */
export function link(len: number, o: { eyeR: number; hole: number; t: number; w?: number; hole2?: number }): S3 {
  const w = o.w ?? o.eyeR * 1.3;
  const bar = move(box(len, w, o.t, 'y'), 0, 0, 0);
  const eyes = union(cyl(o.eyeR, o.t), move(cyl(o.eyeR, o.t), len, 0, 0));
  return diff(union(bar, eyes), holeZ(o.hole), move(holeZ(o.hole2 ?? o.hole), len, 0, 0));
}

/** Threaded rod with ball ends (bought), along X from 0 to len. */
export function rodEndMock(len: number, d = 3): S3 {
  const ball = (x: number) => move(union(cyl(4, 6, { center: true }), box(9, 5, 6, true)), x, 0, 0);
  return union(move(rotate(cyl(d / 2, Math.max(1, len - 12)), 0, 90, 0), 6, 0, 0), ball(0), ball(len));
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

/** Servo saver / horn adapter plate with a link pin hole (printed). */
export function hornExtension(len: number): S3 {
  return diff(union(cyl(6, 3), move(extrude(rect(len, 6, 3), 3), len / 2, 0, 0), move(cyl(3.5, 3), len, 0, 0)), holeZ(2.5), move(holeZ(1.6), len, 0, 0), move(holeZ(1.6), len * 0.45, 0, 0));
}
