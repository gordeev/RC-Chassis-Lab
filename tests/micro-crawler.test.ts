import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { getMotor } from '../src/model/catalog';
import { axleMotors, normalizeConfig, type Config } from '../src/model/config';
import { limitViolation, paramLimits } from '../src/model/limits';
import { presetConfig, variantConfig } from '../src/model/presets';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { microLayout } from '../src/parts/microaxle';
import { describe as report, runChecks } from './helpers/checkRun';

const micro = (patch: Record<string, unknown> = {}): Config => normalizeConfig(patch as never, variantConfig('crawler', 'micro'));
const errors = (r: Awaited<ReturnType<typeof runChecks>>) => [...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error');

describe('drive.motorAt', () => {
  it('defaults to one motor on the frame: configs saved without the field stay as they were', () => {
    for (const t of ['buggy', 'truck', 'crawler', 'tank', 'skid'] as const) {
      const c = presetConfig(t);
      const { motorAt, ...drive } = c.drive;
      expect(motorAt).toBe('center');
      expect(normalizeConfig({ ...c, drive } as never, c)).toEqual(c);
      expect(axleMotors(c)).toBe(false);
    }
  });

  it('applies to crawlers only and survives a share link', () => {
    expect(axleMotors(normalizeConfig({ drive: { motorAt: 'axle' } } as never, presetConfig('truck')))).toBe(false);
    const c = micro();
    expect(axleMotors(c)).toBe(true);
    expect(decodeConfig(encodeConfig(c), presetConfig('crawler'))).toEqual(c);
    expect(normalizeConfig({ drive: { motorAt: 'nope' } } as never, presetConfig('crawler')).drive.motorAt).toBe('center');
  });
});

describe('micro crawler with a gearmotor on each axle', () => {
  it('is about 1:24, with two motors, one servo and no driveshafts or centre transmission', () => {
    const c = micro();
    expect(c.body.wheelbase).toBe(130);
    expect(c.wheels.d).toBe(55);
    const asm = buildAssembly(c);
    const count = (id: RegExp) => asm.instances.filter((i) => id.test(i.part)).length;
    expect(count(/^motor$/)).toBe(2);
    expect(count(/^servo$/)).toBe(1);
    expect(count(/^susp-link/)).toBe(8);
    expect(count(/^micro-plate$/)).toBe(2);
    expect(asm.parts.filter((p) => /shaft-tube|driveshaft|transmission|gearbox/.test(p.id))).toEqual([]);
    // the motors sit on the axles, at axle height
    for (const i of asm.instances.filter((q) => q.part === 'motor')) {
      expect(i.m[14]).toBeCloseTo(c.wheels.d / 2, 6);
      expect(Math.abs(Math.abs(i.m[12]) - c.body.wheelbase / 2)).toBeLessThan(12);
    }
  });

  it('the spur pair counts in the ratio and the top speed', () => {
    const v = (spur: number) => buildAssembly(micro({ drive: { spur } })).stats;
    expect(v(28).gearRatio).toBeCloseTo(2, 6);
    expect(v(28).topSpeedKmh).toBeLessThan(buildAssembly(micro()).stats.topSpeedKmh! + 1e-9);
    const c = micro({ drive: { spur: 28 } });
    expect(v(28).topSpeedKmh).toBeGreaterThan(0);
    expect(v(28).topSpeedKmh).toBeLessThan(((c.motor.rpm ?? 0) / 2) * Math.PI * c.wheels.d * 60 * 1e-6 * 1.3);
  });

  it('steers to the set angle and clears everything through bump, droop and axle roll', async () => {
    const r = await runChecks(micro());
    const notes = report(r.asm, r.res);
    expect(r.asm.poses!.map((p) => p.label).filter((l) => /сжата|вывешена|Перекос/.test(l))).toHaveLength(3);
    expect(r.res.clashes, notes).toEqual([]);
    expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level !== 'info'), notes).toEqual([]);
    expect(r.res.steer?.left).toBeGreaterThanOrEqual(30);
    expect(r.res.steer?.right).toBeGreaterThanOrEqual(30);
  });

  const cases: [string, Record<string, unknown>][] = [
    ['40° lock: the side plates arch over the horn', { steering: { maxAngle: 40 } }],
    ['widest frame', { body: { width: microLayout(micro()).maxW } }],
    ['narrowest track', { body: { track: microLayout(micro()).minTrack } }],
    ['wide track', { body: { track: 130, width: 60 } }],
    ['bigger spur and pinion', { drive: { pinion: 18, spur: 34 } }],
    ['printed shocks, wider springs', { make: { shocks: 'print' }, suspension: { spring: { id: 'x', name: 'x', wireD: 0.8, od: 10, freeLen: 25, rate: 0.5 } } }],
    ['long wheelbase', { body: { wheelbase: 170, length: 210 } }],
  ];
  for (const [name, patch] of cases) {
    it(`stays clear: ${name}`, async () => {
      const c = micro(patch);
      const r = await runChecks(c);
      const notes = report(r.asm, r.res);
      expect(errors(r), notes).toEqual([]);
      expect(r.res.steer?.left, notes).toBeGreaterThanOrEqual(c.steering.maxAngle);
      expect(r.res.steer?.right, notes).toBeGreaterThanOrEqual(c.steering.maxAngle);
    }, 60000);
  }

  it('names what does not fit: track, gears, a motor that is no gearmotor, a short steering arm', () => {
    const has = (c: Config, path: string, level = 'error') => buildAssembly(c).warnings.some((w) => w.level === level && w.paths?.includes(path));
    expect(has(micro(), 'body.track')).toBe(false);
    expect(has(micro({ body: { track: 98 } }), 'body.track')).toBe(true);
    expect(has(micro({ drive: { spur: 18 } }), 'drive.spur')).toBe(true);
    expect(has(micro({ steering: { armLen: 12 } }), 'steering.armLen', 'warn')).toBe(true);
    // the standard 1:10 crawler switched over: its 540 does not go on an axle, but the model still builds
    const big = normalizeConfig({ drive: { motorAt: 'axle' } } as never, presetConfig('crawler'));
    expect(has(big, 'motor')).toBe(true);
  });

  it('a 1:10 crawler with N20 motors, small gears and a low frame builds clean', async () => {
    const c = normalizeConfig({ drive: { motorAt: 'axle', module: 0.5, pinion: 16, spur: 32 }, body: { clearance: 35 }, suspension: { travel: 12 }, motor: getMotor('n20-3v-171') } as never, presetConfig('crawler'));
    const r = await runChecks(c);
    expect(errors(r), report(r.asm, r.res)).toEqual([]);
  }, 60000);
});

describe('limits of the micro crawler', () => {
  it('follow the axle, and none is broken by the preset', () => {
    const c = micro();
    const lim = paramLimits(c);
    expect(lim['body.track']?.min).toBeGreaterThanOrEqual(microLayout(c).minTrack);
    expect(limitViolation(c, 'body.track', 98)).not.toBeNull();
    expect(limitViolation(c, 'body.width', 60)).not.toBeNull();
    expect(limitViolation(c, 'drive.spur', 60)).not.toBeNull();
    expect(paramLimits(micro({ drive: { spur: 18 } }))['drive.spur']?.min).toBe(24);
    for (const p of ['body.track', 'body.width', 'body.clearance', 'wheels.d', 'drive.spur', 'drive.pinion', 'drive.module']) {
      const [a, b] = p.split('.') as ['body', 'track'];
      expect(limitViolation(c, p, c[a][b]), p).toBeNull();
    }
  });

  it('the centre transmission and the ring gear bound nothing here', () => {
    const lim = paramLimits(micro());
    expect(JSON.stringify(lim)).not.toMatch(/лонжерон|Коронная|Рессор/);
  });
});
