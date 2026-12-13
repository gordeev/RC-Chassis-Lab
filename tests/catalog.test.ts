import { describe, expect, it } from 'vitest';
import {
  BATTERIES,
  BOARDS,
  MOTORS,
  SERVOS,
  SPRINGS,
  cloneSpec,
  getBattery,
  getBoard,
  getMotor,
  getServo,
  getSpring,
} from '../src/model/catalog';

const MOTOR_IDS = ['130', '180', '280', '370', '380', '390', '540', '550', 'bl2845', 'bl3650', 'n20', 'n20-3v-171', 'tt'];
const SERVO_IDS = ['sg90', 'mg90s', 'mini17', 'mg996r', 'ds3218'];
const BATTERY_IDS = ['18650', '21700', '14500', '18350', 'aa', 'lipo-1s-600', 'lipo-2s-1000', 'lipo-2s-2200', 'lipo-3s-2200', 'lipo-2s-5000'];
const BOARD_IDS = ['esc-brushed-30a', 'esc-brushed-micro', 'esc-bl-60a', 'rx-4ch', 'rx-micro', 'fc5tpro', 'fc5tpro-plus', 'nano', 'uno', 'esp32-devkit', 'l298n', 'tb6612', 'buck-lm2596', 'esp32-devkitc', 'esp32-devkit-v1', 'esp32-c3-supermini', 'xiao', 'pico', 'pi-zero', 'pi-4', 'pi-5'];
const SPRING_IDS = ['mini-24', 'buggy-16', 'crawler-45', 'std-35-soft', 'std-35-med', 'long-50'];

/** All numbers of a record with their field path. */
function numbers(value: unknown, path: string, out: { path: string; v: number }[] = []) {
  if (typeof value === 'number') out.push({ path, v: value });
  else if (Array.isArray(value)) value.forEach((v, i) => numbers(v, `${path}.${i}`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) numbers(v, path ? `${path}.${k}` : k, out);
  }
  return out;
}

/** Finite everywhere; non-negative except centre-relative gearbox mount coordinates. */
function checkNumbers(label: string, spec: object) {
  for (const { path, v } of numbers(spec, '')) {
    expect(Number.isFinite(v), `${label}.${path}`).toBe(true);
    if (!path.includes('mountHoles')) expect(v >= 0, `${label}.${path} = ${v}`).toBe(true);
  }
}

function checkIds(label: string, items: { id: string; name: string }[], expected: string[]) {
  expect(items.map((i) => i.id), label).toEqual(expected);
  expect(new Set(items.map((i) => i.id)).size, `${label} ids unique`).toBe(items.length);
  for (const i of items) expect(i.name.trim().length, `${i.id} has a name`).toBeGreaterThan(0);
}

