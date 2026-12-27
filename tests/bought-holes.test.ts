import { describe as group, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { MOTORS, SERVOS, cloneSpec, getBoard, getMotor } from '../src/model/catalog';
import { mergeDeep, normalizeConfig, type Config } from '../src/model/config';
import { presetConfig, variantConfig } from '../src/model/presets';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { motorThread, ttHoles } from '../src/parts/components';
import { wrong } from './helpers/bought';

// User, a step before printing: «каждый узел, каждую плату, каждый мотор и аккумулятор и все отверстия проверь».
// A bought part comes with its own holes: every screw meets them, none goes in deeper than the part allows, and what
// carries it leaves its body room — also where the clash check is told to let the pair be (a shaft in its bore).

const withMotor = (c: Config, id: string, patch: object = {}): Config => normalizeConfig(mergeDeep(structuredClone(normalizeConfig({ motor: cloneSpec(getMotor(id)!) }, c)) as object, patch), c);

group('motors on their own holes', () => {
  const all = MOTORS.map((m) => m.id);
  const cans = all.filter((id) => id !== 'tt');
  const at: [string, Config, string[]][] = [
    ['buggy', presetConfig('buggy'), cans],
    ['truck', presetConfig('truck'), cans],
    ['screw vehicle', presetConfig('screw'), all.filter((id) => id !== '130')], // (no holes in its face)
    ['tank', presetConfig('tank'), ['tt', 'n20', 'n20-3v-171']],
    ['skid', normalizeConfig({ body: { wheelbase: 200, length: 250 } }, presetConfig('skid')), ['tt', 'n20']],
  ];
  for (const [name, cfg, ids] of at) it.each(ids)(`${name}: %s`, async (id) => {
    const c = withMotor(cfg, id);
    expect(await wrong(c)).toEqual([]);
    // (a TT is held right through its gearbox)
    const screws = buildAssembly(c).fixings!.filter((f) => /^мотор/.test(f.what));
    expect(screws.length, name).toBeGreaterThan(id === '130' ? -1 : 0);
  }, 60000);

  it.each([['front', {}], ['up', {}], ['back', { body: { length: 420 } }]] as const)('TT beside the axle, %s', async (turn, patch) => {
    const c = withMotor(presetConfig('buggy'), 'tt', { drive: { motorTurn: turn, pinion: 20, spur: 20 }, ...patch });
    expect(await wrong(c)).toEqual([]);
  }, 60000);

  it('two screws go through a TT where its maker has the holes, wherever it stands', () => {
    const m = getMotor('tt')!;
    // DAGU, SunFounder, Yahboom, Adafruit, DFRobot: 20.0–20.6 behind the shaft, 17.5 apart, Ø2.8–3
    expect(ttHoles(m)).toMatchObject({ back: 20.3, apart: 17.5 });
    for (const c of [presetConfig('tank'), presetConfig('skid'), withMotor(presetConfig('screw'), 'tt'), withMotor(presetConfig('buggy'), 'tt', { drive: { pinion: 20, spur: 20 } })]) {
      const asm = buildAssembly(c);
      const motors = asm.instances.filter((i) => i.part === 'motor');
      const screws = asm.fixings!.filter((f) => /^мотор/.test(f.what));
      expect(screws, c.type).toHaveLength(2 * motors.length);
      for (const i of motors) {
        // the holes in the motor's own frame: its shaft at z = len + gearbox − outX, along X
        const z = m.len + m.gearbox!.len - m.gearbox!.outX - 20.3;
        for (const y of [-8.75, 8.75]) {
          const p = [0, 1, 2].map((k) => i.m[4 + k] * y + i.m[8 + k] * z + i.m[12 + k]);
          const far = screws.map((f) => {
            const d = [0, 1, 2].map((k) => f.b[k] - f.a[k]);
            const t = [0, 1, 2].reduce((s, k) => s + (p[k] - f.a[k]) * d[k], 0) / d.reduce((s, v) => s + v * v, 0);
            return Math.hypot(...[0, 1, 2].map((k) => f.a[k] + t * d[k] - p[k]));
          });
          expect(Math.min(...far), c.type).toBeLessThan(0.01);
        }
      }
    }
  });

  it('a screw never goes deeper into a motor than its thread', () => {
    for (const [, cfg, ids] of at) for (const id of ids) if (id !== 'tt') {
      const c = withMotor(cfg, id);
      const asm = buildAssembly(c);
      for (const f of asm.fixings!.filter((q) => /^мотор/.test(q.what) && q.into?.includes('motor'))) {
        // how far the tip is past the face, along the motor's own axis
        const m = c.motor;
        const face = m.len + (m.gearbox?.len ?? 0);
        const deep = asm.instances.filter((i) => i.part === 'motor').map((i) => {
          const d = [0, 1, 2].map((k) => f.a[k] - i.m[12 + k]);
          const z = [0, 1, 2].reduce((q, k) => q + d[k] * i.m[8 + k], 0);
          return Math.hypot(...[0, 1, 2].map((k) => d[k] - z * i.m[8 + k])) < m.d / 2 ? face - z : Infinity;
        }).reduce((p, q) => (Math.abs(q) < Math.abs(p) ? q : p));
        expect(deep, `${c.type} ${id}`).toBeGreaterThan(0.9);
        expect(deep, `${c.type} ${id}`).toBeLessThanOrEqual(motorThread(c.motor) + 0.1);
      }
    }
  });
});

group('servos on their own holes', () => {
  it.each(SERVOS.map((s) => s.id))('%s', async (id) => {
    expect(await wrong(normalizeConfig({ servo: cloneSpec(SERVOS.find((s) => s.id === id)!) }, presetConfig('truck')))).toEqual([]);
  }, 60000);
});

group('a project saved with old catalogue sizes', () => {
  it('takes the ones of today; what was edited by hand stays', () => {
    const base = presetConfig('tank');
    const old = structuredClone(base) as Config;
    old.motor.len = 25.1;
    delete old.motor.gearbox!.mount;
    old.battery = { ...old.battery, d: 10, series: 3, up: 'w' };
    old.boards = [{ ...cloneSpec(getBoard('buck-lm2596')!), holes: [{ x: 6.5, y: 15.5 }, { x: 36.5, y: 5.5 }], rot: 90 }];
    const now = decodeConfig(encodeConfig(old), base)!;
    expect(now.motor).toEqual(getMotor('tt'));
    expect(now.battery).toMatchObject({ d: 18.4, series: 3, up: 'w' });
    expect(now.boards[0]).toEqual({ ...getBoard('buck-lm2596')!, rot: 90 });
    old.motor.id = 'custom';
    old.motor.gearbox!.len = 40;
    const mine = decodeConfig(encodeConfig(old), base)!;
    expect(mine.motor.gearbox).toMatchObject({ len: 40, mount: { back: 20.3 } });
    expect(mine.motor.len).toBe(25.1);
  });
});

group('variants with a TT put in', () => {
  it.each([['tank', 'm130'], ['screw', 'mini-n20'], ['screw', 'quad'], ['screw', 'm370']] as const)('%s/%s', async (type, v) => {
    expect(await wrong(withMotor(variantConfig(type, v), 'tt'))).toEqual([]);
  }, 60000);
});
