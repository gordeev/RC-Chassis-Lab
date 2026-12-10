/**
 * Wheels: rim (printed), tyre (TPU print or bought), 12 mm hex hub.
 * Local frame: wheel axis = Z, inner face at z=0, outer (show) face at z=w.
 */
import type { S3 } from '../cad/csg';
import { box, cyl, diff, extrude, move, poly, revolve, rotate, union } from '../cad/csg';
import { ensureCCW, polar as polarArr } from '../cad/profiles';
import type { Config } from '../model/config';
import { wheelBearingFor } from '../model/catalog/hardware';
import type { BearingSpec } from '../model/catalog/types';
import { hexPrism, holeZ } from './common';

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
  return wheelBearingFor(c.wheels.bearing, c.drive.axleD, c.wheels.bearingCustom);
}

export function wheelGeom(c: Config): WheelGeom {
  const R = c.wheels.d / 2;
  const Rr = Math.max(R * c.wheels.rimRatio, 10);
  const w = c.wheels.w;
  const hubR = c.wheels.hub === 'hex12' ? 10 : c.wheels.hub === 'hex7' ? 6.5 : wheelBearing(c).D / 2 + 2.5;
  return { R, Rr, w, hubR: Math.min(hubR, Rr - 4), faceT: Math.max(2.4, Math.min(4, w * 0.1)), hubInnerZ: Math.max(2, w * 0.25) };
}

export function rim(c: Config): S3 {
  const g = wheelGeom(c);
  const tol = c.print.tol;
  const shell = 1.8;
  const lip = Math.min(1.6, (g.R - g.Rr) * 0.25);
  // barrel with bead lips on both edges (revolved profile, x = radius, y = z)
  const barrel = revolve(poly([
    [g.Rr - shell, 0], [g.Rr + lip, 0], [g.Rr + lip, 1.6], [g.Rr, 2.4],
    [g.Rr, g.w - 2.4], [g.Rr + lip, g.w - 1.6], [g.Rr + lip, g.w], [g.Rr - shell, g.w],
  ]));
  const faceZ = g.w - g.faceT;
  const innerR = g.Rr - shell + 0.01;
  let face: S3 = move(cyl(innerR, g.faceT), 0, 0, faceZ);
  const hub = move(cyl(g.hubR, g.w - g.hubInnerZ), 0, 0, g.hubInnerZ);
  const cuts: S3[] = [];
  const style = c.wheels.rim;
  const span = innerR - g.hubR;
  if (style === 'spoke5' || style === 'beadlock') {
    const n = style === 'spoke5' ? 5 : 6;
    const win = (i: number) => {
      const a = (360 * i) / n + 180 / n;
      const r0 = g.hubR + span * 0.18;
      const r1 = innerR - span * 0.12;
      const half = (Math.PI / n) * 0.62;
      const pts: (readonly [number, number])[] = [];
      for (let k = 0; k <= 6; k++) pts.push(polarArr(r1, -half + (2 * half * k) / 6));
      const hr = half * 0.75 * (r1 / Math.max(r0, 1));
      pts.push(polarArr(r0, Math.min(hr, half * 2)), polarArr(r0, -Math.min(hr, half * 2)));
      return rotate(move(extrude(poly(ensureCCW(pts)), g.faceT + 2), 0, 0, faceZ - 1), 0, 0, a);
    };
    for (let i = 0; i < n; i++) cuts.push(win(i));
  } else if (style === 'dish') {
    face = union(face, move(cyl(innerR, 1.2, { r2: g.hubR + 2 }), 0, 0, faceZ - 1.2));
    for (let i = 0; i < 8; i++) cuts.push(rotate(move(holeZ(Math.max(3, span * 0.16)), g.hubR + span * 0.55, 0, 0), 0, 0, i * 45));
  } else {
    // mesh: two rings of round holes
    const n1 = Math.max(6, Math.round((2 * Math.PI * (g.hubR + span * 0.35)) / (span * 0.42)));
    const n2 = Math.max(8, Math.round((2 * Math.PI * (g.hubR + span * 0.72)) / (span * 0.42)));
    for (let i = 0; i < n1; i++) cuts.push(rotate(move(holeZ(span * 0.24), g.hubR + span * 0.35, 0, 0), 0, 0, (360 * i) / n1));
    for (let i = 0; i < n2; i++) cuts.push(rotate(move(holeZ(span * 0.22), g.hubR + span * 0.74, 0, 0), 0, 0, (360 * i) / n2 + 180 / n2));
  }
  let body = union(barrel, diff(face, ...cuts), hub);
  if (style === 'beadlock') {
    const ring = move(diff(cyl(g.Rr + lip + 0.6, 2.2), cyl(g.Rr - shell - 1.5, 2.2)), 0, 0, g.w);
    const bolts: S3[] = [];
    const nb = Math.max(8, Math.round((2 * Math.PI * g.Rr) / 9));
    for (let i = 0; i < nb; i++) bolts.push(rotate(move(cyl(1.2, 1.2), g.Rr - shell * 0.2, 0, g.w + 2.2), 0, 0, (360 * i) / nb));
    body = union(body, ring, ...bolts);
  }
  // hub interface
  const hubCuts: S3[] = [];
  if (c.wheels.hub === 'hex12' || c.wheels.hub === 'hex7') {
    const af = c.wheels.hub === 'hex12' ? 12 : 7;
    const depth = c.wheels.hub === 'hex12' ? 5 : 3.5;
    hubCuts.push(move(hexPrism(af + tol, depth + 0.01), 0, 0, g.hubInnerZ - 0.01));
    hubCuts.push(holeZ(c.drive.axleD + 0.6 + tol));
    // nut seat on the outside
    hubCuts.push(move(cyl(c.drive.axleD * 1.1 + 2.2, 50), 0, 0, g.w - 2.5));
  } else {
    const b = wheelBearing(c);
    hubCuts.push(move(cyl((b.D + tol) / 2, b.B + 0.2), 0, 0, g.hubInnerZ - 0.01));
    hubCuts.push(move(cyl((b.D + tol) / 2, 50), 0, 0, g.w - b.B - 0.2));
    hubCuts.push(holeZ(b.D - 2));
  }
  return diff(body, ...hubCuts);
}

