import { describe, expect, it } from 'vitest';
import { checkAssembly } from '../src/assembly/check';
import { Ctx } from '../src/assembly/ctx';
import type { Assembly, Fixing, PartDef } from '../src/assembly/types';
import { buildBvh, segments2, touches } from '../src/cad/bvh';
import { makeCheckOps } from '../src/cad/checkOps';
import { box, cyl, diff, move, union, type S3 } from '../src/cad/csg';
import { Tf } from '../src/cad/transform';
import type { ScrewHead } from '../src/model/catalog/hardware';
import { presetConfig } from '../src/model/presets';
import { evalForTests } from './helpers/checkRun';

type V3 = [number, number, number];

/** Parts where they stand, and their screws. */
async function check(parts: Record<string, S3>, fixings: Fixing[], head: ScrewHead = 'cap') {
  const ids = Object.keys(parts);
  const asm = {
    parts: ids.map((id) => ({ id, name: id, role: 'print', group: 'chassis', finish: 'plastic', node: parts[id] })),
    instances: ids.map((id) => ({ part: id, m: Tf.of().m })),
    allow: [], steer: [], linkage: [], rolling: [], fixings, screwHead: head, bom: [], warnings: [], dims: [], stats: { overall: [0, 0, 0], gearRatio: 1 },
  } as unknown as Assembly;
  const { ev, meshes } = await evalForTests(asm);
  const res = checkAssembly(asm, makeCheckOps(ev, asm, meshes), { clearance: 0, maxAngle: null, withMeshes: false });
  const name = (k: number) => asm.instances[k].part;
  return {
    msgs: res.warnings.filter((w) => w.key?.startsWith('fix:')).map((w) => w.msg),
    screws: res.screws!.map((s) => ({ ...s, holds: s.holds.map(name).sort(), parts: s.parts.map(name).sort(), seat: s.seat === null ? null : name(s.seat) })),
  };
}

const slab = (x: number, y: number, z: number): S3 => box(x, y, z, 'xy');
const hole = (r = 1.7) => cyl(r, 60, { center: true });
/** Two plates one on the other, 4 mm each, a hole through both. */
const plates = (): Record<string, S3> => ({
  low: diff(slab(40, 40, 4), hole()),
  high: move(diff(slab(40, 40, 4), hole()), 0, 0, 4),
});
const through: Fixing = { a: [0, 0, 0], b: [0, 0, 8], m: 3, what: 'проба', len: 12, nut: 'lock' };

describe('checkFixings', () => {
  it('a plain joint: what it holds, a key straight from above', async () => {
    const r = await check(plates(), [through]);
    expect(r.msgs).toEqual([]);
    expect(r.screws[0]).toMatchObject({ holds: ['high', 'low'], seat: 'high', way: 'straight', parts: [], screws: [], turn: 1 });
  });

  it('no hole in one of the parts', async () => {
    const r = await check({ ...plates(), low: slab(40, 40, 4) }, [through]);
    expect(r.msgs.some((m) => m.includes('нет отверстия в «low»'))).toBe(true);
  });

  it('a wall where the head goes, a wall where the nut goes', async () => {
    const head = await check({ ...plates(), wall: move(slab(4, 20, 20), 4, 0, 8) }, [through]);
    expect(head.msgs.some((m) => m.includes('головке мешает «wall»'))).toBe(true);
    const nut = await check({ ...plates(), wall: move(slab(4, 20, 20), 4, 0, -20) }, [through]);
    expect(nut.msgs.some((m) => m.includes('гайке мешает «wall»'))).toBe(true);
  });

  it('a screw through one part only holds nothing', async () => {
    const r = await check({ low: plates().low, high: move(diff(slab(40, 40, 4), hole(8)), 0, 0, 4) }, [through]);
    expect(r.msgs.some((m) => m.includes('прижать не к чему'))).toBe(true);
  });

  it('two screws that cross', async () => {
    const bar = diff(slab(40, 40, 8), hole(), { t: 'rot', a: [90, 0, 0], ch: hole() } as S3);
    const across: Fixing = { a: [0, 20, 4], b: [0, -20, 4], m: 3, what: 'поперёк', len: 45, nut: 'plain' };
    const r = await check({ bar }, [through, across]);
    expect(r.msgs.some((m) => m.includes('упирается в'))).toBe(true);
  });

  it('a lid screwed on over the head comes off first', async () => {
    const lid = move(diff(slab(40, 40, 3), move(hole(), 15, 15, 0)), 0, 0, 30);
    const post = move(diff(cyl(4, 22), hole(1.3)), 15, 15, 8);
    const lidScrew: Fixing = { a: [15, 15, 23], b: [15, 15, 33], m: 3, what: 'крышка', len: 10 };
    const r = await check({ ...plates(), post, lid }, [through, lidScrew]);
    expect(r.msgs).toEqual([]);
    // under the lid a key's short end still gets in from the side
    expect(r.screws[0].way).toBe('side');
    const tight = await check({ ...plates(), post: move(diff(cyl(4, 6), hole(1.3)), 15, 15, 8), lid: move(lid, 0, 0, -16) }, [through, { ...lidScrew, a: [15, 15, 8], b: [15, 15, 17], len: 8 }]);
    expect(tight.msgs).toEqual([]);
    expect(tight.screws[0].parts).toEqual(['lid']);
    expect(tight.screws[1].parts).toEqual([]);
  });

  it('a head shut in on every side: no way to it', async () => {
    const cage = move(diff(slab(30, 30, 20), move(slab(20, 20, 8), 0, 0, -0.01)), 0, 0, 8);
    const one = { ...plates(), high: union(plates().high, cage) };
    const r = await check(one, [through]);
    expect(r.screws[0].way).toBeNull();
    expect(r.msgs.some((m) => m.includes('инструментом не подлезть'))).toBe(true);
  });

  it('a hex bolt wants room for a spanner or a socket, a socket head only for its key', async () => {
    const well = move(diff(slab(20, 20, 30), move(slab(7, 7, 40), 0, 0, -1)), 0, 0, 8);
    const parts = { ...plates(), high: union(plates().high, well) };
    expect((await check(parts, [through], 'cap')).screws[0].way).toBe('straight');
    expect((await check(parts, [through], 'hex')).screws[0].way).toBeNull();
  });
});

