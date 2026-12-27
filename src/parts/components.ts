/**
 * Purchased components (mock-ups) and the printed mounts that hold them.
 * Local frames:
 *  - motor: axis +Z, rear of the can at z=0 (TT: output shaft along X)
 *  - servo: body centred in XY, bottom at z=0, spline near the -X end, pointing +Z
 *  - battery pack / board: centred in XY, bottom at z=0, long side along X
 */
import type { S3, V3 } from '../cad/csg';
import { box, cyl, diff, extrude, inter, move, poly, rect, rotate, union, cylX, cylY } from '../cad/csg';
import { circleHull, flattedCircle } from '../cad/profiles';
import { Tf, apply, identity, mul, rotZ, translation, type Mat4 } from '../cad/transform';
import type { BatterySpec, BoardSpec, LinearSpec, MotorSpec, ServoSpec } from '../model/catalog/types';
import { CSK_STOCK, screwSpec } from '../model/catalog/hardware';
import { boardAxes, dimOf, type Axes, type Dim } from '../model/orient';
import { countersink, holeZ, screwClear, screwTap, slotZ, zipTieSlots } from './common';

// ------------------------------------------------------------------ motor

function canBody(d: number, flat: number, len: number): S3 {
  const c = cyl(d / 2, len);
  return flat > 0 && flat < d ? inter(c, box(flat, d + 2, len + 2, 'xy')) : c;
}

/** A TT gearmotor's double-D output shaft, across the flats. */
export const TT_FLATS = 3.7;

/**
 * What a TT gearmotor has besides its box, mm, the same within half a millimetre at DAGU, SunFounder, Yahboom, Adafruit
 * and DFRobot: a tab in front of the box (its size and hole Ø), a locating pin on one face, the collar round the shaft,
 * the hooks of the strap that holds the can (they stand out of both faces), the sleeve the can sits in. `*Back`: behind the shaft.
 */
export const TT = {
  tab: { l: 5, w: 5, t: 3, d: 2.8 },
  pin: { d: 4, h: 2, back: 11.1 },
  collarD: 7.5,
  hook: { out: 1.9, back: 26, l: 3 },
  sleeve: { l: 11, thin: 2.2 },
  /** the hole in the end of its shaft, for the wheel's screw */
  bore: { d: 1.8, l: 9 },
};

/** The screws through them. */
export const TT_SCREW = 3;

/** The two through holes of a TT's gearbox (a hand-made spec without them: the usual ones). */
export const ttHoles = (m: MotorSpec): { back: number; apart: number; d: number } => m.gearbox?.mount ?? { back: 20.3, apart: 17.5, d: 3 };

/** `tab: false`: the TT's front tab cut off. `shaft: false`: the body alone. */
export function motorMock(m: MotorSpec, o: { tab?: boolean; shaft?: boolean } = {}): S3 {
  const parts: S3[] = [];
  if (m.kind === 'tt' && m.gearbox) {
    const g = m.gearbox;
    const zo = m.len + g.len - g.outX;
    const { back, apart, d } = ttHoles(m);
    parts.push(canBody(m.d, m.flat, m.len), move(box(g.h - TT.sleeve.thin, g.w, TT.sleeve.l, 'xy'), 0, 0, m.len - TT.sleeve.l));
    parts.push(move(box(g.h + 2 * TT.hook.out, g.w, TT.hook.l, 'xy'), 0, 0, zo - TT.hook.back - TT.hook.l));
    parts.push(diff(move(box(g.h, g.w, g.len, 'xy'), 0, 0, m.len), ...[-1, 1].map((s) => move(cylX(d / 2, g.h + 2, { center: true }), 0, (s * apart) / 2, zo - back))));
    if (o.tab !== false) parts.push(diff(move(box(TT.tab.t, TT.tab.w, TT.tab.l + 0.1, 'xy'), 0, 0, m.len + g.len - 0.1), move(cylX(TT.tab.d / 2, 10, { center: true }), 0, 0, m.len + g.len + TT.tab.l / 2)));
    parts.push(move(cylX(TT.pin.d / 2, TT.pin.h + 0.1), g.h / 2 - 0.1, 0, zo - TT.pin.back));
    if (o.shaft === false) return union(...parts);
    // double-D output shaft, flats facing local ±Z, through both gearbox faces, a hole in either end
    const shaft = inter(cylX(m.shaftD / 2, g.h + 2 * m.shaftLen + 0.01, { center: true }), box(g.h + 2 * m.shaftLen + 2, m.shaftD + 1, TT_FLATS, true));
    const end = g.h / 2 + m.shaftLen;
    parts.push(move(diff(shaft, ...[-1, 1].map((s) => move(cylX(TT.bore.d / 2, TT.bore.l + 1), s > 0 ? end - TT.bore.l : -end - 1, 0, 0))), 0, 0, zo));
    parts.push(move(cylX(TT.collarD / 2, g.h + 1, { center: true }), 0, 0, zo));
    return union(...parts);
  }
  const body = canBody(m.d, m.flat, m.len);
  // end bell ring and terminals give the can some read
  const groove = (h: number, z: number) => move(diff(cyl(m.d / 2 + 1, h), cyl(m.d / 2 - 0.6, h)), 0, 0, z);
  // (a brushless can's cooling ribs stay inside its catalogue diameter: the mount's saddle fits it)
  parts.push(diff(body, ...(m.kind === 'brushless' ? [1, 2, 3].map((i) => groove(1.2, (m.len * i) / 4)) : [groove(0.8, m.len * 0.22)])));
  parts.push(move(box(1.2, 3, 3.5, 'xy'), 0, m.d * 0.28, -3), move(box(1.2, 3, 3.5, 'xy'), 0, -m.d * 0.28, -3));
  let z = m.len;
  if (m.kind === 'n20' && m.gearbox) {
    parts.push(move(box(m.flat || m.d, m.d, m.gearbox.len, 'xy'), 0, 0, z));
    z += m.gearbox.len;
  }
  // the threads in its face, as deep as a screw may go
  const depth = motorThread(m) + 0.2;
  const bores = [...motorFaceHoles(m), ...motorFaceHoles({ ...m, holeSpacing: m.holeSpacing2 }).map(([x, y]): [number, number] => [-y, x])]
    .map(([x, y]) => move(cyl(0.42 * m.screw, depth + 1), x, y, z - depth));
  const solid = bores.length ? [diff(union(...parts), ...bores)] : parts;
  if (m.bossH > 0) solid.push(move(cyl(m.bossD / 2, m.bossH), 0, 0, z));
  if (o.shaft !== false) solid.push(move(cyl(m.shaftD / 2, m.bossH + m.shaftLen), 0, 0, z));
  return union(...solid);
}

/** How far a screw may go into a motor's face: farther in are its windings or gears. */
export const motorThread = (m: Pick<MotorSpec, 'thread'>): number => m.thread ?? 2;

/**
 * The threaded holes in a motor's face (the pair `holeSpacing` apart), from its axis in motor-local X, Y: across the wide
 * side of a can with flats and of a gearmotor, along X of a round one.
 */
export function motorFaceHoles(m: MotorSpec): [number, number][] {
  if (!(m.holeSpacing > 0)) return [];
  const h = m.holeSpacing / 2;
  return motorHolesAcross(m) ? [[0, -h], [0, h]] : [[-h, 0], [h, 0]];
}

/** Whether a motor's face holes lie along its local Y (else X). */
export const motorHolesAcross = (m: MotorSpec): boolean => m.flat > 0 && m.flat < m.d;

/**
 * The countersunk screws that hold a motor's face to a wall `w` thick: the longest stock one that stays within the
 * thread, and how deep its head is sunk below the wall's face so that it still holds (`sink`, mostly 0).
 */
export function faceScrew(m: Pick<MotorSpec, 'thread' | 'screw'>, w: number): { len: number; sink: number } {
  const thread = motorThread(m);
  const len = [...CSK_STOCK].reverse().find((l) => l <= w + thread + 0.05) ?? CSK_STOCK[0];
  return { len, sink: Math.max(0, Math.round(10 * (Math.min(thread, 0.8 * m.screw) - (len - w))) / 10) };
}

/** Radius a screwdriver needs along a motor screw: a small screw's driver is thicker than its head. */
export const motorScrewAccessR = (screw: number): number => Math.max(screwSpec(screw).cskD + 0.8, 4.6) / 2;

