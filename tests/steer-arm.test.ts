import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { poseClashes, steerPose } from '../src/assembly/check';
import { solveSteer, sweepSteer } from '../src/assembly/linkage';
import { makeCheckOps } from '../src/cad/checkOps';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { getLinear } from '../src/model/catalog';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { evalForTests, runChecks } from './helpers/checkRun';

const at = (c: Config, patch: object) => normalizeConfig(patch, c);
const armOf = (c: Config) => Math.hypot(...buildAssembly(c).kin!.aL);

describe('knuckle steering arm length', () => {
  it('steering.armLen: 0 = auto, else clamped to 8…40 mm in 0.5 mm steps; survives a share link', () => {
    const base = presetConfig('buggy');
    expect(base.steering.armLen).toBe(0);
    expect(at(base, { steering: { armLen: 3 } }).steering.armLen).toBe(8);
    expect(at(base, { steering: { armLen: 22.3 } }).steering.armLen).toBe(22.5);
    expect(at(base, { steering: { armLen: -5 } }).steering.armLen).toBe(0);
    const { steering: { armLen: _a, ...oldSteering }, ...rest } = base;
    expect(normalizeConfig({ ...rest, steering: oldSteering } as never, base).steering.armLen).toBe(0);
    const c = at(base, { steering: { armLen: 24 } });
    expect(decodeConfig(encodeConfig(c), base)!.steering.armLen).toBe(24);
  });

  it('a set length is built as is on every servo linkage (bridge, plate, truck drag link)', () => {
    for (const c of [presetConfig('buggy'), at(presetConfig('buggy'), { steering: { servoMount: 'plate' } }), presetConfig('truck')]) {
      expect(armOf(at(c, { steering: { armLen: 21 } })), c.type).toBeCloseTo(21, 6);
    }
  });

  it('linear actuator: never shorter than the pedestal allows, the reason told', () => {
    const asm = buildAssembly(at(variantConfig('buggy', 'linear-micro'), { steering: { armLen: 8 } }));
    expect(Math.hypot(...asm.kin!.aL)).toBeGreaterThan(8);
    expect(asm.warnings.some((w) => w.paths?.includes('steering.armLen') && /удлинён/.test(w.msg))).toBe(true);
  });
});

