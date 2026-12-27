/**
 * Screw-propelled vehicle: the helical drums ("augers"), the two cross beams that carry them and, with four
 * drums, the posts between their noses.
 * A drum prints standing on its rear end; every blade flank facing the bed is a 45° cone at most.
 */
import type { S3, V2 } from '../cad/csg';
import { box, cyl, diff, extrude, inter, mirror, move, poly, revolve, rotate, union } from '../cad/csg';
import { circleHull, gearRootR, involuteGear } from '../cad/profiles';
import { screwSpec } from '../model/catalog/hardware';
import type { BearingSpec, MotorSpec } from '../model/catalog/types';
import { AUGER_BEAM_T, AUGER_GAP, AUGER_POST_T } from '../model/config';
import { countersink, holeZ, screwClear } from './common';
import { TT, TT_SCREW, faceScrewHole, motorNoseD, ttHoles } from './components';
import { dShape, type ShaftBore } from './wheels';

/** What is left of the rear beam in front of a motor seated in its pocket. */
export const AUGER_MOTOR_WALL = 2.4;

/** The same for a motor beside the axle: a tall boss (540, 550) must end short of the pinion right before the beam. */
export const augerFaceWall = (m: Pick<MotorSpec, 'bossH'>): number => Math.max(AUGER_MOTOR_WALL, m.bossH + 0.3 - AUGER_GAP);
/** The beam's foot on the hull: length along X, thickness. */
export const AUGER_FOOT = { len: 13, t: 4 };

/**
 * What turns the drum: `tt` a gearmotor behind the beam, its flatted shaft in the drum's end; `coax` an
 * N20 inside the drum on the beam's snout; `gear` a gear cut on the drum's end, the drum on a bearing.
 */
export type AugerDrive =
  | { kind: 'tt'; bore: ShaftBore }
  | { kind: 'coax'; bore: ShaftBore; snoutR: number; snoutL: number }
  | { kind: 'gear'; m: number; z: number; width: number };

export interface AugerOpts {
  /** drum outer Ø (without the blades), its whole length */
  d: number;
  L: number;
  /** blade advance per turn, number of blades, their height over the drum */
  lead: number;
  starts: number;
  bladeH: number;
  /** the nose bearing (and the rear one with a gear drive) */
  bearing: BearingSpec;
  drive: AugerDrive;
  tol: number;
}

const TAU = 2 * Math.PI;
const WALL = 2;
const TIP_T = 2;
/** solid shelf behind a bearing pocket */
const SHELF = 1.8;

/** Nose: its front radius round the bearing and its length (a cone a little steeper than 45°). */
export function augerNose(d: number, b: BearingSpec): { r: number; len: number } {
  const r = Math.min(d / 2, b.D / 2 + 2.6);
  return { r, len: Math.max(0.01, (d / 2 - r) * 1.1) };
}

/** Smallest drum Ø that takes the drive (N20 snout, bearing). */
export function augerMinD(b: BearingSpec, drive: AugerDrive): number {
  const bearingR = b.D / 2 + 2.6;
  const r = drive.kind === 'coax' ? Math.max(bearingR, drive.snoutR + 1.2 + WALL) : drive.kind === 'tt' ? Math.max(bearingR, 9.5) : bearingR;
  return Math.ceil(2 * r);
}

/**
 * Left-hand side drum (right-hand helix; the other side is its mirror). Frame: axis Z, rear end z = 0,
 * nose at z = L — also the print orientation.
 */
