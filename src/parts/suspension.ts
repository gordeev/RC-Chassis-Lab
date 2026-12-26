/** Suspension: leaf springs + hangers, coil-over shocks, shock towers. */
import type { S3, V2 } from '../cad/csg';
import { box, cyl, cylY, diff, extrude, move, poly, rect, rotate, union } from '../cad/csg';
import { ensureCCW } from '../cad/profiles';
import type { SpringSpec } from '../model/catalog/types';
import { screwSpec } from '../model/catalog/hardware';
import { countersink, holeZ, screwClear } from './common';

/**
 * Leaf spring pack. Print orientation: arch profile in the XY plane (x along
 * the spring, y = height), extruded by the leaf width along Z. Centre of the
 * bottom leaf's underside at (0, 0); ends (eye centres) at (±L/2, arch + eyeR).
 */
export function leafSpring(o: { L: number; arch: number; leaves: number; t: number; w: number; eyeHole: number }): { node: S3; eyeY: number } {
  const eyeR = o.eyeHole / 2 + 1.6;
  const n = 28;
  const R = (Math.pow(o.L / 2, 2) + Math.pow(o.arch, 2)) / (2 * Math.max(o.arch, 0.5));
  // arc y(x) for the main leaf underside: circle centre (0, R)
  const yAt = (x: number) => R - Math.sqrt(Math.max(0, R * R - x * x));
  const leafs: S3[] = [];
  const stack = o.leaves;
  for (let k = 0; k < stack; k++) {
    const half = (o.L / 2) * (1 - (k / stack) * 0.72);
    const pts: V2[] = [];
    for (let i = 0; i <= n; i++) {
      const x = -half + (2 * half * i) / n;
      pts.push([x, yAt(x) - k * o.t]);
    }
    for (let i = n; i >= 0; i--) {
      const x = -half + (2 * half * i) / n;
      pts.push([x, yAt(x) - k * o.t + o.t * (k === 0 ? 1 : 1.02)]);
    }
    leafs.push(extrude(poly(ensureCCW(pts)), o.w));
  }
  const ey = yAt(o.L / 2) + eyeR;
  const eyes = [-1, 1].map((s) => move(cyl(eyeR, o.w), (s * o.L) / 2, ey, 0));
  const clamp = move(box(Math.min(16, o.L * 0.15), stack * o.t + 2, o.w, 'x'), 0, -stack * o.t + o.t - 1, 0);
  const node = diff(union(...leafs, ...eyes, clamp), ...[-1, 1].map((s) => move(holeZ(o.eyeHole, 100), (s * o.L) / 2, ey, 0)), holeZ(3.4, 100));
  // lift so that the lowest point is at y = 0 in print (positive y up)
  return { node: move(node, 0, stack * o.t, 0), eyeY: ey + stack * o.t };
}

/** Spring hanger bracket bolted to a frame rail web; eye pin at height `drop` below the bolt line. Vehicle orientation: plate in XZ, base against y=0. */
export const HANGER_DX = 9.6;
export function springHanger(o: { drop: number; w: number; m: number; tol: number; boltY: number }): S3 {
  // Vehicle frame: plate top at z=0 against the underside of the bottom rail
  // flange, eye bolt along Y at z = -drop, lugs straddle a spring eye `w` wide
  // centred on y=0, two screws up through the flange at y = boltY, either side of the lugs. Caller
  // prints it plate down (rotate 180° about X): the lugs rise as walls and the
  // spring load presses them into the plate.
  const lugY = o.w / 2 + 0.2;
  const half = lugY + 3;
  const plate = box(2 * HANGER_DX + 8, 2 * half, 3, 'xy');
  const lug = (sy: number) => move(union(move(box(12, 3, o.drop, 'x'), 0, 0, -o.drop), move(cylY(5, 3), 0, 0, -o.drop)), 0, sy > 0 ? lugY : -lugY - 3, 0);
  return diff(
    union(move(plate, 0, 0, -3), lug(1), lug(-1)),
    move(cylY(1.7 + o.tol / 2, 100, { center: true }), 0, 0, -o.drop),
    ...[-HANGER_DX, HANGER_DX].map((x) => move(holeZ(3.4 + o.tol, 20), x, o.boltY, 0)),
  );
}

