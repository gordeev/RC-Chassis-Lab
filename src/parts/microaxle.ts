/**
 * Small crawler with a gearmotor on each axle (`drive.motorAt` = 'axle'): the axle beams, their link brackets
 * and the frame of two flat side plates. `microLayout` holds every shared dimension, so the assembly, the
 * parts and the parameter limits agree.
 *
 * Axle frame: the axle along Y at the origin, Z up, +X to the outer side of the car (ahead of the front axle,
 * behind the rear one). The motor lies on that side at axle height, one spur pair to the axle shaft; the links
 * and the tie rod have the other side to themselves. The servo lies on the front beam, spline towards the
 * car's centre, its horn up in a slot of the tie rod.
 */
import type { S3, V2 } from '../cad/csg';
import { box, cyl, cylX, cylY, diff, extrude, move, poly, rotate, union } from '../cad/csg';
import { circleHull, ensureCCW, gearCenterDistance, gearOuterR } from '../cad/profiles';
import { Tf } from '../cad/transform';
import { screwSpec } from '../model/catalog/hardware';
import type { BearingSpec, MotorSpec, ServoSpec } from '../model/catalog/types';
import { axleBearing, trackOf, wheelsOf, type Config } from '../model/config';
import { countersink, screwClear, screwTap } from './common';
import { collarSize, earHoles } from './components';
import { uJoint } from './drivetrain';
import { knuckleArm, knuckleRadius } from './steering';
import { wheelGeom } from './wheels';

/** Link bracket plate, motor cover: thicknesses. */
export const MICRO_BRACKET_T = 3;
export const MICRO_COVER_T = 2;
/** Suspension links: thickness and the gap to what they stand beside (a wide 0.8 mm washer). */
export const MICRO_LINK_T = 4;
export const MICRO_LINK_GAP = 0.8;
const EYE_R = 4;
/** Radius of the bosses the shocks' pins are threaded into. */
const SHOCK_BOSS_R = 2.8;
/** Fork plates over and under a front knuckle: the kingpins (M3 grub screws) are threaded into them. */
export const MICRO_FORK = 4;
/** The tie rod's width: how far the servo horn's pin bears in its tab. */
export const MICRO_TIE_W = 6;
export const MICRO_FLOOR_T = 3;
/** Height of the tie rod's tab over the horn's pin: half the pin, its play and the wall over the slot. */
export const TAB_OVER_HORN = 1 + 0.3 + 2.6;

export interface MicroLayout {
  tol: number;
  R: number;
  bearing: BearingSpec;
  /** kingpin |y|, knuckle body height between the forks, radius, height of the arm's top */
  kp: number;
  gap: number;
  knuckleR: number;
  armTop: number;
  /** steering arm length, its Ackermann angle and the lock of the inner wheel (rad) */
  la: number;
  minArm: number;
  alpha: number;
  lock: number;
  /** the front beam's bearing ends; the middle section (motor, gears) of both beams spans the same ±core */
  core: number;
  halfRear: number;
  /** gear pair: centre distance, face width, y of the spur, its outer radius */
  cd: number;
  gearW: number;
  spurY: [number, number];
  spurR: number;
  /** motor face y (the body runs to -Y from it), its length and outer extent along X */
  faceY: number;
  motorLen: number;
  xCover: number;
  /** the beam: back face x (< 0), half height of its middle section, half size of the rear one's tubes */
  xb: number;
  barZ: number;
  tubeZ: number;
  /** half height of the link bracket's plate, under the steering arms */
  plateZ: number;
  /** lying servo: seat of its ears, shaft height, spline top x, body half width between the webs */
  servo: { x: number; z: number; splineX: number; splineY: number; web: number; horn: number };
  /** suspension link pins on the axle (x, z of the upper and lower), and on the frame (|x|, z) in the vehicle */
  pin: { x: number; up: number; low: number };
  hang: { x: number; up: number; low: number };
  linkY: number;
  /** coil-over: |y|, lower eye in the axle frame, upper eye in the vehicle (|x|, z), eye to eye; travel and roll (rad) of an axle */
  shock: { y: number; low: [number, number]; top: [number, number]; len: number; neck: number; ride: number; bump: number; droop: number; roll: number };
  /** side plates: |y| of the outer face, thickness; floor half length; where the plate ends before the axle; its arch */
  W: number;
  plateT: number;
  floorHalf: number;
  legX: number;
  /** the plate's lower edge: over the tie rod, and over the servo horn and the axle */
  tieZ: number;
  archZ: number;
  topZ: number;
  /** how far each dimension misses what must go in (> 0 = short) */
  short: { motor: number; servo: number; gears: number; rear: number; spur: number };
  /** the least track that fits the front axle's motor and servo */
  minTrack: number;
  /** the widest frame whose links clear the steered tyres */
  maxW: number;
}

