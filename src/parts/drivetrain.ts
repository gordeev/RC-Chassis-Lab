/**
 * Drivetrain parts: gears, bearing blocks, axles, solid axle housings,
 * differential, center transmission, driveshafts.
 */
import type { S3 } from '../cad/csg';
import { box, cyl, cylX, cylY, diff, extrude, inter, move, rect, rotate, sphere, union, scale } from '../cad/csg';
import { gearOuterR, gearPitchR, involuteGear } from '../cad/profiles';
import { screwSpec } from '../model/catalog/hardware';
import type { BearingSpec } from '../model/catalog/types';
import { holeZ, screwClear, screwTap, nutTrap, hexPrism } from './common';

/** Spur gear, axis Z, base z=0. Bore with optional set-screw boss and D-flat. */
export function spurGear(o: { m: number; z: number; width: number; bore: number; hubD?: number; hubLen?: number; setScrew?: boolean; dFlat?: boolean; lighten?: boolean }): S3 {
  const body = extrude(involuteGear(o.m, o.z, { backlash: 0.08 * o.m + 0.05 }), o.width);
  const parts: S3[] = [body];
  const hubD = o.hubD ?? Math.max(o.bore + 6, o.bore * 2.2);
  const hubLen = o.hubLen ?? 0;
  if (hubLen > 0) parts.push(move(cyl(hubD / 2, hubLen), 0, 0, o.width));
  const cuts: S3[] = [];
  const rp = gearPitchR(o.m, o.z);
  if (o.lighten && rp - 2.5 * o.m > hubD / 2 + 6) {
    const rIn = hubD / 2 + 1.5;
    const rOut = rp - 2.5 * o.m;
    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = (360 * i) / n;
      cuts.push(rotate(move(cyl((rOut - rIn) * 0.42, o.width * 3, { center: true }), (rIn + rOut) / 2, 0, 0), 0, 0, a));
    }
    // web thinning on one face
    cuts.push(move(diff(cyl(rOut, o.width), cyl(rIn, o.width)), 0, 0, o.width * 0.6));
  }
  let bore: S3 = holeZ(o.bore, 400);
  if (o.dFlat) bore = inter(bore, move(box(o.bore, o.bore * 2, 400, true), -o.bore * 0.1, 0, 0));
  cuts.push(bore);
  if (o.setScrew && hubLen > 0) {
    cuts.push(move(rotate(screwTap(3, hubD * 2), 0, 90, 0), 0, 0, o.width + hubLen / 2));
    cuts.push(move(rotate(nutTrap(3, 0.2, o.bore / 2 + 0.8, 10), 0, 90, 0), 0, 0, o.width + hubLen / 2));
  }
  return diff(union(...parts), ...cuts);
}

/** Straight bevel gear approximation (conical extrusion of an involute profile). Axis Z, base z=0, big end at z=0. */
export function bevelGear(o: { m: number; z: number; face: number; bore: number; coneTop: number; hubLen?: number }): S3 {
  const g = extrude(involuteGear(o.m, o.z, { backlash: 0.1 }), o.face, { top: o.coneTop });
  const back = o.hubLen ? move(cyl(Math.max(o.bore + 4, gearOuterR(o.m, o.z) * 0.45), o.hubLen), 0, 0, -o.hubLen) : undefined;
  return diff(back ? union(g, back) : g, holeZ(o.bore, 400));
}

/** Pillow block: base flange + upright carrying a bearing, axle along Y at height h. Base on z=0. */
export function bearingBlock(b: BearingSpec, o: { h: number; tol: number; screw: number; span?: number }): { node: S3; holes: [number, number][] } {
  const t = b.B + 3;
  const ro = b.D / 2 + 3;
  const span = o.span ?? Math.max(ro * 2 + screwSpec(o.screw).headD + 4, 24);
  const baseT = 3.2;
  const upright = union(move(box(ro * 2, t, o.h, 'xy'), 0, 0, 0), move(cylY(ro, t, { center: true }), 0, 0, o.h));
  const base = extrude(rect(span + 10, t + 4, 2), baseT);
  const holes: [number, number][] = [[-span / 2, 0], [span / 2, 0]];
  const node = diff(
    union(upright, base),
    move(cylY((b.D + o.tol) / 2, b.B + 0.3), 0, t / 2 - b.B - 0.29, o.h),
    move(cylY((b.D - 2.5) / 2, 40, { center: true }), 0, 0, o.h),
    ...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, 0)),
  );
  return { node, holes };
}

export function bearingMock(b: BearingSpec): S3 {
  return diff(cyl(b.D / 2, b.B), holeZ(b.d, 50), move(diff(cyl(b.D / 2 - 0.6, 0.4), cyl(b.d / 2 + 0.8, 0.4)), 0, 0, b.B - 0.3));
}

/** Steel rod along Z (base z=0). */
export const rodMock = (d: number, len: number): S3 => cyl(d / 2, len);

