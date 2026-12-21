import { describe, expect, it } from 'vitest';
import { buildAssembly } from '../src/assembly/build';
import { ARM_DRAG, autoBlock, dragBlock } from '../src/assembly/drag';
import { nearest } from '../src/assembly/place';
import type { Assembly, Block } from '../src/assembly/types';
import { boxesOf } from '../src/cad/bounds';
import { cyl } from '../src/cad/csg';
import { identity, rotXYZ } from '../src/cad/transform';
import { mergeDeep, normalizeConfig, type ChassisType, type Config } from '../src/model/config';
import { variantConfig } from '../src/model/presets';
import { SECTIONS } from '../src/model/schema';
import { decodeConfig, encodeConfig } from '../src/model/share';
import { evalForTests, runChecks } from './helpers/checkRun';

const block = (a: Assembly, id: Block['id']): Block => a.blocks!.find((b) => b.id === id)!;
const withPlace = (c: Config, place: object) => normalizeConfig(mergeDeep(c, { place } as never), c);
const errors = (a: Assembly) => a.warnings.filter((w) => w.level === 'error').map((w) => w.msg);

describe('bounds without meshes', () => {
  it('hold the real mesh of every part, and slice a slanted rod', async () => {
    const asm = buildAssembly(variantConfig('buggy', 'drift'));
    const { meshes } = await evalForTests(asm);
    for (const p of asm.parts) {
      const m = meshes.get(p.id)!;
      const bs = boxesOf(p.node, identity());
      for (const k of [0, 1, 2]) {
        expect(Math.min(...bs.map((b) => b.lo[k])), p.id).toBeLessThanOrEqual(m.min[k] + 0.05);
        expect(Math.max(...bs.map((b) => b.hi[k])), p.id).toBeGreaterThanOrEqual(m.max[k] - 0.05);
      }
    }
    const rod = boxesOf(cyl(2, 100), rotXYZ(0, 45, 0));
    expect(rod).toHaveLength(10);
    for (const b of rod) expect(b.hi[0] - b.lo[0]).toBeLessThan(12);
  });
});

describe('search for the nearest room', () => {
  const range = { x0: -50, x1: 50, y0: -20, y1: 20 };
  it('keeps a free spot, else goes to the edge of what is in the way', () => {
    expect(nearest([10, 5], range, () => true)).toEqual([10, 5]);
    expect(nearest([90, 5], range, () => true)).toEqual([50, 5]);
    const p = nearest([0, 0], range, (x) => Math.abs(x) >= 17)!;
    expect(Math.abs(p[0])).toBeLessThan(18.01);
    expect(nearest([0, 0], range, () => false)).toBeNull();
  });
  it('finds a gap only as wide as the centre line', () => {
    expect(nearest([-45, -20], range, (_x, y) => Math.abs(y) < 0.4)).toEqual([-45, 0]);
  });
});

