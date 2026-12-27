import { describe as group, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { BOARDS, getBoard } from '../src/model/catalog';
import { normalizeConfig } from '../src/model/config';
import { turnBoard } from '../src/model/orient';
import { presetConfig } from '../src/model/presets';
import { wrong } from './helpers/bought';

group('boards on their own holes', () => {
  // (on the truck's rails, on the tank's plate)
  const base = normalizeConfig({ boards: [] }, presetConfig('truck'));
  const plate = normalizeConfig({ boards: [] }, presetConfig('tank'));
  it.each(BOARDS.map((b) => b.id))('%s: lying, on its edge, over its soldered pins', async (id) => {
    const b = getBoard(id)!;
    for (const x of [b, turnBoard(structuredClone(b), 'x'), { ...structuredClone(b), id: 'custom-1', under: 9 }]) {
      const c = normalizeConfig({ boards: [x] }, x === b ? base : plate);
      expect(await wrong(c), `${x.up ?? 'flat'} ${x.under ?? 0}`).toEqual([]);
      expect(buildAssembly(c).fixings!.filter((f) => /^плата/.test(f.what))).toHaveLength(b.holes.length);
    }
  }, 60000);

  it('a board without a drawing says so before anything is printed for it', () => {
    const say = (id: string) => buildAssembly(normalizeConfig({ boards: [getBoard(id)!] }, base)).warnings.filter((w) => /отверстия примерные/.test(w.msg));
    expect(say('fc5tpro-plus')).toHaveLength(1);
    expect(say('uno')).toHaveLength(0);
  });
});
