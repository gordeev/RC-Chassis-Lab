/**
 * Drivetrain parts: gears, bearing blocks, axles, solid axle housings,
 * differential, center transmission, driveshafts.
 */
import type { S3 } from '../cad/csg';
import { box, cyl, cylX, cylY, diff, extrude, inter, move, poly, rect, rotate, sphere, union, scale } from '../cad/csg';
import { boundsOf } from '../cad/bounds';
import { Tf } from '../cad/transform';
import { ensureCCW, gearOuterR, gearPitchR, involuteGear } from '../cad/profiles';
import { bearingForShaft, screwSpec } from '../model/catalog/hardware';
import type { BearingSpec } from '../model/catalog/types';
import { countersink, holeZ, screwClear, screwTap, nutTrap, hexPrism } from './common';

/**
 * The hub of a printed gear with a set screw: the nut drops into a slot from the hub's end, `r0` from the axis, and
 * pushes against the wall outside it as the screw is driven onto the shaft.
 */
export function grubHub(bore: number): { r0: number; slot: number; hubD: number } {
  const [r0, slot] = [bore / 2 + 1.2, screwSpec(3).nutH + 0.4];
  return { r0, slot, hubD: 2 * (r0 + slot + 1.6) };
}

/** Spur gear, axis Z, base z=0. Bore with optional set-screw boss and D-flat. */
export function spurGear(o: { m: number; z: number; width: number; bore: number; hubD?: number; hubLen?: number; setScrew?: boolean; dFlat?: boolean; /** double-D bore: across the flats */ flats?: number; lighten?: boolean }): S3 {
  const body = extrude(involuteGear(o.m, o.z, { backlash: 0.08 * o.m + 0.05 }), o.width);
  const parts: S3[] = [body];
  const hubD = o.hubD ?? (o.setScrew ? grubHub(o.bore).hubD : Math.max(o.bore + 6, o.bore * 2.2));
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
  if (o.flats) bore = inter(bore, box(o.bore + 1, o.flats, 400, true));
  if (o.dFlat) bore = inter(bore, move(box(o.bore, o.bore * 2, 400, true), -o.bore * 0.1, 0, 0));
  cuts.push(bore);
  if (o.setScrew && hubLen > 0) {
    const { r0, slot } = grubHub(o.bore);
    const { clearance, nutAF } = screwSpec(3);
    const at = o.width + hubLen / 2;
    const deep = nutAF / Math.sqrt(3) + 0.15;
    cuts.push(move(rotate(cyl(clearance / 2, hubD), 0, 90, 0), 0, 0, at), move(box(slot, nutAF + 0.35, deep + hubLen, 'y'), r0, 0, at - deep));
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
export function bearingBlock(b: BearingSpec, o: { h: number; tol: number; screw: number; span?: number; clamp?: number }): { node: S3; toBlock: Tf; holes: [number, number][]; t: number; baseT: number } {
  const sc = screwSpec(o.screw);
  const t = o.clamp ? Math.max(8, sc.headD + 3) : Math.max(b.B + 3, sc.headD + 3);
  const ro = o.clamp ? o.clamp / 2 + 5 : b.D / 2 + 3;
  const span = o.span ?? Math.max(2 * (ro + 2) + sc.headD + 1, 24);
  const baseT = 4;
  // gusset size: it stops short of the base screws' heads
  const g = Math.max(0, Math.min(6, Math.max(2, o.h - ro - baseT), span / 2 - sc.headD / 2 - 0.5 - ro));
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
  return { node, toBlock: Tf.of().rot(90, 0, 0).move(0, t / 2, 0), holes, t, baseT };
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
  /** the C-hub's pad starts this far in front of the axle (default: just past the shock eyes and leaf pads) */
  hubX?: number;
  /** the C-hub's arm to the kingpin starts this far out behind the pad (default: just past the tube end) */
  hubArmY?: number;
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

/** The housing's ball round the diff is squashed along X by this much, but never tighter than the ring gear plus a wall. */
export const pumpkinSquash = (g: AxleHousingGeom): number => Math.min(1, Math.max(0.85, (g.ringR + 3.4) / g.rp));

/** Height of the ball round the diff over the axle centre at (x, y); 0 beside it. */
export function pumpkinTop(g: AxleHousingGeom, x: number, y: number): number {
  return Math.sqrt(Math.max(0, g.rp ** 2 - (x / pumpkinSquash(g)) ** 2 - y ** 2));
}

/**
 * Solid axle housing in vehicle orientation: axle along Y, axle axis at z=0,
 * pinion input along ±X. `steer` adds C-hub tabs at the ends (kingpin along Z).
 * Returns full body; caller splits into halves for printing.
 */
/**
 * C-hub of a steered solid axle, left side (mirror in Y for the right): two flat
 * plates (`cHubPlate`, the same part four times) above and below the knuckle,
 * screwed onto a pad on the front of the tube end. The pad is the upright of the
 * C; the plates print flat, the pad is a plain wall of the housing halves.
 */
export interface CHubGeom {
  ky: number; // kingpin y
  gapH: number; // between the plates
  tabH: number; // plate thickness
  half: number; // tube end
  padX0: number; // pad / wide part of the plate: in front of the tube, x ∈ [padX0, padX1]
  padX1: number;
  padY0: number; // pad inboard end (the pad ends at the tube end)
  wideY1: number; // the plate's wide part runs this far past the tube end
  armX: number; // the plate arm to the kingpin: x ∈ [-armX, armX]
  armY: number; // where it starts behind the pad
  screws: [number, number][]; // (x, y) of the plate screws, along Z into the pad
}

export function cHubGeom(g: AxleHousingGeom, kingpinOff: number, gapH: number): CHubGeom {
  const { rt, half } = g;
  // the wide part keeps in front of x = 5 (shock eyes and leaf pads sit over the tube centre line)
  const padX0 = g.hubX ?? 5.2;
  const padX1 = padX0 + Math.max(rt + 3.8, 5.2 + screwSpec(3).cskD + 0.8); // room for two countersunk heads side by side
  return {
    ky: half + kingpinOff, gapH, tabH: 4, half, padX0, padX1, padY0: half - 4, wideY1: half + 3.5, armX: rt * 1.1, armY: Math.max(half + 0.5, g.hubArmY ?? 0),
    screws: [[padX0 + 2.6, half - 1.8], [padX1 - 2.6, half - 1.8]],
  };
}

/** One C-hub plate, flat on the bed as printed (z ∈ [0, tabH]); vehicle XY of the left side. */
export function cHubPlate(cg: CHubGeom, o: { tol: number }): S3 {
  const outline = poly(ensureCCW([
    [cg.padX0, cg.padY0], [cg.padX1, cg.padY0], [cg.padX1, cg.wideY1], [cg.armX, cg.ky], [-cg.armX, cg.ky],
    [-cg.armX, cg.armY], [cg.padX0, cg.armY],
  ]));
  return diff(
    union(extrude(outline, cg.tabH), move(cyl(cg.armX, cg.tabH), 0, cg.ky, 0)),
    move(holeZ(screwSpec(3).clearance + o.tol, 50), 0, cg.ky, 0),
    // heads flush on the outer face; the same plate lies either side out
    ...cg.screws.flatMap(([x, y]) => [move(countersink(3, o.tol, cg.tabH), x, y, 0), move(rotate(countersink(3, o.tol, 0), 180, 0, 0), x, y, 0)]),
  );
}

/** Placements of the four plates (vehicle frame, axle centre at the origin). */
export function cHubPlatePlaces(cg: CHubGeom): Tf[] {
  const up = cg.gapH / 2;
  return [
    Tf.of().move(0, 0, up),
    Tf.of().move(0, 0, -up - cg.tabH),
    Tf.of().rot(180, 0, 0).move(0, 0, up + cg.tabH),
    Tf.of().rot(180, 0, 0).move(0, 0, -up),
  ];
}

/**
 * Bore along Y (or X) with 45° tips up and down: both housing halves print split
 * face down, so every bore roof rises at 45° in either half.
 */
function boreTipped(r: number, len: number, axis: 'y' | 'x' = 'y'): S3 {
  const tips = inter(rotate(box(2 * r, 2 * r, len, true), 0, 0, 45), box(2 * r, 4 * r, len, true));
  // built along Z with the tips along local Y ('y': turns to vehicle Z) or local X ('x': turns to vehicle Z)
  const c = cyl(r, len, { center: true });
  return axis === 'y' ? rotate(union(c, tips), 90, 0, 0) : rotate(union(c, rotate(tips, 0, 0, 90)), 0, 90, 0);
}

/** Ears that hold the halves of an axle housing together: their top, where the screw's head sits, and their bottom, where its nut goes in. */
export const HOUSING_EAR = { top: 4, low: 6.4 };
const earR = (): number => screwSpec(3).headD / 2 + 1.1;

/**
 * Screws through both halves of an axle housing (x, y), each in an ear on the split plane: round the pumpkin and
 * near the tubes' ends, beside the shaft, clear of the `mounts` that grow from the housing and of what else is to
 * have its room there (`keep`: the steering servo, the way of the links' pins).
 */
export function housingScrews(g: AxleHousingGeom, o: { steer: boolean; mounts: S3[]; keep?: S3[] }): [number, number][] {
  const { rt, rp, half } = g;
  const free = screwSpec(3).headD / 2 + 0.35; // round the head and the nut's pocket
  const boxes = [...o.mounts, ...(o.keep ?? [])].flatMap((n) => boundsOf(n) ?? []).filter(({ lo, hi }) => hi[2] > HOUSING_EAR.top || lo[2] < -HOUSING_EAR.low);
  const clear = (x: number, y: number) => boxes.every(({ lo, hi }) => Math.hypot(Math.max(lo[0] - x, 0, x - hi[0]), Math.max(lo[1] - y, 0, y - hi[1])) >= free);
  const out: [number, number][] = [];
  const d = rp + free + 0.3;
  for (const sx of [1, -1]) for (const sy of [1, -1]) {
    const at = [45, 50, 40, 55, 35, 60, 30].map((deg): [number, number] => [sx * d * Math.cos((deg * Math.PI) / 180), sy * d * Math.sin((deg * Math.PI) / 180)]).find(([x, y]) => clear(x, y));
    if (at) out.push(at);
  }
  // a steered axle's tube ends in the C-hub's pad, a rigid one's in a bearing seat
  const end = half - (o.steer ? 4.5 : 0.5) - earR();
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (let y = end; y > d * 0.8 + 2 * earR(); y--) {
    if (!clear(sx * (rt + 3.6), sy * y)) continue;
    out.push([sx * (rt + 3.6), sy * y]);
    break;
  }
  return out;
}

export function axleHousing(g: AxleHousingGeom, o: { axleD: number; bearing: BearingSpec; tol: number; steer: boolean; kingpinOff: number; mounts: S3[]; keep?: S3[]; mountCuts?: S3[]; gap?: number }): S3 {
  const { rt, rp, half } = g;
  const tube = cylY(rt, 2 * half, { center: true });
  const pumpkin = scale(sphere(rp), pumpkinSquash(g), 1, 1);
  const pr = Math.max(rt * 0.9, g.pin.r + 3);
  const pinionHousing = rotate(cyl(pr, g.pinionLen, { r2: Math.max(rt * 0.75, o.bearing.D / 2 + 2) }), 0, 90 * g.pinionDir, 0);
  const ends: S3[] = [];
  const cuts: S3[] = [...(o.mountCuts ?? [])];
  for (const s of [-1, 1]) {
    if (o.steer) {
      // pad on the front of the tube end (the C's upright): the C-hub plates screw onto its top and bottom
      const cg = cHubGeom(g, o.kingpinOff, o.gap ?? rt * 2 + 2);
      // the pad starts inside the tube front so it fuses with it
      const px0 = Math.min(cg.padX0, rt - 1.5);
      ends.push(move(box(cg.padX1 - px0, cg.half - cg.padY0, cg.gapH, 'x'), (px0 + cg.padX1) / 2, s > 0 ? cg.padY0 : -cg.half, -cg.gapH / 2));
      for (const [x, y] of cg.screws) for (const z of [cg.gapH / 2, -cg.gapH / 2]) cuts.push(move(screwTap(3, 14), x, s * y, z));
    } else {
      ends.push(move(cylY(o.bearing.D / 2 + 2.6, o.bearing.B + 2, { center: true }), 0, s * (half - (o.bearing.B + 2) / 2), 0));
      cuts.push(move(boreTipped((o.bearing.D + o.tol) / 2, o.bearing.B + 0.2), 0, s * (half - (o.bearing.B + 0.2) / 2 + 0.01), 0));
    }
  }
  const body = union(tube, pumpkin, pinionHousing, ...ends, ...o.mounts);
  // internal cavities
  // every bore and cavity has 45° tips up and down: the halves print split face down
  cuts.push(boreTipped(o.axleD / 2 + 0.8, 2 * half + 40));
  // ring-gear cavity: a sphere whose dome above the 45° latitude becomes a 45° cone, cut flat 2 mm under the shell
  const rc = rp - 2.4;
  const domeH = Math.min(rc * Math.SQRT2 - rc / Math.SQRT2, rp - 2 - rc / Math.SQRT2);
  const cone = (sgn: number) => move(cyl(rc / Math.SQRT2, domeH, { r2: rc / Math.SQRT2 - domeH }), 0, 0, sgn > 0 ? rc / Math.SQRT2 : -rc / Math.SQRT2 - domeH);
  const coneDown = move(cyl(rc / Math.SQRT2 - domeH, domeH, { r2: rc / Math.SQRT2 }), 0, 0, -rc / Math.SQRT2 - domeH);
  cuts.push(scale(union(sphere(rc), cone(1), coneDown), Math.min(1, Math.max(0.82, (g.ringR + 1) / rc)), 0.92, 1));
  const toPin = (n: S3, at: number) => move(rotate(n, 0, 0, g.pinionDir > 0 ? 0 : 180), g.pinionDir * at, 0, 0);
  cuts.push(toPin(boreTipped(o.bearing.D / 2 - 1, g.pinionLen + 2, 'x'), (g.pinionLen + 2) / 2));
  // chamber for the bevel pinion and its hub
  cuts.push(toPin(boreTipped(g.pin.r + 1, g.pin.x1 - g.pin.x0 + 2, 'x'), g.pin.x0 - 1 + (g.pin.x1 - g.pin.x0 + 2) / 2));
  cuts.push(toPin(boreTipped((o.bearing.D + o.tol) / 2, o.bearing.B + 0.3, 'x'), g.pinionLen - o.bearing.B - 0.29 + (o.bearing.B + 0.3) / 2));
  // inner bearings at the pumpkin sides
  for (const s of [-1, 1]) cuts.push(move(boreTipped((o.bearing.D + o.tol) / 2, o.bearing.B + 0.2), 0, s * (rp * 0.92 - 1), 0));
  // the halves' screws, along Z: heads on top of the ears, nuts in pockets under them
  const H = HOUSING_EAR.top + HOUSING_EAR.low;
  const r = earR();
  const ears = housingScrews(g, o).map(([x, y]) => {
    const [px, py] = Math.abs(x) < rt + 4 && Math.abs(y) > rp ? [0, y] : [0, 0];
    const len = Math.hypot(x - px, y - py);
    const turn = (Math.atan2(y - py, x - px) * 180) / Math.PI;
    cuts.push(
      move(screwClear(3, o.tol), x, y, 0),
      move(cyl(screwSpec(3).headD / 2 + 0.3, screwSpec(3).headH + 1), x, y, HOUSING_EAR.top),
      move(nutTrap(3, o.tol, 0), x, y, -HOUSING_EAR.low - 0.01),
    );
    return move(union(move(rotate(box(len, 2 * r, H, 'y'), 0, 0, turn), px, py, 0), move(cyl(r, H), x, y, 0)), 0, 0, -HOUSING_EAR.low);
  });
  return diff(union(body, ...ears), ...cuts);
}

/** Split a vehicle-oriented body at z=0 into printable halves (each lying on its split face). */
export function splitHalves(body: S3): { top: S3; bottom: S3 } {
  const big = 2000;
  const top = inter(body, move(box(big, big, big, 'xy'), 0, 0, 0));
  const bottom = inter(body, move(box(big, big, big, 'xy'), 0, 0, -big));
  return { top, bottom: rotate(bottom, 180, 0, 0) };
}

// ---------------------------------------------------------------- center transmission

export interface MotorFace { d: number; bossD: number; holeSpacing: number; holeSpacing2: number; screw: number }

/** Motor screw axes in the wall plane (y, z) for a motor whose axis is at (0, cd). */
export function motorScrewPoints(f: MotorFace, cd: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [sp, a] of [[f.holeSpacing, 90], [f.holeSpacing2, 0]] as const) {
    if (sp <= 0) continue;
    for (const s of [-1, 1]) {
      const rad = (a * Math.PI) / 180;
      out.push([(s * sp * Math.cos(rad)) / 2, cd + (s * sp * Math.sin(rad)) / 2]);
    }
  }
  return out;
}

/** Radius of the screwdriver / screw-head hole in the front wall, coaxial with a motor screw. */
export const motorScrewAccessR = (screw: number): number => Math.max(screwSpec(screw).cskD + 0.8, 4.6) / 2; // (a small screw's driver is thicker than its head)

/** Default case width: the spur, the motor can, or 26 mm. */
export const transmissionWidth = (spurR: number, motorD: number): number => Math.max(spurR * 2 + 6, motorD + 6, 26);

/** Idler shaft of the centre transmission: Ø3 steel in two wall bearings, the gear pressed on. */
export const IDLER_SHAFT = 3;
const IDLER_HUB_D = 8;

/** Idler gear between pinion and spur; (y, z) in the wall plane, output shaft at (0, 0). */
export interface TransIdler { teeth: number; y: number; z: number; shaftD: number; hubD: number; bearing: BearingSpec }

/**
 * Where the motor sits over the output shaft of the centre transmission.
 * Pinion and spur alone put it `m·(pinion + spur)/2` above; when that is less than
 * `minCd` (the can would hit what runs under it) an idler goes between them —
 * same ratio, only the output turns the other way. The idler is the fewest teeth
 * that lift the motor to `minCd`; for that count the narrowest case (from the default
 * width up to `maxW`), then the lowest motor. Its shaft holes keep clear of the motor
 * boss, the motor screws and their access holes in the front wall, and the output
 * bearing seats. null idler = two gears (enough, or no idler fits: `cd` is then the direct distance).
 */
export function transmissionLayout(o: { m: number; pinion: number; spur: number; minCd: number; motorFace: MotorFace; bearing: BearingSpec; tol: number; maxW: number; hubR: { pinion: number; spur: number } }): { cd: number; w: number; idler: TransIdler | null } {
  const direct = gearPitchR(o.m, o.pinion) + gearPitchR(o.m, o.spur);
  const pinR = gearOuterR(o.m, o.pinion);
  const spurR = gearOuterR(o.m, o.spur);
  const w0 = transmissionWidth(spurR, o.motorFace.d);
  if (direct >= o.minCd - 1e-9) return { cd: direct, w: w0, idler: null };
  const bi = bearingForShaft(IDLER_SHAFT);
  const rI = (bi.D + o.tol) / 2; // idler bearing seat
  const hubI = IDLER_HUB_D / 2;
  const web = 1; // plastic left between two holes
  const rBoss = (o.motorFace.bossD + 1) / 2;
  const access = motorScrewAccessR(o.motorFace.screw);
  const seatOut = (o.bearing.D + o.tol) / 2;
  // the motor axis: high enough, and the pinion now turns free of the spur
  const cdLo = Math.max(o.minCd, pinR + spurR + 0.5, o.hubR.pinion + o.hubR.spur + 0.5);
  for (let zi = 12; zi <= 200; zi++) {
    const rOut = Math.max(gearOuterR(o.m, zi), hubI);
    if (rOut + 0.6 > (Math.max(w0, o.maxW) - 5) / 2) break;
    const a = gearPitchR(o.m, zi) + gearPitchR(o.m, o.spur); // idler - output
    const b = gearPitchR(o.m, zi) + gearPitchR(o.m, o.pinion); // idler - motor
    // rear wall: the idler seat beside the motor boss hole; hubs (they share one slab) apart
    if (b < rBoss + rI + web || b < o.hubR.pinion + hubI + 0.5) continue;
    if (a < seatOut + rI + web || a < o.hubR.spur + hubI + 0.5) continue;
    const lo = Math.max(cdLo, Math.abs(a - b) + 1e-6);
    if (lo > a + b) continue;
    for (let w = w0; w <= Math.max(w0, o.maxW) + 1e-9; w += 1) {
      const steps = Math.ceil((a + b - lo) / 0.25);
      for (let k = 0; k <= steps; k++) {
        const cd = Math.min(a + b, lo + k * 0.25);
        const z = (cd * cd + a * a - b * b) / (2 * cd);
        const y = Math.sqrt(Math.max(0, a * a - z * z));
        if (y + rOut + 0.6 > (w - 5) / 2 || y + rI + 1.2 > w / 2) continue; // teeth in the cavity, seat in the side wall
        if (z + rOut + 0.5 > cd + o.motorFace.d / 2 + 3) continue; // under the case top
        // both walls: the seat keeps off each motor screw hole and its (wider) access hole in the front wall
        if (motorScrewPoints(o.motorFace, cd).some(([sy, sz]) => Math.hypot(y - sy, z - sz) < access + rI + web)) continue;
        return { cd, w, idler: { teeth: zi, y, z, shaftD: IDLER_SHAFT, hubD: IDLER_HUB_D, bearing: bi } };
      }
    }
  }
  return { cd: direct, w: w0, idler: null };
}

/**
 * Center transmission: output shaft along X at height 0 (local), motor above
 * the output shaft at center distance `cd`, motor axis along +X pointing
 * forward through the rear wall. Base flange at z = -baseDrop. With `idler`
 * both walls also carry its shaft bearings.
 */
export function transmissionCase(o: { cd: number; spurR: number; gearW: number; bearing: BearingSpec; motorFace: MotorFace; tol: number; screw: number; baseDrop: number; w?: number; idler?: TransIdler | null; yokeR?: number }): { node: S3; holes: [number, number][]; len: number; w: number; wall: number; motorScrews: [number, number][]; access: number } {
  const wall = Math.max(o.bearing.B + 2, o.idler ? o.idler.bearing.B + 2 : 0, 5);
  const inner = o.gearW + 8;
  const len = inner + 2 * wall;
  const w = o.w ?? transmissionWidth(o.spurR, o.motorFace.d);
  const top = o.cd + o.motorFace.d / 2 + 3;
  const bot = -o.baseDrop;
  const shell = move(extrude(rect(len, w, 3), top - bot), 0, 0, bot);
  const cavity = move(box(inner, w - 5, top - bot + 10, true), 0, 0, (top + bot) / 2 + 2.5);
  const flange = move(extrude(rect(len + 22, w, 3), 3), 0, 0, bot);
  // four flange screws, off the shaft line: a driveshaft yoke spins right over the ends of the case
  const holes: [number, number][] = [-1, 1].flatMap((sx) => [-1, 1].map((sy): [number, number] => [sx * (len / 2 + 6), sy * (w / 2 - 4.5)]));
  const cuts: S3[] = [cavity];
  // bearing seats from the outside of both walls and the shaft hole through: output shaft, idler shaft
  const seats: { b: BearingSpec; y: number; z: number }[] = [{ b: o.bearing, y: 0, z: 0 }];
  if (o.idler) seats.push({ b: o.idler.bearing, y: o.idler.y, z: o.idler.z });
  for (const st of seats) {
    for (const s of [-1, 1]) {
      cuts.push(move(cylX((st.b.D + o.tol) / 2, st.b.B + 0.3, { center: false }), s > 0 ? len / 2 - st.b.B - 0.29 : -len / 2 - 0.01, st.y, st.z));
    }
    cuts.push(move(cylX((st.b.D - 2.5) / 2, len + 20, { center: true }), 0, st.y, st.z));
  }
  // motor face on the rear wall (x = -len/2), motor sits behind (x < -len/2)
  cuts.push(move(cylX((o.motorFace.bossD + 1) / 2, wall * 3, { center: true }), -len / 2, 0, o.cd));
  const motorScrews = motorScrewPoints(o.motorFace, o.cd);
  // the motor screws go in from inside the case: the front wall gets a hole coaxial with each
  // one (head Ø + 0.8), so a screwdriver reaches it and the screw passes in. Mount the motor
  // before the gears: they turn right over the countersunk heads.
  const access = motorScrewAccessR(o.motorFace.screw);
  for (const [y, z] of motorScrews) {
    cuts.push(move(rotate(countersink(o.motorFace.screw, o.tol, 0), 0, 90, 0), wall - len / 2, y, z));
    // a hole that would break into a bearing seat stays closed
    if (seats.every((st) => Math.hypot(y - st.y, z - st.z) > (st.b.D + o.tol) / 2 + 1 + access)) cuts.push(move(cylX(access, wall * 3, { center: true }), len / 2, y, z));
  }
  cuts.push(...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, bot)));
  // the flange ears clear a driveshaft yoke spinning over them
  if (o.yokeR) for (const s of [-1, 1]) cuts.push(move(cylX(o.yokeR + 0.8, 20), s > 0 ? len / 2 + 0.01 : -len / 2 - 20.01, 0, 0));
  return { node: diff(union(shell, flange), ...cuts), holes, len, w, wall, motorScrews, access };
}