/** Compression the coil-over allows, `len` without its longer eyes: as `shockStroke` with short eyes. */
const microStroke = (len: number): number => Math.max(3, len * 0.48 - 8.2);
/** The coil-overs lean this much (rad), their tops to the middle of the car. */
const LEAN = (28 * Math.PI) / 180;

const shellAbove = 0.8;

export function microLayout(c: Config, motor: MotorSpec = c.motor): MicroLayout {
  const tol = c.print.tol;
  const d = c.drive;
  const g = wheelGeom(c);
  const gr = wheelGeom(wheelsOf(c, true));
  const R = g.R;
  const wi = trackOf(c, false) / 2 - g.w / 2;
  const wiR = trackOf(c, true) / 2 - gr.w / 2;
  const bearing = axleBearing(c);
  const u = uJoint(d.axleD);
  const ujS = u.off / 2;
  // ---- front wheel end: as on a driven solid axle, the U-joint's stub yoke runs in the knuckle
  const jointR = u.rb;
  const journal = ujS + u.e + u.hubL - 0.5;
  const kpIn = Math.max(7, journal - g.hubInnerZ + 2.5);
  const kingOff = Math.max(knuckleRadius(d.axleD, jointR) + 1.5, ujS + u.e + u.hubL + 0.6);
  const kp = wi - kpIn;
  const core = kp - kingOff;
  const gap = 2 * (jointR + 0.8) + 10.6;
  const armTop = knuckleArm({ gap, stubLen: 0, arm: [0, 0], armZ: gap / 2 - 2.5 }).top;
  const zf1 = gap / 2 + MICRO_FORK;
  // ---- gears and motor between the bearings
  const cd = gearCenterDistance(d.module, d.pinion, d.spur);
  const spurR = gearOuterR(d.module, d.spur);
  const gearW = d.gearWidth > 0 ? d.gearWidth : Math.max(4, 7 * d.module);
  const y1 = core - bearing.B - 0.2 - 1 - 0.4;
  const spurY: [number, number] = [y1 - gearW, y1];
  const faceY = spurY[0] - 0.4 - 1.6;
  const motorLen = motor.len + (motor.gearbox?.len ?? 0);
  const flat = (motor.flat || motor.d) / 2;
  const minCd = flat + 0.2 + bearing.D / 2 + 0.3;
  const barZ = Math.max(motor.d / 2 + 0.2 + 1.6, spurR + 0.5 + shellAbove, bearing.D / 2 + 2.4);
  const xb = -Math.max(spurR + 0.5 + shellAbove, bearing.D / 2 + 2.4);
  const tubeZ = bearing.D / 2 + 2.4;
  // half length the middle section needs: motor with a lip behind it, wall, gears, bearing
  const needMotor = (motorLen + 1.5 + 0.3 + 1.6 + 0.4 + gearW + 0.4 + 1 + bearing.B + 0.2) / 2;
  // ---- steering: the arm swings behind the beam, and the horn moves between beam and rod
  const s = c.servo;
  const lock = (c.steering.maxAngle * Math.PI) / 180;
  const alpha = c.steering.ackermann ? Math.atan2(kp, c.body.wheelbase) : 0;
  const inner = Math.min(alpha + lock, 1.3);
  // the rod shifts towards the beam at lock, near its middle by up to 0.6 of what the inner tip does
  const shift = (la: number) => 0.6 * la * (Math.cos(alpha) - Math.cos(inner));
  // the arm's rear face: between it and the rod the nut that holds the horn's pin
  const hornAt = (la: number) => -la * Math.cos(alpha) + MICRO_TIE_W / 2 + shift(la) + screwSpec(2).nutH + 0.3;
  let minArm = Math.ceil(((-xb + 4 + 0.7) / Math.cos(inner)) * 2) / 2;
  while (hornAt(minArm) + 2 > xb - 0.3 && minArm < 40) minArm += 0.5;
  const la = Math.max(minArm, c.steering.armLen);
  const lateral = Math.max(la * (Math.sin(inner) - Math.sin(alpha)), la * (Math.sin(alpha) + Math.sin(Math.max(0, lock - alpha))));
  const servoWeb = s.bodyL / 2 + 0.3 + tol / 2;
  const splineX = hornAt(la) + 4;
  const servo = {
    x: splineX + s.shaftTopZ - s.flangeZ - s.flangeT,
    z: barZ + 0.5 + s.bodyW / 2,
    splineX, splineY: s.bodyL / 2 - s.shaftX, web: servoWeb,
    horn: Math.ceil(Math.max(8, lateral / 0.79) * 2) / 2,
  };
  const needServo = s.holeSpacing / 2 + 2.5;
  // ---- frame
  const W = c.body.width;
  const plateT = Math.max(2.5, Math.min(4, c.body.thickness));
  const linkY = W / 2 + MICRO_LINK_GAP + MICRO_LINK_T / 2;
  const wb = c.body.wheelbase;
  const pinX = xb - MICRO_BRACKET_T - EYE_R - 0.7;
  const armZ0 = armTop - 4;
  const up = Math.min(barZ - 4, armZ0 - 0.5 - EYE_R - 1);
  const low = up - 2 * EYE_R - 3;
  const plateZ = Math.min(barZ, armZ0 - 0.5);
  const zc = c.body.clearance;
  // the plates end before the tie rod's farthest swing, the links reach well under them
  const legX = wb / 2 - la - 4 - 0.8;
  const hangX = Math.max(8, Math.min(legX - 6, wb / 2 + pinX - Math.max(24, Math.min(60, wb * 0.21))));
  const hang = { x: hangX, low: zc + 5, up: zc + 5 + (up - low) };
  // ---- coil-overs beside the plates, leaning to the middle of the car
  const sp = c.suspension.spring;
  // a wide spring's seat leans down on the pin's boss: longer eyes keep it off
  const over = (SHOCK_BOSS_R + 0.1 + (sp.od / 2 + 0.6) * Math.sin(LEAN)) / Math.cos(LEAN) - 5;
  const neck = over > 0.3 ? Math.ceil(over * 2) / 2 : 0;
  const len = Math.round(sp.freeLen + 14 + 2 * neck);
  const travel = Math.min(c.suspension.travel, microStroke(len - 2 * neck) / Math.cos(LEAN));
  // an axle rolling against the frame swings the shock's foot in towards the plate
  const lowEye: [number, number] = [-4, zf1 + Math.max(4, sp.od / 2 + 0.5)];
  const shockY = W / 2 + sp.od / 2 + 0.6 + (0.85 * lowEye[1] * travel) / (W + 2 * sp.od);
  const bump = 0.68 * travel;
  const droop = 0.32 * travel;
  const ride = len - droop * Math.cos(LEAN);
  const topEye: [number, number] = [wb / 2 + lowEye[0] - ride * Math.sin(LEAN), R + lowEye[1] + ride * Math.cos(LEAN)];
  // over the shock lugs and over the tie rod's tab the plate clears a full bump
  // each axle rolls against the frame as far as the shocks let it, or till a lower link touches its side plate
  // (its axle end moves in by |low|·θ + linkY·θ²/2, the plate ends at a part `along` of the link)
  const along = Math.max(0.3, Math.min(1, (legX - hangX) / Math.max(1, wb / 2 + pinX - hangX)));
  const touch = (Math.sqrt(low ** 2 + (2 * linkY * MICRO_LINK_GAP) / along) - Math.abs(low)) / linkY;
  const roll = Math.min(Math.asin(Math.min(0.5, travel / 2 / shockY)), touch);
  let archZ = R + Math.max(lowEye[1] + 4, servo.z + s.bodyW / 2) + bump + 0.8;
  let tieZ = R + armTop + 4 + bump + 0.8;
  // a horn or a tab that swings out as far as the plates passes under them
  if (servo.splineY + lateral + 4.6 > W / 2 - plateT) tieZ = archZ = Math.max(archZ, Math.min(topEye[1] - 4.5, R + servo.z + servo.horn + TAB_OVER_HORN + bump + 0.8));
  const topZ = Math.max(archZ + 10, zc + 30);
  // ---- the rear beam runs out to a collar beside the wheel's hub
  const halfRear = Math.floor((wiR + gr.hubInnerZ - 2 - collarSize(d.axleD).w - 0.5) * 2) / 2;
  const minCore = Math.max(needMotor, needServo, servoWeb + 3);
  // inner edge of a tyre at full lock where the links run: its shoulder is round, so not at the full radius
  const tyreIn = kp + kpIn * Math.cos(lock) - 0.76 * R * Math.sin(lock);
  return {
    tol, R, bearing, kp, gap, knuckleR: knuckleRadius(d.axleD, jointR), armTop, la, minArm, alpha, lock, core, halfRear,
    cd, gearW, spurY, spurR, faceY, motorLen, xCover: cd + Math.max(flat + 0.1, gearOuterR(d.module, d.pinion) + 0.4), xb, barZ, tubeZ, plateZ, servo,
    pin: { x: pinX, up, low }, hang, linkY,
    shock: { y: shockY, low: lowEye, top: topEye, len, neck, ride, bump, droop, roll },
    W, plateT, floorHalf: legX - 3, legX, tieZ, archZ, topZ,
    short: { motor: needMotor - core, servo: Math.max(needServo, servoWeb + 3) - core, gears: minCd - cd, rear: core + 2 - halfRear, spur: barZ - zf1 },
    minTrack: Math.ceil(2 * (minCore + kingOff + kpIn) + g.w),
    maxW: Math.floor(2 * (tyreIn - MICRO_LINK_T - MICRO_LINK_GAP)),
  };
}

