import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { steerPose } from '../src/assembly/check';
import { linkageFrontX, solveSteer, sweepSteer, type P2, type SteerKin } from '../src/assembly/linkage';
import { apply } from '../src/cad/transform';
import { normalizeConfig } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';

const D = Math.PI / 180;
const tip = (k: P2, a: P2, deg: number): P2 => [k[0] + a[0] * Math.cos(deg * D) - a[1] * Math.sin(deg * D), k[1] + a[0] * Math.sin(deg * D) + a[1] * Math.cos(deg * D)];
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Arms `la` long behind kingpins at ±kp, toed in by `alpha` (deg) toward the rear axle `wb` back. */
function trapezoid(la: number, alphaDeg: number, kp = 50): SteerKin {
  const a: P2 = [-la * Math.cos(alphaDeg * D), -la * Math.sin(alphaDeg * D)];
  return { kL: [0, kp], aL: a, kR: [0, -kp], aR: [a[0], -a[1]], tie: { inst: [7] } };
}

describe('steering linkage kinematics', () => {
  it('a horn behind the rod with its pin in a slot across it: the pin stays on its slot line, the rod keeps its length', () => {
    const k: SteerKin = { ...trapezoid(18, 12), horn: { inst: [3], pivot: [-18 * Math.cos(12 * D) - 20, 0], pin: [-18 * Math.cos(12 * D), 0] } };
    k.hornAcross = 50 - 18 * Math.sin(12 * D);
    for (const deg of [20, -35]) {
      const st = solveSteer(k, deg);
      expect(st.ok).toBe(true);
      const L = tip(k.kL, k.aL, st.left);
      const R = tip(k.kR, k.aR, st.right);
      expect(dist(L, R)).toBeCloseTo(2 * k.hornAcross, 6);
      // the horn pin: on the rod, k.hornAcross from its right eye, `across` off it
      const h = 20;
      const H: P2 = [k.horn!.pivot[0] + h * Math.cos(st.horn * D), h * Math.sin(st.horn * D)];
      const u: P2 = [(L[0] - R[0]) / dist(L, R), (L[1] - R[1]) / dist(L, R)];
      expect((H[0] - R[0]) * u[0] + (H[1] - R[1]) * u[1]).toBeCloseTo(k.hornAcross, 6);
      expect((H[0] - R[0]) * -u[1] + (H[1] - R[1]) * u[0]).toBeCloseTo(st.across, 6);
      // the rod behind the kingpins goes right on a left turn: the horn in front of its pivot turns the other way
      expect(Math.sign(st.horn)).toBe(-Math.sign(deg));
    }
    const sw = sweepSteer(k, 35);
    expect(sw.ok).toBe(true);
    expect(sw.ext.acrossHi - sw.ext.acrossLo).toBeGreaterThan(0.5);
  });

  it('a parallelogram (no Ackermann) turns both wheels alike and keeps the rod length', () => {
    const k = trapezoid(20, 0);
    const st = solveSteer(k, 30);
    expect(st.ok).toBe(true);
    expect(st.left).toBeCloseTo(30, 6);
    expect(st.right).toBeCloseTo(30, 4);
  });

  it('an Ackermann trapezoid turns the outer wheel less; the rod keeps its length and its pose carries it onto the tips', () => {
    const k = trapezoid(20, Math.atan2(50, 200) / D);
    for (const deg of [10, 25, -25]) {
      const st = solveSteer(k, deg);
      expect(st.ok).toBe(true);
      const inner = deg > 0 ? st.left : st.right;
      const outer = deg > 0 ? st.right : st.left;
      expect(inner).toBeCloseTo(deg, 6);
      expect(Math.abs(outer)).toBeLessThan(Math.abs(deg));
      const L = tip(k.kL, k.aL, st.left);
      const R = tip(k.kR, k.aR, st.right);
      expect(dist(L, R)).toBeCloseTo(dist(tip(k.kL, k.aL, 0), tip(k.kR, k.aR, 0)), 6);
      const m = st.poses.get(7)!;
      const r0 = tip(k.kR, k.aR, 0);
      const l0 = tip(k.kL, k.aL, 0);
      const pr = apply(m, [r0[0], r0[1], 0]);
      const pl = apply(m, [l0[0], l0[1], 0]);
      expect(dist([pr[0], pr[1]], R)).toBeLessThan(1e-6);
      expect(dist([pl[0], pl[1]], L)).toBeLessThan(1e-6);
    }
  });

  it('two links on one horn pin: the horn follows, link lengths hold; past dead centre it jams', () => {
    const { tie: _tie, ...arms } = trapezoid(18, 14);
    const k: SteerKin = { ...arms, horn: { inst: [1], pivot: [-40, 0], pin: [-17.5, 0] }, links: [{ inst: 2, to: 1 }, { inst: 3, to: -1 }] };
    const st = solveSteer(k, 30);
    expect(st.ok).toBe(true);
    const H: P2 = [-40 + 22.5 * Math.cos(st.horn * D), 22.5 * Math.sin(st.horn * D)];
    expect(dist(H, tip(k.kL, k.aL, st.left))).toBeCloseTo(dist(k.horn!.pin, tip(k.kL, k.aL, 0)), 5);
    expect(dist(H, tip(k.kR, k.aR, st.right))).toBeCloseTo(dist(k.horn!.pin, tip(k.kR, k.aR, 0)), 5);
    const far = solveSteer(k, 70);
    expect(far.ok).toBe(false);
    expect(far.reached).toBeLessThan(70);
  });

  it('a horn swinging across the car (servo lying along it): 3D link lengths hold, poses carry horn and links onto the solution', () => {
    const { tie: _tie, ...arms } = trapezoid(18, 14);
    const k: SteerKin = { ...arms, horn: { inst: [1], pivot: [-28, 0], pin: [-28, 0], aboutX: { z0: 30, pinZ: 47 } }, links: [{ inst: 2, to: 1, z: 45, hx: 8 }, { inst: 3, to: -1, z: 45, hx: 16 }] };
    for (const deg of [20, -30]) {
      const st = solveSteer(k, deg);
      expect(st.ok).toBe(true);
      expect(deg > 0 ? st.left : st.right).toBeCloseTo(deg, 6);
      const th = st.horn * D;
      const pin: [number, number, number] = [-28, -17 * Math.sin(th), 30 + 17 * Math.cos(th)];
      const hp = apply(st.poses.get(1)!, [-28, 0, 47]);
      for (let i = 0; i < 3; i++) expect(hp[i]).toBeCloseTo(pin[i], 6);
      for (const l of k.links!) {
        const kk = l.to > 0 ? k.kL : k.kR;
        const aa = l.to > 0 ? k.aL : k.aR;
        const t0 = tip(kk, aa, 0);
        const t1 = tip(kk, aa, l.to > 0 ? st.left : st.right);
        const a0: [number, number, number] = [-28 + l.hx!, 0, 47];
        const a1: [number, number, number] = [pin[0] + l.hx!, pin[1], pin[2]];
        expect(Math.hypot(t1[0] - a1[0], t1[1] - a1[1], 45 - a1[2])).toBeCloseTo(Math.hypot(t0[0] - a0[0], t0[1] - a0[1], 45 - a0[2]), 6);
        const m = st.poses.get(l.inst)!;
        const pa = apply(m, a0);
        const pb = apply(m, [t0[0], t0[1], 45]);
        expect(Math.hypot(pa[0] - a1[0], pa[1] - a1[1], pa[2] - a1[2])).toBeLessThan(1e-6);
        expect(Math.hypot(pb[0] - t1[0], pb[1] - t1[1], pb[2] - 45)).toBeLessThan(1e-6);
      }
    }
  });

  it('a soft drag link along the car reports where it stops driving the rearward arm, the tie rod still closes', () => {
    // the link runs straight back from the tip: a right turn swings the rearward arm into its line
    const k: SteerKin = { ...trapezoid(25, 15, 60), horn: { inst: [1], pivot: [-80, 40], pin: [-80, 54] }, links: [{ inst: 2, to: 1, soft: true }] };
    const sw = sweepSteer(k, 35);
    expect(sw.ok).toBe(true);
    expect(sw.jamRight).toBeDefined();
    expect(sw.jamRight!).toBeLessThan(25);
    expect(sw.jamLeft).toBeUndefined();
  });

  it('a slider pin: its travel and its offset across the rod come from the solved rod', () => {
    const k: SteerKin = { ...trapezoid(13, 15, 35), slider: { inst: [4], x: -12.6, y0: 0, at: 35 - 13 * Math.sin(15 * D) } };
    const st = solveSteer(k, 30);
    expect(st.ok).toBe(true);
    expect(st.slide).toBeLessThan(0); // a left turn pulls the rod (and the pin) to the right
    expect(st.ext.across).toBeGreaterThan(0.5);
    expect(st.poses.get(4)![13]).toBeCloseTo(st.slide, 9);
  });

  it('the forward reach of the rod grows with the lock', () => {
    const k = trapezoid(15, 14);
    expect(linkageFrontX(k, 40, 30, 4)).toBeGreaterThan(linkageFrontX(k, 10, 30, 4));
  });
});

