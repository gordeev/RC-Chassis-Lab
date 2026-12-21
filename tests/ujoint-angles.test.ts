import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { presetConfig, variantConfig } from '../src/model/presets';

// a Hooke joint passes speed unevenly, the more so the bigger its angle: the checks name the joints
// that run steep and the single cross in a driven knuckle
describe('driveshaft joint angles', () => {
  it('flags the crawler front shaft with its angle and the single knuckle cross', () => {
    const w = buildAssembly(presetConfig('crawler')).warnings;
    const front = w.find((x) => x.key === 'ds-angle-front');
    expect(front?.level).toBe('warn');
    expect(front?.msg).toMatch(/Кардан передний работает под углом \d+°/);
    expect(front?.paths).toContain('body.clearance');
    const knuckle = w.find((x) => x.key === 'knuckle-joint-single');
    expect(knuckle?.level).toBe('info');
    expect(knuckle?.msg).toMatch(/одиночная крестовина/);
  });

  it('bought shafts are checked too', () => {
    const c = presetConfig('crawler');
    c.make.driveshafts = 'buy';
    const w = buildAssembly(c).warnings;
    expect(w.some((x) => x.key === 'ds-angle-front')).toBe(true);
    // the bought knuckle joint may be a CVD: no note
    expect(w.some((x) => x.key === 'knuckle-joint-single')).toBe(false);
  });

  it('a steeper shaft reads a bigger angle', () => {
    const angle = (c: ReturnType<typeof presetConfig>) => Number(/под углом (\d+)°/.exec(buildAssembly(c).warnings.find((x) => x.key === 'ds-angle-front')?.msg ?? '')?.[1]);
    expect(angle(variantConfig('crawler', 'short'))).toBeGreaterThan(angle(presetConfig('crawler')));
  });

  it('direct drive has no driveshaft to flag', () => {
    const w = buildAssembly(presetConfig('buggy')).warnings;
    expect(w.some((x) => /^ds-angle-|^knuckle-joint/.test(x.key ?? ''))).toBe(false);
  });
});