/** Print frame of a part that lies on the plane x = `x0` of the axle frame, growing to +X (`dir` 1) or -X. */
function onFace(node: S3, x0: number, dir: 1 | -1): { node: S3; toAxle: Tf } {
  return {
    node: move(rotate(node, 0, -90 * dir, 0), 0, 0, -dir * x0),
    toAxle: Tf.of().move(0, 0, dir * x0).rot(0, 90 * dir, 0),
  };
}

/** Box between two corners. */
const span = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): S3 => move(box(x1 - x0, y1 - y0, z1 - z0), x0, y0, z0);

/** Hole along X, open at x = `x0` and `depth` deep to -X (`dir` -1) or +X. */
const tapX = (m: number, x0: number, y: number, z: number, depth: number, dir: 1 | -1): S3 =>
  move(cylX(screwSpec(m).tap / 2, depth + 1), dir > 0 ? x0 - 1 : x0 - depth, y, z);

/** Screws of the link bracket into the beam's back: (y, z), clear of the gear's slot and of the ears. */
export const microBracketScrews = (l: MicroLayout): V2[] => {
  const yMax = l.W / 2 - 4 - 3.4;
  return [-Math.min(yMax, l.core - l.bearing.B - 4.5), Math.min(yMax, l.spurY[0] - 4.5)].flatMap((y) => [[y, l.plateZ - 2.9], [y, 2.9 - l.plateZ]] as V2[]);
};

