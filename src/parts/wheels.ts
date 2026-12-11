/**
 * Wheels: rim (printed), tyre (TPU print or bought), 12 mm hex hub.
 * Local frame: wheel axis = Z, inner face at z=0, outer (show) face at z=w.
 */
import type { S3 } from '../cad/csg';
import { box, cyl, diff, extrude, inter, move, poly, revolve, rotate, union } from '../cad/csg';
import { ensureCCW, polar as polarArr } from '../cad/profiles';
import type { Config } from '../model/config';
import { wheelBearingFor } from '../model/catalog/hardware';
import type { BearingSpec } from '../model/catalog/types';
import { hexPrism, holeZ } from './common';
import { collarSize } from './components';
import { Tf } from '../cad/transform';

export interface WheelGeom {
  R: number; // tyre outer radius
  Rr: number; // rim seat radius (tyre inner radius)
  w: number;
  hubR: number;
  faceT: number;
  /** z of the hub's inner contact face (where the hex / bearing sits) */
  hubInnerZ: number;
}

/** Hub bearing: the catalogue choice (or the typed size) from `wheels.bearing`. */
export function wheelBearing(c: Config): BearingSpec {
  return wheelBearingFor(c.wheels.bearing, c.drive.axleD, c.wheels.bearingCustom, c.print.bearingKit);
}

/** Hex hub across flats and pocket depth for the hub style. */
export function hexSize(c: Config): { af: number; depth: number } {
  return c.wheels.hub === 'hex7' ? { af: 7, depth: 3.5 } : { af: 12, depth: 5 };
}

/** Recess on the outer face that takes the shaft collar of a hex hub (radius, depth). */
export function collarSeat(c: Config): { r: number; depth: number } {
  const cs = collarSize(c.drive.axleD);
  return { r: cs.od / 2 + 0.5, depth: cs.w + 0.3 };
}

/** Hub radius the hub interface needs (wall around the hex / collar seat / bearing). */
export function hubNeed(c: Config): number {
  if (c.wheels.hub === 'bearing') return wheelBearing(c).D / 2 + 2.5;
  const hx = hexSize(c);
  return Math.max(hx.af / Math.sqrt(3) + c.print.tol + 1.6, collarSeat(c).r + 1.6, c.wheels.hub === 'hex12' ? 10 : 6.5);
}

export function wheelGeom(c: Config): WheelGeom {
  const R = c.wheels.d / 2;
  const Rr = Math.max(R * c.wheels.rimRatio, 10);
  const w = c.wheels.w;
  return { R, Rr, w, hubR: Math.min(hubNeed(c), Rr - 4), faceT: Math.max(2.4, Math.min(4, w * 0.1)), hubInnerZ: Math.max(2, w * 0.25) };
}

/**
 * Rim in the wheel frame (axis Z, inner face z=0, show face z=w). Printed show
 * face down (see `rimPrint`): spokes lie on the bed and the hub and barrel grow
 * up from them; the bead lips are 45° bevels. `dBore` makes a solid hub bored
 * for a gearmotor D-shaft from the inner side (no hex, no collar seat); `boss`
 * (mm) extends that hub inward past the inner face to meet a short motor shaft
 * (it prints on top of the hub, face down).
 */