describe('component catalogs', () => {
  it('ids are exactly the required ones, unique, and named', () => {
    checkIds('MOTORS', MOTORS, MOTOR_IDS);
    checkIds('SERVOS', SERVOS, SERVO_IDS);
    checkIds('BATTERIES', BATTERIES, BATTERY_IDS);
    checkIds('BOARDS', BOARDS, BOARD_IDS);
    checkIds('SPRINGS', SPRINGS, SPRING_IDS);
  });

  it('every numeric field is finite and non-negative', () => {
    for (const m of MOTORS) checkNumbers(m.id, m);
    for (const s of SERVOS) checkNumbers(s.id, s);
    for (const b of BATTERIES) checkNumbers(b.id, b);
    for (const b of BOARDS) checkNumbers(b.id, b);
    for (const s of SPRINGS) checkNumbers(s.id, s);
  });

  it('motors are geometrically consistent', () => {
    for (const m of MOTORS) {
      expect(m.flat === 0 || m.flat < m.d, `${m.id} flat ${m.flat} vs d ${m.d}`).toBe(true);
      expect(m.shaftD < m.d, `${m.id} shaftD ${m.shaftD} < d ${m.d}`).toBe(true);
      expect(m.holeSpacing < m.d + 6, `${m.id} holeSpacing ${m.holeSpacing}`).toBe(true);
      expect(m.shaftLen > 0 && m.len > 0, `${m.id} has can and shaft length`).toBe(true);
      expect(m.rpm === undefined || m.kv === undefined, `${m.id} rpm xor kv`).toBe(true);
      expect((m.rpm ?? 0) + (m.kv ?? 0) > 0, `${m.id} has rpm or kv`).toBe(true);
      if (m.kind === 'n20' || m.kind === 'tt') {
        expect(m.gearbox, `${m.id} gearbox`).toBeDefined();
        expect(m.gearbox!.ratio > 0, `${m.id} gearbox ratio`).toBe(true);
      }
    }
  });

  it('servo ears and spline are consistent with the body', () => {
    for (const s of SERVOS) {
      expect(s.flangeL > s.bodyL, `${s.id} flangeL ${s.flangeL} > bodyL ${s.bodyL}`).toBe(true);
      expect(s.holeSpacing < s.flangeL, `${s.id} holeSpacing < flangeL`).toBe(true);
      expect(s.holeSpacing > s.bodyL, `${s.id} holeSpacing > bodyL`).toBe(true);
      expect(s.flangeZ + s.flangeT <= s.bodyH + 0.01, `${s.id} ears within body height`).toBe(true);
      expect(s.shaftX < s.bodyL / 2, `${s.id} shaftX ${s.shaftX}`).toBe(true);
      expect(s.shaftTopZ > s.bodyH, `${s.id} shaftTopZ ${s.shaftTopZ}`).toBe(true);
      expect(s.holeD < s.holeSpacing, `${s.id} holeD < holeSpacing`).toBe(true);
    }
  });

  it('batteries carry only the dimensions of their kind', () => {
    for (const b of BATTERIES) {
      if (b.kind === 'cyl') {
        expect(b.d, `${b.id} cyl d`).toBeGreaterThan(0);
        expect(b.len, `${b.id} cyl len`).toBeGreaterThan(0);
        expect(b.l, `${b.id} cyl has no l`).toBeUndefined();
        expect(b.w, `${b.id} cyl has no w`).toBeUndefined();
        expect(b.h, `${b.id} cyl has no h`).toBeUndefined();
      } else {
        expect(b.l, `${b.id} flat l`).toBeGreaterThan(0);
        expect(b.w, `${b.id} flat w`).toBeGreaterThan(0);
        expect(b.h, `${b.id} flat h`).toBeGreaterThan(0);
        expect(b.d, `${b.id} flat has no d`).toBeUndefined();
        expect(b.len, `${b.id} flat has no len`).toBeUndefined();
      }
      expect(b.voltage > 0 && b.capacity > 0 && b.mass > 0, `${b.id} electrical data`).toBe(true);
    }
  });

  it('board mounting holes are inside the board outline', () => {
    for (const b of BOARDS) {
      expect(b.l > 0 && b.w > 0 && b.h > 0, `${b.id} outline`).toBe(true);
      for (const hole of b.holes) {
        expect(hole.x > 0 && hole.x < b.l, `${b.id} hole x ${hole.x} in (0, ${b.l})`).toBe(true);
        expect(hole.y > 0 && hole.y < b.w, `${b.id} hole y ${hole.y} in (0, ${b.w})`).toBe(true);
        expect(b.holeD > 0, `${b.id} holeD`).toBe(true);
      }
    }
  });

  it('springs are geometrically possible', () => {
    for (const s of SPRINGS) {
      expect(s.wireD * 2 < s.od, `${s.id} wireD*2 < od`).toBe(true);
      expect(s.freeLen > s.od, `${s.id} freeLen > od`).toBe(true);
      expect(s.rate > 0, `${s.id} rate`).toBe(true);
    }
  });

  it('getters find by id and return undefined for unknown ids', () => {
    expect(getMotor('370')?.d).toBe(24.2);
    expect(getMotor('nope')).toBeUndefined();
    expect(getServo('nope')).toBeUndefined();
    expect(getServo('mg996r')?.mass).toBe(55);
    expect(getBattery('18650')?.len).toBeCloseTo(65.2);
    expect(getBattery('nope')).toBeUndefined();
    expect(getBoard('uno')?.l).toBeCloseTo(68.6);
    expect(getBoard('nope')).toBeUndefined();
    expect(getSpring('long-50')?.freeLen).toBe(50);
    expect(getSpring('nope')).toBeUndefined();
    expect(getMotor('tt')?.gearbox?.mountHoles?.length).toBe(2);
  });

  it('cloneSpec returns a deep copy', () => {
    const motor = cloneSpec(getMotor('tt')!);
    motor.d = 1;
    motor.gearbox!.len = 1;
    motor.gearbox!.mountHoles![0].z = 99;
    const battery = cloneSpec(getBattery('18650')!);
    battery.capacity = 1;
    expect(getMotor('tt')!.d).toBe(20.4);
    expect(getMotor('tt')!.gearbox!.len).toBe(37);
    expect(getMotor('tt')!.gearbox!.mountHoles![0].z).toBeCloseTo(5.5);
    expect(getBattery('18650')!.capacity).toBe(3000);
  });
});