/** Screws of the motor cover: two beside the motor's shaft end, one in a boss under its other end. */
export const microCoverScrews = (l: MicroLayout): V2[] => {
  const z = Math.min(l.barZ - 2.5, 5.2);
  return [[l.core - 2.4, z], [l.core - 2.4, -z], [-(l.core - 2.8), -(l.barZ + 1.9)]];
};
const COVER_BOSS_R = 2.7;
export const microEarM = (s: ServoSpec): number => (Math.min(s.holeD, 3) >= 2.4 ? 3 : 2);
export const MICRO_COVER_SCREW = 8;

/** Where the shock's pin bosses end (|y|): beside its eyes. */
export const microLugY = (l: MicroLayout): number => l.shock.y - 2 - 0.2;

/**
 * Axle beam with the motor's trough and the gear slot, open to the outer side; `steer`: forks for the
 * knuckles and webs for the servo's ears. One piece, printed on its back face.
 */
export function microBeam(l: MicroLayout, motor: MotorSpec, servo: ServoSpec, o: { steer: boolean; axleD: number; bracketM: number }): { node: S3; toAxle: Tf } {
  const { core, barZ, xb, xCover, tol, bearing: b, cd } = l;
  const half = o.steer ? core : l.halfRear;
  const zf0 = l.gap / 2;
  const zf1 = zf0 + MICRO_FORK;
  const lugIn = Math.max(Math.min(core - 3.5, l.W / 2 - 5), servo.flangeL / 2 + 0.4);
  const lug = microLugY(l);
  const [lx, lz] = l.shock.low;
  const parts: S3[] = [span(xb, xCover, -core, core, -barZ, barZ)];
  const [, , boss] = microCoverScrews(l);
  parts.push(move(cylX(COVER_BOSS_R, xCover - xb), xb, boss[0], boss[1]));
  for (const s of [1, -1] as const) {
    const Y = (a: number, bb: number): [number, number] => (s > 0 ? [a, bb] : [-bb, -a]);
    // shock lug, its pin along Y
    // (its thick part ends short of the shock's body)
    parts.push(span(xb, lx + 4, ...Y(lugIn, l.W / 2 + 0.2), o.steer ? zf0 : barZ - 1, lz + 4));
    parts.push(span(xb, lx + SHOCK_BOSS_R, ...Y(lugIn, lug), o.steer ? zf0 : barZ + 2, lz), move(cylY(SHOCK_BOSS_R, lug - lugIn), lx, Y(lugIn, lug)[0], lz));
    if (o.steer) {
      const [w0, w1] = Y(l.servo.web, core);
      const earTop = Math.max(l.servo.z + 3.4, ...earHoles(servo).map(([, z]) => l.servo.z + z + 3.4));
      const [e0, e1] = Y(l.servo.web, Math.min(core, l.W / 2 + 0.2)); // the ears' posts stay inboard of the shocks
      parts.push(span(xb, l.servo.x, w0, w1, -zf1, zf1), span(xb, l.servo.x, e0, e1, zf1 - 1, earTop));
      // the forks and, past the servo's ears, the webs they grow from
      const root = Math.min(Math.max(servo.flangeL / 2 + 0.5, l.servo.web), core - 1);
      for (const z of [zf0, -zf1]) parts.push(span(xb, 5, ...Y(z > 0 ? root : l.servo.web, l.kp + 5.5), z, z + MICRO_FORK));
      parts.push(span(xb, 5, ...Y(root, core), -zf1, zf1));
    } else if (half > core) parts.push(span(xb, l.tubeZ, ...Y(core - 1, half), -l.tubeZ, l.tubeZ));
  }
  const cuts: S3[] = [cylY(o.axleD / 2 + 0.4, 300, { center: true })];
  for (const s of [1, -1]) {
    // bearing seats, open at the ends
    cuts.push(move(cylY((b.D + tol) / 2, b.B + 0.2 + 1), 0, s > 0 ? half - b.B - 0.2 : -half - 1, 0));
    cuts.push(move(cylY(screwSpec(3).tap / 2, lug + 1 - lugIn + 8), lx, s > 0 ? lugIn - 8 : -lug - 1, lz));
    if (o.steer) for (const zs of [1, -1]) cuts.push(move(cyl(screwSpec(3).tap / 2, MICRO_FORK + 2), 0, s * l.kp, zs > 0 ? zf0 - 1 : -zf1 - 1));
  }
  // gear slot, the motor's bay, the slots for its shaft and (behind it) its terminals
  const [g0, g1] = [l.spurY[0] - 0.4, l.spurY[1] + 0.4];
  cuts.push(move(cylY(l.spurR + 0.5, g1 - g0), 0, g0, 0), span(0, 200, g0, g1, -l.spurR - 0.5, l.spurR + 0.5));
  const mx = cd - (motor.flat || motor.d) / 2 - 0.2;
  const back = l.faceY - l.motorLen - 0.3;
  cuts.push(span(mx, 200, back, l.faceY, -motor.d / 2 - 0.2, motor.d / 2 + 0.2));
  const sr = Math.max(motor.shaftD, motor.bossD) / 2 + 0.3;
  const tip = l.faceY + motor.bossH + motor.shaftLen + 0.5;
  cuts.push(move(cylY(sr, tip - l.faceY + 0.1), cd, l.faceY - 0.1, 0), span(cd, 200, l.faceY - 0.1, tip, -sr, sr));
  // (the terminals' slot leaves a wall over the front beam's bearing)
  cuts.push(span(Math.max(mx, (b.D + tol) / 2 + 1.4), 200, -core - 1, back + 0.1, 1 - motor.d / 2, motor.d / 2 - 1));
  for (const [y, z] of microCoverScrews(l)) cuts.push(tapX(2, xCover, y, z, 9, -1));
  for (const [y, z] of microBracketScrews(l)) cuts.push(tapX(o.bracketM, xb, y, z, 6, 1));
  if (o.steer) {
    for (const [ey, ez] of earHoles(servo)) cuts.push(tapX(microEarM(servo), l.servo.x, ey, l.servo.z + ez, 9, -1));
    // the knuckle's arm swings in over the webs' back corners at full lock
    const [z0, z1] = [l.armTop - 4 - 0.5, l.armTop + 0.15];
    const r = l.knuckleR * 0.75 + 0.7;
    const arm = poly(circleHull([{ x: 0, y: 0, r }, { x: l.la, y: 0, r: 4 + 0.7 }]));
    for (let a = 0; a <= (l.lock * 180) / Math.PI + 6; a += 6) {
      const deg = (l.alpha * 180) / Math.PI + a;
      for (const s of [1, -1]) cuts.push(move(rotate(extrude(arm, z1 - z0), 0, 0, 180 + s * deg), 0, s * l.kp, z0));
    }
  }
  return onFace(diff(union(...parts), ...cuts), xb, 1);
}

