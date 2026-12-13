/**
 * Purchased components (mock-ups) and the printed mounts that hold them.
 * Local frames:
 *  - motor: axis +Z, rear of the can at z=0 (TT: output shaft along X)
 *  - servo: body centred in XY, bottom at z=0, spline near the -X end, pointing +Z
 *  - battery pack / board: centred in XY, bottom at z=0, long side along X
 */
import type { S3, V3 } from '../cad/csg';
import { box, cyl, diff, extrude, inter, move, poly, rect, rotate, union, cylX, cylY } from '../cad/csg';
import { flattedCircle } from '../cad/profiles';
import { Tf } from '../cad/transform';
import type { BatterySpec, BoardSpec, LinearSpec, MotorSpec, ServoSpec } from '../model/catalog/types';
import { screwSpec } from '../model/catalog/hardware';
import { countersink, holeZ, screwClear, screwTap, slotZ, zipTieSlots } from './common';

// ------------------------------------------------------------------ motor

function canBody(d: number, flat: number, len: number): S3 {
  const c = cyl(d / 2, len);
  return flat > 0 && flat < d ? inter(c, box(flat, d + 2, len + 2, 'xy')) : c;
}

export function motorMock(m: MotorSpec): S3 {
  const parts: S3[] = [];
  if (m.kind === 'tt' && m.gearbox) {
    const g = m.gearbox;
    parts.push(canBody(m.d, m.flat, m.len));
    parts.push(move(box(g.h, g.w, g.len, 'xy'), 0, 0, m.len));
    const zo = m.len + g.len - g.outX;
    // double-D output shaft (3.7 across the flats), flats facing local ±Z, through both gearbox faces
    const shaft = inter(cylX(m.shaftD / 2, g.h + 2 * m.shaftLen + 0.01, { center: true }), box(g.h + 2 * m.shaftLen + 2, m.shaftD + 1, 3.7, true));
    parts.push(move(shaft, 0, 0, zo));
    parts.push(move(cylX(3.2, g.h + 1, { center: true }), 0, 0, zo));
    return union(...parts);
  }
  const body = canBody(m.d, m.flat, m.len);
  // end bell ring and terminals give the can some read
  const bell = diff(body, move(diff(cyl(m.d / 2 + 1, 0.8), cyl(m.d / 2 - 0.6, 0.8)), 0, 0, m.len * 0.22));
  parts.push(bell);
  parts.push(move(box(1.2, 3, 3.5, 'xy'), 0, m.d * 0.28, -3), move(box(1.2, 3, 3.5, 'xy'), 0, -m.d * 0.28, -3));
  let z = m.len;
  if (m.kind === 'n20' && m.gearbox) {
    parts.push(move(box(m.flat || m.d, m.d, m.gearbox.len, 'xy'), 0, 0, z));
    z += m.gearbox.len;
  }
  parts.push(move(cyl(m.bossD / 2, m.bossH), 0, 0, z));
  z += m.bossH;
  parts.push(move(cyl(m.shaftD / 2, m.shaftLen), 0, 0, z));
  if (m.kind === 'brushless') {
    for (let i = 1; i < 4; i++) parts.push(move(diff(cyl(m.d / 2 + 0.3, 1.2), cyl(m.d / 2 - 0.5, 1.2)), 0, 0, (m.len * i) / 4));
  }
  return union(...parts);
}

/** Output shaft point in motor-local coordinates. */
export function motorOutput(m: MotorSpec): { p: V3; axis: 'z' | 'x'; tip: number } {
  if (m.kind === 'tt' && m.gearbox) return { p: [0, 0, m.len + m.gearbox.len - m.gearbox.outX], axis: 'x', tip: m.gearbox.w / 2 + m.shaftLen };
  const gb = m.kind === 'n20' && m.gearbox ? m.gearbox.len : 0;
  return { p: [0, 0, m.len + gb + m.bossH], axis: 'z', tip: m.shaftLen };
}

/**
 * Motor mount: vertical face plate (in XY plane of the motor face, i.e. the
 * plate's normal is the motor axis) + flat-aware cradle + base flange.
 * Print orientation: base on the bed. Local frame of the result: motor axis
 * along +Y, motor face against the plate at y=0, motor axis height `axisZ`
 * above the base bottom; base spans x ∈ [-baseL/2, baseL/2], y ∈ [-depth, wall].
 */