describe('bvh', () => {
  // a bumpy sheet
  const n = 24;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) pos.push(i, j, 3 * Math.sin(i * 0.7) * Math.cos(j * 0.5));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = i * (n + 1) + j;
    idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1);
  }
  const bvh = buildBvh(Float32Array.from(pos), Uint32Array.from(idx));

  /** Least distance by brute force: points along the rod against points over every triangle. */
  const gap = (p: V3, q: V3): number => {
    let best = Infinity;
    for (let s = 0; s <= 60; s++) {
      const c = [0, 1, 2].map((i) => p[i] + ((q[i] - p[i]) * s) / 60);
      for (let t = 0; t < idx.length; t += 3) {
        const v = [0, 1, 2].map((k) => [0, 1, 2].map((i) => pos[3 * idx[t + k] + i]));
        for (let a = 0; a <= 6; a++) for (let b = 0; a + b <= 6; b++) {
          const w = [a / 6, b / 6, (6 - a - b) / 6];
          best = Math.min(best, Math.hypot(...[0, 1, 2].map((i) => w[0] * v[0][i] + w[1] * v[1][i] + w[2] * v[2][i] - c[i])));
        }
      }
    }
    return best;
  };

  it('agrees with brute force', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let near = 0;
    for (let k = 0; k < 40; k++) {
      const p: V3 = [rnd() * n, rnd() * n, 3 + rnd() * 6];
      const q: V3 = [rnd() * n, rnd() * n, 3 + rnd() * 6];
      const d = gap(p, q);
      expect(touches(bvh, p, q, d + 0.02)).toBe(true);
      if (d > 0.5) {
        expect(touches(bvh, p, q, d - 0.4)).toBe(false);
        near++;
      }
    }
    expect(near).toBeGreaterThan(10);
  });

  it('segments: crossing, parallel, end to end', () => {
    expect(segments2([-1, 0, 0], [1, 0, 0], [0, -1, 2], [0, 1, 2])).toBeCloseTo(4);
    expect(segments2([0, 0, 0], [5, 0, 0], [0, 3, 0], [5, 3, 0])).toBeCloseTo(9);
    expect(segments2([0, 0, 0], [1, 0, 0], [3, 0, 0], [4, 0, 0])).toBeCloseTo(4);
  });
});

describe('parts under one name', () => {
  it('the same shape is one part, another shape a part of its own', () => {
    const ctx = new Ctx(presetConfig('buggy'));
    const def = (h: number): PartDef => ({ id: 'hanger-12', name: 'Hanger', role: 'print', node: box(10, 10, h) } as PartDef);
    expect(ctx.part(def(12.1))).toBe('hanger-12');
    expect(ctx.part(def(12.1))).toBe('hanger-12');
    expect(ctx.part(def(12.4))).toBe('hanger-12-2');
    expect(ctx.part(def(12.4))).toBe('hanger-12-2');
    expect([...ctx.parts.values()].map((p) => p.name)).toEqual(['Hanger', 'Hanger (вид 2)']);
  });
});
