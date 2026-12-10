import { describe, expect, it } from 'vitest';
import { paramLimits, limitViolation } from '../src/model/limits';
import { PRESETS, presetConfig } from '../src/model/presets';
import type { Config } from '../src/model/config';

function patched(id: Config['type'], patch: (c: Config) => void): Config {
  const c = presetConfig(id);
  patch(c);
  return c;
}

describe('paramLimits', () => {
  it('never reddens a preset default on any bounded path', () => {
    for (const p of PRESETS) {
      const c = presetConfig(p.id);
      for (const [path, l] of Object.entries(paramLimits(c))) {
        const value = getPath(c, path);
        expect(value).toBeGreaterThanOrEqual(l.min ?? -Infinity);
        expect(value).toBeLessThanOrEqual(l.max ?? Infinity);
        if (l.min !== undefined) expect(l.whyMin).toBeTruthy();
        if (l.max !== undefined) expect(l.whyMax).toBeTruthy();
      }
    }
  });

  it('wheels too big for the wheelbase bite the wheelbase bound', () => {
    const c = patched('buggy', (x) => {
      x.body.wheelbase = 60;
      x.wheels.d = 90;
    });
    const v = limitViolation(c, 'wheels.d', 90);
    expect(typeof v).toBe('string');
    expect(v).toContain('заденут');
    expect(paramLimits(c)['body.wheelbase'].min).toBe(102);
  });

  it('spur gear is capped by the wheel radius on a buggy', () => {
    const c = patched('buggy', (x) => {
      x.wheels.d = 50;
      x.drive.module = 1;
      x.body.clearance = 10;
    });
    // g = max(5, 10*0.5) = 5, R = 25: floor(2*20/1 - 2) = 38
    expect(paramLimits(c)['drive.spur'].max).toBe(38);
  });

  it('module cap rounds down to 0.05 steps', () => {
    const c = patched('buggy', (x) => {
      x.wheels.d = 50;
      x.body.clearance = 10;
      x.drive.spur = 48;
    });
    // 2*(25-5)/(48+2) = 0.8
    expect(paramLimits(c)['drive.module'].max).toBe(0.8);
  });

  it('tank has no wheel-dependent limits', () => {
    const l = paramLimits(presetConfig('tank'));
    expect(l['wheels.d']).toBeUndefined();
    expect(Object.keys(l)).toEqual([]);
  });

  it('shaft-drive axles demand wheels that clear the ring gear', () => {
    for (const id of ['truck', 'crawler'] as const) {
      const c = presetConfig(id);
      const ringR = (c.drive.module * (c.drive.ring + 2)) / 2;
      expect(paramLimits(c)['wheels.d'].min).toBeCloseTo(2 * (ringR + 10), 9);
    }
  });

  it('steered track bound is tighter than the plain one and says why', () => {
    const c = presetConfig('buggy');
    const l = paramLimits(c);
    const base = c.body.width + c.wheels.w + 6;
    const swing = c.wheels.d * Math.sin((c.steering.maxAngle * Math.PI) / 180) * 0.5;
    expect(l['body.track'].min).toBeCloseTo(base + swing, 9);
    expect(l['body.track'].whyMin).toContain(`с поворотом ±${c.steering.maxAngle}°`);
    expect(l['body.track'].whyMin).toContain('не помещается между колёсами');
  });

  it('tightest bound of several rules wins', () => {
    // wheelbase is bounded below by the wheels (d+12) — with a huge wheelbase
    // the length rule (length-30) is the only max; check both sides coexist.
    const c = presetConfig('buggy'); // wb 200, length 250, wheels.d 80
    const l = paramLimits(c)['body.wheelbase'];
    expect(l.min).toBe(92);
    expect(l.max).toBe(220);
    expect(l.whyMin).toContain('Ø80');
    expect(l.whyMax).toContain('Длина шасси 250 мм');
  });

  it('limitViolation returns null inside the band and the reason outside', () => {
    const c = presetConfig('buggy');
    expect(limitViolation(c, 'body.length', 250)).toBeNull();
    expect(limitViolation(c, 'body.length', 229)).toContain('вне шасси');
    expect(limitViolation(c, 'body.length', 999)).toBeNull();
    expect(limitViolation(c, 'no.such.path', 0)).toBeNull();
    expect(limitViolation(c, 'body.width', 160)).toContain('Шире пространства');
  });

  it('skid keeps plain wheel/body rules but no steering or spur rules', () => {
    const c = presetConfig('skid');
    const l = paramLimits(c);
    expect(l['body.track'].min).toBe(104 + 28 + 6);
    expect(l['body.track'].whyMin).not.toContain('поворот');
    expect(l['drive.spur']).toBeUndefined();
    // the TT units stand on the plate under the axle: clearance has a ceiling the preset respects
    expect(l['body.clearance'].max).toBeGreaterThanOrEqual(c.body.clearance);
    expect(l['wheels.d'].max).toBe(150 - 12);
  });

  it('skid with N20 caps the track where the hub boss (≤ 25 mm) still reaches the shaft, and gear drives cap the spur', () => {
    const c = presetConfig('skid');
    c.motor = { ...c.motor, kind: 'n20', d: 12, len: 15, shaftLen: 10, gearbox: { len: 9, w: 12, h: 10, outX: 0, ratio: 100 } };
    // plate 104 + tyre 28 + on each side: mount face 6 mm past the plate edge, 0.5 gap, boss up to 25
    expect(paramLimits(c)['body.track'].max).toBe(104 + 28 + 2 * (6 + 0.5 + 25));
    const g = presetConfig('skid');
    g.motor = { ...g.motor, kind: 'can', gearbox: undefined };
    expect(paramLimits(g)['drive.spur'].max).toBeGreaterThan(10);
  });
});

function getPath(c: Config, path: string): number {
  const parts = path.split('.');
  let cur: unknown = c;
  for (const p of parts) {
    expect(cur).toBeInstanceOf(Object);
    cur = (cur as Record<string, unknown>)[p];
  }
  expect(typeof cur).toBe('number');
  return cur as number;
}
