import { mul, rotX, rotXYZ, rotZ, translation, type Mat4 } from '../cad/transform';

/**
 * Steering linkage kinematics: the real closures of the arms, tie rod, links, horn and slider in the
 * vehicle's XY plane (every joint is a vertical pin or a loose ball). Build records the linkage it made
 * (`Assembly.kin`), sizes the slots from `sweepSteer`, and the steer preview / sweep pose the parts
 * with `solveSteer` instead of assuming ideal Ackermann angles.
 */

export type P2 = [number, number];

export interface SteerKin {
  /** kingpins and arm vectors (arm tip − kingpin) at rest: left (+Y) and right */
  kL: P2;
  aL: P2;
  kR: P2;
  aR: P2;
  /** one-piece tie rod between the arm tips; `inst` = instances that move with it */
  tie?: { inst: number[] };
  /**
   * servo horn turning about `pivot`; `pin` = its link / rod pin at rest. `aboutX`: a servo lying along
   * the car, its horn turning across it about an axis along X at height `z0` through `pivot` (pivot and
   * pin share x), the pin at `pinZ`: the links then follow it in 3D (ball ends)
   */
  horn?: { inst: number[]; pivot: P2; pin: P2; aboutX?: { z0: number; pinZ: number } };
  /** the horn pin rides in a slot along the tie rod (servo over the beam) */
  hornOnRod?: boolean;
  /**
   * the horn pin rides in a slot across the tie rod, `hornAcross` mm from its right eye (a servo behind the
   * rod, its horn pointing at it: the pin's swing along the car goes into the slot)
   */
  hornAcross?: number;
  /**
   * links from the horn pin to an arm tip (`to` = side): two on a plate servo, one drag link on a solid
   * axle; `arm` = the knuckle's own steering arm for it (kingpin to tip, at rest) instead of the tie-rod arm
   */
  links?: { inst: number; to: 1 | -1; arm?: P2; soft?: boolean; z?: number; hx?: number }[];
  /**
   * linear actuator: a pin at fixed `x` slides along Y and rides in a slot across the rod, `at` mm from its
   * right eye; `travel`: how far it may slide each way from rest before the actuator's end stop.
   * `lever`: a stroke amplifier between them — a lever about `pivot` (along +X at rest) takes the slider pin
   * in a slot along it (at x − pivot.x) and drives the rod by its own pin `r2` from the pivot instead
   */
  slider?: { inst: number[]; x: number; y0: number; at: number; travel?: number; lever?: { inst: number[]; pivot: P2; r2: number } };
}

export interface SteerState {
  /** the linkage closes all the way to the asked angle */
  ok: boolean;
  /** inner-wheel angle reached (deg, + = left turn) */
  reached: number;
  /** wheel angles (deg, + = turned to the left) */
  left: number;
  right: number;
  /** horn turn (deg) and slider travel (mm) */
  horn: number;
  slide: number;
  /**
   * the horn pin's slide along the rod slot (or the slider pin's along a lever's slot) / the slider (or lever)
   * pin's offset across the rod (mm, from rest)
   */
  along: number;
  across: number;
  /**
   * a `soft` drag link's dead point: the inner-wheel angle (deg, signed) past which its servo no longer
   * drives the knuckle (the tie rod still closes; the horn stays at its last angle)
   */
  driverJam?: number;
  /** largest |horn|, |slide|, |along|, |across| on the way from straight ahead; `acrossLo`/`acrossHi`: the
   * signed range of `across` (with 0): the arms' arcs carry the rod one way whichever way the wheels turn */
  ext: { horn: number; slide: number; along: number; across: number; acrossLo: number; acrossHi: number };
  /** linkage instance → extra transform for this pose */
  poses: Map<number, Mat4>;
}

const D = Math.PI / 180;
const rot = (v: P2, a: number): P2 => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: P2) => Math.hypot(a[0], a[1]);
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];

/**
 * Root of `f` nearest to `x0` within ±`span` (scan, then bisection; of two equally near, the one on the
 * `prefer` side); null when the closure has none.
 */
