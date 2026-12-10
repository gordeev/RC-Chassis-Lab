import { describe, expect, it } from 'vitest';
import { normalizeConfig } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { getPath } from '../src/model/schema';
import { presetConfig, variantConfig, VARIANTS } from '../src/model/presets';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { describe as report, runChecks } from './helpers/checkRun';

/** Footprint fits the bed in some rotation about Z (as the worker's bed check). */
function fitsBed(min: number[], max: number[], bedX: number, bedY: number, bedZ: number): boolean {
  const sx = max[0] - min[0];
  const sy = max[1] - min[1];
  if (max[2] - min[2] > bedZ) return false;
  for (let deg = 0; deg <= 90; deg++) {
    const a = (deg * Math.PI) / 180;
    if (sx * Math.cos(a) + sy * Math.sin(a) <= bedX && sx * Math.sin(a) + sy * Math.cos(a) <= bedY) return true;
  }
  return false;
}

describe('presets inside a chassis type', () => {
  it('ids are unique per type; the standard preset is unchanged and has no variant', () => {
    const keys = VARIANTS.map((v) => `${v.type}/${v.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of ['buggy', 'truck', 'crawler', 'tank', 'skid'] as const) {
      expect(presetConfig(t).variant).toBe('');
      expect(variantConfig(t, '')).toEqual(presetConfig(t));
      expect(variantConfig(t, 'nope')).toEqual(presetConfig(t));
      expect(VARIANTS.filter((v) => v.type === t).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('a variant keeps its type and the print settings; share links keep the variant', () => {
    for (const v of VARIANTS) {
      const c = variantConfig(v.type, v.id, { print: { ...presetConfig(v.type).print, bedX: 220, bedY: 220, color: '#123456' } });
      expect(c.type).toBe(v.type);
      expect(c.variant).toBe(v.id);
      expect(c.print.color).toBe('#123456');
      expect(decodeConfig(encodeConfig(c), presetConfig(v.type))?.variant).toBe(v.id);
    }
    // an old link without the field decodes to the standard preset label
    const { variant: _v, ...old } = presetConfig('buggy');
    expect(normalizeConfig(old as never, presetConfig('buggy')).variant).toBe('');
  });

  for (const v of VARIANTS) {
    it(`${v.type}/${v.id} «${v.title}»: no clash, no error, full lock, every printed part fits a 220 mm bed`, async () => {
      const cfg = variantConfig(v.type, v.id, { print: { ...presetConfig(v.type).print, bedX: 220, bedY: 220 } });
      const r = await runChecks(cfg);
      const notes = report(r.asm, r.res);
      expect(r.res.clashes, notes).toEqual([]);
      const all = [...r.asm.warnings, ...r.res.warnings];
      expect(all.filter((w) => w.level === 'error'), notes).toEqual([]);
      expect(all.find((w) => w.key === 'steer'), notes).toBeUndefined();
      const tooBig = r.asm.parts.filter((p) => p.role === 'print').filter((p) => {
        const m = r.meshes.get(p.id)!;
        return !fitsBed(m.min, m.max, 220, 220, cfg.print.bedZ);
      });
      expect(tooBig.map((p) => p.id), notes).toEqual([]);
      // every part is a real solid and is placed somewhere
      expect(r.asm.parts.filter((p) => !(r.meshes.get(p.id)!.volume > 0)).map((p) => p.id)).toEqual([]);
      const used = new Set(r.asm.instances.map((i) => i.part));
      expect(r.asm.parts.filter((p) => !used.has(p.id)).map((p) => p.id)).toEqual([]);
      // the panel shows no setting of the preset in red
      for (const [path, l] of Object.entries(paramLimits(cfg))) {
        const value = getPath(cfg, path) as number;
        expect(value, `${path} ≥ ${l.min}: ${l.whyMin}`).toBeGreaterThanOrEqual(l.min ?? -Infinity);
        expect(value, `${path} ≤ ${l.max}: ${l.whyMax}`).toBeLessThanOrEqual(l.max ?? Infinity);
      }
      // nothing scrapes the ground: the lowest non-rolling part keeps at least 3 mm
      expect(r.res.ground?.z ?? 99, notes).toBeGreaterThanOrEqual(3);
    }, 60000);
  }
});