/** Lid over the motor and the gears: presses the motor into its trough, with a pad where a big pinion holds it off. */
export function microCover(l: MicroLayout, motor: MotorSpec): { node: S3; toAxle: Tf } {
  const x0 = l.xCover;
  const s = microCoverScrews(l);
  const pad = l.cd + (motor.flat || motor.d) / 2 + 0.1;
  const zm = motor.d / 2 - 0.4;
  return onFace(diff(
    union(
      span(x0, x0 + MICRO_COVER_T, -l.core, l.core, -l.barZ, l.barZ), move(cylX(COVER_BOSS_R, MICRO_COVER_T), x0, s[2][0], s[2][1]),
      ...(x0 - pad > 0.2 ? [span(pad, x0 + 1, l.faceY - l.motorLen + 0.5, l.faceY - 0.5, -zm, zm)] : []),
    ),
    ...s.map(([y, z]) => move(cylX((screwSpec(2).clearance + l.tol) / 2, 20, { center: true }), x0, y, z)),
  ), x0 + MICRO_COVER_T, -1);
}

/** Bracket on the beam's back with an ear per side for the upper and lower link: pins (M3) along Y, threaded in the ears. */
export function microLinkBracket(l: MicroLayout, o: { m: number }): { node: S3; toAxle: Tf } {
  const x1 = l.xb;
  const x0 = x1 - MICRO_BRACKET_T;
  const yo = l.W / 2;
  const { x: px, up, low } = l.pin;
  const ear = circleHull([{ x: px, y: up, r: EYE_R }, { x: px, y: low, r: EYE_R }], [[x1, up + EYE_R], [x1, low - EYE_R]]);
  // XZ outline standing in the plane y ∈ [y0, y0 + 4]
  const ears = [yo - 4, -yo].map((y0) => move(rotate(extrude(poly(ensureCCW(ear)), 4), 90, 0, 0), 0, y0 + 4, 0));
  const mid = Math.min(yo, Math.abs(microBracketScrews(l)[0][0]) + 4);
  return onFace(diff(
    union(span(x0, x1, -yo, yo, low - EYE_R, up + EYE_R), span(x0, x1, -mid, mid, -l.plateZ, l.plateZ), ...ears),
    ...[up, low].map((z) => move(cylY(screwSpec(3).tap / 2, 2 * yo + 2, { center: true }), px, 0, z)),
    ...microBracketScrews(l).map(([y, z]) => move(cylX((screwSpec(o.m).clearance + l.tol) / 2, 20, { center: true }), x0, y, z)),
  ), x1, -1);
}

