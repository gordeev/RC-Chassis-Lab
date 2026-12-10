import { describe, expect, it } from 'vitest';
import { normalizeConfig } from '../src/model/config';
import { PRESETS, defaultConfig, presetConfig } from '../src/model/presets';
import { SECTIONS, allPaths, getPath, setPath } from '../src/model/schema';

describe('presets', () => {
  it('default config is a normalisation fixpoint', () => {
    const c = defaultConfig();
    expect(normalizeConfig(structuredClone(c), c)).toEqual(c);
  });
  for (const p of PRESETS) {
    it(`${p.id} is a normalisation fixpoint`, () => {
      const c = presetConfig(p.id);
      expect(c.type).toBe(p.id);
      expect(normalizeConfig(structuredClone(c), c)).toEqual(c);
    });
  }
});

describe('schema', () => {
  it('every visible field path resolves on every preset', () => {
    for (const p of PRESETS) {
      const c = presetConfig(p.id);
      for (const s of SECTIONS)
        for (const f of [...s.fields, ...(s.advanced ?? [])]) {
          if (!('path' in f) || (f.show && !f.show(c))) continue;
          expect(getPath(c, f.path), `${p.id}:${f.path}`).not.toBeUndefined();
        }
    }
  });
  it('covers the user-facing config groups', () => {
    const paths = allPaths().join(' ');
    for (const k of ['body.', 'wheels.', 'tracks.', 'drive.', 'suspension.', 'steering.', 'motor', 'servo', 'battery', 'boards', 'make.', 'print.']) expect(paths).toContain(k);
  });
  it('number ranges contain every preset value', () => {
    for (const p of PRESETS) {
      const c = presetConfig(p.id);
      for (const s of SECTIONS)
        for (const f of [...s.fields, ...(s.advanced ?? [])]) {
          if (f.kind !== 'number' || (f.show && !f.show(c))) continue;
          const v = Number(getPath(c, f.path));
          expect(v, `${p.id}:${f.path}`).toBeGreaterThanOrEqual(f.min);
          expect(v, `${p.id}:${f.path}`).toBeLessThanOrEqual(f.max);
        }
    }
  });
  it('setPath is immutable', () => {
    const c = defaultConfig();
    const d = setPath(c, 'body.wheelbase', 222);
    expect(d.body.wheelbase).toBe(222);
    expect(c.body.wheelbase).not.toBe(222);
  });
});

describe('catalog spec merge', () => {
  it('picking another spec brings its optional fields and drops stale nested ones', () => {
    const tank = presetConfig('tank');
    expect(tank.motor.gearbox).toBeDefined();
    const back = normalizeConfig({ motor: presetConfig('buggy').motor }, tank);
    expect(back.motor.gearbox).toBeUndefined();
    const crawler = presetConfig('crawler');
    expect(crawler.battery.kind).toBe('cyl');
    expect(crawler.battery.d).toBeGreaterThan(10);
  });
});

describe('file names', () => {
  it('transliterates Cyrillic model names', async () => {
    const { ident } = await import('../src/export/format');
    expect(ident('Скид-стир 4×4')).toBe('skid_stir_4_4');
    expect(ident('Краулер 4×4')).toBe('krauler_4_4');
  });
});
