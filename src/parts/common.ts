import type { S3 } from '../cad/csg';
import { box, cyl, extrude, move, union, diff, rotate } from '../cad/csg';
import { regularPolygon } from '../cad/profiles';
import { screwSpec } from '../model/catalog/hardware';
import type { BearingSpec } from '../model/catalog/types';

/** Vertical through hole (Z), centred on z=0 by default so it cuts both ways. */
export function holeZ(d: number, h = 200, center = true): S3 {
  return cyl(d / 2, h, { center });
}

/** Clearance hole for a screw, through everything (Z axis, centred). */
export function screwClear(m: number, tol: number, h = 200): S3 {
  return holeZ(screwSpec(m).clearance + tol, h);
}

/** Pilot hole to self-tap a screw into plastic. */
export function screwTap(m: number, h = 200): S3 {
  return holeZ(screwSpec(m).tap, h);
}

/** Counterbore for a socket head, opening upward from z = top - depth. */
export function counterbore(m: number, tol: number, top: number, depth: number): S3 {
  const s = screwSpec(m);
  return move(cyl((s.headD + tol + 0.4) / 2, depth + 50), 0, 0, top - depth);
}

/** Countersink for a DIN 7991 head flush with z = top (axis Z), with the clearance hole through. */
export function countersink(m: number, tol: number, top: number): S3 {
  const s = screwSpec(m);
  const r0 = (s.clearance + tol) / 2;
  const r1 = (s.cskD + tol) / 2 + 0.1;
  return union(holeZ(s.clearance + tol), move(cyl(r0, s.cskH, { r2: r1 }), 0, 0, top - s.cskH), move(cyl(r1, 50), 0, 0, top - 0.01));
}

/** Hex nut trap pocket (axis Z) from z = z0 upward by nutH + tol. */
export function nutTrap(m: number, tol: number, z0: number, extra = 0): S3 {
  const s = screwSpec(m);
  return move(extrude(regularPolygon(6, s.nutAF + tol + 0.15), s.nutH + tol + extra), 0, 0, z0);
}

/** Bearing pocket (axis Z) from z0 upward, with a smaller through-hole for the shaft. */
export function bearingPocket(b: BearingSpec, tol: number, z0: number): S3 {
  return union(
    move(cyl((b.D + tol) / 2, b.B + 0.2), 0, 0, z0),
    holeZ(b.d + 2.5),
  );
}

/** Rounded vertical slot (Z axis) of length `len` along X, width d. */
export function slotZ(len: number, d: number, h = 200): S3 {
  return union(
    move(cyl(d / 2, h, { center: true }), -len / 2, 0, 0),
    move(cyl(d / 2, h, { center: true }), len / 2, 0, 0),
    box(len, d, h, true),
  );
}

/** Zip-tie slot pair across a strap of width `w` (holes along Y at ±span/2). */
export function zipTieSlots(span: number, h = 200): S3 {
  return union(move(box(2.2, 4.2, h, true), 0, span / 2, 0), move(box(2.2, 4.2, h, true), 0, -span / 2, 0));
}

/** Hexagon prism along Z, across flats `af`, height h, base at z=0. */
export function hexPrism(af: number, h: number): S3 {
  return extrude(regularPolygon(6, af), h);
}

/** Chamfered-top boss: cylinder with a 45° cone cap. */
export function boss(r: number, h: number, chamfer = 0.6): S3 {
  return union(cyl(r, h - chamfer), move(cyl(r, chamfer, { r2: r - chamfer }), 0, 0, h - chamfer));
}

/** Gusset (triangular rib) in the XZ plane, thickness t along Y, legs a (X) and b (Z). */
export function gusset(a: number, b: number, t: number): S3 {
  return rotate(
    move(extrude({ t: 'poly', pts: [[0, 0], [a, 0], [0, b]] }, t), 0, 0, -t / 2),
    90, 0, 0,
  );
}

export const round1 = (v: number) => Math.round(v * 10) / 10;

/** Plate minus holes helper */
export function holed(base: S3, ...holes: S3[]): S3 {
  return diff(base, ...holes);
}
