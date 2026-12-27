import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { bearingGrams, boardGrams, partGrams, printGrams, screwGrams, weigh, weightText } from '../src/assembly/weight';
import { BOARDS, getBattery, getBoard } from '../src/model/catalog';
import { bearing } from '../src/model/catalog/hardware';
import { normalizeConfig, type Config } from '../src/model/config';
import { presetConfig } from '../src/model/presets';
import { evalForTests } from './helpers/checkRun';
import { EVERY, ride } from './helpers/drive';

async function scales(cfg: Config) {
  const asm = buildAssembly(cfg);
  const { meshes } = await evalForTests(asm);
  const g = new Map(asm.parts.map((p) => [p.id, partGrams(cfg, { ...p, volume: meshes.get(p.id)!.volume, area: meshes.get(p.id)!.area })]));
  return weigh(asm, asm.parts, (id) => g.get(id)!);
}

describe('weight', () => {
  it('a screw, a nut, a bearing, a print weigh what they do in life', () => {
    const screw = { a: [0, 0, 0], b: [0, 0, 10], m: 3, what: '', len: 10 } as const;
    const at = { ...screw, a: [0, 0, 0] as [number, number, number], b: [0, 0, 10] as [number, number, number] };
    expect(screwGrams(at, 'cap')).toBeGreaterThan(0.8); // DIN 912 M3×10
    expect(screwGrams(at, 'cap')).toBeLessThan(1.05);
    expect(screwGrams({ ...at, nut: 'plain' }, 'cap') - screwGrams(at, 'cap')).toBeCloseTo(0.36, 1); // DIN 934 M3
    expect(screwGrams({ ...at, csk: true }, 'cap')).toBeLessThan(screwGrams(at, 'cap'));
    expect(bearingGrams(bearing('MR105')!)).toBeCloseTo(1.26, 1);
    // a 1 mm sheet is solid, a thick block mostly infill
    expect(printGrams({ volume: 10000, area: 20400, material: 'PETG' })).toBeCloseTo(12.7, 1);
    expect(printGrams({ volume: 1e6, area: 60000, material: 'PETG' }) / 1270).toBeLessThan(0.3);
  });

  it('the battery and the boards are in the sum, gram for gram', async () => {
    const base = normalizeConfig({ boards: [] }, presetConfig('tank'));
    const none = await scales(base);
    expect(none.boards).toBe(0);
    expect(none.battery).toBe(92); // 2 × 18650
    expect(none.motors).toBe(60);
    const two = await scales(normalizeConfig({ boards: [getBoard('uno')!, getBoard('l298n')!] }, base));
    expect(two.boards).toBe(55);
    const big = await scales(normalizeConfig({ battery: { ...getBattery('21700')!, series: 2, parallel: 1 } }, base));
    expect(big.battery).toBe(136);
    expect(two.total).toBeCloseTo(two.print + two.battery + two.motors + two.servo + two.boards + two.metal, 6);
    expect(weightText(two)).toContain('аккумулятор 92');
  });

  it('a weight typed by hand counts, junk does not break it', async () => {
    const base = presetConfig('tank');
    const own = normalizeConfig({ boards: [{ ...getBoard('fc5tpro-plus')!, id: 'custom-1', mass: 17.5 }], battery: { ...getBattery('18650')!, id: 'custom', mass: 50 } }, base);
    const w = await scales(own);
    expect(w.boards).toBe(17.5);
    expect(w.battery).toBe(100);
    const junk = normalizeConfig({ boards: [{ ...getBoard('fc5tpro-plus')!, id: 'custom-1', mass: 'x' }], motor: { id: 'custom', mass: null } }, base);
    expect(junk.boards[0].mass).toBeUndefined();
    expect(junk.motor.mass).toBeGreaterThan(0);
    for (const b of BOARDS) expect(boardGrams(b), b.id).toBeGreaterThan(0.5);
  });

  it.each(EVERY)('%s %s: the test drive is as heavy as the panel says', async (type, variant) => {
    const { cfg, model } = await ride(type, variant);
    const w = await scales(cfg);
    expect(model.mass * 1000).toBeCloseTo(w.total, 3);
    expect(w.battery).toBeGreaterThan(0);
    expect(w.motors).toBeGreaterThan(0);
    expect(w.boards).toBeGreaterThan(0);
    expect(w.metal).toBeGreaterThan(0);
  }, 60000);
});
