import { describe, expect, it } from 'vitest';
import { poseClashes, steerPose, wheelAngle } from '../src/assembly/check';
import { normalizeConfig } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { makeCheckOps } from '../src/cad/checkOps';
import { apply } from '../src/cad/transform';
import { buildAssembly } from '../src/assembly/build';
import { evalForTests } from './helpers/checkRun';

describe('steering preview pose', () => {
  it('Ackermann: the inner wheel takes the slider angle, the outer one less; without Ackermann both the same', () => {
    const o = { wheelbase: 200, ackermann: true };
    expect(wheelAngle(30, 1, 50, o)).toBe(30);
    const outer = wheelAngle(30, -1, 50, o);
    expect(outer).toBeGreaterThan(20);
    expect(outer).toBeLessThan(30);
    expect(wheelAngle(-30, 1, 50, o)).toBeCloseTo(-outer, 6);
    expect(wheelAngle(30, -1, 50, { ...o, ackermann: false })).toBe(30);
  });

  for (const t of ['buggy', 'truck', 'crawler'] as const) {
    it(`${t}: knuckles turn about their kingpins, the linkage follows the arm tips`, () => {
      const cfg = presetConfig(t);
      const asm = buildAssembly(cfg);
      expect(asm.steer.every((g) => g.tip)).toBe(true);
      const pose = steerPose(asm, 20, { wheelbase: cfg.body.wheelbase, ackermann: cfg.steering.ackermann });
      for (const g of asm.steer) {
        for (const k of g.members) {
          const p = apply(pose.get(k)!, g.pivot);
          expect(Math.hypot(p[0] - g.pivot[0], p[1] - g.pivot[1], p[2] - g.pivot[2])).toBeLessThan(1e-6);
        }
      }
      // the centre driveshafts' blocks are the knuckle joints' part too, but they stay put
      const centre = (m: number[]) => Math.abs(m[13]) < 5;
      const linkage = asm.instances.map((inst, k) => [inst, k] as const).filter(([inst]) => asm.linkage.includes(inst.part) && !(inst.part === 'uj-block' && centre(inst.m)));
      expect(linkage.length).toBeGreaterThan(0);
      // a left turn pulls the tie rod sideways: every linkage part moves
      for (const [, k] of linkage) expect(Math.hypot(pose.get(k)![12], pose.get(k)![13])).toBeGreaterThan(0.5);
      asm.instances.forEach((inst, k) => {
        if (inst.part === 'uj-block' && centre(inst.m)) expect(pose.has(k)).toBe(false);
      });
    });
  }

  it('turned past its free lock, the wheel end touches something; straight ahead nothing', async () => {
    const cfg = normalizeConfig({ steering: { maxAngle: 30 } }, presetConfig('buggy'));
    const asm = buildAssembly(cfg);
    const { ev, meshes } = await evalForTests(asm);
    const ops = makeCheckOps(ev, asm, meshes);
    const o = { wheelbase: cfg.body.wheelbase, ackermann: cfg.steering.ackermann };
    expect(poseClashes(asm, ops, steerPose(asm, 0, o), false)).toEqual([]);
    expect(poseClashes(asm, ops, steerPose(asm, 25, o), false)).toEqual([]);
    // far past the wells and the beam forks: the tyre or knuckle hits
    const hit = poseClashes(asm, ops, steerPose(asm, 80, o), true);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit[0].mesh?.positions.length).toBeGreaterThan(0);
  }, 60000);
});