export function auger(o: AugerOpts): S3 {
  const { L, bearing: b, drive: dr } = o;
  const Rd = o.d / 2;
  const Rt = Rd + o.bladeH;
  const nose = augerNose(o.d, b);
  const Ri = Rd - WALL;
  const zN = L - nose.len;
  const geared = dr.kind === 'gear';
  const rootR = geared ? gearRootR(dr.m, dr.z) : Rd;
  const gw = geared ? dr.width : 0;
  // ---- outside: (gear) - cone up to the drum - drum - nose
  const rear = Math.min(Rd, rootR);
  const zD = gw + (Rd - rear);
  const outer: V2[] = [[0, 0], [rear, 0], [rear, gw], [Rd, zD], [Rd, zN], [nose.r, L], [0, L]];
  const drum = revolve(poly(dedupe(outer)));
  // ---- blades: a twisted section inside an envelope that starts at 45° and comes down along the nose
  const z0 = geared ? zD : 0;
  const envelope = revolve(poly([[0, z0], [Rd - 0.5, z0], [Rt, z0 + o.bladeH + 0.5], [Rt, zN], [nose.r + 0.3 * o.bladeH, L], [0, L]]));
  // axial half thickness at radius r: 45° below the blade (it faces the bed), steeper above; the blades
  // of one drum must not grow into each other
  const ang = (axial: number) => (TAU * axial) / o.lead;
  const room = (0.92 * TAU) / o.starts;
  const flank = (r: number, slope: number) => {
    const at = (sl: number) => ang(TIP_T / 2 + sl * Math.max(0, Rt - r));
    return at(slope) * Math.min(1, room / (at(1) + at(0.25)));
  };
  const low = (r: number) => flank(r, 1);
  const up = (r: number) => flank(r, 0.25);
  const rIn = Math.max(1, nose.r - 2);
  // flank points at most 6° apart round the axis (one twist step), else the 45° face ripples flatter
  const nf = Math.max(3, Math.ceil(o.bladeH / 1.5), Math.ceil(ang(o.bladeH) / 0.105));
  const nn = Math.max(1, Math.ceil((Rd - rIn) / 4));
  const radii = [
    ...Array.from({ length: nn }, (_, i) => rIn + ((Rd - rIn) * i) / nn),
    ...Array.from({ length: nf + 1 }, (_, i) => Rd + (o.bladeH * i) / nf),
    Rt + 1,
  ];
  const side = (s: 1 | -1): V2[] => radii.map((r) => pt(r, s > 0 ? low(r) : -up(r)));
  const arc = (r: number, a0: number, a1: number): V2[] => Array.from({ length: 5 }, (_, i) => pt(r, a0 + ((a1 - a0) * (i + 1)) / 6));
  const rT = radii[radii.length - 1];
  const section = poly([
    ...side(-1),
    ...arc(rT, -up(rT), low(rT)),
    ...side(1).reverse(),
    ...arc(rIn, low(rIn), -up(rIn)),
  ]);
  const twist = (360 * L) / o.lead;
  const div = Math.max(12, Math.ceil(twist / 6));
  const blade = extrude(section, L, { twist, div });
  const blades = inter(union(...Array.from({ length: o.starts }, (_, i) => rotate(blade, 0, 0, (360 * i) / o.starts))), envelope);
  const gear = geared ? [extrude(involuteGear(dr.m, dr.z, { backlash: 0.08 * dr.m + 0.05 }), gw)] : [];

  // ---- inside: hollow, closed by the nose shelf in front and by the drive at the rear
  const shoulder = b.D / 2 - 1.2; // what the bearing's outer ring rests on
  const rN = Math.min(Ri, shoulder);
  const zN1 = L - b.B - SHELF;
  const zN0 = zN1 - (Ri - rN) * 1.1;
  const cavity: V2[] = [];
  const cuts: S3[] = [];
  const pocket = (z: number) => move(cyl((b.D + o.tol) / 2, b.B + 1), 0, 0, z);
  const shaft = (bore: ShaftBore, z: number, h: number) => move(extrude(poly(dShape(bore.d + o.tol, bore.flat + o.tol, bore.single)), h), 0, 0, z);
  if (dr.kind === 'tt') {
    // a floor with a hub round the flatted shaft
    cavity.push([0, 9], [7, 9], [7, 3], [Ri, 3]);
    cuts.push(rotate(shaft(dr.bore, -1, 8.5), 0, 0, 90)); // (its flats as the motor's lie, the can along the beam)
  } else if (dr.kind === 'coax') {
    // open at the rear for the motor's snout, then a cone in to a web with the hub
    const rs = Math.min(Ri, dr.snoutR + 1.2);
    const z1 = dr.snoutL + 0.6 - AUGER_GAP;
    const zc = z1 - (Ri - rs);
    const web = 3.4;
    const top = z1 + Math.max(web, 8);
    cavity.push([0, top], [Math.min(6, rs), top], [rs, z1 + web], [Ri, zc + web]);
    cuts.push(revolve(poly(dedupe([[0, -1], [Ri, -1], [Ri, zc], [rs, z1], [0, z1]]))), shaft(dr.bore, z1 - 1, 8));
  } else {
    // the rear bearing in the gear's face, the hollow inside the gear's root circle first
    const rg = Math.min(Ri, rootR - 2.4);
    const zf = b.B + SHELF;
    const z2 = Math.max(zf, gw + 0.5);
    cavity.push([0, zf], [rg, zf], [rg, z2], [Ri, z2 + (Ri - rg)]);
    cuts.push(pocket(-1), move(cyl(shoulder, zf + 1), 0, 0, 0));
  }
  cavity.push([Ri, zN0], [rN, zN1], [0, zN1]);
  cuts.push(revolve(poly(dedupe(cavity))), pocket(L - b.B), move(cyl(shoulder, SHELF + 2), 0, 0, zN1 - 1));
  return diff(union(drum, blades, ...gear), ...cuts);
}

