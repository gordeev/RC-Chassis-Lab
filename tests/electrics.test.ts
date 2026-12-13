import { describe, expect, it } from 'vitest';
import { buildAssembly, motorMaxVolts } from '../src/assembly/build';
import { BOARDS, cloneSpec, getBattery, getMotor } from '../src/model/catalog';
import { normalizeConfig, type Config } from '../src/model/config';
import { variantConfig } from '../src/model/presets';

const board = (id: string) => structuredClone(BOARDS.find((b) => b.id === id)!);
/** The mini N20 buggy with the given motor, pack and boards. */
const car = (motor: string, battery: string, boards: string[], series = 1): Config => normalizeConfig({
  motor: cloneSpec(getMotor(motor)!),
  battery: { ...cloneSpec(getBattery(battery)!), series, parallel: 1 },
  boards: boards.map(board),
}, variantConfig('buggy', 'mini-n20'));
const keyed = (c: Config) => buildAssembly(c).warnings.filter((w) => /^(motor-volts|motor-driver|board-vin)/.test(w.key ?? ''));

describe('motor, battery and boards go together', () => {
  it('rated voltage of a motor spec line', () => {
    expect(motorMaxVolts('3–6 V')).toBe(6);
    expect(motorMaxVolts('3 V')).toBe(3);
    expect(motorMaxVolts('7.2–8.4 V')).toBe(8.4);
    expect(motorMaxVolts('2–3S')).toBeCloseTo(11.1);
    expect(motorMaxVolts('')).toBeNull();
  });

  it('the 3 V 171 rpm gear motor is in the catalogue as an N20 body', () => {
    const m = getMotor('n20-3v-171')!;
    expect(m.kind).toBe('n20');
    expect(m.voltage).toBe('3 V');
    expect(m.rpm).toBe(171);
  });

  it('3 V motor on a toy-car receiver-driver and a 1S pack: no objections', () => {
    expect(keyed(car('n20-3v-171', 'lipo-1s-600', ['fc5tpro']))).toEqual([]);
    expect(keyed(car('n20-3v-171', 'lipo-1s-600', ['xiao', 'tb6612']))).toEqual([]);
  });

  it('a 2S pack burns the 3 V motor and the receiver-driver: both said, with what to change', () => {
    const w = keyed(car('n20-3v-171', 'lipo-2s-1000', ['fc5tpro']));
    const motor = w.find((x) => x.key === 'motor-volts')!;
    expect(motor.msg).toMatch(/рассчитан на 3 V, аккумулятор даёт 7,4 В/);
    expect(motor.paths).toEqual(['battery', 'motor']);
    expect(w.some((x) => x.key === 'board-vin-fc5tpro' && /3–6 В/.test(x.msg))).toBe(true);
  });

  it('brushed motor on a brushless ESC alone, brushless motor on brushed drivers: said', () => {
    expect(keyed(car('370', 'lipo-2s-1000', ['esc-bl-60a', 'rx-4ch'])).some((w) => w.key === 'motor-driver')).toBe(true);
    expect(keyed(car('370', 'lipo-2s-1000', ['esc-brushed-30a', 'rx-4ch'])).some((w) => w.key === 'motor-driver')).toBe(false);
    expect(keyed(car('bl2845', 'lipo-2s-1000', ['esc-brushed-30a', 'rx-4ch'])).some((w) => w.key === 'motor-driver')).toBe(true);
    expect(keyed(car('bl2845', 'lipo-2s-1000', ['esc-bl-60a', 'rx-4ch'])).some((w) => w.key === 'motor-driver')).toBe(false);
  });
});