/**
 * Frame hanger for a pair of suspension links (upper and lower) in one vertical
 * plane. Vehicle orientation: plate top at z=0 against the underside of the
 * frame tray, the link plane at y=0, one ear in XZ on the -y side with tapped
 * pin holes along Y at z = -drops[i]; two screws up through the plate at
 * (±boltDX, 0). Print it plate down (rotate 180° about X): the ear rises as a wall.
 */
export function linkHanger(o: { drops: number[]; linkT: number; earT: number; boltDX: number; m: number; tol: number }): S3 {
  const y1 = -(o.linkT / 2 + 0.3);
  const y0 = y1 - o.earT;
  const low = Math.max(...o.drops);
  const plate = move(box(2 * o.boltDX + 8, 4 - y0, 3, 'x'), 0, y0, -3);
  const ear = union(move(box(14, o.earT, low, 'x'), 0, y0, -low), ...o.drops.map((d) => move(cylY(5.5, o.earT), 0, y0, -d)));
  return diff(
    union(plate, ear),
    ...o.drops.map((d) => move(cylY(1.25, 40, { center: true }), 0, 0, -d)),
    // countersunk from below: nothing sticks out under the plate, where the upper link swings
    ...[-o.boltDX, o.boltDX].map((x) => move(rotate(countersink(o.m, o.tol, 0), 180, 0, 0), x, 0, -3)),
  );
}

/**
 * Flat bracket bolted to the outer face of a frame rail web: plate in XZ,
 * y ∈ [0, t], from z = bottom to top, a tapped pin hole along Y at pinZ (shock
 * eye) and two screws to the web at (±boltDX, boltZ). Prints lying flat:
 * the shock load runs along the layers.
 */
export function railBracket(o: { bottom: number; top: number; w: number; t: number; pinZ: number; boltZ: number; boltDX: number; m: number; tol: number; boss?: number }): S3 {
  const h = o.top - o.bottom;
  const plate = move(box(o.w, o.t, h, 'x'), 0, 0, o.bottom);
  // the pin boss reaches out to the shock eye (spacer printed in)
  const boss = move(cylY(5, Math.max(o.t, o.boss ?? 0)), 0, 0, o.pinZ);
  return diff(
    union(plate, boss),
    move(cylY(1.25, 40, { center: true }), 0, 0, o.pinZ),
    // countersunk from outside: the shock runs right in front of them
    ...[-o.boltDX, o.boltDX].map((x) => move(rotate(countersink(3, o.tol, o.t), -90, 0, 0), x, 0, o.boltZ)),
  );
}

/** Coil-over shock mock-up along Z, bottom eye at z=0, top eye at z=len; `neck`: longer eyes, clear of wide brackets. */
export function shockMock(len: number, s: SpringSpec, bodyD: number, neck = 0): S3 {
  const eye = (z: number, up: 1 | -1) => move(
    diff(union(cylY(3, 4, { center: true }), cyl(2.2, 4, { center: true }), move(cyl(2, neck + 3), 0, 0, up > 0 ? 0 : -neck - 3)), cylY(1.6, 6, { center: true })), 0, 0, z);
  const bodyLen = len * 0.52;
  const z0 = 3.2 + neck;
  const body = move(cyl(bodyD / 2, bodyLen), 0, 0, z0);
  const rod = move(cyl(1.5, len - bodyLen - z0 - 2), 0, 0, z0 + bodyLen);
  const capTop = move(cyl(s.od / 2 + 0.6, 2), 0, 0, len - 5 - neck);
  const capBot = move(cyl(s.od / 2 + 0.6, 2), 0, 0, 5 + neck);
  const coil = move(coilMock(len - 12 - 2 * neck, s.od, s.wireD, s.wireD * 3.2, 3), 0, 0, 7 + neck);
  return union(eye(0, 1), body, rod, capTop, capBot, coil, eye(len, -1));
}