export function motorMount(m: MotorSpec, o: { axisZ: number; tol: number; wall: number; screw: number; bearingD?: number; bearingB?: number; bearingAt?: [number, number] }): { node: S3; toMount: Tf; baseHoles: [number, number][]; baseT: number; foot: [number, number, number, number] } {
  const w = o.wall;
  const r = m.d / 2;
  const depth = Math.min(m.len * 0.75, 40);
  const baseL = Math.max(m.d + 16, 30);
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
  let face: S3 = move(extrude(rect(plateL, topZ, 4), w), pcx, topZ / 2, 0);
  face = rotate(face, 90, 0, 0); // extrusion axis Z -> -Y ; spans y ∈ [-w, 0]
  face = move(face, 0, w, 0); // y ∈ [0, w]
  const cuts: S3[] = [];
  const axisHole = (d: number) => move(cylY(d / 2, 40, { center: true }), 0, 0, o.axisZ);
  cuts.push(axisHole(m.bossD + 2 * o.tol + 0.6));
  if (m.kind === 'tt' || m.kind === 'n20') cuts.push(axisHole(m.shaftD + 1 + o.tol));
  const ring = (sp: number, rotDeg: number) => {
    if (sp <= 0) return;
    for (const s of [-1, 1]) {
      const a = (rotDeg * Math.PI) / 180;
      cuts.push(move(cylY((screwSpec(m.screw).clearance + o.tol) / 2, 40, { center: true }), (s * sp * Math.cos(a)) / 2, 0, o.axisZ + (s * sp * Math.sin(a)) / 2));
    }
  };
  ring(m.holeSpacing, 0);
  ring(m.holeSpacing2, 90);
  if (o.bearingAt && o.bearingD && o.bearingB) {
    const [bx, bz] = o.bearingAt;
    cuts.push(move(cylY((o.bearingD + o.tol) / 2, o.bearingB + 0.3), bx, w - o.bearingB - 0.29, bz));
    cuts.push(move(cylY((o.bearingD - 2.5) / 2, 40, { center: true }), bx, 0, bz));
  }
  // cradle behind the face (motor body is on -Y side): saddle shaped by the can (with flats)
  const cradleH = o.axisZ;
  const cradle = move(box(m.d + 2 * w, depth, cradleH, 'x'), 0, -depth, 0);
  // the can runs past the cradle over the base flange: cut the whole length
  const canCut = move(rotate(extrude(flattedCircle(m.d + 2 * o.tol, (m.flat || m.d) + 2 * o.tol, true), depth + 10), 90, 0, 0), 0, 1, o.axisZ);
  const canCutTop = move(box(m.d + 2 * o.tol, depth + 10, 100, 'x'), 0, -depth - 9, o.axisZ);
  // a gearmotor's gearbox is a block, not a round can: its corners need room too
  const gbCut = m.kind === 'n20' && m.gearbox
    ? [move(box((m.flat || m.d) + 2 * o.tol, m.gearbox.len + 1, m.d + 2 * o.tol, 'x'), 0, -m.gearbox.len - 0.5, o.axisZ - m.d / 2 - o.tol)]
    : [];
  const base = move(box(plateL, depth + w + 8, baseT, 'x'), pcx, -depth - 8, 0);
  const holes: [number, number][] = [
    [px0 + 5, -depth - 4],
    [px1 - 5, -depth - 4],
  ];
  let node = union(face, cradle, base);
  node = diff(node, canCut, canCutTop, ...gbCut, ...cuts, ...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, 0)), move(zipTieSlots(m.d + 2 * w + 3), 0, -depth / 2, 0));
  // printed face plate down: motor and axle loads stay in the plane of the layers,
  // cradle and base rise from the plate without supports
  return { node: move(rotate(node, -90, 0, 0), 0, 0, w), toMount: Tf.of().move(0, 0, -w).rot(90, 0, 0), baseHoles: holes, baseT, foot: [pcx - plateL / 2, -depth - 8, pcx + plateL / 2, w] };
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
 * Servo mount: two towers that carry the servo by its ears, on a base flange.
 * Servo sits upright (spline up) between the towers; ears rest on the towers.
 * Base bottom at z=0; servo body bottom at z = lift.
 */