/**
 * Gear guard under the tray for a spur that hangs below it: a cup open toward
 * the tray, clamped by the transmission flange screws at x = ±(len/2 + 6).
 * Vehicle frame: top face (against the tray underside) at z=0. Printed rim
 * down (`node` is already flipped): the floor bridges the cavity.
 */
/** Half length (X) of the gear guard's screw flange under the tray, for a transmission case `len` long. */
export const sumpHalfLen = (len: number): number => len / 2 + 11;

export function transmissionSump(o: { len: number; inner: number; w: number; depth: number; screw: number; tol: number; holes: [number, number][] }): { node: S3; toVehicle: Tf } {
  const H = o.depth + 2;
  const cup = move(box(o.inner + 6, o.w, H, 'xy'), 0, 0, -H);
  const flange = move(box(2 * sumpHalfLen(o.len), o.w, 3, 'xy'), 0, 0, -3);
  const node = diff(
    union(cup, flange),
    move(box(o.inner, o.w - 5, o.depth + 1, 'xy'), 0, 0, -o.depth),
    ...o.holes.map(([x, y]) => move(screwClear(o.screw, o.tol, 20), x, y, -10)),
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
 * Double cardan's centre yoke, z along the shaft: two side plates (normal Y) with a pin hole near each
 * end, the pins parallel (in phase) and `2h` apart, joined by a 2 mm bridge in the middle. A double
 * cardan in a knuckle has its bend pins on two shafts that meet at the kingpin, so steering pulls them
 * together by 2s·(1 − cos(lock/2)) (s: kingpin to a bend pin). Each hole is a slot that long toward the
 * middle, so either end can take all of it (the pins sit at the outer ends when straight). Printed
 * standing on the plate ends; the bridge spans the gap. `reach`: the farthest point of the yoke from
 * its middle (plate corner); `s` = h + off.
 */
export function ujCentreYoke(u: UJoint, tol: number, maxLock: number): { node: S3; h: number; s: number; plunge: number; len: number; reach: number } {
  // s = e + 1 + off + plunge and plunge = k·s + 0.2
  const k = 2 * (1 - Math.cos((maxLock * Math.PI) / 360));
  const plunge = (k * (u.e + 1 + u.off) + 0.2) / (1 - k);
  const h = u.e + plunge + 1;
  const len = 2 * h + u.earW;
  const z0 = u.earW / 2;
  const plate = (y0: number) => move(box(u.earW, u.earT, len, 'x'), 0, y0, 0);
  const slot = (zPin: number, dir: 1 | -1) => {
    const r = (u.pin + tol) / 2;
    const zIn = zPin + dir * plunge;
    return union(
      move(cylY(r, u.gap + 2 * u.earT + 2, { center: true }), 0, 0, zPin),
      move(cylY(r, u.gap + 2 * u.earT + 2, { center: true }), 0, 0, zIn),
      move(box(2 * r, u.gap + 2 * u.earT + 2, plunge, true), 0, 0, (zPin + zIn) / 2),
    );
  };
  const node = diff(
    union(plate(u.gap / 2), plate(-u.gap / 2 - u.earT), move(box(u.earW, u.gap + 0.2, 2, true), 0, 0, z0 + h)),
    slot(z0, 1),
    slot(z0 + 2 * h, -1),
  );
  return { node, h, s: h + u.off, plunge, len, reach: Math.hypot(h + u.earW / 2, u.gap / 2 + u.earT) };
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