// ---------------------------------------------------------------- solid axle housing

export interface AxleHousingGeom {
  rt: number; // tube outer radius
  rp: number; // pumpkin radius
  half: number; // half length to the end face (C-hub / bearing seat end)
  pinionDir: 1 | -1; // input pinion points +X (rear axle) or -X (front axle)
  pinionLen: number;
}

export function axleHousingGeom(axleD: number, bearing: BearingSpec, ringOuterR: number, halfLen: number, pinionDir: 1 | -1): AxleHousingGeom {
  const rt = Math.max(bearing.D / 2 + 2.6, axleD / 2 + 4);
  const rp = Math.max(ringOuterR + 4.5, rt + 6);
  return { rt, rp, half: halfLen, pinionDir, pinionLen: rp + 8 };
}

/**
 * Solid axle housing in vehicle orientation: axle along Y, axle axis at z=0,
 * pinion input along ±X. `steer` adds C-hub tabs at the ends (kingpin along Z).
 * Returns full body; caller splits into halves for printing.
 */
export function axleHousing(g: AxleHousingGeom, o: { axleD: number; bearing: BearingSpec; tol: number; steer: boolean; kingpinOff: number; mounts: S3[] }): S3 {
  const { rt, rp, half } = g;
  const tube = cylY(rt, 2 * half, { center: true });
  const pumpkin = scale(sphere(rp), 0.85, 1, 1);
  const pinionHousing = rotate(cyl(rt * 0.9, g.pinionLen, { r2: rt * 0.75 }), 0, 90 * g.pinionDir, 0);
  const ends: S3[] = [];
  const cuts: S3[] = [];
  for (const s of [-1, 1]) {
    if (o.steer) {
      // C-hub: upper/lower tabs that hold the knuckle on a vertical kingpin at y = s*(half + kingpinOff)
      const ky = s * (half + o.kingpinOff);
      const tabH = 4;
      const gapH = rt * 2 + 2;
      for (const z of [gapH / 2, -gapH / 2 - tabH]) {
        ends.push(move(extrude(rect(rt * 2.2, Math.abs(ky - s * (half - rt)) * 2, rt), tabH), 0, s * (half - rt) + (ky - s * (half - rt)) / 2 * 1, z));
        ends.push(move(cyl(rt * 1.1, tabH), 0, ky, z));
      }
      ends.push(move(cylY(rt + 1.5, 4, { center: true }), 0, s * (half - 2), 0));
      cuts.push(move(holeZ(screwSpec(3).clearance + o.tol, 200), 0, ky, 0));
    } else {
      ends.push(move(cylY(o.bearing.D / 2 + 2.6, o.bearing.B + 2, { center: true }), 0, s * (half - (o.bearing.B + 2) / 2), 0));
      cuts.push(move(cylY((o.bearing.D + o.tol) / 2, o.bearing.B + 0.2, { center: true }), 0, s * (half - (o.bearing.B + 0.2) / 2 + 0.01), 0));
    }
  }
  const body = union(tube, pumpkin, pinionHousing, ...ends, ...o.mounts);
  // internal cavities
  cuts.push(cylY(o.axleD / 2 + 0.8, 2 * half + 40, { center: true }));
  cuts.push(scale(sphere(rp - 2.4), 0.82, 0.92, 1));
  cuts.push(rotate(cyl(o.bearing.D / 2 - 1, g.pinionLen + 2), 0, 90 * g.pinionDir, 0));
  cuts.push(move(rotate(cyl((o.bearing.D + o.tol) / 2, o.bearing.B + 0.3), 0, 90 * g.pinionDir, 0), g.pinionDir * (g.pinionLen - o.bearing.B - 0.29), 0, 0));
  // inner bearings at the pumpkin sides
  for (const s of [-1, 1]) cuts.push(move(cylY((o.bearing.D + o.tol) / 2, o.bearing.B + 0.2, { center: true }), 0, s * (rp * 0.92 - 1), 0));
  // housing screws (through both halves, along Z)
  const screwPts: [number, number][] = [
    [rp * 0.62, rp * 0.62], [-rp * 0.62, rp * 0.62], [rp * 0.62, -rp * 0.62], [-rp * 0.62, -rp * 0.62],
    [0, half * 0.55 + rp * 0.3], [0, -(half * 0.55 + rp * 0.3)],
  ];
  const bosses = screwPts.map(([x, y]) => move(cyl(screwSpec(3).headD / 2 + 1.2, rt * 2 + 1, { center: true }), x, y, 0));
  return diff(union(body, ...bosses.filter((_, i) => i >= 4)), ...cuts, ...screwPts.map(([x, y]) => move(screwClear(3, o.tol), x, y, 0)));
}

/** Split a vehicle-oriented body at z=0 into printable halves (each lying on its split face). */
export function splitHalves(body: S3): { top: S3; bottom: S3 } {
  const big = 2000;
  const top = inter(body, move(box(big, big, big, 'xy'), 0, 0, 0));
  const bottom = inter(body, move(box(big, big, big, 'xy'), 0, 0, -big));
  return { top, bottom: rotate(bottom, 180, 0, 0) };
}

