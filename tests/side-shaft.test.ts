import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { cloneSpec, getMotor } from '../src/model/catalog';
import { mergeDeep, normalizeConfig, type Config } from '../src/model/config';
import { paramLimits } from '../src/model/limits';
import { presetConfig, variantConfig } from '../src/model/presets';
import { SECTIONS, setPath } from '../src/model/schema';
import { SIDE_MOUNT, sideShaftReach } from '../src/parts/components';
import { describe as report, runChecks } from './helpers/checkRun';

const TURNS = ['front', 'up', 'back'] as const;
/** A buggy preset with the TT picked from the catalogue, the way the panel does it. */
function tt(variant: string, patch: object = {}): Config {
  const b = variantConfig('buggy', variant);
  const c = normalizeConfig(setPath(b, 'motor', cloneSpec(getMotor('tt')!)), b);
  return normalizeConfig(mergeDeep(structuredClone(c) as object, patch), c);
}
const field = (path: string) => SECTIONS.flatMap((s) => s.fields).find((f) => 'path' in f && f.path === path)!;
const errors = (c: Config) => buildAssembly(c).warnings.filter((w) => w.level === 'error').map((w) => w.msg);

// User: «мотор редуктор ТТ вообще не может никак повернуть даже его чтоб расположить»
describe('TT gearmotor on a buggy', () => {
  it('points ahead by default, junk too; the choice and the gears show for it only', () => {
    expect(presetConfig('buggy').drive.motorTurn).toBe('front');
    expect(normalizeConfig({ drive: { motorTurn: 'sideways' } }, presetConfig('buggy')).drive.motorTurn).toBe('front');
    const c = tt('drift');
    for (const p of ['drive.motorTurn', 'drive.pinion', 'drive.spur', 'drive.module']) expect(field(p).show!(c), p).toBe(true);
    expect(field('drive.motorTurn').show!(variantConfig('buggy', 'drift'))).toBe(false);
    const skid = presetConfig('skid');
    expect(skid.motor.kind).toBe('tt');
    expect(field('drive.motorTurn').show!(skid)).toBe(false);
    expect(field('drive.pinion').show!(skid)).toBe(false);
  });

  for (const [name, v, z] of [['drift 1:10', 'drift', 37], ['base', '', 20], ['prerunner', 'prerunner', 20]] as const) {
    for (const turn of TURNS) {
      it(`${name}, ${turn}: stands clear of everything, its body where asked`, async () => {
        const base = variantConfig('buggy', v).body.wheelbase;
        // a tail for the motor behind the axle; a longer base for one between the drift car's axle and its battery
        const long = turn === 'back' ? { body: { length: base + 175 } } : v === 'drift' && turn === 'front' ? { body: { wheelbase: base + 3 } } : {};
        const c = tt(v, { drive: { motorTurn: turn, pinion: z, spur: z }, ...long });
        const r = await runChecks(c);
        const notes = report(r.asm, r.res);
        expect(r.res.clashes, notes).toEqual([]);
        expect([...r.asm.warnings, ...r.res.warnings].filter((w) => w.level === 'error'), notes).toEqual([]);
        // the can's far end lies in the asked direction from the pinion
        const at = (id: string, p: number[]) => {
          const m = r.asm.instances.find((i) => i.part === id || (id.endsWith('-') && i.part.startsWith(id)))!.m;
          return [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
        };
        const can = at('motor', [0, 0, 0]);
        const pin = at('pinion-', [0, 0, 0]);
        const d = [can[0] - pin[0], can[2] - pin[2]];
        const reach = sideShaftReach(c.motor, turn, c.print.tol);
        const want = { front: [reach.far, 0], up: [0, reach.high], back: [-reach.far, 0] }[turn];
        expect(d[0]).toBeCloseTo(want[0], 3);
        expect(d[1]).toBeCloseTo(want[1], 3);
        // the pinion sits on the shaft, not past its end
        const face = c.motor.gearbox!.h / 2;
        const off = Math.abs(pin[1] - can[1]);
        expect(off).toBeGreaterThan(face + SIDE_MOUNT.wall);
        expect(off).toBeLessThan(face + c.motor.shaftLen - 4);
      });
    }
  }

  it('gears too small for the gearbox beside the axle are refused with the teeth it takes; the limits agree', () => {
    for (const turn of ['front', 'up'] as const) {
      const c = tt('mini-n20', { drive: { motorTurn: turn }, body: { wheelbase: 200, length: 240 } });
      const msg = errors(c).find((m) => m.includes('задевает ось'))!;
      const teeth = Number(/вместе от (\d+) зубьев/.exec(msg)![1]);
      const min = paramLimits(c)['drive.spur'].min!;
      expect(min + c.drive.pinion).toBe(teeth);
      expect(errors(tt('mini-n20', { drive: { motorTurn: turn, spur: min }, body: { wheelbase: 200, length: 240 } })).filter((m) => m.includes('задевает ось'))).toEqual([]);
    }
  });

  it('behind the axle it asks for a longer plate, as much as the limit says', () => {
    const c = tt('drift', { drive: { motorTurn: 'back', pinion: 37, spur: 37 } });
    const min = paramLimits(c)['body.length'].min!;
    expect(min).toBeGreaterThan(c.body.length);
    expect(errors(c).some((m) => m.includes('торчит из плиты'))).toBe(true);
    expect(errors(tt('drift', { drive: { motorTurn: 'back', pinion: 37, spur: 37 }, body: { length: min } })).some((m) => m.includes('торчит из плиты'))).toBe(false);
  });

  it('runs at its own 200 rpm through the gears, not at the kv of the motor chosen before', () => {
    const c = tt('drift');
    expect(variantConfig('buggy', 'drift').motor.kv).toBeGreaterThan(0);
    expect(c.motor.kv).toBeUndefined();
    const v = (cfg: Config) => buildAssembly(cfg).stats;
    const even = v(tt('drift', { drive: { pinion: 30, spur: 30 } }));
    expect(even.gearRatio).toBeCloseTo(48, 5);
    expect(even.topSpeedKmh).toBeCloseTo((0.8 * 200 * Math.PI * c.wheels.d * 60) / 1e6, 1);
    expect(Math.abs(v(tt('drift', { drive: { pinion: 20, spur: 40 } })).topSpeedKmh! - even.topSpeedKmh! / 2)).toBeLessThanOrEqual(0.1);
    // and says so when the pair slows it further
    const slow = (cfg: Config) => buildAssembly(cfg).warnings.some((w) => w.msg.includes('еле ползёт'));
    expect(slow(c)).toBe(true);
    expect(slow(tt('drift', { drive: { pinion: 30, spur: 30 } }))).toBe(false);
  });

  it('bought gears: the pinion for its flat-sided shaft is printed all the same', () => {
    const asm = buildAssembly(tt('drift', { make: { gears: 'buy' } }));
    expect(asm.parts.find((p) => p.id.startsWith('pinion-'))!.role).toBe('print');
    expect(asm.bom.some((b) => b.name === 'Шестерня (пиньон)')).toBe(false);
    expect(asm.bom.some((b) => b.name === 'Шестерня ведомая')).toBe(true);
  });
});