/** The hole for one of a motor's face screws through a wall from z = 0 (the motor's face) to z = `w` (the head's side). */
export function faceScrewHole(m: Pick<MotorSpec, 'thread' | 'screw'>, w: number, tol: number): S3 {
  const { sink } = faceScrew(m, w);
  const hole = countersink(m.screw, tol, w - sink);
  return sink > 0 ? union(hole, move(cyl(motorScrewAccessR(m.screw), sink + 0.01), 0, 0, w - sink)) : hole;
}

/** What a motor's face pokes through the wall it is screwed to: its boss, or the bare shaft of one without. */
export const motorNoseD = (m: Pick<MotorSpec, 'bossD' | 'shaftD'>): number => Math.max(m.bossD, m.shaftD);

/** Output shaft point in motor-local coordinates. */
export function motorOutput(m: MotorSpec): { p: V3; axis: 'z' | 'x'; tip: number } {
  if (m.kind === 'tt' && m.gearbox) return { p: [0, 0, m.len + m.gearbox.len - m.gearbox.outX], axis: 'x', tip: m.gearbox.h / 2 + m.shaftLen };
  const gb = m.kind === 'n20' && m.gearbox ? m.gearbox.len : 0;
  return { p: [0, 0, m.len + gb + m.bossH], axis: 'z', tip: m.shaftLen };
}

/**
 * Motor mount: vertical face plate (in XY plane of the motor face, i.e. the
 * plate's normal is the motor axis) + flat-aware cradle + base flange.
 * Print orientation: base on the bed. Local frame of the result: motor axis
 * along +Y, motor face against the plate at y=0, motor axis height `axisZ`
 * above the base bottom; base spans x ∈ [-baseL/2, baseL/2], y ∈ [-depth, wall].
 * `screwsX`: with an axle bearing, the base screws keep within these x (the plate below ends there), beside the can.
 */
export function motorMount(m: MotorSpec, o: { axisZ: number; tol: number; wall: number; screw: number; bearingD?: number; bearingB?: number; bearingAt?: [number, number]; screwsX?: [number, number] }): { node: S3; toMount: Tf; baseHoles: [number, number][]; baseT: number; foot: [number, number, number, number] } {
  const w = o.wall;
  const r = m.d / 2;
  const depth = Math.min(m.len * 0.75, 40);
  // coaxial (no axle bearing to carry, the motor screwed to the face): a slim mount — thin cradle walls,
  // the face plate tapering to a round top over the motor, the base screws on ears beside the cradle (the
  // motor hangs over the base behind it); with a bearing the plate spans both, the screws behind the cradle
  const coax = !o.bearingAt;
  const sideW = coax ? Math.min(w, 2) : w;
  const cradleW = coax ? m.d + 2 * o.tol + 2 * sideW : m.d + 2 * w;
  const head = screwSpec(o.screw).headD;
  const earX = cradleW / 2 + head / 2 + 0.6;
  const baseL = coax ? 2 * (earX + head / 2 + 1.5) : Math.max(m.d + 16, 30);
  const baseT = Math.min(3, Math.max(2, w * 0.75));
  const plateH = o.axisZ + r + Math.min(4, w + 1);
  // face plate spans the motor and (if any) the axle bearing, not symmetric about the motor
  const bx0 = o.bearingAt ? o.bearingAt[0] - (o.bearingD ?? 10) / 2 - 5 : 0;
  const bx1 = o.bearingAt ? o.bearingAt[0] + (o.bearingD ?? 10) / 2 + 5 : 0;
  const px0 = Math.min(-baseL / 2, bx0);
  const px1 = Math.max(baseL / 2, bx1);
  const plateL = px1 - px0;
  const pcx = (px0 + px1) / 2;
  const topZ = Math.max(plateH, o.bearingAt ? o.bearingAt[1] + (o.bearingD ?? 10) / 2 + 4 : 0);
  // face plate in XZ (thickness along Y), from y=0 to y=w (gears are on the +Y side)
  const sp = screwSpec(m.screw);
  const topR = Math.max(r + Math.min(4, w + 1), m.holeSpacing / 2 + sp.cskD / 2 + 1.5, (m.bossD + 2 * o.tol + 0.6) / 2 + 2);
  const faceHalf = Math.max(cradleW / 2 + 2, Math.min(topR, baseL / 2));
  const shoulder = Math.min(o.axisZ, baseT + 3);
  let face: S3 = !coax
    ? move(extrude(rect(plateL, topZ, 4), w), pcx, topZ / 2, 0)
    : inter(extrude(poly(circleHull([{ x: 0, y: o.axisZ, r: topR }], [[-faceHalf, 0], [faceHalf, 0], [faceHalf, shoulder], [-faceHalf, shoulder]])), w), box(2 * (faceHalf + topR), topZ + topR, w, 'x')); // not below the base
  face = rotate(face, 90, 0, 0); // extrusion axis Z -> -Y ; spans y ∈ [-w, 0]
  face = move(face, 0, w, 0); // y ∈ [0, w]
  const cuts: S3[] = [];
  const axisHole = (d: number) => move(cylY(d / 2, 40, { center: true }), 0, 0, o.axisZ);
  cuts.push(axisHole(Math.max(m.bossD + 2 * o.tol + 0.6, m.shaftD + 1 + o.tol)));
  // countersunk on the gears' side: they (or the wheel) turn right over the heads
  for (const [x, z] of motorFaceHoles(m)) cuts.push(move(rotate(faceScrewHole(m, w, o.tol), -90, 0, 0), x, 0, o.axisZ + z));
  if (o.bearingAt && o.bearingD && o.bearingB) {
    const [bx, bz] = o.bearingAt;
    cuts.push(move(cylY((o.bearingD + o.tol) / 2, o.bearingB + 0.3), bx, w - o.bearingB - 0.29, bz));
    cuts.push(move(cylY((o.bearingD - 2.5) / 2, 40, { center: true }), bx, 0, bz));
  }
  // cradle behind the face (motor body is on -Y side): saddle shaped by the can (with flats), hollow
  // under it when the motor sits high (two side walls, open at the back and through the base: a tunnel
  // when printed plate down)
  const cradle = move(box(cradleW, depth, o.axisZ, 'x'), 0, -depth, 0);
  const cavW = cradleW - 2 * sideW;
  const cavTop = o.axisZ - r - o.tol - 1.6 - (m.kind === 'n20' && m.gearbox ? Math.max(0, (m.d - m.gearbox.h) / 2) : 0);
  const cavity = cavTop > baseT + 2 && cavW > 4 ? [move(box(cavW, depth + 1, cavTop + 1, 'x'), 0, -depth - 1, -1)] : [];
  // the can runs past the cradle over the base flange: cut the whole length
  const canCut = move(rotate(extrude(flattedCircle(m.d + 2 * o.tol, (m.flat || m.d) + 2 * o.tol, true), depth + 10), 90, 0, 0), 0, 1, o.axisZ);
  const canCutTop = move(box(m.d + 2 * o.tol, depth + 10, 100, 'x'), 0, -depth - 9, o.axisZ);
  // a gearmotor's gearbox is a block, not a round can: its corners need room too
  const gbCut = m.kind === 'n20' && m.gearbox
    ? [move(box((m.flat || m.d) + 2 * o.tol, m.gearbox.len + 1, m.d + 2 * o.tol, 'x'), 0, -m.gearbox.len - 0.5, o.axisZ - m.d / 2 - o.tol)]
    : [];
  // coax: base only under the face and cradle, its ears beside the cradle; else the screws behind it and
  // strap slots beside it
  const baseY0 = coax ? -depth : -depth - 8;
  const base = move(box(plateL, w - baseY0, baseT, 'x'), pcx, baseY0, 0);
  const holes: [number, number][] = coax
    ? [[-earX, -depth / 2], [earX, -depth / 2]]
    : [px0 + 5, px1 - 5].map((x) => {
      const near = r + o.tol + head / 2 + 0.6; // beside the can, which runs over the base
      const [lo, hi] = o.screwsX ?? [-Infinity, Infinity];
      return [x < 0 ? Math.max(x, Math.min(lo, -near)) : Math.min(x, Math.max(hi, near)), -depth - 4];
    });
  const straps = coax ? [] : [move(zipTieSlots(cradleW + 3), 0, -depth / 2, 0)];
  let node = union(face, cradle, base);
  node = diff(node, canCut, canCutTop, ...gbCut, ...cavity, ...cuts, ...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, 0)), ...straps);
  // printed face plate down: motor and axle loads stay in the plane of the layers,
  // cradle and base rise from the plate without supports
  return { node: move(rotate(node, -90, 0, 0), 0, 0, w), toMount: Tf.of().move(0, 0, -w).rot(90, 0, 0), baseHoles: holes, baseT, foot: [pcx - plateL / 2, baseY0, pcx + plateL / 2, w] };
}