export function servoMount(s: ServoSpec, o: { tol: number; screw: number; lift: number }): { node: S3; baseHoles: [number, number][] } {
  const towerZ = o.lift + s.flangeZ;
  const gap = s.bodyL + 2 * o.tol;
  const towerL = (s.flangeL - gap) / 2 + 3;
  const towerW = s.bodyW + 4;
  const tower = (sign: number) => move(box(towerL, towerW, towerZ, 'y'), sign > 0 ? gap / 2 : -gap / 2 - towerL, 0, 0);
  const baseL = s.flangeL + 16;
  const base = box(baseL, towerW + 10, 3, 'xy');
  const holes: [number, number][] = [[-baseL / 2 + 4.5, 0], [baseL / 2 - 4.5, 0]];
  const cuts = [
    ...earHoles(s).map(([x, y]) => move(screwTap(Math.min(s.holeD, 3) >= 2.4 ? 3 : 2, towerZ * 2), x, y, 0)),
    ...holes.map(([x, y]) => move(screwClear(o.screw, o.tol), x, y, 0)),
  ];
  return { node: diff(union(base, tower(1), tower(-1)), ...cuts), baseHoles: holes };
}

/**
 * Shelf that hangs a servo upside down beside a frame rail (chassis-mounted
 * steering servo). Vehicle frame of the shelf (`toShelf` maps the print node
 * into it): rail web outer face at y=0 with the shelf growing toward +y, ear
 * plane z=0 (ears under the shelf, body up through the window), servo on x=0,
 * centre line `bodyY` from the web. The back plate runs down the web to
 * z = -drop with two screws at x = ±`holeX`, z = `holeZ`. Printed shelf face
 * down: the ear seat is the flat first layer, gussets rise without supports.
 */
export function servoShelf(s: ServoSpec, o: { tol: number; screw: number; drop: number; holeZ: number }): { node: S3; toShelf: Tf; bodyY: number; holeX: number; L: number; out: number } {
  const T = 3;
  const bodyY = T + 0.6 + s.bodyW / 2;
  const L = s.flangeL + 8;
  const out = T + 0.6 + s.bodyW + 4;
  const holeX = L / 2 - 9;
  const shelf = box(L, out, T, 'x');
  const plate = move(box(L, T, o.drop + T, 'x'), 0, 0, -o.drop);
  // gusset profile drawn as (-z, y), extruded along x
  const gd = Math.min(o.drop, 14);
  const gusset = (x: number) => move(rotate(extrude(poly([[0, T], [0, out - 2], [gd, T]]), 3), 0, 90, 0), x, 0, 0);
  const node = diff(
    union(shelf, plate, gusset(-L / 2), gusset(L / 2 - 3)),
    move(box(s.bodyL + 2 * o.tol + 1, s.bodyW + 2 * o.tol + 1, 20, true), 0, bodyY, 0),
    ...earHoles(s).map(([x, y]) => move(screwTap(s.holeD >= 2.4 ? 3 : 2, 12), x, bodyY + y, 0)),
    ...[-holeX, holeX].map((x) => move(cylY(screwSpec(o.screw).clearance / 2 + o.tol / 2, 20, { center: true }), x, 0, o.holeZ)),
  );
  return { node: move(rotate(node, 180, 0, 0), 0, 0, T), toShelf: Tf.of().move(0, 0, -T).rot(180, 0, 0), bodyY, holeX, L, out };
}

/**
 * Post that holds a servo lying on the plate (spline along +X) by one ear: a block behind the ear with
 * tapped holes along X for the ear screws, and a foot behind it with a tapped hole from below for a
 * plate screw. Local frame: front face (against the ear) at x = 0, the post behind it (x < 0), the ear
 * hole column at y = 0, plate top at z = 0; `holeZ` = the ear holes' centre height. Printed standing,
 * foot down; two per servo (symmetric).
 */
