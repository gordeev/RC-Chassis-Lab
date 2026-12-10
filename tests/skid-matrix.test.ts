import { describe, expect, it } from 'vitest';
import { getMotor } from '../src/model/catalog';
import { paramLimits } from '../src/model/limits';
import { presetConfig } from '../src/model/presets';
import { runChecks } from './helpers/checkRun';

// Skid-steer over motors × motors per side × wheelbase: parts never collide; whatever does not
// fit is reported once, as an error that names the settings that fix it.
describe('skid matrix', () => {
  it('no clashes; every error names its fixing settings', async () => {
    for (const motor of ['tt', 'n20', '130', '280']) for (const per of [1, 2] as const) for (const wb of [110, 150, 200]) {
      const c = presetConfig('skid');
      c.motor = structuredClone(getMotor(motor)!);
      c.drive.motorsPerSide = per;
      c.body.wheelbase = wb;
      c.body.length = Math.max(c.body.length, wb + 50); // inside the length limit
      if (motor === 'n20') {
        c.wheels.d = 48;
        c.wheels.w = 20;
        c.body.width = 90;
        c.body.track = Math.floor(paramLimits(c)['body.track'].max!);
      }
      const { asm, res } = await runChecks(c);
      const tag = `${motor} ×${per} wb${wb}`;
      expect(res.clashes.map((x) => `${x.a}×${x.b}`), tag).toEqual([]);
      for (const w of asm.warnings.filter((x) => x.level === 'error')) expect(w.paths?.length, `${tag}: ${w.msg}`).toBeGreaterThan(0);
    }
  }, 120000);

  it('one motor per side: idlers share one dead axle and spin on their own bearings', async () => {
    const c = presetConfig('skid');
    c.drive.motorsPerSide = 1;
    c.wheels.hub = 'hex12';
    const { asm } = await runChecks(c);
    const ids = new Set(asm.parts.map((p) => p.id));
    expect(ids.has('axle-front')).toBe(true);
    expect(ids.has('axle-clamp')).toBe(true);
    expect(ids.has('rim-free')).toBe(true);
    expect(asm.instances.filter((i) => i.part === 'axle-front')).toHaveLength(1);
  });
});