// ------------------------------------------------------------------ gearmotor with its shaft out of the side

/** Face plate of a `sideShaftMount`; its lips round the gearbox; the room under the gearbox for the base screws. */
export const SIDE_MOUNT = { wall: 3.4, lip: 1.6, lipH: 4, foot: 3, under: 6.5 };

export type MotorTurn = 'front' | 'up' | 'back';

/**
 * How such a gearmotor (TT) lies round its shaft: `low` below the shaft to the bottom of the gearbox, `toAxle`
 * from the shaft to the mount's edge on the axle's side, `far` from the shaft to the motor's other end.
 */
export function sideShaftReach(m: MotorSpec, turn: MotorTurn, tol: number): { low: number; toAxle: number; far: number; high: number } {
  const g = m.gearbox!;
  const half = g.w / 2;
  const tail = g.len - g.outX + m.len;
  return turn === 'up'
    ? { low: g.outX, toAxle: half + tol + SIDE_MOUNT.lip, far: half + tol + SIDE_MOUNT.lip, high: tail }
    : { low: half, toAxle: g.outX, far: tail, high: half + tol + SIDE_MOUNT.lip };
}

/**
 * The least distance between pinion and axle with such a motor beside an axle `axleD` thick (`dz`: how far the
 * shaft must stand above the axle so that the gearbox clears the foot's screws), and the teeth it takes.
 */
export function sideShaftGears(m: MotorSpec, o: { turn: MotorTurn; tol: number; axleD: number; module: number; axleZ: number; baseZ: number }): { C: number; teeth: number; dz: number } {
  const r = sideShaftReach(m, o.turn, o.tol);
  const dz = Math.max(0, o.baseZ + r.low + SIDE_MOUNT.under - o.axleZ);
  const C = Math.hypot(r.toAxle + o.axleD / 2 + 1, dz);
  return { C, teeth: Math.ceil((2 * C) / o.module - 0.01), dz };
}

/** Does the TT's front tab clear an axle `axleD` thick, `C` from the shaft and `dz` below it? It points at the axle unless the motor stands up. */
export function ttTabClear(m: MotorSpec, turn: MotorTurn, C: number, dz: number, axleD: number): boolean {
  if (turn === 'up') return true;
  const x = Math.sqrt(Math.max(0, C * C - dz * dz)) - (m.gearbox!.outX + TT.tab.l);
  return Math.hypot(Math.max(0, x), Math.max(0, dz - TT.tab.w / 2)) >= axleD / 2 + 0.5;
}

/**
 * Mount for a gearmotor whose shaft leaves the side of its gearbox (TT): a plate against that side, the shaft
 * through it, lips round the gearbox; two countersunk screws through the plate and the gearbox's own holes
 * (`motorHoles` in the plate's frame: x, height over the foot). The foot runs under the gearbox. Local frame as `motorMount`:
 * plate at y ∈ [0, wall], gears at +Y, the shaft at x = 0 and `axisZ` above the foot; the body points to +X, up or -X.
 * Printed plate down.
 */
export function sideShaftMount(m: MotorSpec, o: { axisZ: number; turn: MotorTurn; tol: number; screw: number }): { node: S3; toMount: Tf; baseHoles: [number, number][]; baseT: number; foot: [number, number, number, number]; motorTf: Tf; motorHoles: [number, number][] } {
  const g = m.gearbox!;
  const { wall: w, lip, lipH, foot: ft } = SIDE_MOUNT;
  const half = g.w / 2 + o.tol;
  const u0 = -g.outX;
  const u1 = Math.min(g.len - g.outX, TT.hook.back - 0.4); // short of the strap's hooks
  // plate and lips are drawn in (u, v): u from the shaft along the body, v across it; then turned
  const deg = o.turn === 'front' ? 0 : o.turn === 'up' ? 90 : 180;
  const turned = (n: S3) => move(rotate(rotate(n, 0, 0, deg), 90, 0, 0), 0, 0, o.axisZ); // z -> -y (inboard)
  const uBox = (ua: number, ub: number, va: number, vb: number, za: number, zb: number) => move(box(ub - ua, vb - va, zb - za), ua, va, za);
  const x0 = o.turn === 'up' ? -half - lip : o.turn === 'front' ? u0 : -u1;
  const x1 = o.turn === 'up' ? half + lip : o.turn === 'front' ? u1 : -u0;
  const depth = Math.min(g.h, 17);
  const plate = turned(uBox(u0, u1, -half - lip, half + lip, -w, 0));
  const lips = [-1, 1].map((s) => turned(uBox(u0, u1, s > 0 ? half : -half - lip, s > 0 ? half + lip : -half, -0.01, lipH)));
  const stem = move(box(x1 - x0, w, o.axisZ), x0, 0, 0);
  const foot = move(box(x1 - x0, depth + w, ft), x0, -depth, 0);
  // a 45° bead along the foot's root
  const bead = move(rotate(extrude(poly([[0, 0], [3, 0], [0, 3]]), x1 - x0), 90, 0, -90), x1, 0.01, ft - 0.01);
  const head = screwSpec(o.screw).headD;
  const hy = -Math.min(depth - head / 2 - 1.2, 3 + head / 2 + 3);
  const holes: [number, number][] = [[x0 + head / 2 + 2, hy], [x1 - head / 2 - 2, hy]];
  // the motor's screws, heads flush on the gear side (drawn frame: that side at z = -w)
  const { back, apart } = ttHoles(m);
  const uv = [-1, 1].map((s): [number, number] => [back, (s * apart) / 2]);
  const at = (deg * Math.PI) / 180;
  const motorHoles = uv.map(([u, v]): [number, number] => [u * Math.cos(at) - v * Math.sin(at), o.axisZ + u * Math.sin(at) + v * Math.cos(at)]);
  const bores = uv.map(([u, v]) => turned(move(rotate(countersink(TT_SCREW, o.tol, 0), 180, 0, 0), u, v, -w)));
  // a pocket for the pin (on this face or the other one, by the side the motor is on), a window for the tab that points into the foot
  const pin = turned(move(cyl(TT.pin.d / 2 + 0.3, 10), TT.pin.back, 0, -TT.pin.h - 0.2));
  const tab = o.turn === 'up' ? [move(box(TT.tab.w + 1, TT.tab.t + 1, 2 * ft + 2, true), 0, -g.h / 2, 0)] : [];
  const node = diff(
    union(plate, stem, foot, bead, ...lips),
    move(cylY(Math.max(TT.collarD, m.shaftD + 2) / 2 + 0.3 + o.tol, 40, { center: true }), 0, 0, o.axisZ),
    ...bores, pin, ...tab,
    ...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, 0)),
  );
  const out = motorOutput(m);
  const [rx, ry] = o.turn === 'up' ? [180, 0] : [0, o.turn === 'front' ? -90 : 90];
  const motorTf = Tf.of().move(0, 0, -out.p[2]).rot(0, 0, 90).rot(rx, ry, 0).move(0, -g.h / 2, o.axisZ);
  return { node: move(rotate(node, -90, 0, 0), 0, 0, w), toMount: Tf.of().move(0, 0, -w).rot(90, 0, 0), baseHoles: holes, baseT: ft, foot: [x0, -depth, x1, w], motorTf, motorHoles };
}

// ------------------------------------------------------------------ servo

export function servoMock(s: ServoSpec): S3 {
  const x0 = -s.bodyL / 2;
  const body = move(box(s.bodyL, s.bodyW, s.bodyH, 'xy'), 0, 0, 0);
  const ears = diff(
    move(box(s.flangeL, s.bodyW, s.flangeT, 'xy'), 0, 0, s.flangeZ),
    ...earHoles(s).map(([x, y]) => move(holeZ(s.holeD), x, y, 0)),
  );
  const dome = move(cyl(s.bodyW * 0.42, s.shaftTopZ - s.bodyH - 1.2), x0 + s.shaftX, 0, s.bodyH);
  const spline = move(cyl(s.splineD / 2, 1.2), x0 + s.shaftX, 0, s.shaftTopZ - 1.2);
  return union(body, ears, dome, spline);
}