function near(f: (x: number) => number, x0: number, span: number, n = 40, prefer: 1 | -1 = 1): number | null {
  const f0 = f(x0);
  if (Math.abs(f0) < 1e-12) return x0;
  for (let k = 1; k <= n; k++) {
    for (const s of [prefer, -prefer]) {
      let a = x0 + (s * (k - 1) * span) / n;
      const b = x0 + (s * k * span) / n;
      let fa = f(a);
      const fb = f(b);
      if (fa * fb > 0) continue;
      let hi = b;
      for (let i = 0; i < 60; i++) {
        const m = (a + hi) / 2;
        const fm = f(m);
        if (fa * fm <= 0) hi = m;
        else {
          a = m;
          fa = fm;
        }
      }
      return (a + hi) / 2;
    }
  }
  return null;
}

/** Transform that carries segment a0→b0 onto a→b (same length): a turn about Z plus a shift. */
function segMove(a0: P2, b0: P2, a: P2, b: P2): Mat4 {
  const d = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(b0[1] - a0[1], b0[0] - a0[0]);
  return mul(translation(a[0], a[1], 0), mul(rotZ(d / D), translation(-a0[0], -a0[1], 0)));
}

const turnAbout = (p: P2, a: number): Mat4 => mul(translation(p[0], p[1], 0), mul(rotZ(a / D), translation(-p[0], -p[1], 0)));

type V3 = [number, number, number];

/** Frame of a bar from `a` to `b`: local +X along it, no roll (as `alignX` in parts/steering places it). */
function barFrame(a: V3, b: V3): Mat4 {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const l = Math.hypot(dx, dy, dz);
  const yaw = Math.atan2(dy, dx) / D;
  const pitch = -Math.asin(l > 0 ? dz / l : 0) / D;
  return mul(translation(a[0], a[1], a[2]), rotXYZ(0, pitch, yaw));
}

/** Inverse of a rotation + translation. */
function invRigid(m: Mat4): Mat4 {
  const r = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const t = [m[12], m[13], m[14]];
  // transpose of the 3×3 block, column-major
  const out: Mat4 = [r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1];
  out[12] = -(out[0] * t[0] + out[4] * t[1] + out[8] * t[2]);
  out[13] = -(out[1] * t[0] + out[5] * t[1] + out[9] * t[2]);
  out[14] = -(out[2] * t[0] + out[6] * t[1] + out[10] * t[2]);
  return out;
}

/**
 * Pose of the linkage when the inner wheel turns `deg` (+ = left): followed from straight ahead in steps
 * of ≤ `step`° so every closure stays on its branch. Stops (ok = false) where a closure has no solution:
 * a rod or link through dead centre, a horn that cannot reach.
 */