export function rim(c: Config, o: { dBore?: ShaftBore; boss?: number } = {}): S3 {
  const g = wheelGeom(c);
  const tol = c.print.tol;
  const shell = 1.8;
  const lip = Math.min(1.6, (g.R - g.Rr) * 0.25);
  // barrel with bead lips on both edges (revolved profile, x = radius, y = z), 45° bevels
  const barrel = revolve(poly([
    [g.Rr - shell, 0], [g.Rr + lip, 0], [g.Rr + lip, 1], [g.Rr, 1 + lip],
    [g.Rr, g.w - 1 - lip], [g.Rr + lip, g.w - 1], [g.Rr + lip, g.w], [g.Rr - shell, g.w],
  ]));
  const faceZ = g.w - g.faceT;
  const innerR = g.Rr - shell + 0.01;
  let face: S3 = move(cyl(innerR, g.faceT), 0, 0, faceZ);
  const hubR = o.dBore ? Math.max(g.hubR, o.dBore.d / 2 + 3) : g.hubR;
  const hubZ0 = o.dBore ? 0 : g.hubInnerZ;
  const boss = o.dBore && o.boss && o.boss > 0 ? o.boss : 0;
  const hub = union(move(cyl(hubR, g.w - hubZ0), 0, 0, hubZ0), ...(boss ? [move(cyl(o.dBore!.d / 2 + 2.8, boss + 0.5), 0, 0, -boss)] : []));
  const cuts: S3[] = [];
  const style = c.wheels.rim;
  const span = innerR - hubR;
  if (style === 'spoke5' || style === 'beadlock') {
    const n = style === 'spoke5' ? 5 : 6;
    const win = (i: number) => {
      const a = (360 * i) / n + 180 / n;
      const r0 = hubR + Math.max(1.6, span * 0.18);
      const r1 = innerR - span * 0.12;
      const half = (Math.PI / n) * 0.62;
      const pts: (readonly [number, number])[] = [];
      for (let k = 0; k <= 6; k++) pts.push(polarArr(r1, -half + (2 * half * k) / 6));
      const hr = half * 0.75 * (r1 / Math.max(r0, 1));
      pts.push(polarArr(r0, Math.min(hr, half * 2)), polarArr(r0, -Math.min(hr, half * 2)));
      return rotate(move(extrude(poly(ensureCCW(pts)), g.faceT + 2), 0, 0, faceZ - 1), 0, 0, a);
    };
    if (span > 6) for (let i = 0; i < n; i++) cuts.push(win(i));
  } else if (style === 'dish') {
    // dished face: thicker toward the hub, the slope away from the show face (prints face down without overhang)
    face = union(face, move(cyl(hubR + 2, 1.2, { r2: innerR }), 0, 0, faceZ - 1.2));
    const hd = Math.max(3, span * 0.16);
    if (span > hd + 3.2) for (let i = 0; i < 8; i++) cuts.push(rotate(move(holeZ(hd), hubR + span * 0.55, 0, 0), 0, 0, i * 45));
  } else {
    // mesh: two rings of round holes, each hole with a 1.2 mm wall to the hub, to the barrel and to its neighbours
    const ring = (rc: number, d: number, phase: number) => {
      const nH = Math.floor((2 * Math.PI * rc) / (d + 1.2));
      if (nH < 5 || d < 1.6) return;
      for (let i = 0; i < nH; i++) cuts.push(rotate(move(holeZ(d), rc, 0, 0), 0, 0, (360 * i) / nH + phase));
    };
    const d1 = Math.min(span * 0.24, (span - 3.6) / 2);
    ring(hubR + 1.2 + d1 / 2, d1, 0);
    const d2 = Math.min(span * 0.22, span - 3.6 - d1 - 1.2);
    ring(hubR + 1.2 + d1 + 1.2 + d2 / 2, d2, 9);
  }
  const body = union(barrel, diff(face, ...cuts), hub);
  // hub interface
  const hubCuts: S3[] = [];
  if (o.dBore) {
    hubCuts.push(move(extrude(poly(dShape(o.dBore.d + tol, o.dBore.flat + tol, o.dBore.single)), g.w + boss + 2), 0, 0, -boss - 1));
    // head of the screw into the shaft end, sunk into the show face
    hubCuts.push(move(cyl(2.4, 10), 0, 0, g.w - 2));
  } else if (c.wheels.hub === 'hex12' || c.wheels.hub === 'hex7') {
    const hx = hexSize(c);
    hubCuts.push(move(hexPrism(hx.af + tol, hx.depth + 0.01), 0, 0, g.hubInnerZ - 0.01));
    hubCuts.push(holeZ(c.drive.axleD + 0.6 + tol));
    // the shaft collar sits in a recess on the show face
    const seat = collarSeat(c);
    hubCuts.push(move(cyl(seat.r, 50), 0, 0, g.w - Math.min(seat.depth, g.w - g.hubInnerZ - hx.depth - 1.2)));
  } else {
    const b = wheelBearing(c);
    hubCuts.push(move(cyl((b.D + tol) / 2, b.B + 0.2), 0, 0, g.hubInnerZ - 0.01));
    hubCuts.push(move(cyl((b.D + tol) / 2, 50), 0, 0, g.w - b.B - 0.2));
    hubCuts.push(holeZ(b.D - 2));
  }
  return diff(body, ...hubCuts);
}

/** Depth of the collar recess actually cut into a hex hub (the collar sits that deep). */
export function collarSeatDepth(c: Config): number {
  const g = wheelGeom(c);
  return Math.min(collarSeat(c).depth, g.w - g.hubInnerZ - hexSize(c).depth - 1.2);
}

/** Rim node turned for printing (show face on the bed) and the transform back to the wheel frame. */
export function rimPrint(node: S3, c: Config): { node: S3; toWheel: Tf } {
  const w = c.wheels.w;
  return { node: move(rotate(node, 180, 0, 0), 0, 0, w), toWheel: Tf.of().move(0, 0, -w).rot(180, 0, 0) };
}