export function earHoles(s: ServoSpec): [number, number][] {
  const ys = s.holeSpacingW > 0 ? [-s.holeSpacingW / 2, s.holeSpacingW / 2] : [0];
  const out: [number, number][] = [];
  for (const x of [-s.holeSpacing / 2, s.holeSpacing / 2]) for (const y of ys) out.push([x, y]);
  return out;
}

/** Spline position in servo-local coordinates. */
export const servoSpline = (s: ServoSpec): V3 => [-s.bodyL / 2 + s.shaftX, 0, s.shaftTopZ];

/**
 * How far to each side of its spline a `hornMock` reaches over a strip `stripW` wide across its arm root
 * (the front beam under a bridge servo) when it turns up to `deg` either way.
 */
export function hornSweepHalfW(s: ServoSpec, armLen: number, deg: number, stripW: number): number {
  const r0 = s.splineD / 2 + 1.5;
  let m = s.splineD / 2 + 2.2; // the hub
  for (let j = 0; j <= 8; j++) {
    const th = (((deg * j) / 8) * Math.PI) / 180;
    for (let i = 0; i <= 40; i++) {
      const d = (armLen * i) / 40;
      const w = r0 + ((1.8 - r0) * i) / 40;
      for (const sw of [1, -1]) {
        const x = d * Math.cos(th) - sw * w * Math.sin(th);
        if (Math.abs(x) <= stripW / 2) m = Math.max(m, Math.abs(d * Math.sin(th) + sw * w * Math.cos(th)));
      }
    }
  }
  return m;
}

/** Single-arm horn, hub at origin, arm along +X, base at z=0. */
export function hornMock(s: ServoSpec, armLen: number): S3 {
  const t = 2;
  const hub = cyl(s.splineD / 2 + 2.2, 4);
  const arm = extrude({ t: 'poly', pts: [[0, -s.splineD / 2 - 1.5], [armLen, -1.8], [armLen + 1.8, 0], [armLen, 1.8], [0, s.splineD / 2 + 1.5]] }, t);
  return diff(union(hub, move(arm, 0, 0, 2)), ...[armLen * 0.55, armLen * 0.78, armLen].map((x) => move(holeZ(1.4), x, 0, 0)));
}

/**
 * Servo mount: two towers that carry a servo standing upright (spline up) by its ears, on a base frame
 * with a window under the body (the body stands on what is under the mount when `lift` is under the
 * base's 3 mm, else on the base). Body centred on x = 0 along X; base bottom at z = 0, body bottom at
 * z = `lift`. Two screws down through the base beside the body.
 */
export function servoMount(s: ServoSpec, o: { tol: number; screw: number; lift: number }): { node: S3; baseHoles: [number, number][]; baseL: number; baseW: number } {
  const T = 3;
  const towerZ = o.lift + s.flangeZ;
  const gap = s.bodyL + 2 * o.tol;
  const towerL = (s.flangeL - gap) / 2 + 3;
  const towerW = s.bodyW + 4;
  const tower = (sign: number) => move(box(towerL, towerW, towerZ, 'y'), sign > 0 ? gap / 2 : -gap / 2 - towerL, 0, 0);
  const sp = screwSpec(o.screw);
  const holeY = towerW / 2 + sp.headD / 2 + 0.8;
  const baseL = s.flangeL + 6;
  const baseW = 2 * (holeY + sp.headD / 2 + 1.5);
  const base = box(baseL, baseW, T, 'xy');
  const holes: [number, number][] = [[0, -holeY], [0, holeY]];
  const cuts = [
    ...earHoles(s).map(([x, y]) => move(screwTap(Math.min(s.holeD, 3) >= 2.4 ? 3 : 2, towerZ * 2), x, y, 0)),
    ...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, 0)),
    ...(o.lift < T ? [box(gap + 1, s.bodyW + 2 * o.tol + 1, 2 * T + 2, true)] : []),
  ];
  return { node: diff(union(base, tower(1), tower(-1)), ...cuts), baseHoles: holes, baseL, baseW };
}

/**
 * Cradle for a servo lying on its side (spline along +X, its length across): two posts behind the ears
 * take the ear screws (tapped, along X), a base under the body with a screw down each side of it. Frame:
 * the servo's bottom face at x = 0, body centred on y = 0, base bottom z = 0, body bottom z = `lift` (on
 * the plate through a window under 3 mm, else on a pad that high). Symmetric in y: either way round.
 */
export function servoCradleSide(s: ServoSpec, o: { tol: number; screw: number; lift: number }): { node: S3; baseHoles: [number, number][]; x0: number; x1: number; halfW: number; lift: number } {
  const T = 3;
  const lift = o.lift < T ? 0 : o.lift;
  const postT = 4;
  const sp = screwSpec(o.screw);
  const gapY = s.bodyL / 2 + o.tol;
  const postY1 = s.flangeL / 2 + 1.5;
  const postX0 = s.flangeZ - postT;
  const bx = Math.max(2.3, Math.min(4, postX0 - sp.headD / 2 - 0.6));
  const x0 = Math.min(-1.5, bx - sp.headD / 2 - 1.2);
  const by = gapY + 0.8 + sp.headD / 2;
  const halfW = Math.max(postY1, by + sp.headD / 2 + 1.5);
  const top = lift + s.bodyW;
  const base = move(box(s.flangeZ - x0, 2 * halfW, T, 'y'), x0, 0, 0);
  const pad = lift > 0 ? [move(box(s.flangeZ - x0, 2 * gapY, lift, 'y'), x0, 0, 0)] : [];
  const posts = [-1, 1].map((sy) => move(box(postT, postY1 - gapY, top, 'xy'), postX0 + postT / 2, (sy * (gapY + postY1)) / 2, 0));
  const earM = Math.min(s.holeD, 3) >= 2.4 ? 3 : 2;
  const holes: [number, number][] = [[bx, -by], [bx, by]];
  const node = diff(
    union(base, ...pad, ...posts),
    ...earHoles(s).map(([ex, ey]) => move(rotate(screwTap(earM, postT + 2), 0, 90, 0), postX0 + postT / 2, ex, lift + s.bodyW / 2 + ey)),
    ...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, 0)),
    ...(lift === 0 ? [move(box(s.flangeZ - x0 + 2, 2 * gapY, 2 * T + 2, 'y'), x0 - 1, 0, -1)] : []),
  );
  return { node, baseHoles: holes, x0, x1: s.flangeZ, halfW, lift };
}

/**
 * Seat of the steering servo on a solid axle: the servo stands in front of the housing, spline up, across the
 * car (spline end toward -Y), its ears on two arms that grow forward from the housing's top half. Axle frame
 * (axle centre at the origin): the body's rear face at x = `x0`, centred on y = `cy`, ear undersides at `earZ`.
 * The arms start at the housing's split plane, so they lie on the bed in print. `cuts`: tapped ear holes.
 */
export function axleServoSeat(s: ServoSpec, o: { tol: number; x0: number; cy: number; earZ: number }): { arms: S3[]; cuts: S3[] } {
  const y0 = s.bodyL / 2 + o.tol + 0.3;
  const y1 = s.flangeL / 2 + 1.2;
  const xc = o.x0 + s.bodyW / 2;
  return {
    arms: [-1, 1].map((k) => move(box(o.x0 + s.bodyW + 1, y1 - y0, o.earZ, 'xy'), (o.x0 + s.bodyW + 1) / 2, o.cy + (k * (y0 + y1)) / 2, 0)),
    cuts: earHoles(s).map(([x, y]) => move(screwTap(s.holeD >= 2.4 ? 3 : 2, 2 * o.earZ - 1), xc - y, o.cy + x, o.earZ)),
  };
}

/**
 * Bridge that hangs a servo upside down over a front beam: a roof at the ear
 * plane with a window for the body, two legs down to the beam bar beside the
 * body. Vehicle frame: servo body centred on x=0, y=0, ear plane z=0 (roof
 * above it), legs at x = legX ± 5 down to z = -drop, one screw down each leg
 * at y = ±legY. Printed roof down (`node` is turned, `toVehicle` maps back).
 */
