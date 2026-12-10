/**
 * Drivetrain parts: gears, bearing blocks, axles, solid axle housings,
 * differential, center transmission, driveshafts.
 */
import type { S3 } from '../cad/csg';
import { box, cyl, cylX, cylY, diff, extrude, inter, move, poly, rect, rotate, sphere, union, scale } from '../cad/csg';
import { Tf } from '../cad/transform';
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
  const back = o.hubLen ? move(cyl(Math.max(o.bore / 2 + 2, gearOuterR(o.m, o.z) * 0.45), o.hubLen), 0, 0, -o.hubLen) : undefined;
  return diff(back ? union(g, back) : g, holeZ(o.bore, 400));
}

/** Pillow block: base flange + upright carrying a bearing, axle along Y at height h. Base on z=0. */
/**
 * Pillow block for a shaft bearing, drawn as a side profile (base + upright +
 * gussets) extruded along the shaft. It prints lying on that profile: the
 * axle load runs along the layers, the bearing seat prints as a round vertical
 * hole and nothing needs supports. `node` is in print orientation; `toBlock`
 * maps it to the block frame (base on z=0, shaft along Y at height h, seat on
 * the +Y face); `holes` are the base screw positions in that frame.
 */
/**
 * Pillow block printed on its side. With `clamp` it holds a dead axle of
 * diameter `clamp` instead of a bearing: a snug bore and an M3 set screw from the top.
 */
export function bearingBlock(b: BearingSpec, o: { h: number; tol: number; screw: number; span?: number; clamp?: number }): { node: S3; toBlock: Tf; holes: [number, number][]; t: number } {
  const sc = screwSpec(o.screw);
  const t = o.clamp ? Math.max(8, sc.headD + 3) : Math.max(b.B + 3, sc.headD + 3);
  const ro = o.clamp ? o.clamp / 2 + 5 : b.D / 2 + 3;
  const span = o.span ?? Math.max(ro * 2 + sc.headD + 4, 24);
  const baseT = 4;
  const g = Math.min(6, Math.max(2, o.h - ro - baseT)); // gusset size
  const half = span / 2 + sc.headD / 2 + 2.5;
  const profile = poly([
    [-half, 0], [half, 0], [half, baseT], [ro + g, baseT], [ro, baseT + g], [ro, o.h],
    [-ro, o.h], [-ro, baseT + g], [-ro - g, baseT], [-half, baseT],
  ]);
  const body = union(extrude(profile, t), move(cyl(ro, t), 0, o.h, 0));
  const holes: [number, number][] = [[-span / 2, 0], [span / 2, 0]];
  const seat = o.clamp
    ? [move(holeZ(o.clamp + o.tol * 0.5, 200), 0, o.h, 0), move(cylY(screwSpec(3).tap / 2, ro + 1), 0, o.h, t / 2)]
    : [move(cyl((b.D + o.tol) / 2, b.B + 0.3), 0, o.h, -0.01), move(holeZ(b.D - 2.5, 200), 0, o.h, 0)];
  const node = diff(
    body,
    ...seat,
    ...holes.map(([x]) => move(cylY((sc.clearance + o.tol) / 2, 40, { center: true }), x, 0, t / 2)),
  );
  return { node, toBlock: Tf.of().rot(90, 0, 0).move(0, t / 2, 0), holes, t };
}

export function bearingMock(b: BearingSpec): S3 {
  return diff(cyl(b.D / 2, b.B), holeZ(b.d, 50), move(diff(cyl(b.D / 2 - 0.6, 0.4), cyl(b.d / 2 + 0.8, 0.4)), 0, 0, b.B - 0.3));
}

/** Bought drive joint (U-joint / CVD) for `d` shafts: a ball centred on the origin. */
export const jointMock = (d: number): S3 => sphere(jointRadius(d));
export const jointRadius = (d: number): number => d / 2 + 2.5;

/** Steel rod along Z (base z=0). */
export const rodMock = (d: number, len: number): S3 => cyl(d / 2, len);