export function servoPost(s: ServoSpec, o: { holeZ: number; screw: number }): { node: S3; halfW: number; back: number; footX: number } {
  const T = 6;
  const foot = 9;
  const footH = 6;
  // as wide as the gap between the body and the ear hole allows (the body lies right beside it)
  const halfW = Math.max(2, Math.min(4, s.holeSpacing / 2 - s.bodyL / 2 - 0.4));
  const h = o.holeZ + s.bodyW / 2;
  const earM = s.holeD >= 2.4 ? 3 : 2;
  const dzs = s.holeSpacingW > 0 ? [-s.holeSpacingW / 2, s.holeSpacingW / 2] : [0];
  const footX = -T - foot / 2;
  const node = diff(
    union(move(box(T, 2 * halfW, h), -T, -halfW, 0), move(box(T + foot, 2 * halfW, footH), -T - foot, -halfW, 0)),
    ...dzs.map((dz) => move(rotate(screwTap(earM, 2 * T + 2), 0, 90, 0), 0, 0, o.holeZ + dz)),
    move(screwTap(o.screw, 2 * (footH - 1)), footX, 0, 0),
  );
  return { node, halfW, back: T + foot, footX };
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
export function servoBridge(s: ServoSpec, o: { tol: number; screw: number; drop: number; legX: number; legTap?: boolean }): { node: S3; toVehicle: Tf; legY: number; L: number } {
  const T = 3;
  const legT = 6;
  const legY = s.bodyW / 2 + 1 + legT / 2;
  const L = s.flangeL + 8;
  const W = 2 * (legY + legT / 2);
  const roof = box(L, W, T, 'xy');
  const legs = [-1, 1].map((sy) => move(box(10, legT, o.drop, true), o.legX, sy * legY, -o.drop / 2));
  const node = diff(
    union(roof, ...legs),
    move(box(s.bodyL + 2 * o.tol + 1, s.bodyW + 2 * o.tol + 1, 20, true), 0, 0, 0),
    ...earHoles(s).map(([x, y]) => move(screwTap(s.holeD >= 2.4 ? 3 : 2, 12), x, y, 0)),
    ...[-1, 1].map((sy) => (o.legTap ? move(screwTap(o.screw, 24), o.legX, sy * legY, -o.drop) : move(screwClear(o.screw, o.tol, 200), o.legX, sy * legY, 0))),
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

export function packLayout(b: BatterySpec & { series: number; parallel: number }): PackLayout {
  if (b.kind === 'flat') return { cols: 1, layers: 1, l: b.l ?? 70, w: b.w ?? 34, h: b.h ?? 15 };
  const n = Math.max(1, b.series * b.parallel);
  const cols = Math.min(n, 4);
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
export function batteryHolder(b: BatterySpec & { series: number; parallel: number }, o: { tol: number; screw: number; towers?: number }): { node: S3; baseHoles: [number, number][]; floor: number; towers: [number, number][] } {
  const inner = batteryHolderInner(b, o);
  if (!o.towers) return { ...inner, towers: [] };
  // super-compact: four corner columns carry the electronics deck over the pack (tapped tops)
  const p = packLayout(b);
  const L = p.l + 2 * o.tol + 4.8;
  const W = p.w + 2 * o.tol + 4.8;
  const towers: [number, number][] = [[-L / 2 - 1, -W / 2 - 1], [L / 2 + 1, -W / 2 - 1], [L / 2 + 1, W / 2 + 1], [-L / 2 - 1, W / 2 + 1]];
  const node = diff(union(inner.node, ...towers.map(([x, y]) => move(cyl(3.5, o.towers!), x, y, 0))), ...towers.map(([x, y]) => move(screwTap(o.screw, 10), x, y, o.towers! - 8)));
  return { ...inner, node, towers };
}

/** Battery tray/holder: footprint (L, W) = pack + tolerance + 2.4 mm walls. */
export const batteryHolderSize = (b: BatterySpec & { series: number; parallel: number }, tol: number): { L: number; W: number } => {
  const p = packLayout(b);
  return { L: p.l + 2 * tol + 4.8, W: p.w + 2 * tol + 4.8 };
};

function batteryHolderInner(b: BatterySpec & { series: number; parallel: number }, o: { tol: number; screw: number }): { node: S3; baseHoles: [number, number][]; floor: number } {
  const p = packLayout(b);
  // walls and floor; the pack lies on the floor right over the screws: countersunk heads
  // (DIN 7991, at most 2.3 mm tall up to M4) sit flush in it
  const t = 2.4;
  const L = p.l + 2 * o.tol + 2 * t;
  const W = p.w + 2 * o.tol + 2 * t;
  const strapX = Math.min(p.l * 0.3, 25);
  const holes: [number, number][] = [[-L / 2 + 6, 0], [L / 2 - 6, 0]];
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
  const pcb = diff(box(b.l, b.w, 1.6, 'xy'), ...b.holes.map((h) => move(holeZ(b.holeD), h.x - b.l / 2, h.y - b.w / 2, 0)));
  const compH = Math.max(0.5, b.h - 1.6);
  const inset = b.holes.length ? Math.max(4, b.holeD + 2.5) : 1.5;
  const comp = move(extrude(rect(Math.max(4, b.l - 2 * inset), Math.max(4, b.w - 2 * inset), 1), compH), 0, 0, 1.6);
  return union(pcb, comp);
}

export interface DeckSlot { board: BoardSpec; x: number; y: number }

/** Pack boards onto a deck: simple shelf packing along X in rows. */
export function packBoards(boards: BoardSpec[], maxW: number, gap = 4): { slots: DeckSlot[]; l: number; w: number } {
  // the automatic layout is long side along X; rot: 90 asks for the opposite, so the swap is xor-ed with the flag
  const sorted = boards.map((b) => ((b.w > b.l) !== (b.rot === 90) ? { ...b, l: b.w, w: b.l, holes: b.holes.map((h) => ({ x: h.y, y: h.x })) } : b)).sort((a, b) => b.w - a.w);
  const rows: { items: BoardSpec[]; w: number; l: number }[] = [];
  for (const b of sorted) {
    const row = rows.find((r) => r.w + gap + b.w <= maxW && r.items.length < 3);
    if (row && rows.length > 0) {
      row.items.push(b);
      row.w += gap + b.w;
      row.l = Math.max(row.l, b.l);
    } else rows.push({ items: [b], w: b.w, l: b.l });
  }
  // rows are laid out along X; items in a row along Y
  const slots: DeckSlot[] = [];
  const totalL = rows.reduce((s, r) => s + r.l, 0) + gap * Math.max(0, rows.length - 1);
  let x = -totalL / 2;
  let maxRowW = 0;
  for (const r of rows) {
    let y = -r.w / 2;
    for (const b of r.items) {
      slots.push({ board: b, x: x + r.l / 2, y: y + b.w / 2 });
      y += b.w + gap;
    }
    maxRowW = Math.max(maxRowW, r.w);
    x += r.l + gap;
  }
  return { slots, l: totalL, w: maxRowW };
}

/** Electronics deck: plate with standoffs (boards with holes) or low corner clips (no holes). */
export function electronicsDeck(slots: DeckSlot[], o: { l: number; w: number; tol: number; screw: number; posts: [number, number][] }): S3 {
  const t = 2.4;
  const L = Math.max(o.l + 8, 40);
  const W = Math.max(o.w + 8, 30);
  const add: S3[] = [extrude(rect(L, W, 4), t)];
  const cut: S3[] = [];
  for (const s of slots) {
    const b = s.board;
    if (b.holes.length) {
      for (const h of b.holes) {
        const x = s.x - b.l / 2 + h.x;
        const y = s.y - b.w / 2 + h.y;
        add.push(move(cyl(b.holeD / 2 + 1.8, t + 4), x, y, 0));
        cut.push(move(holeZ(Math.max(1.2, b.holeD - 0.6)), x, y, t));
      }
    } else {
      // four L-shaped corner clips
      const hw = b.l / 2 + o.tol;
      const hh = b.w / 2 + o.tol;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const cx = s.x + sx * hw;
        const cy = s.y + sy * hh;
        add.push(move(box(6, 1.6, t + 4, 'xy'), cx - sx * 2.2, cy + sy * 0.8, 0));
        add.push(move(box(1.6, 6, t + 4, 'xy'), cx + sx * 0.8, cy - sy * 2.2, 0));
      }
      cut.push(move(zipTieSlots(b.w + 6), s.x, s.y, 0));
    }
    // cable pass-through
    cut.push(move(slotZ(Math.min(b.l * 0.4, 16), 5), s.x, s.y, 0));
  }
  for (const [x, y] of o.posts) cut.push(move(screwClear(o.screw, o.tol), x, y, 0));
  return diff(union(...add), ...cut);
}

/** Round spacer post between plate and deck, base at z=0, tapped both ends. */
export function deckPost(h: number, screw: number): S3 {
  return diff(cyl(screwSpec(screw).headD / 2 + 1, h), screwTap(screw, h * 3));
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