/**
 * Bridge that hangs a servo upside down by its ears: a roof with the body cut-out and two legs `drop`
 * long at x = `legX`. Legs take a screw through from the roof (into a beam), or with `legTap` a
 * self-tapping screw from below (standing on a plate).
 */
export function servoBridge(s: ServoSpec, o: { tol: number; screw: number; drop: number; legX: number | number[]; legTap?: boolean }): { node: S3; toVehicle: Tf; legY: number; L: number } {
  const T = 3;
  const legT = 6;
  const legY = s.bodyW / 2 + 1 + legT / 2;
  const L = s.flangeL + 8;
  const W = 2 * (legY + legT / 2);
  const roof = box(L, W, T, 'xy');
  const legXs = Array.isArray(o.legX) ? o.legX : [o.legX];
  const legs = legXs.flatMap((lx) => [-1, 1].map((sy) => move(box(10, legT, o.drop, true), lx, sy * legY, -o.drop / 2)));
  const node = diff(
    union(roof, ...legs),
    move(box(s.bodyL + 2 * o.tol + 1, s.bodyW + 2 * o.tol + 1, 20, true), 0, 0, 0),
    ...earHoles(s).map(([x, y]) => move(screwTap(s.holeD >= 2.4 ? 3 : 2, 12), x, y, 0)),
    ...legXs.flatMap((lx) => [-1, 1].map((sy) => (o.legTap ? move(screwTap(o.screw, 24), lx, sy * legY, -o.drop) : move(screwClear(o.screw, o.tol, 200), lx, sy * legY, 0)))),
  );
  return { node: move(rotate(node, 180, 0, 0), 0, 0, T), toVehicle: Tf.of().move(0, 0, -T).rot(180, 0, 0), legY, L };
}

// ------------------------------------------------------------------ linear actuator

/** Centre of the frame part (between the motor and the far end) along the actuator X: the slider's mid-stroke position. */
export const linearMid = (l: LinearSpec): number => (-l.len / 2 + l.motorL + l.len / 2) / 2;

/** Micro linear stepper mock: motor + gearhead at -X, U-frame with the lead screw, slider at mid-stroke. Base z=0. */
export function linearMock(l: LinearSpec): S3 {
  const fx0 = -l.len / 2 + l.motorL;
  const fL = l.len / 2 - fx0;
  const fc = linearMid(l);
  const za = Math.max(l.motorD / 2, l.h / 2);
  const motor = move(cylX(l.motorD / 2, l.motorL), -l.len / 2, 0, za);
  const base = diff(move(box(fL, l.frameW, 1, 'xy'), fc, 0, 0), ...[-1, 1].map((s) => move(holeZ(l.holeD, 4), fc + (s * l.holeSpacing) / 2, 0, -1)));
  const walls = [fx0 + 0.5, l.len / 2 - 0.5].map((x) => move(box(1, l.frameW, l.h - 0.8, 'xy'), x, 0, 0));
  const screw = move(cylX(0.6, fL - 1), fx0 + 0.5, 0, za);
  return union(motor, base, ...walls, screw);
}

/** How far the slider can go each way from mid-stroke: the stroke, or less if the frame is too short for it. */
export function linearTravel(l: LinearSpec): number {
  const free = (l.len - l.motorL - 2 - l.sliderL) / 2; // between the frame's 1 mm end walls
  return Math.max(0, Math.min(l.stroke / 2, free));
}

/**
 * The actuator's slider (same frame as `linearMock`, at mid-stroke): a separate part because it travels
 * along the lead screw with the pin while the frame stays put.
 */
export function linearSliderMock(l: LinearSpec): S3 {
  const fc = linearMid(l);
  const za = Math.max(l.motorD / 2, l.h / 2);
  return diff(
    move(box(l.sliderL, l.frameW - 1.2, l.h - 1.2, 'xy'), fc, 0, 1.2),
    move(holeZ(l.pinD, 3), fc, 0, l.h - 2.5),
    move(cylX(0.7, l.sliderL + 2), fc - l.sliderL / 2 - 1, 0, za),
  );
}

/**
 * Pedestal that lifts a linear actuator to height `h` (its top), with a 0.8 mm locating pocket for the
 * frame base, tapped holes for the actuator's two base screws and two screw flanges on its +Y side
 * (so it is no longer than the actuator along X). Same X as the actuator; base z=0, prints as modelled.
 * `back`: how far the flanges reach along +Y.
 */
export function linearCradle(l: LinearSpec, o: { h: number; tol: number; screw: number }): { node: S3; seat: number; holes: [number, number][]; halfW: number; back: number } {
  const W = l.frameW + 4.8;
  const L = l.len + 4;
  const sc = screwSpec(o.screw);
  const tabL = sc.headD + 4;
  const tabX = L / 2 - tabL / 2;
  const tabY = W / 2 + tabL / 2 - 0.5;
  const block = box(L, W, o.h, 'xy');
  const tabs = [-1, 1].map((s) => move(box(tabL, tabL, 3, 'xy'), s * tabX, tabY, 0));
  const fc = linearMid(l);
  const fL = l.len / 2 - (-l.len / 2 + l.motorL);
  const node = diff(
    union(block, ...tabs),
    // frame pocket, and a deeper bay under the round motor
    move(box(fL + 2 * o.tol, l.frameW + 2 * o.tol, 2, 'xy'), fc, 0, o.h - 0.8),
    move(box(l.motorL + 2 * o.tol, l.motorD + 2 * o.tol, 2, 'xy'), -l.len / 2 + l.motorL / 2, 0, o.h - 0.8),
    ...[-1, 1].map((s) => move(holeZ(l.holeD * 0.8, 7), fc + (s * l.holeSpacing) / 2, 0, o.h - 6)),
    ...[-1, 1].map((s) => move(screwClear(o.screw, o.tol, 20), s * tabX, tabY, -1)),
  );
  return { node, seat: o.h - 0.8, holes: [[-tabX, tabY], [tabX, tabY]], halfW: W / 2, back: tabY + tabL / 2 };
}

// ------------------------------------------------------------------ battery

export interface PackLayout { cols: number; layers: number; l: number; w: number; h: number }

/** The pack as it lies in its holder (before the holder turns along/across): `up` stands it on a side or end. */
export function packLayout(b: BatterySpec & { series: number; parallel: number }): PackLayout {
  if (b.kind === 'flat') {
    const [l, w, h] = [b.l ?? 70, b.w ?? 34, b.h ?? 15];
    return b.up === 'w' ? { cols: 1, layers: 1, l, w: h, h: w } : b.up === 'l' ? { cols: 1, layers: 1, l: h, w, h: l } : { cols: 1, layers: 1, l, w, h };
  }
  const n = Math.max(1, b.series * b.parallel);
  const side = Math.min(n, 4);
  // on its side: the cells stacked (two or more layers of a row as wide as the flat pack is tall)
  const cols = b.up === 'w' ? Math.ceil(n / side) : side;
  const layers = Math.ceil(n / cols);
  const d = b.d ?? 18.4;
  return { cols, layers, l: (b.len ?? 65) + 2, w: cols * d, h: layers * d };
}

export function batteryMock(b: BatterySpec & { series: number; parallel: number }): S3 {
  const p = packLayout(b);
  if (b.kind === 'flat') {
    const pack = extrude(rect(p.l, p.w, 2), p.h);
    const label = move(box(p.l * 0.6, p.w + 0.4, p.h * 0.5, 'xy'), 0, 0, p.h * 0.25);
    return union(pack, label);
  }
  const d = b.d ?? 18.4;
  const cells: S3[] = [];
  for (let k = 0; k < p.layers; k++)
    for (let i = 0; i < p.cols; i++) {
      const y = -p.w / 2 + d / 2 + i * d;
      cells.push(move(cylX(d / 2 - 0.1, p.l - 2, { center: true }), 0, y, d / 2 + k * d));
      cells.push(move(cylX(d * 0.18, p.l - 0.4, { center: true }), 0, y, d / 2 + k * d));
    }
  return union(...cells);
}