export function solveSteer(k: SteerKin, deg: number, step = 1, visit?: (p: LinkagePoints) => void): SteerState {
  const tipL0 = add(k.kL, k.aL);
  const tipR0 = add(k.kR, k.aR);
  const A = (side: 1 | -1, phi: number): P2 => (side > 0 ? add(k.kL, rot(k.aL, phi)) : add(k.kR, rot(k.aR, phi)));
  const tip0 = (side: 1 | -1) => (side > 0 ? tipL0 : tipR0);
  const rodLen = len(sub(tipL0, tipR0));
  const horn = k.horn;
  const hornR = horn ? len(sub(horn.pin, horn.pivot)) : 0;
  const horn0 = horn ? Math.atan2(horn.pin[1] - horn.pivot[1], horn.pin[0] - horn.pivot[0]) : 0;
  const hx3 = horn?.aboutX;
  const dy0 = horn && hx3 ? horn.pin[1] - horn.pivot[1] : 0;
  const dz0 = hx3 ? hx3.pinZ - hx3.z0 : 0;
  /** the horn pin in 3D (z = 0 for a horn turning about Z) */
  const H3 = (t: number): [number, number, number] => {
    if (!horn) return [0, 0, 0];
    if (!hx3) {
      const p = add(horn.pivot, rot([hornR, 0], horn0 + t));
      return [p[0], p[1], 0];
    }
    return [horn.pin[0], horn.pivot[1] + dy0 * Math.cos(t) - dz0 * Math.sin(t), hx3.z0 + dy0 * Math.sin(t) + dz0 * Math.cos(t)];
  };
  const H = (t: number): P2 => {
    const p = H3(t);
    return [p[0], p[1]];
  };
  const linkLen = (to: 1 | -1) => len(sub(tip0(to), horn ? horn.pin : [0, 0]));
  // the drag link's own steering arm (solid axle), else the tie-rod arm
  const dragArm = k.links?.length === 1 ? k.links[0].arm : undefined;
  const Ad = (side: 1 | -1, phi: number): P2 => (dragArm ? add(side > 0 ? k.kL : k.kR, rot(dragArm, phi)) : A(side, phi));
  /** a link's length as it stands for arm turn `phi` and horn turn `t` (3D for a horn turning about X) */
  const linkOf = (to: 1 | -1) => k.links?.find((l) => l.to === to);
  const span = (to: 1 | -1, phi: number, t: number): number => {
    const a = Ad(to, phi);
    const h = H3(t);
    const l = linkOf(to);
    if (!hx3) return len(sub(a, [h[0], h[1]]));
    return Math.hypot(a[0] - h[0] - (l?.hx ?? 0), a[1] - h[1], (l?.z ?? hx3.pinZ) - h[2]);
  };
  const dragLen = (to: 1 | -1) => span(to, 0, 0);
  const rodFrame = (pl: number, pr: number) => {
    const L = A(1, pl);
    const R = A(-1, pr);
    const u: P2 = [(L[0] - R[0]) / rodLen, (L[1] - R[1]) / rodLen];
    return { L, R, u, n: [-u[1], u[0]] as P2 };
  };
  const rest = rodFrame(0, 0);
  const along0 = horn ? dot(sub(horn.pin, rest.R), rest.u) : 0;

  let phiL = 0;
  let phiR = 0;
  let th = 0;
  let slide = 0;
  let along = 0;
  let across = 0;
  let lev = 0;
  let reached = 0;
  let ok = true;
  const ext = { horn: 0, slide: 0, along: 0, across: 0, acrossLo: 0, acrossHi: 0 };
  // the driver (horn or slider) must keep moving one way: where it would have to turn back, the servo
  // or actuator pushes the linkage through its dead point and cannot steer further
  let drv = 0;
  let drvDir = 0;
  const soft = k.links?.length === 1 && !!k.links[0].soft;
  let driverJam: number | undefined;
  const steps = Math.max(1, Math.ceil(Math.abs(deg) / step));
  for (let i = 1; i <= steps && Math.abs(deg) > 1e-9; i++) {
    const a = (deg * i) / steps;
    const inner: 1 | -1 = a > 0 ? 1 : -1;
    const outer = (-inner) as 1 | -1;
    const pi = a * D;
    let pl = inner > 0 ? pi : phiL;
    let pr = inner > 0 ? phiR : pi;
    let t = th;
    if (k.tie) {
      const o = near((x) => len(sub(A(inner, pi), A(outer, x))) - rodLen, inner > 0 ? phiR : phiL, 8 * D);
      if (o === null) {
        ok = false;
        break;
      }
      if (inner > 0) pr = o;
      else pl = o;
    } else if (horn && k.links?.length === 2) {
      // both links on one horn pin: the inner link sets the horn, the horn sets the outer wheel
      const tt = near((x) => (hx3 ? span(inner, pi, x) - span(inner, 0, 0) : len(sub(A(inner, pi), H(x))) - linkLen(inner)), th, 12 * D);
      if (tt === null) {
        ok = false;
        break;
      }
      const o = near((x) => (hx3 ? span(outer, x, tt) - span(outer, 0, 0) : len(sub(A(outer, x), H(tt))) - linkLen(outer)), inner > 0 ? phiR : phiL, 12 * D);
      if (o === null) {
        ok = false;
        break;
      }
      t = tt;
      if (inner > 0) pr = o;
      else pl = o;
    }
    // the driver of a tie rod
    let al = 0;
    let lvNew = lev;
    let ac = 0;
    let sl = slide;
    if (k.tie) {
      const f = rodFrame(pl, pr);
      if (horn && k.hornOnRod) {
        // the horn turns the way the wheels do; with parallel arms (no Ackermann) its pin circle is the rod
        // centre's own path, so the rod line cuts it at ±t: the mirrored root lies just as near
        const tt = near((x) => dot(sub(H(x), f.R), f.n), th, 12 * D, 40, inner);
        if (tt === null) {
          ok = false;
          break;
        }
        t = tt;
        al = dot(sub(H(tt), f.R), f.u) - along0;
      } else if (horn && k.hornAcross !== undefined) {
        const at = k.hornAcross;
        const tt = near((x) => dot(sub(H(x), f.R), f.u) - at, th, 12 * D);
        if (tt === null) {
          ok = false;
          break;
        }
        t = tt;
        ac = dot(sub(H(tt), f.R), f.n);
      } else if (horn && k.links?.length === 1) {
        const to = k.links[0].to;
        const tt = driverJam === undefined ? near((x) => span(to, to > 0 ? pl : pr, x) - dragLen(to), th, 12 * D) : null;
        if (tt === null) {
          if (!soft) {
            ok = false;
            break;
          }
          driverJam ??= reached;
        } else t = tt;
      }
      if (k.slider?.lever) {
        // the lever pin on the rod's slot line sets the lever; the lever line through the slider pin's x
        // sets the slider (its pin slides along the lever slot)
        const s = k.slider;
        const P = s.lever!.pivot;
        const r2 = s.lever!.r2;
        const r1 = s.x - P[0];
        const pinV = (x: number): P2 => add(P, [r2 * Math.cos(x), r2 * Math.sin(x)]);
        const lv = near((x) => dot(sub(pinV(x), f.R), f.u) - s.at, lev, 12 * D);
        if (lv === null || Math.abs(Math.cos(lv)) < 0.05) {
          ok = false;
          break;
        }
        lvNew = lv;
        sl = P[1] + r1 * Math.tan(lv) - s.y0;
        ac = dot(sub(pinV(lv), f.R), f.n);
        al = r1 / Math.cos(lv) - r1;
      } else if (k.slider) {
        const s = k.slider;
        if (Math.abs(f.u[1]) < 1e-6) {
          ok = false;
          break;
        }
        const y = f.R[1] + (s.at - (s.x - f.R[0]) * f.u[0]) / f.u[1];
        sl = y - s.y0;
        ac = dot(sub([s.x, y], f.R), f.n);
      }
    }
    const d = k.slider ? sl : t;
    const dd = d - drv;
    if (Math.abs(dd) > 1e-7 && driverJam === undefined) {
      if (drvDir !== 0 && Math.sign(dd) !== drvDir) {
        if (!soft) {
          ok = false;
          break;
        }
        driverJam = reached;
        t = th;
      } else drvDir = Math.sign(dd);
    }
    drv = driverJam === undefined ? d : drv;
    phiL = pl;
    phiR = pr;
    th = t;
    lev = lvNew;
    slide = sl;
    along = al;
    across = ac;
    reached = a;
    ext.horn = Math.max(ext.horn, Math.abs(th / D));
    ext.slide = Math.max(ext.slide, Math.abs(slide));
    ext.along = Math.max(ext.along, Math.abs(along));
    ext.across = Math.max(ext.across, Math.abs(across));
    ext.acrossLo = Math.min(ext.acrossLo, across);
    ext.acrossHi = Math.max(ext.acrossHi, across);
    if (visit) {
      const pinS: P2 | undefined = k.slider ? [k.slider.x, k.slider.y0 + slide] : undefined;
      visit({ L: A(1, phiL), R: A(-1, phiR), ...(horn ? { H: H(th) } : {}), ...(pinS ? { S: pinS } : {}) });
    }
  }

  const poses = new Map<number, Mat4>();
  const L = A(1, phiL);
  const R = A(-1, phiR);
  if (k.tie) for (const i of k.tie.inst) poses.set(i, segMove(tipR0, tipL0, R, L));
  if (horn && hx3) {
    const turn = mul(translation(0, horn.pivot[1], hx3.z0), mul(rotX(th / D), translation(0, -horn.pivot[1], -hx3.z0)));
    for (const i of horn.inst) poses.set(i, turn);
    for (const l of k.links ?? []) {
      const end = (t: number, phi: number): [V3, V3] => {
        const h = H3(t);
        const a = Ad(l.to, phi);
        return [[h[0] + (l.hx ?? 0), h[1], h[2]], [a[0], a[1], l.z ?? hx3.pinZ]];
      };
      const [a0, b0] = end(0, 0);
      const [a, b] = end(th, l.to > 0 ? phiL : phiR);
      poses.set(l.inst, mul(barFrame(a, b), invRigid(barFrame(a0, b0))));
    }
  } else if (horn) {
    for (const i of horn.inst) poses.set(i, turnAbout(horn.pivot, th));
    for (const l of k.links ?? []) {
      if (l.arm) poses.set(l.inst, segMove(horn.pin, Ad(l.to, 0), H(th), Ad(l.to, l.to > 0 ? phiL : phiR)));
      else poses.set(l.inst, segMove(horn.pin, tip0(l.to), H(th), l.to > 0 ? L : R));
    }
  }
  if (k.slider) for (const i of k.slider.inst) poses.set(i, translation(0, slide, 0));
  if (k.slider?.lever) for (const i of k.slider.lever.inst) poses.set(i, turnAbout(k.slider.lever.pivot, lev));
  return { ok, reached, left: phiL / D, right: phiR / D, horn: th / D, slide, along, across, ...(driverJam !== undefined ? { driverJam } : {}), ext, poses };
}