/** Coil spring (mock): `len` long along Z from z = 0, outer Ø `od`, wire `wireD`, about `pitch` per turn. */
export function coilMock(len: number, od: number, wireD: number, pitch = Math.max(wireD * 2.2, 0.8), minTurns = 2): S3 {
  const turns = Math.max(minTurns, Math.round(len / pitch));
  return extrude(move2c(od / 2 - wireD / 2, wireD / 2), len, { twist: 360 * turns, div: turns * 12 });
}

function move2c(r: number, wr: number) {
  return { t: 'tr2' as const, v: [r, 0] as const, ch: { t: 'circle' as const, r: wr, seg: 8 } };
}

/** Room for an M3 screw's head, any kind. */
const HEAD_R = screwSpec(3).headD / 2 + 0.7;

/** Bottom of the printed shock body below its eye: how far down it stands on the bed. */
export const SHOCK_FOOT = 3;

/**
 * Printed shock body for "print" shocks, standing on its lower eye: the eye with its bore along Y (at
 * z = SHOCK_FOOT), a cone up to the spring's seat, the tube the rod slides in. Same outline as `shockMock`.
 */
export function printedShockBody(len: number, s: SpringSpec, neck = 0): S3 {
  const bodyD = Math.max(s.od - 2 * s.wireD - 1.2, 7);
  const seatR = s.od / 2 + 0.6;
  const seat = 7 + neck;
  const cone = Math.min(seatR - 2, seat - 1.2);
  const eye = union(cylY(3, 4, { center: true }), move(box(6, 4, SHOCK_FOOT, 'xy'), 0, 0, -SHOCK_FOOT), move(box(5, 4, seat - 1, 'xy'), 0, 0, 0));
  return move(diff(
    union(eye, move(cyl(seatR - cone, cone, { r2: seatR }), 0, 0, seat - 1.2 - cone), move(cyl(seatR, 1.2), 0, 0, seat - 1.2), move(cyl(bodyD / 2, len * 0.52 + 3.2 + neck - seat), 0, 0, seat)),
    move(cyl(1.7, len), 0, 0, seat - 1),
    cylY(1.7, 20, { center: true }),
    // the bolt's head beside the eye, and its key
    ...[1, -1].map((k) => move(cylY(HEAD_R, 20), 0, k > 0 ? 2.02 : -22.02, 0)),
  ), 0, 0, SHOCK_FOOT);
}

/** The bought half of a printed shock (mock): rod with its eye and spring seat, and the spring; lower eye at z=0. */
export function shockRodMock(len: number, s: SpringSpec, neck = 0): S3 {
  const top = diff(union(cylY(3, 4, { center: true }), move(cyl(2, neck + 3), 0, 0, -neck - 3)), cylY(1.6, 6, { center: true }));
  const z0 = 9 + neck;
  return union(
    move(top, 0, 0, len), move(cyl(1.5, len - z0 - 2), 0, 0, z0), move(cyl(s.od / 2 + 0.6, 2), 0, 0, len - 5 - neck),
    move(coilMock(len - 12 - 2 * neck, s.od, s.wireD, s.wireD * 3.2, 3), 0, 0, 7 + neck),
  );
}

/** Shock tower: upright plate with a top pin hole, base flange with screws. Base z=0, plate in XZ. */
export function shockTower(o: { h: number; w: number; m: number; tol: number }): S3 {
  const plate = move(extrude(rect(o.w, o.h + 6, 4), 4), 0, (o.h + 6) / 2 - 3, -2);
  const upright = { t: 'rot' as const, a: [90, 0, 0] as const, ch: plate };
  const base = move(box(o.w + 14, 14, 3, 'x'), 0, -7, 0);
  return diff(
    union(upright, base),
    move(cylY(1.7 + o.tol / 2, 30, { center: true }), 0, 0, o.h),
    ...[-1, 1].map((s) => move(screwClear(o.m, o.tol), (s * (o.w + 6)) / 2, -7, 0)),
  );
}
