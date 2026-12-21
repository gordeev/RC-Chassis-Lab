import { describe, expect, it } from 'vitest';
import { BOARDS, cloneSpec, getBattery, getMotor, getServo } from '../src/model/catalog';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { buildAssembly } from '../src/assembly/build';
import { wheelGeom } from '../src/parts/wheels';
import { describe as report, runChecks } from './helpers/checkRun';

/** The user's small buggy: N20, Ø55 wheels, clearance 8, plate 63 wide, m0.4 9/23, Ø2 axle, servo on the plate. */
function smallBuggy(extra: { steering?: object; body?: object; motor?: string } = {}): Config {
  return normalizeConfig({
    body: { frame: 'plate', wheelbase: 129, track: 113, clearance: 8, length: 166, width: 63, thickness: 4, lightening: 'none', bumpers: true, ...extra.body },
    wheels: { d: 55, w: 28, rim: 'spoke5', tread: 'knobby', rimRatio: 0.62, hub: 'hex12' },
    drive: { layout: 'rwd', axle: 'spool', module: 0.4, pinion: 9, spur: 23, axleD: 2 },
    steering: { kind: 'servo', maxAngle: 30, ackermann: true, servoMount: 'plate', ...extra.steering },
    motor: cloneSpec(getMotor(extra.motor ?? 'n20')!),
    servo: cloneSpec(getServo('sg90')!),
    battery: { ...cloneSpec(getBattery('lipo-1s-600')!), series: 2, parallel: 1 },
    boards: ['xiao', 'tb6612'].map((id) => structuredClone(BOARDS.find((b) => b.id === id)!)),
  }, presetConfig('buggy'));
}

const errors = (r: Awaited<ReturnType<typeof runChecks>>) => [...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error');

describe('buggy: small builds, plate servo, big steering angles, rear bearings', () => {
  it('the user small N20 buggy builds with zero clashes and errors', async () => {
    const r = await runChecks(smallBuggy());
    const notes = report(r.asm, r.res);
    expect(r.res.clashes, notes).toEqual([]);
    expect(errors(r), notes).toEqual([]);
  }, 60000);

  for (const linkage of ['rod', 'split'] as const) {
    it(`plate servo, ${linkage === 'rod' ? 'one-piece rod' : 'split links'}: a micro servo stands on the plate, a big one hangs on a bridge; the linkage is flat, printed, on screws`, async () => {
      for (const [cfg, stand] of [[smallBuggy({ steering: { linkage } }), true], [normalizeConfig({ steering: { servoMount: 'plate', linkage } }, presetConfig('buggy')), false]] as const) {
        const r = await runChecks(cfg);
        const notes = report(r.asm, r.res);
        expect(r.res.clashes, notes).toEqual([]);
        expect(errors(r), notes).toEqual([]);
        const servo = r.asm.instances.find((i) => i.part === 'servo')!;
        expect(servo.m[10], notes).toBeCloseTo(stand ? 1 : -1, 6); // spline up (standing) or down (hanging)
        expect(r.asm.parts.some((p) => p.id.startsWith(stand ? 'servo-stand-' : 'servo-mount'))).toBe(true);
        // no ball-end links: every link is a printed flat bar lying level
        expect(r.asm.bom.some((l) => /шаровыми/.test(l.name))).toBe(false);
        const bars = r.asm.instances.filter((i) => /^(tie-rod|steer-link)-/.test(i.part));
        expect(bars.length).toBe(linkage === 'rod' ? 1 : 2);
        for (const b of bars) {
          expect(r.asm.parts.find((p) => p.id === b.part)!.role).toBe('print');
          expect(Math.abs(b.m[2])).toBeLessThan(1e-9); // local X (the bar) in the XY plane
        }
        // the horn turns about Z: its pin and the linkage stay in one plane
        expect(Math.abs(r.asm.instances.find((i) => i.part === 'servo-horn')!.m[10])).toBeCloseTo(1, 6);
      }
    }, 60000);
  }

  for (const mount of ['plate', 'bridge'] as const) {
    it(`steering reaches 50° (${mount} servo): wells, beam forks, bumper and the solved linkage make room`, async () => {
      const r = await runChecks(normalizeConfig({ steering: { servoMount: mount, maxAngle: 50 } }, presetConfig('buggy')));
      const notes = report(r.asm, r.res);
      expect(r.res.clashes, notes).toEqual([]);
      expect([...r.asm.warnings, ...r.res.warnings].find((w) => w.key === 'steer'), notes).toBeUndefined();
    }, 60000);
  }

  it('60° with Ackermann on a plate servo with split links: the links reach dead centre first, and the build says so', () => {
    const asm = buildAssembly(normalizeConfig({ steering: { servoMount: 'plate', linkage: 'split', maxAngle: 60 } }, presetConfig('buggy')));
    const jam = asm.warnings.find((w) => w.level === 'error' && w.msg.includes('мёртвая точка'));
    expect(jam?.paths).toContain('steering.maxAngle');
  });

  it('the schema and config accept 60°', () => {
    expect(normalizeConfig({ steering: { maxAngle: 70 } }, presetConfig('buggy')).steering.maxAngle).toBe(60);
  });

  for (const [label, cfg] of [
    ['user small buggy (plate 63)', smallBuggy()],
    ['N20 on a 50 mm plate', smallBuggy({ body: { width: 50, length: 200, wheelbase: 150 } })],
    ['540 on the preset', normalizeConfig({ motor: cloneSpec(getMotor('540')!) }, presetConfig('buggy'))],
  ] as const) {
    it(`${label}: a bearing block next to each rear wheel`, async () => {
      const r = await runChecks(cfg);
      const notes = report(r.asm, r.res);
      expect(r.res.clashes, notes).toEqual([]);
      const ys = r.asm.instances.filter((i) => i.part === 'bearing-block').map((i) => i.m[13]);
      const wiR = cfg.body.track / 2 - wheelGeom(cfg).w / 2;
      expect(ys.length, notes).toBe(2);
      for (const sy of [1, -1]) expect(ys.some((y) => y * sy > wiR - 12), `${notes}\n${ys}`).toBe(true);
    }, 60000);
  }
});

describe('any motor and thin axles', () => {
  const car = (patch: (c: Config) => void): Config => {
    const c = presetConfig('buggy');
    patch(c);
    return normalizeConfig(c, c);
  };
  it('brushless cans sit in their mount, the rear bumper keeps off the spur, a 3 mm axle in its D bore is no clash', async () => {
    const cars: [string, Config][] = [
      ...(['bl2845', 'bl3650'] as const).map((id) => [id, car((c) => { c.motor = structuredClone(getMotor(id)!); })] as [string, Config]),
      ['narrow plate', car((c) => { c.body.width = 80; c.body.track = 143; })],
      ['540 on a mount wider than the plate', car((c) => { c.motor = structuredClone(getMotor('540')!); c.body.track = 200; })],
      ['3 mm axle', car((c) => { c.drive.axleD = 3; })],
    ];
    for (const [name, c] of cars) {
      const r = await runChecks(c);
      expect(r.res.clashes, `${name}\n${report(r.asm, r.res)}`).toEqual([]);
      // every screw of the plate has plate around it
      const plates = r.asm.instances.filter((i) => i.part.startsWith('chassis-plate')).map((i) => r.meshes.get(i.part)!);
      const reach = Math.max(...plates.map((m) => Math.max(m.max[1], -m.min[1])));
      for (const f of r.asm.fixings!.filter((q) => q.what === 'плита шасси')) expect(Math.abs(f.a[1]) + 3, name).toBeLessThan(reach);
    }
  });
});