/** Beadlock ring bolted over the tyre bead on the show face; base z=0 against the face. */
export function beadlockRing(c: Config): { node: S3; bolts: number } {
  const g = wheelGeom(c);
  const shell = 1.8;
  const lip = Math.min(1.6, (g.R - g.Rr) * 0.25);
  const ro = g.Rr + lip + 0.6;
  const ri = g.Rr - shell - 1.5;
  const nb = Math.max(8, Math.round((2 * Math.PI * g.Rr) / 9));
  const rb = (ro + ri) / 2;
  const holes: S3[] = [];
  for (let i = 0; i < nb; i++) holes.push(rotate(move(holeZ(2.2 + c.print.tol, 20), rb, 0, 0), 0, 0, (360 * i) / nb));
  return { node: diff(cyl(ro, 2.2), cyl(ri, 10, { center: true }), ...holes), bolts: nb };
}

/** Gearmotor shaft section for bores and keys. */
export interface ShaftBore {
  d: number;
  /** across the flats (double-D, TT) or from the flat to the far side (single D, N20) */
  flat: number;
  single?: boolean;
}

/** Gearmotor shaft outline: round `d` with two flats `flat` apart (TT), or one flat `flat` from the far side (N20 D-shaft). */
export function dShape(d: number, flat: number, single = false): [number, number][] {
  const r = d / 2;
  const hi = single ? flat - r : flat / 2;
  const lo = single ? -r : -flat / 2;
  const pts: [number, number][] = [];
  for (let i = 0; i < 40; i++) {
    const a = (2 * Math.PI * i) / 40;
    pts.push([Math.max(lo, Math.min(hi, r * Math.cos(a))), r * Math.sin(a)]);
  }
  return pts;
}

/**
 * Tyre with tread. Axis Z, z ∈ [0, w]; printed lying on its inner face (z=0).
 * Nothing overhangs more than 45° (TPU and supports do not mix): the carcass
 * has a flat bottom and a 45° lower shoulder, and every tread block grows out
 * of the carcass with a 45° underside and follows the shoulders.
 */
/**
 * Tyre carcass and tread depth: `surf(z)` is the carcass surface radius at
 * height z (flat bottom, 45° lower shoulder, round upper shoulder); no tread
 * stands more than `depth` above it, so nothing hangs off the shoulders.
 */
export function tireShape(c: Config): { depth: number; Rc: number; sh: number; surf: (z: number) => number } {
  const g = wheelGeom(c);
  const tread = c.wheels.tread;
  const depth = tread === 'slick' ? 0 : tread === 'crawler' ? Math.min(4, (g.R - g.Rr) * 0.3) : Math.min(2.5, (g.R - g.Rr) * 0.25);
  const Rc = g.R - depth; // carcass radius
  const sh = Math.max(0.5, Math.min((Rc - g.Rr) * 0.45, g.w * 0.25));
  const surf = (z: number): number => {
    if (z <= sh) return Rc - sh + Math.max(0, z);
    if (z >= g.w - sh) return Rc - sh + Math.sqrt(Math.max(0, sh * sh - (Math.min(z, g.w) - (g.w - sh)) ** 2));
    return Rc;
  };
  return { depth, Rc, sh, surf };
}

