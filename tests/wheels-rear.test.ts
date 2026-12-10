import { describe, expect, it } from 'vitest';
import { normalizeConfig, wheelsOf } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { presetConfig } from '../src/model/presets';
import { buildAssembly } from '../src/assembly/build';
import { describe as report, runChecks } from './helpers/checkRun';

const zOf = (asm: ReturnType<typeof buildAssembly>, part: string) => asm.instances.filter((i) => i.part === part).map((i) => Math.round(i.m[14] * 10) / 10);

describe('separate rear wheel size (wheels.dRear / wRear)', () => {
  it('defaults to 0 = as the front; junk normalises to 0; old configs are unchanged', () => {
    for (const t of ['buggy', 'truck', 'crawler', 'tank', 'skid'] as const) {
      const c = presetConfig(t);
      expect([c.wheels.dRear, c.wheels.wRear]).toEqual([0, 0]);
      expect(wheelsOf(c, true)).toBe(c);
    }
    const junk = normalizeConfig({ wheels: { dRear: -5, wRear: 'x' } } as never, presetConfig('buggy'));
    expect([junk.wheels.dRear, junk.wheels.wRear]).toEqual([0, 0]);
    const { dRear: _d, wRear: _w, ...oldWheels } = presetConfig('buggy').wheels;
    expect(buildAssembly(normalizeConfig({ wheels: oldWheels } as never, presetConfig('buggy'))).parts.map((p) => p.id)).toEqual(buildAssembly(presetConfig('buggy')).parts.map((p) => p.id));
  });

  it('buggy: bigger, wider rear wheels get their own parts, the rear axle sits at their radius, no clashes', async () => {
    const cfg = normalizeConfig({ wheels: { dRear: 100, wRear: 44 } }, presetConfig('buggy'));
    const r = await runChecks(cfg);
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error'), notes).toEqual([]);
    const ids = r.asm.parts.map((p) => p.id);
    expect(ids).toContain('rim-r');
    expect(ids).toContain('tyre-r');
    expect(r.asm.instances.filter((i) => i.part === 'tyre-r').every((i) => i.m[12] < 0)).toBe(true);
    expect(r.asm.instances.filter((i) => i.part === 'tyre').every((i) => i.m[12] > 0)).toBe(true);
    expect(zOf(r.asm, 'tyre-r')).toEqual([50, 50]);
    expect(zOf(r.asm, 'tyre')).toEqual([40, 40]);
    // top speed from the driven (rear) wheels
    const same = buildAssembly(presetConfig('buggy'));
    expect(r.asm.stats.topSpeedKmh! / same.stats.topSpeedKmh!).toBeCloseTo(100 / 80, 1);
  }, 60000);

  it('truck and crawler: a wider rear tyre, same height; skid and tank ignore the rear size', async () => {
    for (const t of ['truck', 'crawler'] as const) {
      const cfg = normalizeConfig({ wheels: { wRear: presetConfig(t).wheels.w + 8, dRear: 140 } }, presetConfig(t));
      const r = await runChecks(cfg);
      expect(r.res.clashes, report(r.asm, r.res)).toEqual([]);
      expect(r.asm.parts.map((p) => p.id)).toContain('tyre-r');
      expect(wheelsOf(cfg, true).wheels.d).toBe(cfg.wheels.d);
    }
    for (const t of ['skid', 'tank'] as const) {
      const cfg = normalizeConfig({ wheels: { wRear: 50, dRear: 100 } }, presetConfig(t));
      expect(wheelsOf(cfg, true)).toBe(cfg);
      expect(buildAssembly(cfg).parts.some((p) => p.id.endsWith('-r') && /^(tyre|rim)/.test(p.id))).toBe(false);
    }
  }, 60000);

  it('limits use the rear size', () => {
    const cfg = normalizeConfig({ wheels: { dRear: 100 } }, presetConfig('buggy'));
    const lim = paramLimits(cfg);
    expect(lim['body.wheelbase']?.min).toBeGreaterThanOrEqual((cfg.wheels.d + 100) / 2 + 12);
    expect(lim['wheels.dRear']?.max).toBeDefined();
  });
});