/** Battery tray/holder: cradles for cells or a walled tray for a flat pack, with strap slots. */
export function batteryHolder(b: BatterySpec & { series: number; parallel: number }, o: { tol: number; screw: number; towers?: number; offY?: number }): { node: S3; baseHoles: [number, number][]; floor: number; towers: [number, number][] } {
  const inner = batteryHolderInner(b, o);
  if (!o.towers) return { ...inner, towers: [] };
  // super-compact: four corner columns carry the electronics deck over the pack (tapped tops)
  const p = packLayout(b);
  const L = p.l + 2 * o.tol + 4.8;
  const W = p.w + 2 * o.tol + 4.8;
  const towers: [number, number][] = [[-L / 2 - 1, -W / 2 - 1], [L / 2 + 1, -W / 2 - 1], [L / 2 + 1, W / 2 + 1], [-L / 2 - 1, W / 2 + 1]];
  const node = diff(union(inner.node, ...towers.map(([x, y]) => move(cyl(3.5, o.towers!), x, y, 0))), ...towers.map(([x, y]) => move(screwTap(o.screw, 20), x, y, o.towers!)));
  return { ...inner, node, towers };
}

/** Battery tray/holder: footprint (L, W) = pack + tolerance + 2.4 mm walls. */
export const batteryHolderSize = (b: BatterySpec & { series: number; parallel: number }, tol: number): { L: number; W: number } => {
  const p = packLayout(b);
  return { L: p.l + 2 * tol + 4.8, W: p.w + 2 * tol + 4.8 };
};

function batteryHolderInner(b: BatterySpec & { series: number; parallel: number }, o: { tol: number; screw: number; offY?: number }): { node: S3; baseHoles: [number, number][]; floor: number } {
  const p = packLayout(b);
  // walls and floor; the pack lies on the floor right over the screws: countersunk heads
  // (DIN 7991, at most 2.3 mm tall up to M4) sit flush in it
  const t = 2.4;
  const L = p.l + 2 * o.tol + 2 * t;
  const W = p.w + 2 * o.tol + 2 * t;
  const strapX = Math.min(p.l * 0.3, 25);
  // `offY`: the two screws that far off the middle line, on either side of it
  const oy = Math.max(0, Math.min(o.offY ?? 0, W / 2 - 6));
  const holes: [number, number][] = [[-L / 2 + 6, -oy], [L / 2 - 6, oy]];
  if (b.kind === 'flat') {
    const wallH = Math.min(p.h * 0.6, 12);
    let node = diff(
      extrude(rect(L, W, 3), t + wallH),
      move(extrude(rect(p.l + 2 * o.tol, p.w + 2 * o.tol, 1.5), 50), 0, 0, t),
      move(box(p.l * 0.55, W + 2, 50, 'xy'), 0, 0, t + 3),
    );
    node = diff(node, ...[-strapX, strapX].map((x) => move(box(3, W - 2 * t - 2, 20, true), x, 0, 0)), ...holes.map(([x, y]) => move(countersink(o.screw, o.tol, t), x, y, 0)));
    return { node, baseHoles: holes, floor: t };
  }
  const d = (b.d ?? 18.4) + 2 * o.tol;
  const cradleH = d * 0.55;
  let node = extrude(rect(L, W, 2), t + cradleH);
  const pockets: S3[] = [];
  for (let i = 0; i < p.cols; i++) {
    const y = -p.w / 2 + (b.d ?? 18.4) / 2 + i * (b.d ?? 18.4);
    pockets.push(move(cylX(d / 2, p.l + 2 * o.tol, { center: true }), 0, y, t + d / 2));
  }
  // end walls hold the contacts
  const ends = union(move(box(t, W, d * 0.9 + t, 'y'), -L / 2, 0, 0), move(box(t, W, d * 0.9 + t, 'y'), L / 2 - t, 0, 0));
  node = union(node, ends);
  node = diff(
    node,
    ...pockets,
    move(box(p.l + 2 * o.tol, p.w + 2 * o.tol, 100, 'xy'), 0, 0, t + d / 2),
    ...[-strapX, strapX].map((x) => move(box(3, W - 2 * t - 2, 20, true), x, 0, 0)),
    // contact tab slots in the end walls
    ...Array.from({ length: p.cols }, (_, i) => -p.w / 2 + (b.d ?? 18.4) / 2 + i * (b.d ?? 18.4)).flatMap((y) => [
      move(box(1.2, 6, d, 'xy'), -L / 2 + t + 0.4, y, t),
      move(box(1.2, 6, d, 'xy'), L / 2 - t - 0.4, y, t),
    ]),
    ...holes.map(([x, y]) => move(countersink(o.screw, o.tol, t), x, y, 0)),
  );
  return { node, baseHoles: holes, floor: t };
}

// ------------------------------------------------------------------ boards

export function boardMock(b: BoardSpec): S3 {
  const over = b.over ?? 0;
  const pcb = diff(move(box(b.l - over, b.w, 1.6, 'xy'), -over / 2, 0, 0), ...b.holes.map((h) => move(holeZ(b.holeD), h.x - b.l / 2, h.y - b.w / 2, 0)));
  const compH = Math.max(0.5, b.h - 1.6);
  const inset = b.holes.length ? Math.max(4, b.holeD + 2.5) : 1.5;
  const right = over ? 0 : inset; // a module that reaches past the board's end
  const comp = move(extrude(rect(Math.max(4, b.l - inset - right), Math.max(4, b.w - 2 * (over ? 5 : inset)), 1), compH), (inset - right) / 2, 0, 1.6);
  const pins = b.under ? [-1, 1].map((s) => move(box(Math.max(4, b.l - over - 11), 0.7, b.under! + 0.1, 'xy'), -over / 2, s * (b.w / 2 - 1.4), -b.under!)) : [];
  // nothing on the board round its holes: room for a screw's head above, a standoff below
  const free = (r: number) => b.holes.map((h) => move(cyl(r, 200, { center: true }), h.x - b.l / 2, h.y - b.w / 2, 0));
  const head = screwSpec(boardScrewM(b.holeD)).headD / 2 + 0.8;
  return b.holes.length ? union(pcb, diff(comp, ...free(head)), ...pins.map((p) => diff(p, ...free(boardBossR(b) + 0.3)))) : union(pcb, comp, ...pins);
}

/** Screw size for a board's mounting holes (self-tapping into the printed standoffs). */
export function boardScrewM(holeD: number): number {
  return holeD >= 3.1 ? 3 : holeD >= 2.6 ? 2.5 : holeD >= 2.05 ? 2 : 1.6;
}

/** The hole a board's screw taps in its standoff, and the standoff's radius: slim under small boards, whose pins begin right beside. */
const boardTap = (b: BoardSpec): S3 => screwTap(boardScrewM(b.holeD), 60);
const boardBossR = (b: BoardSpec): number => ({ 1.6: 1.65, 2: 2.25 } as Record<number, number>)[boardScrewM(b.holeD)] ?? b.holeD / 2 + 1.8;

/** How high a board lies over the deck: on standoffs or in clips, its pins clear of the plate. */
const boardLift = (b: BoardSpec): number => (b.holes.length ? Math.max(4, (b.under ?? 0) + 1) : b.under ? b.under + 0.6 : 0.4);

/** Standing-board bracket proportions (`boardStand`): upright, flange behind, gap under the board. */
const STAND = { tU: 3, tF: 3, lift: 2, gT: 2.4 };
/** A standing board's back off its bracket. */
const standBoss = (b: BoardSpec): number => Math.max(4, (b.under ?? 0) + 1);

/** Flange depth behind the upright: room for the screw head clear of it. */
const standFlange = (screw: number): number => screwSpec(screw).headD + 3.5;

/** Bracket width along the board's face: the board, or the two flange screws clear of the gussets. */
const standWidth = (face: number, screw: number): number => Math.max(face, 2 * (STAND.gT + screwSpec(screw).headD + 1.6) + 4);

export interface StandSlot {
  /** bracket frame (board face along X, board on +Y, base z = 0) to deck frame (z = 0: deck top) */
  tf: Mat4;
  /** the board (boardMock frame) to the bracket frame */
  board: Mat4;
  /** flange screw positions in the deck frame */
  screws: [number, number][];
  /** the board's sizes along its face and up */
  face: number;
  up: number;
}

export interface DeckSlot {
  board: BoardSpec;
  /** footprint centre and sizes on the deck (deck frame, X forward); fz = height over the deck top */
  x: number;
  y: number;
  fx: number;
  fy: number;
  fz: number;
  ax: Axes;
  /** the board (boardMock frame) to the deck frame (z = 0 at the deck top) */
  tf: Mat4;
  /** standing boards: their bracket */
  stand?: StandSlot;
}