describe('places set by hand', () => {
  it('leave every preset as it was when off', () => {
    const c = variantConfig('buggy', '');
    expect(c.place).toEqual({ battery: { on: false, x: 0, y: 0 }, deck: { on: false, x: 0, y: 0 } });
    const a = buildAssembly(c);
    expect(a.blocks!.map((b) => [b.id, b.pinned])).toEqual([['servo', false], ['battery', false], ['deck', false]]);
  });

  const cases: [ChassisType, string][] = [['buggy', ''], ['buggy', 'drift'], ['buggy', 'mini-n20'], ['truck', ''], ['truck', 'short'], ['crawler', ''], ['crawler', 'micro'], ['tank', ''], ['skid', ''], ['screw', '']];
  it.each(cases)('%s %s: dragged battery and deck stand clear of everything', async (type, variant) => {
    const base = variantConfig(type, variant);
    const auto = buildAssembly(base);
    const to = { battery: (r: Block['range']) => [r.x0, r.y1], deck: (r: Block['range']) => [r.x1, r.y0] };
    for (const id of ['battery', 'deck'] as const) {
      const [x, y] = to[id](block(auto, id).range);
      const { asm, res } = await runChecks(withPlace(base, { [id]: { on: true, x, y } }));
      const what = `${id} ${Math.round(x)},${Math.round(y)}`;
      expect(res.clashes.map((k) => `${k.a} / ${k.b}`), what).toEqual([]);
      expect(errors(asm), what).toEqual([]);
      expect(asm.warnings.filter((w) => /вручную места/.test(w.msg)), what).toEqual([]);
      expect(block(asm, id).pinned).toBe(true);
      expect(asm.parts.some((p) => p.id === 'electronics-deck'), what).toBe(true);
    }
  });

  it('put the block where it is wanted and make the other give way', () => {
    const base = variantConfig('buggy', '');
    const back = buildAssembly(withPlace(base, { battery: { on: true, x: -8, y: 6 } }));
    expect(block(back, 'battery').at).toEqual([-8, 6]);
    // over the gears: the battery stops short of them
    expect(block(buildAssembly(withPlace(base, { battery: { on: true, x: -30, y: 6 } })), 'battery').at[0]).toBeGreaterThan(-20);
    // the deck goes there, over the motor
    const deck = buildAssembly(withPlace(base, { deck: { on: true, x: -60, y: 0 } }));
    expect(block(deck, 'deck').at[0]).toBeCloseTo(-60, 0);
    // both by hand on one spot: the deck is raised over the battery
    const both = buildAssembly(withPlace(base, { battery: { on: true, x: 0, y: 0 }, deck: { on: true, x: 0, y: 0 } }));
    expect(block(both, 'battery').at).toEqual([0, 0]);
    expect(block(both, 'deck').at).toEqual([0, 0]);
    expect(both.parts.some((p) => /^deck-post-[2-9]\d/.test(p.id))).toBe(true);
  });

  it('say so when there is no room and fall back to the automatic layout', () => {
    const base = variantConfig('buggy', '');
    const tight = normalizeConfig(mergeDeep(base, { body: { wheelbase: 110, length: 150 }, place: { battery: { on: true, x: 0, y: 0 } } } as never), base);
    const a = buildAssembly(tight);
    expect(a.warnings.some((w) => /вручную места/.test(w.msg)) || block(a, 'battery').pinned).toBe(true);
  });

  it('survive a share link and drop garbage', () => {
    const base = variantConfig('buggy', '');
    const c = withPlace(base, { battery: { on: true, x: 12.3, y: -7 } });
    expect(c.place.battery).toEqual({ on: true, x: 12.5, y: -7 });
    expect(decodeConfig(`#c=${encodeConfig(c)}`, base)!.place).toEqual(c.place);
    expect(withPlace(base, { deck: { on: true, x: 1e9, y: Number.NaN } }).place.deck).toEqual({ on: true, x: 400, y: 0 });
  });

  it('show their numbers in the panel only when on', () => {
    const base = variantConfig('buggy', '');
    const f = SECTIONS.flatMap((s) => s.fields).find((x) => 'path' in x && x.path === 'place.deck.x')!;
    expect(f.show!(base)).toBe(false);
    expect(f.show!(withPlace(base, { deck: { on: true } }))).toBe(true);
    expect(f.show!({ ...withPlace(base, { deck: { on: true } }), boards: [] })).toBe(false);
  });
});

describe('dragging', () => {
  it('pins the battery, snapped to the middle line and kept in its range', () => {
    const c = variantConfig('buggy', '');
    const b = block(buildAssembly(c), 'battery');
    expect(dragBlock(c, b, [-20.4, 2]).place.battery).toEqual({ on: true, x: -20, y: 0 });
    expect(dragBlock(c, b, [-999, 9]).place.battery).toEqual({ on: true, x: Math.round(b.range.x0), y: 9 });
    expect(autoBlock(dragBlock(c, b, [-20, 0]), 'battery').place.battery.on).toBe(false);
  });

  it.each(['drift', 'onroad', 'prerunner'])('%s: the servo follows along the car, the knuckle arms with it', async (v) => {
    const c = variantConfig('buggy', v);
    const b = block(buildAssembly(c), 'servo');
    for (const dx of [-8, 5]) {
      const next = dragBlock(c, b, [b.at[0] + dx, b.at[1]]);
      expect(next.steering.armLen).toBeGreaterThanOrEqual(ARM_DRAG.min);
      const { asm, res } = await runChecks(next);
      expect(Math.abs(block(asm, 'servo').at[0] - b.at[0] - dx), `${dx}`).toBeLessThan(2.5);
      expect(res.clashes).toEqual([]);
      expect(errors(asm)).toEqual([]);
    }
  });

  it('turns a lying servo to the side it is dragged to', () => {
    const c = variantConfig('buggy', 'drift');
    const b = block(buildAssembly(c), 'servo');
    const next = dragBlock(c, b, [b.at[0], -b.at[1]]);
    expect(next.steering.servoOrient).toBe('side-right');
    expect(block(buildAssembly(next), 'servo').at[1]).toBeCloseTo(-b.at[1], 3);
  });

  it('takes the servo off the beam to the plate and back', () => {
    const c = variantConfig('buggy', '');
    const over = block(buildAssembly(c), 'servo');
    expect(dragBlock(c, over, [over.at[0] - 5, 0]).steering.servoMount).toBe('bridge');
    const plate = dragBlock(c, over, [over.at[0] - 30, 0]);
    expect(plate.steering.servoMount).toBe('plate');
    const on = block(buildAssembly(plate), 'servo');
    expect(dragBlock(plate, on, [on.range.x1 + 20, 0]).steering.servoMount).toBe('bridge');
  });
});