/** Joint positions of one pose: arm tips, horn pin, slider pin. */
export interface LinkagePoints {
  L: P2;
  R: P2;
  H?: P2;
  S?: P2;
}

/**
 * Forward-most x the linkage pieces reach over ±`maxDeg` where |y| ≤ `yMax`: the tie rod (tip to tip)
 * and the links (horn pin to tip) as flat bars of half width `r` seen from above.
 */
export function linkageFrontX(k: SteerKin, maxDeg: number, yMax: number, r: number): number {
  let best = -Infinity;
  const seg = (a: P2, b: P2) => {
    for (let i = 0; i <= 32; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / 32;
      const y = a[1] + ((b[1] - a[1]) * i) / 32;
      if (Math.abs(y) <= yMax + r) best = Math.max(best, x + r);
    }
  };
  const look = (p: LinkagePoints) => {
    if (k.tie) seg(p.R, p.L);
    if (p.H) for (const l of k.links ?? []) seg([p.H[0] + (l.hx ?? 0), p.H[1]], l.to > 0 ? p.L : p.R);
  };
  look({ L: add(k.kL, k.aL), R: add(k.kR, k.aR), ...(k.horn ? { H: k.horn.pin } : {}) });
  solveSteer(k, maxDeg, 1, look);
  solveSteer(k, -maxDeg, 1, look);
  return best;
}

/** Largest horn turn, slider travel and slot offsets over ±`maxDeg`, and how far the linkage closes each way. */
export function sweepSteer(k: SteerKin, maxDeg: number): { ok: boolean; left: number; right: number; jamLeft?: number; jamRight?: number; ext: SteerState['ext'] } {
  const l = solveSteer(k, maxDeg);
  const r = solveSteer(k, -maxDeg);
  return {
    ok: l.ok && r.ok,
    left: l.reached,
    right: -r.reached,
    ...(l.driverJam !== undefined ? { jamLeft: l.driverJam } : {}),
    ...(r.driverJam !== undefined ? { jamRight: -r.driverJam } : {}),
    ext: {
      horn: Math.max(l.ext.horn, r.ext.horn),
      slide: Math.max(l.ext.slide, r.ext.slide),
      along: Math.max(l.ext.along, r.ext.along),
      across: Math.max(l.ext.across, r.ext.across),
      acrossLo: Math.min(l.ext.acrossLo, r.ext.acrossLo),
      acrossHi: Math.max(l.ext.acrossHi, r.ext.acrossHi),
    },
  };
}