// ---------------------------------------------------------------- center transmission

/**
 * Center transmission: output shaft along X at height 0 (local), motor above
 * the output shaft at center distance `cd`, motor axis along +X pointing
 * forward through the rear wall. Base flange at z = -baseDrop.
 */
export function transmissionCase(o: { cd: number; spurR: number; gearW: number; bearing: BearingSpec; motorFace: { d: number; bossD: number; holeSpacing: number; holeSpacing2: number; screw: number }; tol: number; screw: number; baseDrop: number }): { node: S3; holes: [number, number][]; len: number } {
  const wall = Math.max(o.bearing.B + 2, 5);
  const inner = o.gearW + 8;
  const len = inner + 2 * wall;
  const w = Math.max(o.spurR * 2 + 6, o.motorFace.d + 6, 26);
  const top = o.cd + o.motorFace.d / 2 + 3;
  const bot = -o.baseDrop;
  const shell = move(extrude(rect(len, w, 3), top - bot), 0, 0, bot);
  const cavity = move(box(inner, w - 5, top - bot + 10, true), 0, 0, (top + bot) / 2 + 2.5);
  const flange = move(extrude(rect(len + 22, w, 3), 3), 0, 0, bot);
  const holes: [number, number][] = [[-(len / 2 + 6), 0], [len / 2 + 6, 0]];
  const cuts: S3[] = [cavity];
  for (const s of [-1, 1]) {
    cuts.push(move(cylX((o.bearing.D + o.tol) / 2, o.bearing.B + 0.3, { center: false }), s > 0 ? len / 2 - o.bearing.B - 0.29 : -len / 2 - 0.01, 0, 0));
  }
  cuts.push(cylX((o.bearing.D - 2.5) / 2, len + 20, { center: true }));
  // motor face on the rear wall (x = -len/2), motor sits behind (x < -len/2)
  cuts.push(move(cylX((o.motorFace.bossD + 1) / 2, wall * 3, { center: true }), -len / 2, 0, o.cd));
  for (const [sp, a] of [[o.motorFace.holeSpacing, 90], [o.motorFace.holeSpacing2, 0]] as const) {
    if (sp <= 0) continue;
    for (const s of [-1, 1]) {
      const rad = (a * Math.PI) / 180;
      cuts.push(move(cylX((screwSpec(o.motorFace.screw).clearance + o.tol) / 2, wall * 3, { center: true }), -len / 2, (s * sp * Math.cos(rad)) / 2, o.cd + (s * sp * Math.sin(rad)) / 2));
    }
  }
  cuts.push(...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, bot)));
  return { node: diff(union(shell, flange), ...cuts), holes, len };
}

/** Lid for the transmission (top cover over the gears) — simple plate. */
export function transmissionLid(len: number, w: number): S3 {
  return extrude(rect(len, w, 3), 2);
}

// ---------------------------------------------------------------- driveshaft

/** Driveshaft between two points along local Z (length L), with U-joint yokes. Printed or bought. */
export function driveshaft(L: number, d: number): S3 {
  const yoke = (z: number, flip: boolean) => {
    const y = union(cyl(d * 0.9, 3), move(box(d * 1.8, 2.2, d * 1.6, 'xy'), 0, d * 0.65, 3), move(box(d * 1.8, 2.2, d * 1.6, 'xy'), 0, -d * 0.65, 3));
    const cross = move(union(cylX(d * 0.28, d * 1.9, { center: true }), cylY(d * 0.28, d * 1.9, { center: true })), 0, 0, 3 + d * 0.9);
    const part = union(y, cross);
    return flip ? move(rotate(part, 180, 0, 0), 0, 0, z) : move(part, 0, 0, z);
  };
  const tubeLen = Math.max(4, L - 2 * (3 + d * 1.6));
  const tube = move(cyl(d / 2, tubeLen), 0, 0, 3 + d * 1.6);
  return union(yoke(0, false), tube, yoke(L, true));
}

/** Printed telescopic shaft pair: hex tube + hex rod. Both along Z, base z=0. */
export function printedShaftPair(L: number, af: number, tol: number): { tube: S3; rod: S3 } {
  const tubeLen = L * 0.58;
  const rodLen = L * 0.62;
  const tube = diff(union(cyl(af * 0.85, tubeLen), cyl(af * 1.1, 6)), move(hexPrism(af + tol + 0.2, tubeLen), 0, 0, 3), holeZ(3.2));
  const rod = union(hexPrism(af, rodLen), cyl(af * 1.1, 6));
  return { tube, rod: diff(rod, move(rotate(cyl(1.6, af * 3, { center: true }), 90, 0, 0), 0, 0, 3)) };
}

export { gearOuterR, gearPitchR };
