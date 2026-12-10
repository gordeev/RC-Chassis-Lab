import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import type { Assembly } from '../src/assembly/types';
import { normalizeConfig, trackOf, type Config } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { PRESETS, presetConfig } from '../src/model/presets';
import { describe as report, runChecks } from './helpers/checkRun';

/** cfg with a rear track `d` mm wider than the front one */
function rearWider(id: Config['type'], d: number): Config {
  const c = presetConfig(id);
  return normalizeConfig({ body: { trackRear: c.body.track + d } }, c);
}

/** Wheel-centre track of one axle, read back from the placed tyres (x < 0 = rear). */
function tyreTrack(asm: Assembly, w: number, rear: boolean): number {
  const ys = asm.instances
    .filter((i) => i.part === 'tyre' && (i.m[12] < 0) === rear)
    .map((i) => Math.abs(i.m[13]) + w / 2);
  expect(ys.length).toBe(2);
  expect(ys[0]).toBeCloseTo(ys[1], 9);
  return ys[0] * 2;
}

describe('body.trackRear normalisation', () => {
  const base = presetConfig('truck');

  it('0 keeps the front track on every preset', () => {
    for (const p of PRESETS) {
      const c = presetConfig(p.id);
      expect(c.body.trackRear).toBe(0);
      expect(trackOf(c, false)).toBe(c.body.track);
      expect(trackOf(c, true)).toBe(c.body.track);
    }
    expect(trackOf(base, true)).toBe(base.body.track);
  });

  it('types junk to 0 and clamps a typed value', () => {
    expect(normalizeConfig({ body: { trackRear: -20 } }, base).body.trackRear).toBe(0);
    expect(normalizeConfig({ body: { trackRear: 'wide' } }, base).body.trackRear).toBe(0);
    expect(normalizeConfig({ body: { trackRear: 1 } }, base).body.trackRear).toBe(50);
    expect(normalizeConfig({ body: { trackRear: 9999 } }, base).body.trackRear).toBe(500);
    const c = normalizeConfig({ body: { trackRear: 220 } }, base);
    expect(c.body.trackRear).toBe(220);
    expect(trackOf(c, true)).toBe(220);
    expect(trackOf(c, false)).toBe(c.body.track);
  });

  it('skid and tank keep a single track', () => {
    for (const id of ['skid', 'tank'] as const) {
      const c = normalizeConfig({ body: { trackRear: 240 } }, presetConfig(id));
      expect(trackOf(c, true)).toBe(c.body.track);
    }
  });
});

describe('rear track in the assembly', () => {
  for (const id of ['truck', 'crawler', 'buggy'] as const) {
    it(`${id}: +20 mm behind builds clean and moves only the rear wheels`, async () => {
      const plain = presetConfig(id);
      const wide = rearWider(id, 20);
      const { asm, res } = await runChecks(wide);
      const notes = report(asm, res);
      expect(res.clashes, notes).toEqual([]);
      expect([...asm.warnings, ...res.warnings].filter((x) => x.level === 'error'), notes).toEqual([]);

      const rear = tyreTrack(asm, wide.wheels.w, true);
      const front = tyreTrack(asm, wide.wheels.w, false);
      expect(rear, notes).toBeCloseTo(plain.body.track + 20, 9);
      expect(front, notes).toBeCloseTo(plain.body.track, 9);
      // 10 mm further out per side than the same car with trackRear = 0
      expect(rear - tyreTrack(buildAssembly(plain), plain.wheels.w, true)).toBeCloseTo(20, 9);
    }, 60000);
  }
});

describe('rear track limits', () => {
  it('needs a chassis that fits between the rear wheels', () => {
    const c = rearWider('truck', 20);
    expect(paramLimits(c)['body.trackRear'].min).toBe(c.body.width + c.wheels.w + 6);
    expect(paramLimits(c)['body.trackRear'].whyMin).toContain('между задними колёсами');
    // automatic rear track (0) is not bounded
    expect(paramLimits(presetConfig('truck'))['body.trackRear']).toBeUndefined();
  });

  it('the narrower axle caps the chassis width', () => {
    const narrow = normalizeConfig({ body: { trackRear: 150 } }, presetConfig('truck')); // front 190
    expect(paramLimits(narrow)['body.width'].max).toBe(150 - narrow.wheels.w - 6);
  });
});