/** Rotation whose columns put the board's own l, w, h axes along `cols` (unit vectors), det fixed by w. */
function rotCols(cl: V3, cw: V3, ch: V3): Mat4 {
  const det = cl[0] * (cw[1] * ch[2] - cw[2] * ch[1]) - cl[1] * (cw[0] * ch[2] - cw[2] * ch[0]) + cl[2] * (cw[0] * ch[1] - cw[1] * ch[0]);
  const w = det < 0 ? cw.map((v) => -v) : cw;
  return [cl[0], cl[1], cl[2], 0, w[0], w[1], w[2], 0, ch[0], ch[1], ch[2], 0, 0, 0, 0, 1];
}
const E: Record<'x' | 'y' | 'z', V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/**
 * A board's footprint and placement before packing (centred at the deck origin). Flat: on standoffs or in clips
 * (`boardLift`). Standing: on its bracket, the bracket's flange on two 4 mm deck bosses, the board's back
 * on standoffs off the upright (`standBoss`), components facing away from it.
 */
function orientBoard(b: BoardSpec, screw: number): Omit<DeckSlot, 'x' | 'y'> {
  const ax = boardAxes(b);
  const axisOf = (d: Dim): V3 => E[(['x', 'y', 'z'] as const)[ax.indexOf(d)]];
  if (ax[2] === 'h') {
    const lift = boardLift(b);
    const tf = mul(translation(0, 0, lift), rotCols(axisOf('l'), axisOf('w'), E.z));
    return { board: b, ax, fx: dimOf(b, ax[0]), fy: dimOf(b, ax[1]), fz: lift + b.h, tf };
  }
  // standing: built face along X (normal +Y), then turned 90° about Z when its face runs along Y
  const across = ax[0] === 'h';
  const faceD: Dim = across ? ax[1] : ax[0];
  const face = dimOf(b, faceD);
  const up = dimOf(b, ax[2]);
  const fl = standFlange(screw);
  const W = standWidth(face, screw);
  const back = STAND.tU + standBoss(b); // the board's back off the upright's rear face
  const depth = fl + back + b.h;
  const y0 = -depth / 2 + fl; // the upright's rear face in a footprint centred on 0
  const z0 = 4; // the bracket base on the deck bosses
  const canon = rotCols(faceD === 'l' ? E.x : E.z, faceD === 'w' ? E.x : E.z, E.y);
  const boardC = mul(translation(0, back, STAND.lift + up / 2), canon); // board in the bracket frame
  const toDeck = mul(across ? rotZ(90) : identity(), translation(0, y0, z0));
  const hy = -(screwSpec(screw).headD / 2 + 0.8);
  const hx = W / 2 - STAND.gT - screwSpec(screw).headD / 2 - 0.8;
  const screws = ([[-hx, hy], [hx, hy]] as const).map(([x, y]) => apply(toDeck, [x, y, 0]).slice(0, 2) as [number, number]);
  return {
    board: b, ax,
    fx: across ? depth : W, fy: across ? W : depth, fz: z0 + STAND.lift + up,
    tf: mul(toDeck, boardC),
    stand: { tf: toDeck, board: boardC, screws, face, up },
  };
}

/** Pack boards onto a deck: simple shelf packing along X in rows, each board as its orientation lays it. */
export function packBoards(boards: BoardSpec[], maxW: number, gap = 4, screw = 3): { slots: DeckSlot[]; l: number; w: number } {
  const sorted = boards.map((b) => orientBoard(b, screw)).sort((a, b) => b.fy - a.fy);
  const rows: { items: typeof sorted; w: number; l: number }[] = [];
  for (const b of sorted) {
    const row = rows.find((r) => r.w + gap + b.fy <= maxW && r.items.length < 3);
    if (row && rows.length > 0) {
      row.items.push(b);
      row.w += gap + b.fy;
      row.l = Math.max(row.l, b.fx);
    } else rows.push({ items: [b], w: b.fy, l: b.fx });
  }
  // rows are laid out along X; items in a row along Y
  const slots: DeckSlot[] = [];
  const totalL = rows.reduce((s, r) => s + r.l, 0) + gap * Math.max(0, rows.length - 1);
  let x = -totalL / 2;
  let maxRowW = 0;
  for (const r of rows) {
    let y = -r.w / 2;
    for (const b of r.items) {
      const at = translation(x + r.l / 2, y + b.fy / 2, 0);
      const stand = b.stand && { ...b.stand, tf: mul(at, b.stand.tf), screws: b.stand.screws.map(([sx, sy]) => [sx + x + r.l / 2, sy + y + b.fy / 2] as [number, number]) };
      slots.push({ ...b, x: x + r.l / 2, y: y + b.fy / 2, tf: mul(at, b.tf), stand });
      y += b.fy + gap;
    }
    maxRowW = Math.max(maxRowW, r.w);
    x += r.l + gap;
  }
  return { slots, l: totalL, w: maxRowW };
}

/** The same boards moved by (dx, dy) on the deck. */
export const shiftSlots = (slots: DeckSlot[], dx: number, dy: number): DeckSlot[] => slots.map((s) => ({
  ...s, x: s.x + dx, y: s.y + dy, tf: mul(translation(dx, dy, 0), s.tf),
  ...(s.stand ? { stand: { ...s.stand, tf: mul(translation(dx, dy, 0), s.stand.tf), screws: s.stand.screws.map(([x, y]) => [x + dx, y + dy] as [number, number]) } } : {}),
}));

/** A board's mounting holes in the deck frame (z = 0 at the deck top). */
export const boardHoles = (s: DeckSlot): V3[] => s.board.holes.map((h) => apply(s.tf, [h.x - s.board.l / 2, h.y - s.board.w / 2, 0]));

/** Radius to keep clear round a deck post's axis on top of the deck: its countersunk head. */
const postHeadR = (screw: number): number => screwSpec(screw).cskD / 2 + 0.4;

/** The bosses the deck carries its boards on: x, y, radius. */
const deckBosses = (slots: DeckSlot[], screw: number): V3[] => slots.flatMap((s) => (s.stand
  ? s.stand.screws.map(([x, y]): V3 => [x, y, screwSpec(screw).headD / 2 + 1])
  : boardHoles(s).map(([x, y]): V3 => [x, y, boardBossR(s.board)])));

/** A deck post at (x, y) keeps its screw's head off what the boards stand on. */
export const postClear = (slots: DeckSlot[], screw: number, x: number, y: number): boolean =>
  deckBosses(slots, screw).every(([bx, by, r]) => Math.hypot(bx - x, by - y) >= r + postHeadR(screw));

/** Half sizes of a deck plate for boards on `l` × `w`: 4 mm round them, and no smaller than 40 × 30. */
const deckHalf = (l: number, w: number): [number, number] => [Math.max(l + 8, 40) / 2, Math.max(w + 8, 30) / 2];

/**
 * Room the boards take on their deck with its corner posts' screws clear of what the boards stand on (the screws
 * go in first, the boards over them): wider if that stays within `maxW`, else longer.
 */
export function deckRoom(slots: DeckSlot[], l: number, w: number, screw: number, maxW: number): { l: number; w: number } {
  const bosses = deckBosses(slots, screw);
  const clear = (l1: number, w1: number): boolean => {
    const [hx, hy] = deckHalf(l1, w1);
    return bosses.every(([x, y, r]) => Math.hypot(Math.abs(x) - (hx - 4), Math.abs(y) - (hy - 4)) >= r + postHeadR(screw));
  };
  for (let g = 0; g <= 16; g += 0.5) {
    if (w + g <= Math.max(w, maxW) && clear(l, w + g)) return { l, w: w + g };
    if (clear(l + g, w)) return { l: l + g, w };
  }
  return { l, w };
}

