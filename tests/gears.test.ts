import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { gearSizes, normalizeConfig, type Config } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { PRESETS, presetConfig } from '../src/model/presets';
import { describe as report, runChecks } from './helpers/checkRun';

/** A preset with typed gear sizes run through normalisation (0 = the automatic size). */
function typed(id: Config['type'], patch: (d: Config['drive']) => void): Config {
  const base = presetConfig(id);
  const c = presetConfig(id);
  patch(c.drive);
  return normalizeConfig(c, base);
}

const bomSpec = (asm: { bom: { name: string; spec: string }[] }, name: string): string =>
  asm.bom.find((b) => b.name === name)?.spec ?? '';

describe('gearSizes', () => {
  it('is the automatic size while the new fields are 0', () => {
    for (const p of PRESETS) {
      const c = presetConfig(p.id);
      expect(gearSizes(c), p.id).toEqual({
        spurW: Math.max(5, c.drive.module * 7),
        bevelM: c.drive.module,
        bevelFace: Math.max(4, c.drive.module * 6),
      });
    }
  });

  it('uses the typed sizes of bought gears', () => {
    const c = typed('crawler', (d) => {
      d.gearWidth = 9;
      d.bevelModule = 0.6;
      d.bevelFace = 7;
    });
    expect(gearSizes(c)).toEqual({ spurW: 9, bevelM: 0.6, bevelFace: 7 });
    // a bevel module left at 0 follows the spur module, the typed widths stay
    const m = typed('crawler', (d) => {
      d.gearWidth = 9;
    });
    expect(gearSizes(m)).toEqual({ spurW: 9, bevelM: m.drive.module, bevelFace: Math.max(4, m.drive.module * 6) });
  });

  it('normalises typed sizes: snap to the step, clamp, junk is 0', () => {
    const base = presetConfig('crawler');
    const norm = (drive: Record<string, unknown>): Config['drive'] => normalizeConfig({ drive }, base).drive;
    expect(norm({ gearWidth: 9.24, bevelModule: 0.83, bevelFace: 6.4 })).toMatchObject({ gearWidth: 9, bevelModule: 0.85, bevelFace: 6.5 });
    expect(norm({ gearWidth: 40, bevelModule: 5, bevelFace: 40 })).toMatchObject({ gearWidth: 20, bevelModule: 3, bevelFace: 20 });
    expect(norm({ gearWidth: -3, bevelModule: 0, bevelFace: 1 })).toMatchObject({ gearWidth: 0, bevelModule: 0, bevelFace: 2 });
    expect(norm({ gearWidth: 'wide', bevelModule: null, bevelFace: undefined })).toMatchObject({ gearWidth: 0, bevelModule: 0, bevelFace: 0 });
    expect(norm({})).toMatchObject({ gearWidth: 0, bevelModule: 0, bevelFace: 0 });
    // an old saved config without the keys keeps the automatic sizes
    expect(gearSizes(normalizeConfig({ name: 'old' }, base))).toEqual(gearSizes(base));
  });
});

describe('bought gear sizes in the assembly', () => {
  it('spur gears are bought at the typed width (direct drive)', () => {
    const c = typed('buggy', (d) => {
      d.gearWidth = 6;
    });
    c.make.gears = 'buy';
    const asm = buildAssembly(c);
    expect(asm.warnings.filter((w) => w.level === 'error')).toEqual([]);
    expect(bomSpec(asm, 'Шестерня (пиньон)')).toContain('ширина 6 мм');
    expect(bomSpec(asm, 'Шестерня ведомая')).toContain('ширина 6 мм');
    // printed gears are not on the BOM at all
    expect(bomSpec(buildAssembly(presetConfig('buggy')), 'Шестерня ведомая')).toBe('');
  });

  it('the bought bevel pair keeps its own module and face width', () => {
    const c = typed('crawler', (d) => {
      d.bevelModule = 1.2;
      d.bevelFace = 9;
      d.gearWidth = 8;
    });
    c.make.gears = 'buy';
    const asm = buildAssembly(c);
    expect(bomSpec(asm, 'Пара коническая')).toContain('m1.2 32/9');
    expect(bomSpec(asm, 'Шестерни редуктора')).toContain('ширина 8 мм');
    // the automatic bevel sizes speak the spur module instead
    const auto = presetConfig('crawler');
    auto.make.gears = 'buy';
    expect(bomSpec(buildAssembly(auto), 'Пара коническая')).toContain(`m${auto.drive.module} 32/9`);
    // limit 7 (the ring gear must clear the ground) is measured with the bevel module
    expect(paramLimits(c)['wheels.d'].min).toBeCloseTo(1.2 * (32 + 2) + 20, 9);
    expect(paramLimits(auto)['wheels.d'].min).toBeCloseTo(auto.drive.module * 34 + 20, 9);
  });

  it('the axle housing grows with the bought ring gear', async () => {
    const rear = async (bevelModule: number): Promise<number> => {
      const c = typed('crawler', (d) => {
        d.bevelModule = bevelModule;
      });
      c.make.gears = 'buy';
      const { meshes } = await runChecks(c);
      return meshes.get('axle-rear-bottom')!.volume;
    };
    const auto = await rear(0);
    const big = await rear(1.2);
    expect(big).toBeGreaterThan(auto * 1.1);
  }, 60000);

  it('a crawler with bought gears builds clean', async () => {
    const c = typed('crawler', (d) => {
      d.bevelModule = 0.8;
      d.gearWidth = 6;
      d.bevelFace = 5;
    });
    c.make.gears = 'buy';
    const { asm, res } = await runChecks(c);
    const text = report(asm, res);
    expect(res.clashes, text).toEqual([]);
    expect([...asm.warnings, ...res.warnings].filter((w) => w.level === 'error'), text).toEqual([]);
  }, 60000);
});