// ---------------------------------------------------------------- solid axle housing

export interface AxleHousingGeom {
  rt: number; // tube outer radius
  rp: number; // pumpkin radius
  ringR: number; // ring gear outer radius
  half: number; // half length to the end face (C-hub / bearing seat end)
  pinionDir: 1 | -1; // input pinion points +X (rear axle) or -X (front axle)
  pinionLen: number;
  /** input bevel pinion: outer radius (teeth or hub), gear face centre-side end and hub end, from the axle axis */
  pin: { r: number; x0: number; x1: number };
}

/** Bevel pinion position: its outer face (hub side) `at` from the ring axis. */
export function pinionAt(m: number, ring: number): number {
  return (m * ring) / 2 * 0.55 + 4;
}

export function axleHousingGeom(axleD: number, bearing: BearingSpec, ringOuterR: number, halfLen: number, pinionDir: 1 | -1, pinion: { m: number; ring: number; z: number; face: number; hubLen: number; bore: number }): AxleHousingGeom {
  const rt = Math.max(bearing.D / 2 + 2.6, axleD / 2 + 4);
  const rp = Math.max(ringOuterR + 4.5, rt + 6);
  const at = pinionAt(pinion.m, pinion.ring);
  const pin = { r: Math.max(gearOuterR(pinion.m, pinion.z), pinion.bore / 2 + 2, gearOuterR(pinion.m, pinion.z) * 0.45), x0: at - pinion.face, x1: at + pinion.hubLen };
  return { rt, rp, ringR: ringOuterR, half: halfLen, pinionDir, pinionLen: Math.max(rp + 8, pin.x1 + bearing.B + 3), pin };
}

/**
 * Solid axle housing in vehicle orientation: axle along Y, axle axis at z=0,
 * pinion input along ±X. `steer` adds C-hub tabs at the ends (kingpin along Z).
 * Returns full body; caller splits into halves for printing.
 */