export interface MicroPlateHole { x: number; z: number; m: number; csk?: 'in' | 'out' }

/**
 * Side plate, symmetric fore and aft (the same part left and right), print frame: X along the car, Y up from
 * the car's belly, inner face on the bed; bosses for the shocks' upper pins on the outer face.
 */
export function microSidePlate(l: MicroLayout, o: { L: number; clear: number; holes: MicroPlateHole[]; windows: boolean }): S3 {
  const z = (v: number) => v - o.clear;
  const { legX, tieZ, archZ, topZ } = l;
  const [sx, sz] = l.shock.top;
  const lugX = legX + l.la + 4.8 + Math.min(l.xb - 1.5, l.servo.splineX - 4.8); // from here on over the horn and the lugs
  const half: V2[] = [
    [legX - 5, 0], [legX, 6], [legX, z(tieZ)], [Math.max(legX + 1, lugX - (archZ - tieZ)), z(tieZ)], [lugX, z(archZ)], [o.L / 2, z(archZ)], [o.L / 2, z(topZ) - 2], [o.L / 2 - 2, z(topZ)],
    // the shock's tower, where its eye stands over the rail
    ...(sz + 5 > topZ + 1 ? [[Math.max(sx + 14, legX + 6), topZ], [sx + 5, sz + 3], [sx + 3, sz + 5], [sx - 3, sz + 5], [sx - 6, sz + 2], [sx - 16, topZ]].map(([x, y]): V2 => [x, z(y)]) : []),
  ];
  const outline = [...half, ...[...half].reverse().map(([x, y]): V2 => [-x, y])];
  const T = l.plateT;
  const cuts: S3[] = [];
  for (const s of [1, -1]) cuts.push(move(screwTap(3, 60), s * sx, z(sz), 0));
  for (const h of o.holes) {
    const at = (n: S3, zz: number) => move(n, h.x, z(h.z), zz);
    if (h.csk === 'in') cuts.push(at(rotate(countersink(h.m, l.tol, 0), 180, 0, 0), 0));
    else if (h.csk === 'out') cuts.push(at(countersink(h.m, l.tol, T), 0));
    else cuts.push(at(screwClear(h.m, l.tol, 60), 0));
  }
  if (o.windows) {
    // the way to the battery's strap and the plugs, clear of the links' pivots
    const wx = Math.min(l.hang.x - 7, 40);
    const [z0, z1] = [z(o.clear + 14), z(topZ - 9)];
    if (wx > 8 && z1 - z0 > 8) cuts.push(move(extrude(poly(circleHull([-1, 1].flatMap((s) => [z0 + 4, z1 - 4].map((y) => ({ x: s * (wx - 4), y, r: 4 }))))), 40, { center: true }), 0, 0, 0));
  }
  return diff(union(extrude(poly(ensureCCW(outline)), T), ...[1, -1].map((s) => move(cyl(SHOCK_BOSS_R, T + l.shock.y - 2.2 - l.W / 2), s * sx, z(sz), 0))), ...cuts);
}

export const MICRO_TAB_T = 3.5;
export const MICRO_TAB_Z = 7;
/** Floor between the side plates: a flat plate with upright tabs at its long edges, the plates' screws threaded into them. */
export function microFloor(o: { half: number; w: number; tabs: number[]; m: number; cuts: S3[] }): S3 {
  const tab = (x: number, s: number) => span(x - 5, x + 5, s > 0 ? o.w / 2 - MICRO_TAB_T : -o.w / 2, s > 0 ? o.w / 2 : -o.w / 2 + MICRO_TAB_T, 0, MICRO_TAB_Z + 4);
  return diff(
    union(move(box(2 * o.half, o.w, MICRO_FLOOR_T, 'xy'), 0, 0, 0), ...o.tabs.flatMap((x) => [tab(x, 1), tab(x, -1)])),
    ...o.tabs.map((x) => move(cylY(screwSpec(o.m).tap / 2, o.w + 2, { center: true }), x, 0, MICRO_TAB_Z)),
    ...o.cuts,
  );
}
