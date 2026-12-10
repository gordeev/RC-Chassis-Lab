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

  // 4×4: the motor hangs over the rear output shaft; small gears used to put its can on the driveshaft
  // yoke. An idler between pinion and spur lifts it, same ratio.
  const idlerCases: [string, 'truck' | 'crawler', ConfigPatch][] = [
    ['crawler, spur 48', 'crawler', { drive: { spur: 48 } }],
    ['crawler, spur 48, bought gears and driveshafts', 'crawler', { drive: { spur: 48 }, make: { gears: 'buy', driveshafts: 'buy' } }],
    ['truck 4×4, module 0.5', 'truck', { drive: { layout: 'awd', module: 0.5 } }],
    ['truck 4×4, module 0.6', 'truck', { drive: { layout: 'awd', module: 0.6 } }],
  ];
  for (const [name, id, patch] of idlerCases) {
    it(`${name}: an idler lifts the motor over the driveshaft, no clashes, same ratio, idler in the BOM`, async () => {
      const cfg = cfgOf(id, patch);
      const { asm, res } = await runChecks(cfg);
      expect(res.clashes.length, describe(asm, res)).toBe(0);
      const idler = asm.parts.find((p) => p.id.startsWith('trans-idler-'));
      expect(idler, 'idler gear').toBeDefined();
      expect(asm.parts.some((p) => p.id === 'axle-trans-idler')).toBe(true);
      // motor axis clear of the output shaft by more than can radius + yoke
      const z = (part: string) => asm.instances.find((i) => i.part === part)!.m[14];
      expect(z('motor') - z('axle-trans')).toBeGreaterThan(cfg.motor.d / 2 + 6);
      expect(asm.stats.gearRatio).toBeCloseTo((cfg.drive.spur / cfg.drive.pinion) * (cfg.drive.ring / cfg.drive.ringPinion), 6);
      const bom = asm.bom.map((b) => `${b.name} ${b.spec} ${b.note ?? ''}`).join('\n');
      expect(bom).toMatch(/Подшипник 693.*промежуточная шестерня/);
      expect(bom).toMatch(/Пруток стальной.*Ø3×/);
      if (cfg.make.gears === 'buy') expect(bom).toMatch(/Шестерня промежуточная m[\d.]+ \d+T, вал 3/);
      // nothing left to bound the gears by the yoke
      expect(paramLimits(cfg)['drive.spur']?.min).toBeUndefined();
      expect(paramLimits(cfg)['motor.d']).toBeUndefined();
    });
  }

  it('a spur that dips into the tray but not through it: slot in the tray, guard under it, no clash', async () => {
    // m0.5 13/40 on axle 5: spur radius 10.5 > case base 9 mm over the tray, but within the 4 mm tray
    const { asm, res } = await runChecks(cfgOf('truck', { drive: { module: 0.5, spur: 40 } }));
    expect(res.clashes.length, describe(asm, res)).toBe(0);
    expect(asm.parts.some((p) => p.id === 'gear-guard')).toBe(true);
  });

  it('gears that already lift the motor clear keep the two-gear transmission', async () => {
    const { asm } = await runChecks(cfgOf('crawler'));
    expect(asm.parts.some((p) => /idler/.test(p.id))).toBe(false);
  });

  it('coil springs on a frame too wide for the steered axle: the shock/C-hub clash names the shortfall', async () => {
    const { res } = await runChecks(cfgOf('crawler', { suspension: { kind: 'coil' } }));
    const w = res.warnings.find((x) => x.key === 'clash:c-hub-plate|shock');
    expect(w?.msg).toMatch(/не хватает \d+ мм/);
    expect(w?.paths).toEqual(expect.arrayContaining(['body.width', 'body.track']));
  });
});