export function tire(c: Config): S3 {
  const g = wheelGeom(c);
  const tread = c.wheels.tread;
  const { depth, Rc, sh, surf } = tireShape(c);
  // carcass profile (x = radius, y = z): flat bottom, 45° lower shoulder, round upper shoulder
  const prof = poly([
    [g.Rr, 0], [Rc - sh, 0], [Rc, sh], ...arc(Rc - sh, g.w - sh, sh, 0, 90), [g.Rr, g.w],
  ]);
  // groove for the rim bead lip, 45° roof so it prints without a ledge
  const carcass = diff(revolve(prof), revolve(poly([[g.Rr - 1, 2], [g.Rr + 0.6, 2], [g.Rr + 0.6, g.w - 2.6], [g.Rr - 1, g.w - 1]])));
  if (tread === 'slick') {
    // V grooves 1.8 deep, flanks a little steeper than 45° so the upper one prints without support
    const groove = (z: number) => revolve(poly(ensureCCW([[g.R + 1, z - 2.2], [g.R - 0.8, z - 0.2], [g.R - 0.8, z + 0.2], [g.R + 1, z + 2.2]])));
    return diff(carcass, ...[0.33, 0.66].map((f) => groove(g.w * f)));
  }
  // block from z0 to z1, `d` deep, `bw` wide (tangential), centred on +X; its
  // underside rises at 45° from the carcass, its roots sink 1 mm into it
  const block = (z0: number, z1: number, d: number, bw: number): S3 => {
    const n = Math.max(4, Math.ceil((z1 - z0) / 0.8));
    const outer: [number, number][] = [];
    const inner: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const z = z0 + ((z1 - z0) * i) / n;
      const base = surf(z);
      outer.push([Math.max(base + 0.01, Math.min(base + d, surf(z0) + (z - z0) + 0.01)), z]);
      inner.push([base - 1, z]);
    }
    const pts = ensureCCW([...inner.reverse(), ...outer]);
    // profile drawn in (x = radius, y = z), extruded along Z by bw -> turn so the profile's y is Z
    return move(rotate(extrude(poly(pts), bw), 90, 0, 0), 0, bw / 2, 0);
  };
  const pitch = tread === 'crawler' ? Math.max(7, g.R * 0.32) : Math.max(5, g.R * 0.2);
  const n = Math.max(12, Math.round((2 * Math.PI * Rc) / pitch));
  const blocks: S3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (360 * i) / n;
    const odd = i % 2 === 1;
    if (tread === 'knobby') {
      const bw = pitch * 0.5;
      const bz = g.w * 0.28;
      for (const z of odd ? [g.w * 0.16, g.w * 0.62] : [g.w * 0.39]) blocks.push(rotate(block(z, Math.min(z + bz, g.w), depth, bw), 0, 0, a));
    } else if (tread === 'crawler') {
      const bw = pitch * 0.42;
      const bz = g.w * 0.42;
      const z0 = odd ? 0 : g.w - bz;
      blocks.push(rotate(block(z0, z0 + bz, depth, bw), 0, 0, a));
      const zs = odd ? g.w * 0.52 : g.w * 0.32;
      blocks.push(rotate(block(zs, zs + g.w * 0.16, depth * 0.6, bw * 0.8), 0, 0, a));
    } else {
      // chevron: one V plate per pitch (constant tangential thickness, solid apex),
      // standing radially on the carcass; the lower arm grows from the bed.
      // Its root reaches below the shoulders; the shell below trims it to `depth`
      // above the carcass everywhere, so the arms follow the shoulders
      const bw = pitch * 0.32;
      const dz = g.w / 2;
      const dy = dz * Math.tan((24 * Math.PI) / 180);
      const v: [number, number][] = [
        [-dy - bw / 2, -0.2], [-bw / 2, dz], [-dy - bw / 2, g.w + 0.2], [-dy + bw / 2, g.w + 0.2], [bw / 2, dz], [-dy + bw / 2, -0.2],
      ];
      // (y, z) outline extruded radially: (u, v, w) -> (w, u, v)
      const root = Math.max(g.Rr + 1.5, Rc - sh - 1.5);
      const plate = move(rotate(extrude(poly(ensureCCW(v.map(([y, z]) => [y + dy / 2, z] as [number, number]))), Rc + depth - root), 90, 0, 90), root, 0, 0);
      blocks.push(rotate(plate, 0, 0, a));
    }
  }
  let tread3 = union(...blocks);
  if (tread === 'chevron') {
    // shell from 1.2 mm inside the carcass to `depth` above it
    const n = Math.max(8, Math.ceil(g.w / 0.6));
    const zs = Array.from({ length: n + 1 }, (_, i) => -0.3 + ((g.w + 0.6) * i) / n);
    const shell = poly(ensureCCW([...zs.map((z) => [surf(z) + depth, z] as [number, number]), ...zs.reverse().map((z) => [Math.max(g.Rr + 1, surf(z) - 1.2), z] as [number, number])]));
    tread3 = inter(tread3, revolve(shell));
  }
  const body = union(carcass, tread3);
  // keep the tread inside the tyre width
  return diff(body, move(box(500, 500, 50, 'xy'), 0, 0, g.w), move(box(500, 500, 50, 'xy'), 0, 0, -50));
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 6): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** 12 mm (or 7 mm) hex hub adapter that clamps on the axle with a pin / flat. Axis Z, base z=0. */
/** A hex hub drives its wheel by a Ø1.8 cross pin through an axle of Ø4 and up; a thinner axle gets a flat. */
export const hubPinned = (c: Config): boolean => c.drive.axleD >= 4;

/** Flat filed on a thin axle for the hex hub's D bore: across from the flat to the far side. */
export const hubFlat = (c: Config): number => c.drive.axleD - Math.max(0.3, 0.2 * c.drive.axleD);

export function hexHub(c: Config): S3 {
  const af = c.wheels.hub === 'hex7' ? 7 : 12;
  const depth = c.wheels.hub === 'hex7' ? 3.5 : 5;
  const d = c.drive.axleD;
  const tol = c.print.tol;
  const body = union(hexPrism(af, depth), move(cyl(af * 0.55, 2), 0, 0, -2));
  if (!hubPinned(c)) {
    // D bore on the axle's flat: the hub turns with the axle without a pin through it
    const bore = move(extrude(poly(dShape(d + tol, hubFlat(c) + tol, true)), 40), 0, 0, -20);
    return move(diff(body, bore), 0, 0, 2);
  }
  const pin = move(rotate(cyl(0.9, af * 2, { center: true }), 90, 0, 0), 0, 0, depth / 2);
  return move(diff(body, holeZ(d + tol), pin), 0, 0, 2);
}