export function axleHousing(g: AxleHousingGeom, o: { axleD: number; bearing: BearingSpec; tol: number; steer: boolean; kingpinOff: number; mounts: S3[]; gap?: number }): S3 {
  const { rt, rp, half } = g;
  const tube = cylY(rt, 2 * half, { center: true });
  // squashed along X, but never tighter than the ring gear plus a wall
  const sx = Math.min(1, Math.max(0.85, (g.ringR + 3.4) / rp));
  const pumpkin = scale(sphere(rp), sx, 1, 1);
  const pr = Math.max(rt * 0.9, g.pin.r + 3);
  const pinionHousing = rotate(cyl(pr, g.pinionLen, { r2: Math.max(rt * 0.75, o.bearing.D / 2 + 2) }), 0, 90 * g.pinionDir, 0);
  const ends: S3[] = [];
  const cuts: S3[] = [];
  for (const s of [-1, 1]) {
    if (o.steer) {
      // C-hub: upper/lower tabs that hold the knuckle on a vertical kingpin at y = s*(half + kingpinOff)
      const ky = s * (half + o.kingpinOff);
      const tabH = 4;
      const gapH = o.gap ?? rt * 2 + 2;
      // the C: an upright on the tube end carries the upper and lower tabs out to the
      // kingpin. It stands on the front side only: the steering arm swings behind it.
      const y0 = s * (half - 6);
      const ux = rt * 1.1 - 0.5;
      ends.push(move(box(ux, 6, gapH + 2 * tabH, true), 0.5 + ux / 2, s * (half - 3), 0));
      for (const z of [gapH / 2, -gapH / 2 - tabH]) {
        ends.push(move(extrude(rect(rt * 2.2, Math.abs(ky - y0), rt), tabH), 0, (y0 + ky) / 2, z));
        ends.push(move(cyl(rt * 1.1, tabH), 0, ky, z));
      }
      cuts.push(move(holeZ(screwSpec(3).clearance + o.tol, 200), 0, ky, 0));
    } else {
      ends.push(move(cylY(o.bearing.D / 2 + 2.6, o.bearing.B + 2, { center: true }), 0, s * (half - (o.bearing.B + 2) / 2), 0));
      cuts.push(move(cylY((o.bearing.D + o.tol) / 2, o.bearing.B + 0.2, { center: true }), 0, s * (half - (o.bearing.B + 0.2) / 2 + 0.01), 0));
    }
  }
  const body = union(tube, pumpkin, pinionHousing, ...ends, ...o.mounts);
  // internal cavities
  cuts.push(cylY(o.axleD / 2 + 0.8, 2 * half + 40, { center: true }));
  cuts.push(scale(sphere(rp - 2.4), Math.min(1, Math.max(0.82, (g.ringR + 1) / (rp - 2.4))), 0.92, 1));
  cuts.push(rotate(cyl(o.bearing.D / 2 - 1, g.pinionLen + 2), 0, 90 * g.pinionDir, 0));
  // chamber for the bevel pinion and its hub
  cuts.push(move(rotate(cyl(g.pin.r + 1, g.pin.x1 - g.pin.x0 + 2), 0, 90 * g.pinionDir, 0), g.pinionDir * (g.pin.x0 - 1), 0, 0));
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

/**
 * Gear guard under the tray for a spur that hangs below it: a cup open toward
 * the tray, clamped by the transmission flange screws at x = ±(len/2 + 6).
 * Vehicle frame: top face (against the tray underside) at z=0. Printed rim
 * down (`node` is already flipped): the floor bridges the cavity.
 */
export function transmissionSump(o: { len: number; inner: number; w: number; depth: number; screw: number; tol: number }): { node: S3; toVehicle: Tf } {
  const H = o.depth + 2;
  const cup = move(box(o.inner + 6, o.w, H, 'xy'), 0, 0, -H);
  const flange = move(box(o.len + 22, o.w, 3, 'xy'), 0, 0, -3);
  const node = diff(
    union(cup, flange),
    move(box(o.inner, o.w - 5, o.depth + 1, 'xy'), 0, 0, -o.depth),
    ...[-1, 1].map((s) => move(screwClear(o.screw, o.tol, 20), s * (o.len / 2 + 6), 0, -10)),
  );
  return { node: rotate(node, 180, 0, 0), toVehicle: Tf.of().rot(180, 0, 0) };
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

// ---------------------------------------------------------------- printed universal joints

/**
 * Printed universal joint for a `d` shaft: two yokes (pairs of ears with a pin
 * hole) and a square block between them. The two steel pins sit `off` apart
 * along the shaft so they never cross; every part prints standing as modelled
 * (ears up, pin holes horizontal), no supports.
 */
export interface UJoint {
  d: number;
  pin: number; // steel pin (or M2 screw) diameter
  bs: number; // block side
  off: number; // pin axes apart along the shaft
  blockL: number; // block length along the shaft
  gap: number; // between the ears of one yoke
  earT: number;
  earW: number;
  e: number; // ear base to its pin (room for the block to swing)
  rb: number; // envelope radius of the ears
  hubR: number;
  hubL: number;
  pinL: number;
}

export function uJoint(d: number): UJoint {
  const pin = d < 4 ? 1.5 : 2;
  const bs = pin + 4;
  const off = pin + 1.4;
  const blockL = off + pin + 3;
  const gap = bs + 0.6;
  const earT = 2.2;
  const earW = bs;
  const rb = Math.hypot(gap / 2 + earT, earW / 2);
  return {
    d, pin, bs, off, blockL, gap, earT, earW, rb,
    e: Math.hypot((blockL - off) / 2, bs / 2) + 0.6,
    hubR: Math.max(d / 2 + 2.4, rb),
    hubL: Math.max(7, d * 1.4),
    pinL: Math.floor(gap + 2 * earT - 0.4),
  };
}

/** Ears standing on z=0 (normal Y), round tops, pin at z=e; and the pin-hole cut. */
function ujEars(u: UJoint, tol: number): { ears: S3; hole: S3 } {
  const ear = (y0: number) => move(union(box(u.earW, u.earT, u.e, 'x'), move(cylY(u.earW / 2, u.earT), 0, 0, u.e)), 0, y0, 0);
  return {
    ears: union(ear(u.gap / 2), ear(-u.gap / 2 - u.earT)),
    hole: move(cylY((u.pin + tol) / 2, u.gap + 2 * u.earT + 2, { center: true }), 0, 0, u.e),
  };
}

/** Yoke on a steel shaft: hub with the bore and an M3 set screw, ears on top. Pin at z = `pinZ`. */
export function ujShaftYoke(u: UJoint, tol: number): { node: S3; pinZ: number } {
  const { ears, hole } = ujEars(u, tol);
  const node = diff(
    union(cyl(u.hubR, u.hubL), move(ears, 0, 0, u.hubL)),
    holeZ(u.d + tol, 2 * u.hubL + 1),
    move(cylX(screwSpec(3).tap / 2, u.hubR + 1), 0, 0, u.hubL / 2),
    move(hole, 0, 0, u.hubL),
  );
  return { node, pinZ: u.hubL + u.e };
}

/** Joint block, z ∈ [0, blockL]: pin hole along Y below the middle, along X above it (pins press in). */
export function ujBlock(u: UJoint): S3 {
  const zc = u.blockL / 2;
  return diff(
    box(u.bs, u.bs, u.blockL, 'xy'),
    move(cylY((u.pin + 0.1) / 2, u.bs + 2, { center: true }), 0, 0, zc - u.off / 2),
    move(cylX((u.pin + 0.1) / 2, u.bs + 2, { center: true }), 0, 0, zc + u.off / 2),
  );
}

/**
 * Telescopic middle shaft: a tube with a hex bore open at the bottom and a hex
 * rod, each ending in a 45° cone and a yoke at the top. Printed standing as
 * modelled. `tubePinZ` / `rodPinZ`: pin height above the part's bottom.
 */
export function ujMiddle(u: UJoint, o: { tubeLen: number; rodLen: number; af: number; tol: number }): { tube: S3; rod: S3; tubePinZ: number; rodPinZ: number; afT: number } {
  const { ears, hole } = ujEars(u, o.tol);
  const afT = o.af + 3.6 + o.tol;
  const head = (z: number, rIn: number) => {
    const cone = Math.max(0.6, u.rb - rIn);
    return { node: union(move(cyl(rIn, cone, { r2: u.rb }), 0, 0, z), move(cyl(u.rb, 1.5), 0, 0, z + cone), move(ears, 0, 0, z + cone + 1.5)), pin: z + cone + 1.5 + u.e, holeAt: z + cone + 1.5 };
  };
  const ht = head(o.tubeLen, afT / 2);
  const hr = head(o.rodLen, o.af / 2);
  // the bore ends in a 45° cone (no flat ceiling to bridge)
  const boreR = (o.af + o.tol + 0.2) / Math.sqrt(3);
  const tube = diff(union(hexPrism(afT, o.tubeLen), ht.node), move(hexPrism(o.af + o.tol + 0.2, o.tubeLen - 2), 0, 0, -0.01), move(cyl(boreR, boreR, { r2: 0.05 }), 0, 0, o.tubeLen - 2.02), move(hole, 0, 0, ht.holeAt));
  const rod = diff(union(hexPrism(o.af, o.rodLen), hr.node), move(hole, 0, 0, hr.holeAt));
  return { tube, rod, tubePinZ: ht.pin, rodPinZ: hr.pin, afT };
}

/** Heads (cone + collar + ears to the pin) of the middle shaft parts: length past the hex body. */
export function ujHeadLen(u: UJoint, rIn: number): number {
  return Math.max(0.6, u.rb - rIn) + 1.5 + u.e;
}

export { gearOuterR, gearPitchR };