describe('linkage as built', () => {
  it('every steered preset records its linkage; the preview poses the rod / links on the solved tips', () => {
    for (const t of ['buggy', 'truck', 'crawler'] as const) {
      const cfg = presetConfig(t);
      const asm = buildAssembly(cfg);
      expect(asm.kin, t).toBeDefined();
      const pose = steerPose(asm, 20, { wheelbase: cfg.body.wheelbase, ackermann: cfg.steering.ackermann });
      const st = solveSteer(asm.kin!, 20);
      for (const g of asm.steer) {
        const ang = g.pivot[1] >= 0 ? st.left : st.right;
        const want = tip([g.pivot[0], g.pivot[1]], [g.tip![0] - g.pivot[0], g.tip![1] - g.pivot[1]], ang);
        const got = apply(pose.get(g.members[0])!, g.tip!);
        expect(dist([got[0], got[1]], want), t).toBeLessThan(1e-6);
      }
    }
  });

  it('the bridge tie rod slot grows with the solved horn-pin slide (50° lock)', () => {
    const asm = buildAssembly(normalizeConfig({ steering: { servoMount: 'bridge', maxAngle: 50 } }, presetConfig('buggy')));
    const slide = sweepSteer(asm.kin!, 50).ext.along;
    expect(slide).toBeGreaterThan(0.6);
    expect(asm.parts.some((p) => p.id.startsWith('tie-rod-') && p.id.includes('-s'))).toBe(true);
  });

  it('linear micro: the solved slider travel fits the stroke; the linkage rides over the beam on spacers that turn with the knuckles', () => {
    const cfg = variantConfig('buggy', 'linear-micro');
    const asm = buildAssembly(cfg);
    expect(sweepSteer(asm.kin!, cfg.steering.maxAngle).ext.slide).toBeLessThanOrEqual(cfg.linear.stroke / 2 - 0.3 + 1e-6);
    const spacer = asm.parts.find((p) => p.id.startsWith('link-spacer'));
    expect(spacer).toBeDefined();
    const spIdx = asm.instances.map((i, k) => [i, k] as const).filter(([i]) => i.part === spacer!.id).map(([, k]) => k);
    expect(spIdx.length).toBe(2);
    for (const k of spIdx) expect(asm.steer.some((g) => g.members.includes(k))).toBe(true);
  });

  it('truck: the drag link along the car is reported where it reaches dead centre', () => {
    const asm = buildAssembly(presetConfig('truck'));
    expect(asm.warnings.find((w) => w.msg.includes('продольную тягу'))?.paths).toContain('steering.maxAngle');
  });
});