/** Frontmost z inside the drum its rear end leaves for the nose cavity: below this length the drum is solid nonsense. */
export function augerMinL(o: Pick<AugerOpts, 'd' | 'bearing' | 'drive'>): number {
  const nose = augerNose(o.d, o.bearing);
  const dr = o.drive;
  const rear = dr.kind === 'coax' ? dr.snoutL + 12 : dr.kind === 'gear' ? dr.width + o.d / 4 + 6 : 12;
  return Math.ceil(rear + nose.len + o.bearing.B + 12);
}

const pt = (r: number, a: number): V2 => [r * Math.cos(a), r * Math.sin(a)];

function dedupe(pts: V2[]): V2[] {
  return pts.filter((p, i) => {
    const q = pts[(i + pts.length - 1) % pts.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3;
  });
}

// ------------------------------------------------------------------ beams

/** Half height of the beam at a drum axis, by what it carries there. */
export function augerBeamR(motor: MotorSpec | null, axM: number): number {
  const stub = screwSpec(axM).nutAF / Math.sqrt(3) + 4;
  if (motor?.kind === 'tt' && motor.gearbox) return Math.max(motor.gearbox.w / 2 + 2.6, motor.d / 2 + 5.4);
  if (motor?.kind === 'n20') return Math.max(stub, 12);
  return Math.max(stub, 10);
}

/** Snout of the beam an N20 sits in: outer radius, length past the beam's front face. */
export function augerSnout(m: MotorSpec, tol: number): { r: number; len: number } {
  const w = (m.flat || m.d) + 2 * tol;
  const h = m.d + 2 * tol;
  return { r: Math.hypot(w, h) / 2 + 1.4, len: m.len + (m.gearbox?.len ?? 0) + 1 + AUGER_MOTOR_WALL - AUGER_BEAM_T };
}

export interface AugerBeamOpts {
  /** drum axes at y = ±yA, z = zA over the hull's top; the hull's width */
  yA: number;
  zA: number;
  W: number;
  /** end radius (see `augerBeamR`) */
  r: number;
  /** stub axle screw through each end with its nut let into the inner face; 0 = none (the motor's shaft carries the drum) */
  axM: number;
  motor: MotorSpec | null;
  /** gear drive: the motor axis from the drum axis (inboard, up) and its face screws' direction, deg from Y */
  offset?: { dy: number; dz: number; holesAt: number };
  /** main screw of the foot */
  screw: number;
  tol: number;
}

/**
 * Cross beam, in print orientation: X across the vehicle, Y up from the hull's top (y = 0), Z the
 * thickness with the outer face on the bed (z = 0) and the drums past the inner one (z = T); its foot
 * lies on the hull inside, z ∈ [T, T + foot]. `holes`: the foot's hull screws as [distance from the inner
 * face, across]; `faceScrews`: the motor's as [across, up], their heads `sink` deep in the inner face (an N20's snout: its end).
 */
export function augerBeam(o: AugerBeamOpts): { node: S3; holes: [number, number][]; faceScrews: V2[] } {
  const T = AUGER_BEAM_T;
  const { yA, zA, W, r, tol } = o;
  const foot = AUGER_FOOT;
  const mot = o.motor;
  const gb = mot?.gearbox;
  const kind = mot?.kind === 'tt' && gb ? 'tt' : mot?.kind === 'n20' && gb ? 'coax' : mot ? 'gear' : null;
  const top = Math.max(zA + r * 0.8, foot.t + 8);
  const hw = W / 2;
  const mAt = kind === 'gear' ? { y: yA - (o.offset?.dy ?? 0), z: zA + (o.offset?.dz ?? 0) } : null;
  // outline in YZ: both ends, the motors, the middle standing on the hull
  const ends = [-1, 1].flatMap((s) => [{ x: s * yA, y: zA, r }, ...(mAt && mot ? [{ x: s * mAt.y, y: mAt.z, r: mot.d / 2 + 2.4 }] : [])]);
  const half = (s: 1 | -1) => circleHull(ends.filter((c) => Math.sign(c.x) === s), [[s * hw, 0], [s * hw, top], [s * (hw - 6), 0], [s * (hw - 6), top]]);
  // drawn in the XY plane: X = across, Y = up; the thickness along Z with the outer face at z = 0
  const parts: S3[] = [extrude(poly(half(1)), T), extrude(poly(half(-1)), T), move(box(W - 10, top, T, 'x'), 0, 0, 0)];
  // foot and its gussets
  const fw = W - 6;
  parts.push(move(box(fw, foot.t, foot.len, 'x'), 0, 0, T));
  const rib = (x: number) => move(rotate(extrude(poly([[0, 0], [foot.len - 1, 0], [0, Math.min(top - 1, foot.len)]]), 2.4), 0, -90, 0), x + 1.2, foot.t - 0.5, T - 0.01);
  parts.push(rib(-fw / 2 + 1.2), rib(fw / 2 - 1.2));
  const cuts: S3[] = [];
  const adds: S3[] = [];
  const faceScrews: V2[] = [];
  const ax = o.axM > 0 ? screwSpec(o.axM) : null;
  const wallM = kind === 'gear' && mot ? augerFaceWall(mot) : AUGER_MOTOR_WALL;
  const pd = T - wallM; // pocket depth from the outer face
  for (const s of [-1, 1] as const) {
    if (ax) {
      const af = ax.nutAF + tol;
      cuts.push(move(holeZ(ax.clearance + tol, 60), s * yA, zA, 0), move(rotate(cyl(af / Math.sqrt(3), 20, { seg: 6 }), 0, 0, 90), s * yA, zA, T - ax.nutH - 0.2));
    }
    if (kind === 'tt' && mot && gb) {
      // the gearbox seats in a pocket of the outer face, two screws through its own holes, their heads flush in the
      // inner face (the drum turns right before it); the can runs inboard along the beam in shallower pockets, a
      // slot through for the strap's hooks
      const across = (from: number, to: number, depth: number) => move(box(to - from, gb.w + 2 * tol, depth + 1, 'y'), s > 0 ? from : -to, zA, -1);
      const y1 = yA + gb.outX - gb.len - tol;
      const can0 = yA + gb.outX - gb.len - mot.len - 1;
      const thin = Math.min(gb.h - (mot.flat || mot.d), TT.sleeve.thin) / 2;
      cuts.push(across(y1, yA + gb.outX + tol, pd), across(can0, y1 + 0.01, pd - thin + 0.3));
      cuts.push(across(yA - TT.hook.back - TT.hook.l - 0.8, yA - TT.hook.back + 0.4, T + 1));
      cuts.push(move(box(TT.tab.l + 1.6, TT.tab.w + 1, 40, 'y'), s > 0 ? yA + gb.outX : -yA - gb.outX - TT.tab.l - 1.6, zA, pd - gb.h / 2 - TT.tab.t / 2 - 0.5 - 40 + TT.tab.t + 1));
      cuts.push(move(cyl(Math.max(TT.collarD, mot.shaftD + 2) / 2 + 0.3 + tol, 60, { center: true }), s * yA, zA, 0));
      cuts.push(move(cyl(TT.pin.d / 2 + 0.3, 60, { center: true }), s * (yA - TT.pin.back), zA, 0));
      const { back, apart } = ttHoles(mot);
      for (const t of [-1, 1]) {
        const p: V2 = [s * (yA - back), zA + (t * apart) / 2];
        cuts.push(move(countersink(TT_SCREW, tol, T), p[0], p[1], 0));
        faceScrews.push(p);
      }
    }
    if (kind === 'coax' && mot && gb) {
      const sn = augerSnout(mot, tol);
      const w = (mot.flat || mot.d) + 2 * tol;
      const h = mot.d + 2 * tol;
      const zEnd = T + sn.len;
      adds.push(move(cyl(sn.r, zEnd), s * yA, zA, 0));
      cuts.push(move(box(h, w, zEnd - wallM + 1, 'xy'), s * yA, zA, -1));
      cuts.push(move(holeZ(motorNoseD(mot) + 1 + tol, 100), s * yA, zA, 0));
      for (const t of [-1, 1]) if (mot.holeSpacing > 0) {
        cuts.push(move(faceScrewHole(mot, wallM, tol), s * yA + (t * mot.holeSpacing) / 2, zA, zEnd - wallM));
        faceScrews.push([s * yA + (t * mot.holeSpacing) / 2, zA]);
      }
    }
    if (kind === 'gear' && mot && mAt) {
      const y = s * mAt.y;
      cuts.push(move(cyl(mot.d / 2 + tol, pd + 1), y, mAt.z, -1), move(holeZ(motorNoseD(mot) + 1 + tol, 60), y, mAt.z, 0));
      const pairs: [number, number][] = [[mot.holeSpacing, 0], [mot.holeSpacing2, 90]];
      for (const [spc, da] of pairs) if (spc > 0) for (const t of [-1, 1]) {
        const a = (((o.offset?.holesAt ?? 90) + da) * Math.PI) / 180;
        const p: V2 = [s * (mAt.y + (t * spc * Math.cos(a)) / 2), mAt.z + (t * spc * Math.sin(a)) / 2];
        cuts.push(move(faceScrewHole(mot, wallM, tol), p[0], p[1], pd));
        faceScrews.push(p);
      }
    }
  }
  // nothing below the hull's top over the hull itself
  cuts.push(move(box(W + 0.4, 200, 100, 'xz'), 0, -200, 0));
  // hull screws down through the foot
  const hx = foot.len - screwSpec(o.screw).headD / 2 - 1.2;
  const hy = hw - 12;
  const at: number[] = W >= 70 ? [-hy, 0, hy] : [-hy, hy];
  for (const y of at) cuts.push(move(rotate(screwClear(o.screw, tol, 40), 90, 0, 0), y, 0, T + hx));
  return { node: diff(union(...parts, ...adds), ...cuts), holes: at.map((y) => [hx, y]), faceScrews };
}

/** How far the foot of a post reaches in from the hull's edge. */
export const augerPostFoot = (W: number, screw: number): number => Math.max(screwSpec(screw).headD + 5.6, Math.min(16, 0.15 * W));

/**
 * Four drums: the post between the two noses of one side (+Y; the other is the same part turned round). Print
 * orientation as the beam's: X across, Y up from the hull's top, Z the thickness, one face on the bed; the foot
 * stands on the other one along the hull's edge, so the middle of the hull stays free. A headless screw goes
 * through both noses' bearings, a nut let into each face. `holes`: the hull screws as [from the post's middle
 * along the vehicle, across].
 */
export function augerPost(o: Pick<AugerBeamOpts, 'yA' | 'zA' | 'W' | 'axM' | 'screw' | 'tol'>): { node: S3; holes: [number, number][]; foot: { len: number; x0: number; x1: number } } {
  const T = AUGER_POST_T;
  const ax = screwSpec(o.axM);
  const head = screwSpec(o.screw).headD;
  const rib = 2.4;
  const x1 = o.W / 2 - 0.5;
  const x0 = x1 - augerPostFoot(o.W, o.screw);
  const at = [T + head / 2 + 1.5, T + 1.5 * head + 5];
  const len = at[1] + head / 2 + 1.5 - T;
  const top = Math.max(o.zA * 0.75, AUGER_FOOT.t + 8);
  const plate = extrude(poly(circleHull([{ x: o.yA, y: o.zA, r: augerBeamR(null, o.axM) }], [[x0, 0], [x1, 0], [x0, top], [x1, top]])), T);
  const foot = move(box(x1 - x0, AUGER_FOOT.t, len, 'x'), (x0 + x1) / 2, 0, T);
  const gusset = move(rotate(extrude(poly([[0, 0], [len - 1, 0], [0, Math.min(top - 1, len)]]), rib), 0, -90, 0), x1, AUGER_FOOT.t - 0.5, T - 0.01);
  const af = ax.nutAF + o.tol;
  const nut = move(rotate(cyl(af / Math.sqrt(3), 20, { seg: 6 }), 0, 0, 90), o.yA, o.zA, 0);
  const y = (x0 + x1 - rib) / 2;
  return {
    node: diff(
      union(plate, foot, gusset),
      move(holeZ(ax.clearance + o.tol, 60), o.yA, o.zA, 0),
      move(nut, 0, 0, T - ax.nutH - 0.2),
      move(nut, 0, 0, ax.nutH + 0.2 - 20),
      // nothing below the hull's top over the hull itself
      move(box(o.W + 0.4, 200, 100, 'xz'), 0, -200, 0),
      ...at.map((z) => move(rotate(screwClear(o.screw, o.tol, 40), 90, 0, 0), y, 0, z)),
    ),
    holes: at.map((z) => [z - T / 2, y]),
    foot: { len, x0, x1 },
  };
}

/** The drum of the other side: the opposite hand. */
export const augerMirror = (n: S3): S3 => mirror(n, 1, 0, 0);