/** Tyre with tread. Axis Z, z ∈ [0, w]. */
export function tire(c: Config): S3 {
  const g = wheelGeom(c);
  const tread = c.wheels.tread;
  const depth = tread === 'slick' ? 0 : tread === 'crawler' ? Math.min(4, (g.R - g.Rr) * 0.3) : Math.min(2.5, (g.R - g.Rr) * 0.25);
  const Rc = g.R - depth; // carcass radius
  const sh = Math.min((Rc - g.Rr) * 0.45, g.w * 0.25);
  // carcass profile (x = radius, y = z): flat inner seat, rounded shoulders
  const prof = poly([
    [g.Rr, 0.8], [Rc - sh, 0.3], ...arc(Rc - sh, sh + 0.3, sh, 270, 360), ...arc(Rc - sh, g.w - sh - 0.3, sh, 0, 90), [Rc - sh, g.w - 0.3], [g.Rr, g.w - 0.8],
  ]);
  const carcass = diff(revolve(prof), move(cyl(g.Rr + 0.6, g.w - 4), 0, 0, 2));
  if (tread === 'slick') {
    const grooves = [0.33, 0.66].map((f) => move(diff(cyl(g.R + 1, 1.2), cyl(g.R - 0.8, 1.2)), 0, 0, g.w * f - 0.6));
    return diff(carcass, ...grooves);
  }
  const pitch = tread === 'crawler' ? Math.max(7, g.R * 0.32) : Math.max(5, g.R * 0.2);
  const n = Math.max(12, Math.round((2 * Math.PI * Rc) / pitch));
  const blocks: S3[] = [];
  const sink = 1.2;
  for (let i = 0; i < n; i++) {
    const a = (360 * i) / n;
    const odd = i % 2 === 1;
    if (tread === 'knobby') {
      const bw = pitch * 0.5;
      const bz = g.w * 0.28;
      for (const z of odd ? [g.w * 0.16, g.w * 0.62] : [g.w * 0.39]) {
        blocks.push(rotate(move(box(depth + sink, bw, Math.min(bz, g.w - z - 0.5), 'y'), Rc - sink, 0, z), 0, 0, a));
      }
    } else if (tread === 'crawler') {
      const bw = pitch * 0.42;
      const bz = g.w * 0.42;
      blocks.push(rotate(move(box(depth + sink, bw, bz, 'y'), Rc - sink, 0, odd ? 0.6 : g.w - bz - 0.6), 0, 0, a));
      blocks.push(rotate(move(box(depth * 0.6 + sink, bw * 0.8, g.w * 0.16, 'y'), Rc - sink, 0, odd ? g.w * 0.52 : g.w * 0.32), 0, 0, a));
    } else {
      // chevron: two angled bars per pitch
      const bw = pitch * 0.32;
      const len = g.w * 0.5;
      for (const [z, ang] of [[g.w * 0.25, 24], [g.w * 0.75, -24]] as const) {
        const bar = rotate(move(box(depth + sink, bw, len, true), 0, 0, 0), ang, 0, 0);
        blocks.push(rotate(move(bar, Rc - sink + (depth + sink) / 2, 0, z), 0, 0, a));
      }
    }
  }
  const body = union(carcass, ...blocks);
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
export function hexHub(c: Config): S3 {
  const af = c.wheels.hub === 'hex7' ? 7 : 12;
  const depth = c.wheels.hub === 'hex7' ? 3.5 : 5;
  const d = c.drive.axleD;
  const body = union(hexPrism(af, depth), move(cyl(af * 0.55, 2), 0, 0, -2));
  const pin = move(rotate(cyl(0.9, af * 2, { center: true }), 90, 0, 0), 0, 0, depth / 2);
  return move(diff(body, holeZ(d + c.print.tol), pin), 0, 0, 2);
}