describe('steering sweep is clear up to the lock it reports', () => {
  // the user's micro buggy: linear actuator (12 mm stroke), 40×15 wheels, 36° asked; and the preset
  // buggies without Ackermann (parallel arms: the horn solver used to take the mirrored root)
  const user = normalizeConfig({
    type: 'buggy', variant: 'linear-micro',
    body: { wheelbase: 108, track: 95, clearance: 3, width: 57, length: 157, thickness: 2 },
    wheels: { d: 40, w: 15, dRear: 50, hub: 'bearing' },
    steering: { kind: 'linear', maxAngle: 36, ackermann: true },
  }, variantConfig('buggy', 'linear-micro'));
  const cases: [string, Config][] = [
    ['user linear micro 36°', user],
    ['linear micro', variantConfig('buggy', 'linear-micro')],
    ['buggy bridge, parallel arms, 36°', at(presetConfig('buggy'), { steering: { ackermann: false, maxAngle: 36 } })],
    ['micro bridge 45°', at(variantConfig('buggy', 'linear-micro'), { steering: { kind: 'servo', servoMount: 'bridge', maxAngle: 45 } })],
    ['buggy plate 45°', at(presetConfig('buggy'), { steering: { servoMount: 'plate', maxAngle: 45 } })],
  ];
  for (const [name, cfg] of cases) {
    it(name, async () => {
      const r = await runChecks(cfg);
      const st = r.res.steer!;
      const ops = makeCheckOps((await evalForTests(r.asm)).ev, r.asm, r.meshes);
      const o = { wheelbase: cfg.body.wheelbase, ackermann: cfg.steering.ackermann };
      for (const [dir, lim] of [[1, st.left], [-1, st.right]] as const) {
        for (let a = 2; a <= lim; a += 2) {
          const hits = poseClashes(r.asm, ops, steerPose(r.asm, dir * a, o), false);
          expect(hits.map((h) => `${h.a}×${h.b}`), `${name}: ${dir * a}°`).toEqual([]);
        }
      }
      // a parallel-arm bridge horn is the rod centre's own circle: no slide along the rod either way
      if (!cfg.steering.ackermann && r.asm.kin?.hornOnRod) {
        expect(sweepSteer(r.asm.kin, cfg.steering.maxAngle).ext.along).toBeLessThan(0.01);
        expect(solveSteer(r.asm.kin, -20).horn).toBeCloseTo(-20, 6);
      }
    }, 60000);
  }

  it('the user micro buggy: the lever would reach 36° but crowds out the battery: told how much wheelbase it needs', () => {
    const w = buildAssembly(user).warnings.find((x) => x.key === 'linear-lock')!;
    const m = /Рычаг-усилитель дал бы ±36°, но с ним не помещается аккумулятор: нужно ещё (\d+) мм базы/.exec(w.msg);
    expect(m, w.msg).not.toBeNull();
    expect(w.paths).toContain('body.wheelbase');
    // with that much more wheelbase the lever goes in
    const longer = buildAssembly(at(user, { body: { wheelbase: user.body.wheelbase + Number(m![1]), length: user.body.length + Number(m![1]) } }));
    expect(longer.parts.some((p) => p.id.startsWith('steer-lever'))).toBe(true);
    expect(longer.warnings.some((x) => x.key === 'linear-lock')).toBe(false);
    expect(longer.warnings.filter((x) => x.level === 'error').map((x) => x.msg)).toEqual([]);
  });

  it('the user micro buggy, longer: past the direct ~30° a stroke-amplifying lever takes it to the asked 36°', async () => {
    const r = await runChecks(at(user, { body: { wheelbase: 128, length: 177 } }));
    expect(Math.min(r.res.steer!.left, r.res.steer!.right)).toBe(36);
    expect(r.asm.warnings.some((w) => w.key === 'linear-lock')).toBe(false);
    expect(r.asm.warnings.some((w) => /усилен рычагом/.test(w.msg))).toBe(true);
    // the slider moves with its pin; the lever and its rod pin turn about the post
    const idx = (p: string) => r.asm.instances.findIndex((i) => i.part.startsWith(p));
    expect(r.asm.kin!.slider!.inst).toContain(idx('linear-slider'));
    expect(r.asm.kin!.slider!.lever!.inst).toEqual([idx('steer-lever'), idx('lever-pin')]);
    expect(r.asm.parts.some((p) => p.id.startsWith('lever-post'))).toBe(true);
    // the slider stays within the stroke over the whole lock
    expect(sweepSteer(r.asm.kin!, 36).ext.slide).toBeLessThanOrEqual(r.asm.kin!.slider!.travel! + 1e-6);
  }, 60000);
});

describe('±45° on a micro buggy', () => {
  // the user's micro buggy (wheelbase 135, track 112) asked for 45° on the 12 mm linear actuator
  const micro = (steering: object) => normalizeConfig({
    body: { wheelbase: 135, track: 112, trackRear: 96, clearance: 3, length: 186, width: 57, compact: true, bumpers: false },
    wheels: { d: 40, w: 15, dRear: 40, wRear: 15, rimRatio: 0.77, hub: 'bearing' },
    steering,
  }, variantConfig('buggy', 'linear-micro'));

  it('the 12 mm linear actuators (Ø5 and Ø4.4) reach it through the lever; the servo over the beam too', async () => {
    for (const id of ['ls5-12', 'ls44-12']) {
      const lr = await runChecks(normalizeConfig({ linear: structuredClone(getLinear(id)!) }, micro({ kind: 'linear', maxAngle: 45 })));
      const ln = [...lr.asm.warnings, ...lr.res.warnings].filter((x) => x.level !== 'info').map((x) => x.msg);
      expect(ln, id).toEqual([]);
      expect(Math.min(lr.res.steer!.left, lr.res.steer!.right), id).toBe(45);
      expect(lr.res.clashes, id).toEqual([]);
    }
    // past what even the lever and the beam allow, the warning still points to the servo
    const far = buildAssembly(micro({ kind: 'linear', maxAngle: 60 })).warnings.find((x) => x.key === 'linear-lock')!;
    expect(far.msg).toMatch(/серво над балкой/);
    expect(far.paths).toContain('steering.kind');
    const r = await runChecks(micro({ kind: 'servo', servoMount: 'bridge', maxAngle: 45 }));
    const notes = [...r.asm.warnings, ...r.res.warnings].filter((x) => x.level !== 'info').map((x) => x.msg);
    expect(notes).toEqual([]);
    expect(Math.min(r.res.steer!.left, r.res.steer!.right)).toBe(45);
  }, 60000);
});
