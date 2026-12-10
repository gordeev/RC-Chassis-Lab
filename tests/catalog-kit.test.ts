import { describe, expect, it } from 'vitest';
import { getBoard } from '../src/model/catalog';
import { BEARINGS, BEARING_KITS, bearing, bearingForShaft, bearingForShaftKit } from '../src/model/catalog/hardware';
import { normalizeConfig } from '../src/model/config';
import { defaultConfig } from '../src/model/presets';
import { SECTIONS, getPath } from '../src/model/schema';
import { decodeConfig, encodeConfig } from '../src/model/share';

/** The kit the user owns: 42 pcs, 7 each of these six sizes. */
const KIT = 'kit42';

describe('bearing kit (42 pcs)', () => {
  it('adds the 7 mm bore to the catalogue after the 6 mm sizes', () => {
    expect(BEARINGS.slice(-3)).toEqual([
      { id: '687', d: 7, D: 14, B: 5 },
      { id: '697', d: 7, D: 17, B: 5 },
      { id: '627', d: 7, D: 22, B: 7 },
    ]);
    expect(bearingForShaft(7).id, 'a 7 mm shaft runs in the light kit size').toBe('687');
  });

  it('stays sorted by bore, light series first within a bore', () => {
    for (let i = 1; i < BEARINGS.length; i++) {
      const a = BEARINGS[i - 1];
      const b = BEARINGS[i];
      expect(a.d < b.d || (a.d === b.d && a.D <= b.D), `${a.id} before ${b.id}`).toBe(true);
    }
  });

  it('lists the kit with its catalogue ids', () => {
    expect(BEARING_KITS).toEqual([{ id: 'kit42', name: 'Набор 42 шт.: 623, 627, 693, 685, 624, 687', ids: ['623', '627', '693', '685', '624', '687'] }]);
    for (const kit of BEARING_KITS) for (const id of kit.ids) expect(bearing(id), `${kit.id} carries ${id}`).toBeDefined();
  });

  it('picks the kit size of the bore the shaft runs in', () => {
    const expected: [number, string][] = [
      [3, '693'], // 623 is in the kit too but heavier
      [4, '624'],
      [5, '685'],
      [7, '687'],
      [2, 'MR52'], // no 2 mm shelves in the kit: the catalogue choice
      [6, '686'], // no 6 mm shelves either
    ];
    for (const [shaft, id] of expected) expect(bearingForShaftKit(shaft, KIT).id, `shaft Ø${shaft}`).toBe(id);
  });

  it('ignores "any bearing" and unknown kits', () => {
    for (const shaft of [1.5, 2, 2.5, 3, 4, 5, 6, 7]) {
      expect(bearingForShaftKit(shaft, '')).toEqual(bearingForShaft(shaft));
      expect(bearingForShaftKit(shaft, 'bogus')).toEqual(bearingForShaft(shaft));
    }
  });

  it('kit bearings are always catalogue bearings of the automatic bore', () => {
    for (const shaft of [1.5, 2, 2.5, 3, 3.5, 4, 5, 5.5, 6, 7, 8]) {
      const b = bearingForShaftKit(shaft, KIT);
      expect(bearing(b.id), `${shaft} -> ${b.id} is a catalogue size`).toBeDefined();
      expect(b.d, `${shaft} -> ${b.id} keeps the automatic bore`).toBe(bearingForShaft(shaft).d);
    }
  });
});

describe('bearingKit config option', () => {
  it('defaults to any catalogue bearing', () => {
    expect(defaultConfig().print.bearingKit).toBe('');
    expect(normalizeConfig({}, defaultConfig()).print.bearingKit).toBe('');
  });

  it('keeps a known kit and resets anything else', () => {
    const base = defaultConfig();
    expect(normalizeConfig({ print: { bearingKit: KIT } }, base).print.bearingKit).toBe(KIT);
    expect(normalizeConfig({ print: { bearingKit: 'bogus' } }, base).print.bearingKit).toBe('');
    for (const junk of [undefined, null, 42, true]) {
      expect(normalizeConfig({ print: { bearingKit: junk } }, base).print.bearingKit).toBe('');
    }
  });

  it('decodes a share link saved before the option existed', () => {
    const base = defaultConfig();
    const raw = JSON.parse(JSON.stringify(base)) as { print: Record<string, unknown> };
    delete raw.print.bearingKit; // a link from before the option
    const c = decodeConfig(encodeConfig(raw as never), base);
    expect(c!.print.bearingKit, 'missing field falls back to any bearing').toBe('');
    expect({ ...c!.print, bearingKit: base.print.bearingKit }).toEqual(base.print);
  });

  it('is offered in the print & assembly section', () => {
    const section = SECTIONS.find((s) => s.title === 'Печать и сборка')!;
    const field = section.fields.find((f) => 'path' in f && f.path === 'print.bearingKit');
    expect(field?.kind).toBe('segmented');
    expect((field as { options: unknown }).options).toEqual([
      { value: '', label: 'Любые' },
      { value: 'kit42', label: 'Из набора 42 шт.' },
    ]);
    expect(getPath(defaultConfig(), 'print.bearingKit')).toBe('');
  });
});

describe('receiver-driver boards', () => {
  const IDS = ['fc5tpro', 'fc5tpro-plus'];

  it('are in the catalog as receivers with two motor outputs', () => {
    for (const id of IDS) {
      const b = getBoard(id);
      expect(b, `${id} is in the catalog`).toBeDefined();
      expect(b!.role, `${id} role`).toBe('rx');
      expect(b!.motorOut, `${id} drives two motors`).toBe(2);
      expect(b!.approx, `${id} sizes are estimates`).toBe(true);
      expect(b!.connector?.length, `${id} connector`).toBeGreaterThan(0);
      const [lo, hi] = b!.vin!;
      expect(lo).toBeLessThan(hi);
    }
    expect(getBoard('fc5tpro')!.vin).toEqual([3, 6]);
    expect(getBoard('fc5tpro-plus')!.vin).toEqual([3.7, 12]);
  });

  it('carry their outline and mounting holes inside it', () => {
    for (const id of IDS) {
      const b = getBoard(id)!;
      expect(b.holes.length, `${id} has mounting holes`).toBe(4);
      for (const hole of b.holes) {
        expect(hole.x > 0 && hole.x < b.l, `${id} hole x ${hole.x} in (0, ${b.l})`).toBe(true);
        expect(hole.y > 0 && hole.y < b.w, `${id} hole y ${hole.y} in (0, ${b.w})`).toBe(true);
      }
    }
    expect([getBoard('fc5tpro')!.l, getBoard('fc5tpro')!.w, getBoard('fc5tpro')!.h]).toEqual([35, 38, 9]);
    expect([getBoard('fc5tpro-plus')!.l, getBoard('fc5tpro-plus')!.w, getBoard('fc5tpro-plus')!.h]).toEqual([42, 34, 10]);
  });

  it('keep their extra fields through normalisation', () => {
    const c = normalizeConfig({ boards: [getBoard('fc5tpro-plus')] }, defaultConfig());
    expect(c.boards[0].motorOut).toBe(2);
    expect(c.boards[0].vin).toEqual([3.7, 12]);
    expect(c.boards[0].connector).toBe('XH2.54');
  });
});
