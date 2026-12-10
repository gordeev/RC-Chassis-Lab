import { describe as group, expect, it } from 'vitest';
import { mergeDeep, normalizeConfig, type ConfigPatch } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { presetConfig } from '../src/model/presets';
import { describe, runChecks } from './helpers/checkRun';

const cfgOf = (id: 'truck' | 'crawler', patch: ConfigPatch = {}) => {
  const base = presetConfig(id);
  return normalizeConfig(mergeDeep(base, patch), base);
};

group('layout follows its dependencies', () => {
  const clean: [string, 'truck' | 'crawler', ConfigPatch][] = [
    // rear drive: the motor sits over the undriven front, never over the driveshaft
    ['truck, module 0.8', 'truck', { drive: { module: 0.8 } }],
    ['crawler rwd, spur 48', 'crawler', { drive: { layout: 'rwd', spur: 48 } }],
    // a thick axle moves the C-hubs in: the leaf pads stop short of them
    ['crawler, axle 6 mm', 'crawler', { drive: { axleD: 6 } }],
    // a high frame or small wheels: the servo shelf moves behind the leaf hangers, the tray stays flush with the rails
    ['crawler, clearance 100', 'crawler', { body: { clearance: 100 } }],
    ['crawler, wheels 90', 'crawler', { wheels: { d: 90 } }],
  ];
  for (const [name, id, patch] of clean) {
    it(`${name}: no clashes`, async () => {
      const { asm, res } = await runChecks(cfgOf(id, patch));
      expect(res.clashes.length, describe(asm, res)).toBe(0);
    });
  }

  it('4×4 with small gears: the motor-over-driveshaft clash says why and what fixes it; the sliders show it', async () => {
    const cfg = cfgOf('crawler', { drive: { spur: 48 } });
    const { res } = await runChecks(cfg);
    const w = res.warnings.find((x) => x.parts?.includes('motor'));
    expect(w?.msg).toMatch(/мотор висит над карданом/);
    expect(w?.paths).toContain('drive.spur');
    expect(w?.key).toBe('clash:motor|uj-yoke');
    const lim = paramLimits(cfg);
    expect(lim['drive.spur'].min).toBeGreaterThan(48);
    // the preset itself is inside the limits
    expect(paramLimits(cfgOf('crawler'))['drive.spur'].min).toBeLessThanOrEqual(54);
  });

  it('coil springs on a frame too wide for the steered axle: the shock/C-hub clash names the shortfall', async () => {
    const { res } = await runChecks(cfgOf('crawler', { suspension: { kind: 'coil' } }));
    const w = res.warnings.find((x) => x.key === 'clash:c-hub-plate|shock');
    expect(w?.msg).toMatch(/не хватает \d+ мм/);
    expect(w?.paths).toEqual(expect.arrayContaining(['body.width', 'body.track']));
  });
});
