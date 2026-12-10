import { describe, expect, it } from 'vitest';
import { BOARDS, cloneSpec, getBattery, getMotor } from '../src/model/catalog';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { wheelGeom } from '../src/parts/wheels';
import { describe as report, runChecks } from './helpers/checkRun';

/** The user's skid-steer: 4×TT, track 170 on a 104 mm plate (wheels ~11 mm off the motor shafts before). */
function userSkid(motor = 'tt', body: object = {}): Config {
  const base = presetConfig('skid');
  return normalizeConfig({
    body: { wheelbase: 150, track: 170, clearance: 16, length: 200, width: 104, lightening: 'hex', bumpers: true, ...body },
    wheels: { d: 66, w: 28, rim: 'mesh', tread: 'knobby' },
    motor: cloneSpec(getMotor(motor)!),
    drive: { motorsPerSide: 2 },
    battery: { ...cloneSpec(getBattery('18650')!), series: 2, parallel: 1 },
    boards: ['nano', 'l298n'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!)),
  }, base);
}

describe('skid-steer: gearmotor shafts reach the wheel hubs', () => {
  for (const [label, cfg] of [
    ['user link (TT, track 170 / plate 104)', userSkid()],
    ['N20 on the same plate', userSkid('n20')],
    ['preset', presetConfig('skid')],
  ] as const) {
    it(`${label}: zero clashes, shaft inside the hub`, async () => {
      const r = await runChecks(cfg);
      const notes = report(r.asm, r.res);
      expect(r.res.clashes, notes).toEqual([]);
      expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error'), notes).toEqual([]);
      // the shaft tip (outermost motor point along Y) goes 3+ mm into the driven hub (its innermost point, boss included)
      const absY = (id: string, pick: (a: number, b: number) => number, start: number) => {
        const mesh = r.meshes.get(id)!;
        let v = start;
        for (const inst of r.asm.instances.filter((i) => i.part === id)) {
          const m = inst.m;
          const p = mesh.positions;
          for (let i = 0; i < p.length; i += 3) v = pick(v, Math.abs(m[1] * p[i] + m[5] * p[i + 1] + m[9] * p[i + 2] + m[13]));
        }
        return v;
      };
      const rimId = r.asm.parts.find((p) => p.id.startsWith('rim-d'))!.id;
      const tip = absY('motor', Math.max, 0);
      const hubIn = absY(rimId, Math.min, Infinity);
      expect(hubIn).toBeLessThan(cfg.body.track / 2 - wheelGeom(cfg).w / 2 + 0.01);
      expect(tip - hubIn, notes).toBeGreaterThan(3);
    }, 60000);
  }

  it('wide track on a narrow plate: the hub grows a boss to the motor (info), no error', async () => {
    const r = await runChecks(userSkid());
    expect(r.asm.parts.some((p) => /^rim-d-b\d+$/.test(p.id))).toBe(true);
    expect(r.asm.warnings.find((w) => /Ступица колеса вытянута/.test(w.msg))?.paths).toContain('body.width');
  }, 60000);

  it('hopeless gap is an error with fix paths', async () => {
    const r = await runChecks(userSkid('tt', { track: 220, width: 80 }));
    const w = r.asm.warnings.find((x) => /не достаёт до колеса/.test(x.msg));
    expect(w?.level).toBe('error');
    expect(w?.paths).toEqual(['body.track', 'body.width']);
  }, 60000);
});