/** Electronics deck: plate with standoffs (boards with holes), low corner clips (no holes), bosses under standing-board brackets. */
export function electronicsDeck(slots: DeckSlot[], o: { l: number; w: number; tol: number; screw: number; posts: [number, number][] }): S3 {
  const t = 2.4;
  const [L, W] = deckHalf(o.l, o.w).map((v) => 2 * v);
  const add: S3[] = [extrude(rect(L, W, 4), t)];
  // how far to draw a clip's leg back along its edge (from `x`, `y`, toward `dx`, `dy`) to pass the posts' heads
  const back = (x: number, y: number, dx: number, dy: number): number => {
    const r = postHeadR(o.screw) + 0.8;
    for (let k = 0; k < 12; k += 0.5) {
      // the leg: 6 mm on from its start, 1.6 mm wide
      const near = (px: number, py: number) => {
        const a = (px - x) * dx + (py - y) * dy - k;
        return Math.hypot((px - x) * dy - (py - y) * dx, a - Math.max(0, Math.min(6, a))) < r;
      };
      if (!o.posts.some(([px, py]) => near(px, py))) return k;
    }
    return 0;
  };
  const cut: S3[] = [];
  for (const s of slots) {
    const b = s.board;
    if (s.stand) {
      for (const [x, y] of s.stand.screws) {
        add.push(move(cyl(screwSpec(o.screw).headD / 2 + 1, t + 4), x, y, 0));
        cut.push(move(screwTap(o.screw, 20), x, y, t - 1));
      }
    } else if (b.holes.length) {
      for (const [x, y] of boardHoles(s)) {
        add.push(move(cyl(boardBossR(b), t + boardLift(b)), x, y, 0));
        cut.push(move(boardTap(b), x, y, t));
      }
    } else {
      // four L-shaped clips at the corners of the board itself; with pins below it rests on a ledge in each
      const p = apply(s.tf, [-b.l / 2, -b.w / 2, 0]);
      const q = apply(s.tf, [b.l / 2 - (b.over ?? 0), b.w / 2, 0]);
      const lift = boardLift(b);
      const H = t + lift + 3.6;
      const hw = Math.abs(q[0] - p[0]) / 2 + o.tol;
      const hh = Math.abs(q[1] - p[1]) / 2 + o.tol;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const cx = (p[0] + q[0]) / 2 + sx * hw;
        const cy = (p[1] + q[1]) / 2 + sy * hh;
        const kx = back(cx + sx * 0.8, cy + sy * 0.8, -sx, 0);
        const ky = back(cx + sx * 0.8, cy + sy * 0.8, 0, -sy);
        // no higher than the board where a module hangs over its end
        const low = b.over ? t + lift + 1.6 : H;
        const [endX, endY] = [s.ax[0] === 'l' && sx > 0, s.ax[0] !== 'l' && sy > 0];
        add.push(move(box(6, 1.6, endY ? low : H, 'xy'), cx - sx * (2.2 + kx), cy + sy * 0.8, 0));
        add.push(move(box(1.6, 6, endX ? low : H, 'xy'), cx + sx * 0.8, cy - sy * (2.2 + ky), 0));
        if (b.under && !kx && !ky) add.push(move(box(3, 3, t + lift, 'xy'), cx, cy, 0));
      }
      cut.push(move(zipTieSlots(s.fy + 6), s.x, s.y, 0));
    }
    // cable pass-through
    cut.push(move(slotZ(Math.min(s.fx * 0.4, 16), 5), s.x, s.y, 0));
  }
  for (const [x, y] of o.posts) cut.push(move(countersink(o.screw, o.tol, t), x, y, 0));
  return diff(union(...add), ...cut);
}

/**
 * Bracket that stands a board on its edge (`orientBoard`), printed as it stands: flange on the bed, the
 * upright with its standoffs (holes horizontal, tapped for the board's screws) or, for a board without
 * holes, two ribs, a ledge under its edge with a lip and zip-tie slots beside it; gussets at both ends.
 * Frame: board face along X, the board on +Y, base z = 0; flange screws where `orientBoard` puts them.
 */
export function boardStand(b: BoardSpec, slot: StandSlot, o: { tol: number; screw: number }): S3 {
  const sc = screwSpec(o.screw);
  const fl = standFlange(o.screw);
  const W = standWidth(slot.face, o.screw);
  const H = STAND.lift + slot.up;
  const { tU, tF, gT } = STAND;
  const boss = standBoss(b);
  const add: S3[] = [box(W, tU, H, 'x'), move(box(W, fl, tF, 'x'), 0, -fl, 0)];
  // gussets: triangles behind the upright (local x -> Y, y -> Z, extrusion -> X)
  const gH = Math.min(H, fl + tF + 6);
  for (const x of [-W / 2, W / 2 - gT]) add.push(move(rotate(extrude(poly([[0, 0], [-fl, 0], [0, gH]]), gT), 90, 0, 90), x, 0, 0));
  const cut: S3[] = [];
  const hy = -(sc.headD / 2 + 0.8);
  const hx = W / 2 - gT - sc.headD / 2 - 0.8;
  for (const x of [-hx, hx]) cut.push(move(screwClear(o.screw, o.tol, 40), x, hy, 0));
  if (b.holes.length) {
    for (const h of b.holes) {
      const p = apply(slot.board, [h.x - b.l / 2, h.y - b.w / 2, 0]);
      add.push(move(cylY(boardBossR(b), boss), p[0], tU, p[2]));
      cut.push(move(rotate(boardTap(b), 90, 0, 0), p[0], tU, p[2]));
    }
  } else {
    const front = tU + boss + 1.6 + o.tol; // the board's front face (PCB) with play
    for (const sx of [-1, 1]) add.push(move(box(3, boss, H - 1, 'x'), sx * (slot.face / 2 - 3), tU, 1));
    add.push(move(box(W, front - tU + 1.2, STAND.lift, 'x'), 0, tU, 0));
    add.push(move(box(W, 1.2, STAND.lift + 1.5, 'x'), 0, front, 0));
    for (const z of [STAND.lift + slot.up * 0.3, STAND.lift + slot.up * 0.75])
      for (const sx of [-1, 1]) cut.push(move(box(2.2, tU + 2, 4.2, true), sx * (slot.face / 2 + 2.2), tU / 2, Math.max(z, tF + 2.6)));
  }
  return diff(union(...add), ...cut);
}

/** Round spacer post between plate and deck, base at z=0, tapped both ends; `through`: bored for one long screw instead. */
export function deckPost(h: number, screw: number, through?: { tol: number }): S3 {
  return diff(cyl(screwSpec(screw).headD / 2 + 1, h), through ? screwClear(screw, through.tol, h * 3) : screwTap(screw, h * 3));
}

// ------------------------------------------------------------------ shaft collar

/** Bought set-screw shaft collar (clamp ring) for an axle of diameter `d`. */
export function collarSize(d: number): { od: number; w: number; screwM: number } {
  const stock: Record<number, { od: number; w: number; screwM: number }> = {
    3: { od: 7, w: 5, screwM: 2.5 },
    4: { od: 9, w: 6, screwM: 3 },
    5: { od: 10, w: 6, screwM: 3 },
    6: { od: 12, w: 6, screwM: 3 },
  };
  // any other shaft (a 1.7 / 2 mm spoke, a 7 mm rod): a proportional ring
  const cs = stock[d];
  if (cs) return cs;
  return d < 3 ? { od: Math.max(5, Math.round(2 * d + 2)), w: 4, screwM: 2 } : { od: Math.round(2 * d + 2), w: 6, screwM: 3 };
}

/**
 * Shaft collar that holds a wheel on its axle: ring on axis Z, base at z=0,
 * bore `d` + a tenth, one set screw along X at mid-height.
 */
export function collarMock(d: number): S3 {
  const { od, w, screwM } = collarSize(d);
  // holeZ is centred on z=0, so the bore has to be twice as tall as the ring to go through it
  return diff(cyl(od / 2, w), holeZ(d + 0.1, 2 * w + 2), move(cylX(screwM / 2, od + 2, { center: true }), 0, 0, w / 2));
}

/** Socket cap screw (DIN 912) along Z: the shank from its tip at z = 0 to `len`, the head beyond it, its hex socket open. */
export function screwMock(m: number, len: number): S3 {
  const sp = screwSpec(m);
  return union(cyl(m / 2, len), move(diff(cyl(sp.headD / 2, sp.headH), move(cyl(m * 0.48, sp.headH, { seg: 6 }), 0, 0, sp.headH * 0.45)), 0, 0, len));
}

/** Plain hex nut (DIN 934): base at z = 0, axis Z, its flats across Y. */
export function nutMock(m: number): S3 {
  const sp = screwSpec(m);
  return diff(cyl(sp.nutAF / Math.sqrt(3), sp.nutH, { seg: 6 }), move(cyl(m / 2 + 0.05, sp.nutH + 2), 0, 0, -1));
}
